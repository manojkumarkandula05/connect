import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Injectable, Logger, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Req, Res, UseGuards, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CreateMediaSchema, MEDIA_CHUNK_OVERHEAD, MEDIA_CHUNK_SIZE, type MediaLimits, type MediaUpload } from '@connect/protocol';
import { CONFIG, type Config } from '../config';
import { DB, type Db } from '../db/db';
import { ApiError, ZodPipe, rateLimit } from '../common/http';
import { EPHEMERAL, type EphemeralStore } from '../common/kv';
import { Auth, AuthGuard } from '../auth/auth.guard';
import type { AccessClaims } from '../auth/tokens';
import { BLOB_STORE, describeStorageError, type BlobStore } from './blob-store';

const MAX_STORED_CHUNK = MEDIA_CHUNK_SIZE + MEDIA_CHUNK_OVERHEAD;

type UploadRow = { id: string; owner_user_id: string; size: string; chunk_count: number; completed_at: Date | null; expired: boolean };

/**
 * Encrypted attachment storage. Clients encrypt with libsodium secretstream
 * before upload; the server only ever handles ciphertext chunks, verifies
 * their integrity (SHA-256 per chunk), and deletes them on expiry.
 */
@Injectable()
export class MediaService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Media');
  private sweeper?: NodeJS.Timeout;

  constructor(
    @Inject(CONFIG) private cfg: Config,
    @Inject(DB) private db: Db,
    @Inject(BLOB_STORE) private blobs: BlobStore,
  ) {}

  onModuleInit() {
    this.sweeper = setInterval(() => void this.sweep(), 15 * 60 * 1000);
    this.sweeper.unref();
  }
  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  limits(): MediaLimits {
    return { maxBytes: this.cfg.MEDIA_MAX_BYTES, chunkSize: MEDIA_CHUNK_SIZE };
  }

  async create(owner: string, size: number, chunkCount: number) {
    const maxCipher = this.cfg.MEDIA_MAX_BYTES + chunkCount * MEDIA_CHUNK_OVERHEAD;
    if (size > maxCipher) throw new ApiError(HttpStatus.PAYLOAD_TOO_LARGE, 'file_too_large', `Files up to ${Math.round(this.cfg.MEDIA_MAX_BYTES / 1024 / 1024)} MB can be sent.`);
    if (chunkCount !== Math.max(1, Math.ceil(size / MAX_STORED_CHUNK))) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_chunking', 'Chunk count does not match size.');
    const id = randomUUID();
    await this.db.query(`INSERT INTO media_uploads (id, owner_user_id, size, chunk_count, expires_at) VALUES ($1,$2,$3,$4, now() + interval '1 day')`, [id, owner, size, chunkCount]);
    return { id, chunkCount, received: [], completed: false } satisfies MediaUpload;
  }

  private async row(id: string) {
    const { rows } = await this.db.query<UploadRow>('SELECT id, owner_user_id, size::text AS size, chunk_count, completed_at, expires_at < now() AS expired FROM media_uploads WHERE id = $1', [id]);
    const r = rows[0];
    if (!r || r.expired) throw new ApiError(HttpStatus.NOT_FOUND, 'media_not_found', 'This file is no longer available.');
    return r;
  }

  async status(id: string, owner?: string): Promise<MediaUpload> {
    const r = await this.row(id);
    if (owner && r.owner_user_id !== owner && !r.completed_at) throw new ApiError(HttpStatus.NOT_FOUND, 'media_not_found', 'This file is no longer available.');
    const { rows } = await this.db.query<{ idx: number }>('SELECT idx FROM media_chunks WHERE media_id = $1 ORDER BY idx', [id]);
    return { id, chunkCount: r.chunk_count, received: rows.map((x) => x.idx), completed: !!r.completed_at };
  }

  /** Idempotent: re-sending an identical chunk succeeds, a different one is rejected. */
  async putChunk(owner: string, id: string, index: number, data: Buffer, declaredSha: string | undefined) {
    const r = await this.row(id);
    if (r.owner_user_id !== owner) throw new ApiError(HttpStatus.FORBIDDEN, 'forbidden', 'You cannot upload to this file.');
    if (index < 0 || index >= r.chunk_count) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_chunk', 'Chunk index out of range.');
    if (!data.length || data.length > MAX_STORED_CHUNK) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_chunk', 'Chunk size is invalid.');
    const sha = createHash('sha256').update(data).digest('hex');
    if (declaredSha && declaredSha !== sha) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'integrity_failed', 'Chunk was corrupted in transit. It will be retried.');
    const { rows: existing } = await this.db.query<{ sha256: string }>('SELECT sha256 FROM media_chunks WHERE media_id = $1 AND idx = $2', [id, index]);
    if (existing[0]) {
      if (existing[0].sha256 === sha) return;
      throw new ApiError(HttpStatus.CONFLICT, 'chunk_exists', 'A different chunk was already stored at this position.');
    }
    if (r.completed_at) throw new ApiError(HttpStatus.CONFLICT, 'already_completed', 'This upload is already complete.');
    try {
      await this.blobs.put(`${id}/${index}`, data);
    } catch (e) {
      this.log.error(`Could not store an encrypted chunk: ${describeStorageError(e)}`);
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'storage_unavailable', 'File storage is unavailable right now. Try again later.');
    }
    await this.db.query('INSERT INTO media_chunks (media_id, idx, size, sha256) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, index, data.length, sha]);
  }

  async complete(owner: string, id: string) {
    const r = await this.row(id);
    if (r.owner_user_id !== owner) throw new ApiError(HttpStatus.FORBIDDEN, 'forbidden', 'You cannot complete this upload.');
    if (r.completed_at) return this.status(id);
    const { rows } = await this.db.query<{ n: number; total: string }>('SELECT count(*)::int AS n, COALESCE(sum(size),0)::text AS total FROM media_chunks WHERE media_id = $1', [id]);
    const got = rows[0]!;
    if (got.n !== r.chunk_count) {
      const s = await this.status(id);
      throw new ApiError(HttpStatus.CONFLICT, 'incomplete_upload', 'Some parts are still missing.', { received: s.received });
    }
    if (got.total !== r.size) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'size_mismatch', 'Uploaded size does not match the declared size.');
    await this.db.query(`UPDATE media_uploads SET completed_at = now(), expires_at = now() + ($2 || ' days')::interval WHERE id = $1`, [id, String(this.cfg.MEDIA_TTL_DAYS)]);
    return this.status(id);
  }

  async getChunk(id: string, index: number) {
    const r = await this.row(id);
    if (!r.completed_at) throw new ApiError(HttpStatus.NOT_FOUND, 'media_not_found', 'This file is not available yet.');
    const { rows } = await this.db.query<{ sha256: string }>('SELECT sha256 FROM media_chunks WHERE media_id = $1 AND idx = $2', [id, index]);
    if (!rows[0]) throw new ApiError(HttpStatus.NOT_FOUND, 'chunk_not_found', 'Chunk not found.');
    let data: Buffer | null;
    try {
      data = await this.blobs.get(`${id}/${index}`);
    } catch (e) {
      this.log.error(`Could not read an encrypted chunk: ${describeStorageError(e)}`);
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'storage_unavailable', 'File storage is unavailable right now. Try again later.');
    }
    if (!data) throw new ApiError(HttpStatus.NOT_FOUND, 'chunk_not_found', 'Chunk not found.');
    return { data, sha256: rows[0].sha256 };
  }

  /** The uploader removes a file early (view-once media after it was opened). */
  async remove(owner: string, id: string) {
    const { rows } = await this.db.query('UPDATE media_uploads SET expires_at = now() - interval \'1 second\' WHERE id = $1 AND owner_user_id = $2 RETURNING id', [id, owner]);
    if (!rows.length) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found', 'File not found.');
    await this.blobs.deletePrefix(id);
    await this.db.query('DELETE FROM media_uploads WHERE id = $1', [id]);
  }

  /** Called on account deletion: owned media is expired immediately and swept. */
  async expireForOwner(owner: string) {
    await this.db.query('UPDATE media_uploads SET expires_at = now() - interval \'1 second\' WHERE owner_user_id = $1', [owner]);
    await this.sweep();
  }

  async sweep() {
    try {
      const { rows } = await this.db.query<{ id: string }>('SELECT id FROM media_uploads WHERE expires_at < now() LIMIT 500');
      for (const { id } of rows) {
        await this.blobs.deletePrefix(id);
        await this.db.query('DELETE FROM media_uploads WHERE id = $1', [id]);
      }
    } catch (e) {
      this.log.error(`Media sweep failed: ${(e as Error).message}`);
    }
  }
}

@Controller('media')
@UseGuards(AuthGuard)
export class MediaController {
  constructor(
    @Inject(MediaService) private media: MediaService,
    @Inject(EPHEMERAL) private kv: EphemeralStore,
  ) {}

  @Get('limits')
  limits() {
    return this.media.limits();
  }

  @Post()
  async create(@Auth() a: AccessClaims, @Body(new ZodPipe(CreateMediaSchema)) body: z.infer<typeof CreateMediaSchema>) {
    await rateLimit(this.kv, `media:create:${a.userId}`, 300, 60 * 60, 'Too many uploads. Try again later.');
    return this.media.create(a.userId, body.size, body.chunkCount);
  }

  @Get(':id')
  status(@Auth() a: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.media.status(id, a.userId);
  }

  @Put(':id/chunks/:index')
  @HttpCode(204)
  async put(@Auth() a: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string, @Param('index', ParseIntPipe) index: number, @Req() req: Request) {
    await rateLimit(this.kv, `media:chunk:${a.userId}`, 8000, 60 * 60, 'Upload limit reached. Try again later.');
    if (!Buffer.isBuffer(req.body)) throw new ApiError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'invalid_body', 'Send chunks as application/octet-stream.');
    const sha = req.headers['x-chunk-sha256'];
    await this.media.putChunk(a.userId, id, index, req.body, typeof sha === 'string' ? sha.toLowerCase() : undefined);
  }

  @Post(':id/complete')
  complete(@Auth() a: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.media.complete(a.userId, id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Auth() a: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.media.remove(a.userId, id);
  }

  /**
   * Any signed-in user holding the (unguessable) media id may fetch ciphertext;
   * it is useless without the key, which only travels inside Signal messages.
   */
  @Get(':id/chunks/:index')
  async get(@Auth() a: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string, @Param('index', ParseIntPipe) index: number, @Res() res: Response) {
    await rateLimit(this.kv, `media:get:${a.userId}`, 20000, 60 * 60, 'Download limit reached. Try again later.');
    const { data, sha256 } = await this.media.getChunk(id, index);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Chunk-Sha256', sha256);
    res.send(data);
  }
}
