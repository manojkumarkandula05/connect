import type { Attachment, AttachmentKind } from '@connect/protocol';

/** Metadata extracted (and optional compression applied) on this device before encryption. */
export interface PreparedFile {
  blob: Blob;
  meta: Pick<Attachment, 'name' | 'mime' | 'kind' | 'size' | 'width' | 'height' | 'durationMs' | 'waveform' | 'thumbnail'>;
}

const COMPRESSIBLE = new Set(['image/jpeg', 'image/webp', 'image/heic', 'image/heif']);
const MAX_DIMENSION = 2048;

export function kindOf(mime: string): AttachmentKind {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDuration(ms = 0) {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function canvasToBlob(c: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), type, quality));
}

function draw(source: CanvasImageSource, w: number, h: number, max: number) {
  const scale = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/** Small blurred-preview thumbnail kept inside the encrypted message (never uploaded separately). */
async function thumbnail(source: CanvasImageSource, w: number, h: number) {
  const c = draw(source, w, h, 64);
  const url = c.toDataURL('image/jpeg', 0.5);
  return url.length <= 16_000 ? url : undefined;
}

async function prepareImage(file: File, compress: boolean): Promise<PreparedFile> {
  const bmp = await createImageBitmap(file);
  let blob: Blob = file;
  let { width, height } = bmp;
  // Optional compression: re-encode large photos. PNG/GIF are kept as-is (transparency/animation).
  if (compress && COMPRESSIBLE.has(file.type) && (file.size > 400 * 1024 || Math.max(width, height) > MAX_DIMENSION)) {
    const c = draw(bmp, width, height, MAX_DIMENSION);
    const out = await canvasToBlob(c, 'image/jpeg', 0.82);
    if (out.size < file.size) {
      blob = out;
      width = c.width;
      height = c.height;
    }
  }
  const thumb = await thumbnail(bmp, bmp.width, bmp.height);
  bmp.close();
  const name = blob === file ? file.name : file.name.replace(/\.\w+$/, '') + '.jpg';
  return { blob, meta: { name, mime: blob.type || file.type, kind: 'image', size: blob.size, width, height, thumbnail: thumb } };
}

async function prepareVideo(file: File): Promise<PreparedFile> {
  const meta: PreparedFile['meta'] = { name: file.name, mime: file.type, kind: 'video', size: file.size };
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'metadata';
    v.src = url;
    await new Promise<void>((res, rej) => {
      v.onloadedmetadata = () => res();
      v.onerror = () => rej(new Error('unreadable video'));
      setTimeout(() => rej(new Error('timeout')), 8000);
    });
    meta.durationMs = Math.round(v.duration * 1000) || undefined;
    meta.width = v.videoWidth || undefined;
    meta.height = v.videoHeight || undefined;
    v.currentTime = Math.min(0.5, v.duration / 2 || 0);
    await new Promise<void>((res) => {
      v.onseeked = () => res();
      setTimeout(res, 3000);
    });
    if (v.videoWidth) meta.thumbnail = await thumbnail(v, v.videoWidth, v.videoHeight);
  } catch {
    /* metadata is optional; the file is still sent */
  } finally {
    URL.revokeObjectURL(url);
  }
  // Browsers cannot re-encode video without a large WASM encoder, so video is sent as-is.
  return { blob: file, meta };
}

async function prepareAudio(file: File): Promise<PreparedFile> {
  const meta: PreparedFile['meta'] = { name: file.name, mime: file.type, kind: 'audio', size: file.size };
  try {
    const { durationMs, waveform } = await analyseAudio(file);
    Object.assign(meta, { durationMs, waveform });
  } catch {
    /* optional */
  }
  return { blob: file, meta };
}

export async function prepareFile(file: File, opts: { compressImages: boolean }): Promise<PreparedFile> {
  const kind = kindOf(file.type);
  try {
    if (kind === 'image' && file.type !== 'image/svg+xml') return await prepareImage(file, opts.compressImages);
    if (kind === 'video') return await prepareVideo(file);
    if (kind === 'audio') return await prepareAudio(file);
  } catch {
    /* fall through: send as a plain file */
  }
  return { blob: file, meta: { name: file.name || 'file', mime: file.type || 'application/octet-stream', kind: kind === 'image' ? 'file' : kind, size: file.size } };
}

/** Decodes audio locally to get its duration and a 64-bar amplitude waveform (0–255). */
export async function analyseAudio(blob: Blob, bars = 64) {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const data = buf.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / bars));
    const peaks: number[] = [];
    for (let i = 0; i < bars; i++) {
      let sum = 0;
      for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j++) sum += data[j]! * data[j]!;
      peaks.push(Math.sqrt(sum / step));
    }
    const max = Math.max(...peaks, 1e-6);
    return { durationMs: Math.round(buf.duration * 1000), waveform: peaks.map((p) => Math.round((p / max) * 255)) };
  } finally {
    void ctx.close();
  }
}

/** Picks a recording format the browser supports (Opus preferred). */
export function recorderMime() {
  for (const t of ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) return t;
  }
  return '';
}
