import { mkdir, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { Config } from '../config';

/** Opaque storage for encrypted chunks. Keys are generated server-side (`<uuid>/<index>`). */
export interface BlobStore {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  /** Deletes every object under `<prefix>/`. */
  deletePrefix(prefix: string): Promise<void>;
}

export const BLOB_STORE = Symbol('BLOB_STORE');

const SAFE_KEY = /^[0-9a-f-]{36}(\/\d{1,6})?$/;
function assertKey(key: string) {
  if (!SAFE_KEY.test(key)) throw new Error('Invalid blob key');
}

export class FsBlobStore implements BlobStore {
  private root: string;
  constructor(dir: string) {
    this.root = resolve(dir);
  }
  private path(key: string) {
    assertKey(key);
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error('Invalid blob path');
    return p;
  }
  async put(key: string, data: Buffer) {
    const p = this.path(key);
    await mkdir(resolve(p, '..'), { recursive: true });
    // Write-then-rename so readers never see a partial chunk.
    const tmp = `${p}.${process.pid}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, p);
  }
  async get(key: string) {
    try {
      return await readFile(this.path(key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }
  async deletePrefix(prefix: string) {
    await rm(this.path(prefix), { recursive: true, force: true });
  }
}

export class S3BlobStore implements BlobStore {
  private client: Promise<import('@aws-sdk/client-s3').S3Client>;
  private sdk = import('@aws-sdk/client-s3');

  constructor(private cfg: Config) {
    this.client = this.sdk.then(
      ({ S3Client }) =>
        new S3Client({
          region: cfg.S3_REGION,
          endpoint: cfg.S3_ENDPOINT,
          forcePathStyle: cfg.S3_FORCE_PATH_STYLE,
          // Only send checksums when S3 requires them: S3-compatible services (Supabase, R2, MinIO)
          // may reject the CRC32 headers newer SDKs add by default.
          requestChecksumCalculation: 'WHEN_REQUIRED',
          responseChecksumValidation: 'WHEN_REQUIRED',
          credentials: cfg.S3_ACCESS_KEY_ID && cfg.S3_SECRET_ACCESS_KEY ? { accessKeyId: cfg.S3_ACCESS_KEY_ID, secretAccessKey: cfg.S3_SECRET_ACCESS_KEY } : undefined,
        }),
    );
  }
  private key(k: string) {
    assertKey(k);
    return `media/${k}`;
  }
  async put(key: string, data: Buffer) {
    const { PutObjectCommand } = await this.sdk;
    await (await this.client).send(new PutObjectCommand({ Bucket: this.cfg.S3_BUCKET, Key: this.key(key), Body: data, ContentType: 'application/octet-stream' }));
  }
  async get(key: string) {
    const { GetObjectCommand } = await this.sdk;
    try {
      const r = await (await this.client).send(new GetObjectCommand({ Bucket: this.cfg.S3_BUCKET, Key: this.key(key) }));
      return Buffer.from(await r.Body!.transformToByteArray());
    } catch (e) {
      if ((e as { name?: string }).name === 'NoSuchKey') return null;
      throw e;
    }
  }
  async deletePrefix(prefix: string) {
    const { ListObjectsV2Command, DeleteObjectsCommand } = await this.sdk;
    const client = await this.client;
    let token: string | undefined;
    do {
      const list = await client.send(new ListObjectsV2Command({ Bucket: this.cfg.S3_BUCKET, Prefix: `${this.key(prefix)}/`, ContinuationToken: token }));
      const objects = (list.Contents ?? []).map((o) => ({ Key: o.Key! }));
      if (objects.length) await client.send(new DeleteObjectsCommand({ Bucket: this.cfg.S3_BUCKET, Delete: { Objects: objects, Quiet: true } }));
      token = list.IsTruncated ? list.NextContinuationToken : undefined;
    } while (token);
  }
}

export function createBlobStore(cfg: Config, memoryDir?: string): BlobStore {
  if (cfg.MEDIA_STORE === 's3') return new S3BlobStore(cfg);
  return new FsBlobStore(memoryDir ?? cfg.MEDIA_DIR);
}
