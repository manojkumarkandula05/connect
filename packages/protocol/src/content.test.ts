import { describe, expect, it } from 'vitest';
import { ContentSchema } from './content';

const id = '7d0f1c1e-3a52-4c1b-9a43-2b1f7f6f0a11';
const peer = '0c1b9a43-2b1f-4f6f-8a11-7d0f1c1e3a52';
const custom = {
  mediaId: '3a524c1b-9a43-4b1f-9f6f-0a117d0f1c1e',
  key: 'a'.repeat(44),
  header: 'b'.repeat(32),
  sha256: 'c'.repeat(64),
  size: 55_000,
  chunkSize: 524_288,
  chunkCount: 1,
  mime: 'image/jpeg',
  name: 'photo.jpg',
  kind: 'image',
};
const sync = (wallpaper: unknown) => ContentSchema.safeParse({ t: 'sync', id, sentAt: 1, conversation: { with: peer, wallpaper } });

describe('chat wallpaper sync', () => {
  it('accepts a preset, a custom encrypted image, and a reset', () => {
    expect(sync({ preset: 'leaves', dim: 0.2 }).success).toBe(true);
    expect(sync({ custom, dim: 0.35 }).success).toBe(true);
    expect(sync(null).success).toBe(true);
  });

  it('rejects out-of-range dimming and oversized preset ids', () => {
    expect(sync({ preset: 'leaves', dim: 0.95 }).success).toBe(false);
    expect(sync({ preset: 'x'.repeat(40) }).success).toBe(false);
  });

  it('rejects a custom image without a valid key or hash', () => {
    expect(sync({ custom: { ...custom, sha256: 'nothex' } }).success).toBe(false);
  });
});
