import type { PushSender } from './push/push';
import 'reflect-metadata';
import { type INestApplication, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { ServerOptions } from 'socket.io';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { loadConfig, type Config } from './config';
import { createDb, migrate, type Db } from './db/db';
import { MemoryStore, RedisStore, type EphemeralStore } from './common/kv';
import { createMailProvider, type MailProvider } from './auth/mail';
import { AppModule } from './app.module';
import { S3BlobStore, createBlobStore, describeStorageError, type BlobStore } from './media/blob-store';

class RedisIoAdapter extends IoAdapter {
  constructor(app: INestApplication, private redisUrl?: string) {
    super(app);
  }
  createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, options);
    if (this.redisUrl) {
      // Horizontal scaling: rooms/emits are shared across instances via Redis pub/sub.
      void (async () => {
        const { createAdapter } = await import('@socket.io/redis-adapter');
        const { Redis } = await import('ioredis');
        const pub = new Redis(this.redisUrl!);
        server.adapter(createAdapter(pub, pub.duplicate()));
      })();
    }
    return server;
  }
}

export interface CreateAppOptions {
  env?: Record<string, string | undefined>;
  memoryDb?: boolean;
  mail?: MailProvider;
  logger?: false;
  /** Override the blob store (tests use a temp directory). */
  blobs?: BlobStore;
  /** Override the Web Push sender (tests). null disables push. */
  push?: PushSender | null;
}

export async function createApp(opts: CreateAppOptions = {}): Promise<{ app: NestExpressApplication; config: Config; db: Db; mail: MailProvider; ephemeral: EphemeralStore; blobs: BlobStore }> {
  const config = loadConfig(opts.env ?? process.env);
  const db = await createDb({ url: config.DATABASE_URL, pgliteDir: config.PGLITE_DIR, memory: opts.memoryDb });
  const applied = await migrate(db);
  if (applied.length) new Logger('DB').log(`Applied migrations: ${applied.join(', ')}`);
  if (!config.DATABASE_URL) new Logger('DB').warn('Using embedded PGlite. Set DATABASE_URL for PostgreSQL (required in production).');

  let ephemeral: EphemeralStore = new MemoryStore();
  if (config.REDIS_URL) {
    const { Redis } = await import('ioredis');
    ephemeral = new RedisStore(new Redis(config.REDIS_URL));
  }
  const mail = opts.mail ?? createMailProvider(config);
  const blobs = opts.blobs ?? createBlobStore(config);
  if (!opts.blobs && blobs instanceof S3BlobStore) {
    // Checked in the background so a storage problem is obvious in the logs instead of surfacing as failed uploads.
    void blobs.check().then(
      () => new Logger('Storage').log(`File storage OK (bucket "${config.S3_BUCKET}").`),
      (e) => new Logger('Storage').error(`File storage is NOT working, so photos, voice notes and files cannot be sent. ${describeStorageError(e)}`),
    );
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule.register({ config, db, ephemeral, mail, blobs, push: opts.push }), {
    logger: opts.logger ?? ['error', 'warn', 'log'],
    bodyParser: true,
  });
  if (config.TRUST_PROXY) app.set('trust proxy', 1);
  const webDir = config.WEB_DIR ? resolve(config.WEB_DIR) : null;
  if (webDir && !existsSync(join(webDir, 'index.html'))) throw new Error(`WEB_DIR has no index.html: ${webDir}. Build the web app first.`);
  // Same headers the nginx setup used: the page may only load its own code, plus the WebAssembly crypto it needs.
  app.use(
    helmet(
      webDir
        ? {
            contentSecurityPolicy: {
              useDefaults: false,
              directives: {
                defaultSrc: ["'self'"],
                connectSrc: ["'self'", 'wss:', 'https:'],
                imgSrc: ["'self'", 'data:', 'blob:'],
                mediaSrc: ["'self'", 'blob:'],
                workerSrc: ["'self'", 'blob:'],
                styleSrc: ["'self'", "'unsafe-inline'"],
                scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
                objectSrc: ["'none'"],
                baseUri: ["'none'"],
                frameAncestors: ["'none'"],
                manifestSrc: ["'self'"],
              },
            },
            referrerPolicy: { policy: 'no-referrer' },
          }
        : undefined,
    ),
  );
  if (webDir) serveWebApp(app, webDir);
  app.useBodyParser('json', { limit: '1mb' });
  // Encrypted media chunks (512 KiB + AEAD overhead).
  app.useBodyParser('raw', { limit: '600kb', type: 'application/octet-stream' });
  app.enableCors({ origin: config.CORS_ORIGINS.split(','), credentials: true });
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });
  app.useWebSocketAdapter(new RedisIoAdapter(app, config.REDIS_URL));
  app.enableShutdownHooks();
  // Node closes idle connections after 5 s, just as a browser or the host's proxy may be reusing one: that request
  // then fails for no visible reason. Keeping them open longer than the other side does avoids it.
  const http = app.getHttpServer() as import('node:http').Server;
  http.keepAliveTimeout = 120_000;
  http.headersTimeout = 125_000;
  return { app, config, db, mail, ephemeral, blobs };
}

/** Serves the built web app; unknown paths get index.html so in-app links work after a reload. */
function serveWebApp(app: NestExpressApplication, dir: string) {
  const notWeb = /^\/(api|socket\.io|health)(\/|$)/;
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self), display-capture=(self), publickey-credentials-get=(self), publickey-credentials-create=(self)');
    next();
  });
  app.useStaticAssets(dir, {
    index: false,
    setHeaders: (res, path) => {
      // Hashed build files never change; everything else (index.html, the service worker) must be re-checked.
      res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || notWeb.test(req.path)) return next();
    res.setHeader('Cache-Control', 'no-store');
    // A build file that no longer exists (an app still running an older version asks for it) must fail
    // as "not found", not come back as the start page, so the app can notice and reload itself.
    if (/^\/assets\//.test(req.path) || /\.(js|css|map|png|svg|ico|woff2?|webmanifest)$/.test(req.path)) return void res.status(404).type('text/plain').send('Not found');
    res.sendFile(join(dir, 'index.html'));
  });
}
