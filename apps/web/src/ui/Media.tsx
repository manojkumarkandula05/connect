import { useEffect, useRef, useState } from 'react';
import { actions, errorText, notify, useApp } from '../lib/engine';
import type { LocalMessage } from '../lib/idb';
import { analyseAudio, formatBytes, formatDuration, recorderMime } from '../lib/media';
import { IconX } from './icons';
import { Viewer } from './kit';
import { useOverlay } from '../lib/overlays';

function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div className="mt-1.5">
      <div className="h-1 w-full overflow-hidden rounded-full bg-current/15">
        <div className="h-full rounded-full bg-current transition-[width]" style={{ width: `${Math.round(value * 100)}%` }} />
      </div>
      <div className="mt-1 text-[10px] opacity-70">
        {label} {Math.round(value * 100)}%
      </div>
    </div>
  );
}

function saveAs(url: string, name: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.click();
}

/** Renders any attachment message: preview, transfer progress, download/save. */
/** The "1 in a dashed circle" mark used for view-once media. */
export function ViewOnceBadge({ size = 18, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" strokeDasharray="3.2 2.6" strokeLinecap="round" />
      <path d="M10.2 9.2 12.6 7.6V16.6" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * A view-once photo or video in the chat. Nothing is shown before it is opened; opening plays it
 * full-screen from memory, and closing the viewer leaves only "Opened".
 */
function ViewOnceItem({ m }: { m: LocalMessage }) {
  const transfer = useApp((s) => s.transfers[m.id]);
  const [open, setOpen] = useState<{ url: string; kind: 'image' | 'video' } | null>(null);
  const a = m.attachment ?? m.pendingAttachment;
  const label = a?.kind === 'video' ? 'Video' : 'Photo';
  const canOpen = !m.fromMe && !m.opened && !!m.attachment && !transfer;
  const close = () => {
    if (open) URL.revokeObjectURL(open.url);
    setOpen(null);
  };
  useEffect(() => () => void (open && URL.revokeObjectURL(open.url)), [open]);
  const state = m.opened ? 'Opened' : m.fromMe ? (transfer ? `Sending… ${Math.round(transfer.progress * 100)}%` : 'View once') : transfer ? `Opening… ${Math.round(transfer.progress * 100)}%` : 'Tap to view once';
  return (
    <>
      <button
        type="button"
        disabled={!canOpen}
        onClick={async () => {
          try {
            setOpen(await actions.openViewOnce(m.id));
          } catch (e) {
            notify(errorText(e), 'error');
          }
        }}
        className={`flex min-w-[190px] items-center gap-3 rounded-2xl px-1 py-1.5 text-left ${canOpen ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${m.opened ? 'opacity-50' : 'bg-current/10'}`}>
          <ViewOnceBadge size={24} />
        </span>
        <span className="min-w-0">
          <span className={`block text-[15px] font-semibold ${m.opened ? 'opacity-60' : ''}`}>{label}</span>
          <span className="block text-[12.5px] opacity-75">{state}</span>
        </span>
      </button>
      {open && (
        <Viewer onClose={close} className="flex flex-col bg-black" onContextMenu={(e) => (e.preventDefault(), e.stopPropagation())}>
          <div className="flex items-center justify-between px-4 pb-2 pt-[max(12px,env(safe-area-inset-top))] text-white">
            <span className="flex items-center gap-2 text-[14px] font-medium">
              <ViewOnceBadge size={18} /> View once · disappears when you close it
            </span>
            <button className="icon-btn !text-white" onClick={close} aria-label="Close">
              <IconX />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-3" onClick={open.kind === 'image' ? close : undefined}>
            {open.kind === 'image' ? (
              <img src={open.url} alt="" draggable={false} className="max-h-full max-w-full select-none object-contain" />
            ) : (
              <video src={open.url} autoPlay playsInline controls controlsList="nodownload noplaybackrate" disablePictureInPicture className="max-h-full max-w-full" onEnded={close} />
            )}
          </div>
        </Viewer>
      )}
    </>
  );
}

export function AttachmentView({ m }: { m: LocalMessage }) {
  if (m.viewOnce) return <ViewOnceItem m={m} />;
  return <AttachmentBody m={m} />;
}

function AttachmentBody({ m }: { m: LocalMessage }) {
  const url = useApp((s) => s.mediaUrls[m.id]);
  const transfer = useApp((s) => s.transfers[m.id]);
  const [zoom, setZoom] = useState(false);
  const a = m.attachment ?? m.pendingAttachment;
  if (!a) return null;
  const canDownload = !!m.attachment && !url && !transfer;
  const progress = transfer && <Progress value={transfer.progress} label={transfer.dir === 'up' ? 'Encrypting & uploading' : 'Downloading & decrypting'} />;

  if (a.kind === 'voice' || a.kind === 'audio') {
    return (
      <div className="w-64 max-w-full">
        <VoicePlayer m={m} url={url} />
        {a.kind === 'audio' && <div className="mt-1 truncate text-xs opacity-80">{a.name}</div>}
        {progress}
      </div>
    );
  }

  if (a.kind === 'image' || a.kind === 'video') {
    const ratio = a.width && a.height ? a.height / a.width : 0.75;
    const w = Math.min(280, a.width ?? 280);
    return (
      <div style={{ width: w }} className="max-w-full">
        <div className="relative overflow-hidden rounded-xl bg-black/10" style={{ aspectRatio: `${1} / ${Math.min(1.6, Math.max(0.4, ratio))}` }}>
          {url ? (
            a.kind === 'image' ? (
              <img src={url} alt={a.name} className="h-full w-full cursor-zoom-in object-cover" onClick={() => setZoom(true)} />
            ) : (
              <video src={url} controls playsInline className="h-full w-full bg-black object-contain" />
            )
          ) : (
            <>
              {a.thumbnail && <img src={a.thumbnail} alt="" className="h-full w-full scale-110 object-cover blur-md" />}
              <div className="absolute inset-0 flex items-center justify-center">
                {canDownload && (
                  <button className="rounded-full bg-black/60 px-3 py-1.5 text-xs text-white backdrop-blur" onClick={() => actions.download(m.id)}>
                    ⬇ {a.kind === 'video' ? `Video · ${formatDuration(a.durationMs)} · ` : ''}
                    {formatBytes(a.size)}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        {progress}
        {zoom && url && (
          <Viewer onClose={() => setZoom(false)} className="flex items-center justify-center bg-black/90 p-6" onClick={() => setZoom(false)} onContextMenu={(e) => e.stopPropagation()}>
            <img src={url} alt={a.name} className="max-h-full max-w-full object-contain" />
            <div className="absolute right-4 top-4 flex gap-2">
              <button className="btn !bg-white/10 !text-white" onClick={(e) => (e.stopPropagation(), saveAs(url, a.name))}>
                Save
              </button>
              <button className="btn !bg-white/10 !text-white" aria-label="Close">
                <IconX />
              </button>
            </div>
          </Viewer>
        )}
      </div>
    );
  }

  return (
    <div className="w-64 max-w-full">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-current/10 text-[10px] font-semibold uppercase">{(a.name.split('.').pop() ?? 'file').slice(0, 4)}</div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{a.name}</div>
          <div className="text-[11px] opacity-70">{formatBytes(a.size)}</div>
        </div>
        {canDownload && (
          <button className="rounded-lg bg-current/10 px-2.5 py-1 text-xs" onClick={() => actions.download(m.id)}>
            Download
          </button>
        )}
        {url && (
          <button className="rounded-lg bg-current/10 px-2.5 py-1 text-xs" onClick={() => saveAs(url, a.name)}>
            Save
          </button>
        )}
      </div>
      {progress}
    </div>
  );
}

const SPEEDS = [1, 1.5, 2];
/** The voice note or audio file playing now: starting another one pauses it. */
let nowPlaying: HTMLAudioElement | null = null;

export function VoicePlayer({ m, url }: { m: LocalMessage; url?: string }) {
  const a = (m.attachment ?? m.pendingAttachment)!;
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [speed, setSpeed] = useState(1);
  const bars = a.waveform?.length ? a.waveform : Array.from({ length: 48 }, () => 40);
  const duration = a.durationMs ?? 0;
  // Browsers report no length for audio they recorded themselves, so the length sent with the message is used.
  const lengthOf = (el: HTMLAudioElement) => (Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration / 1000);

  useEffect(() => {
    if (!url) return;
    const el = new Audio(url);
    el.preload = 'metadata';
    el.ontimeupdate = () => setPos(lengthOf(el) ? Math.min(1, el.currentTime / lengthOf(el)) : 0);
    el.onended = () => (setPlaying(false), setPos(0));
    el.onpause = () => setPlaying(false);
    el.onplay = () => setPlaying(true);
    audio.current = el;
    return () => {
      el.pause();
      audio.current = null;
    };
  }, [url]);

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);

  async function toggle() {
    if (!url) {
      if (m.attachment) await actions.download(m.id);
      return;
    }
    const el = audio.current!;
    if (!el.paused) return el.pause();
    if (nowPlaying !== el) nowPlaying?.pause();
    nowPlaying = el;
    try {
      await el.play();
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') notify('This audio can’t be played in this browser. You can still save it.', 'error');
    }
  }

  function seek(e: React.MouseEvent<HTMLDivElement>) {
    const el = audio.current;
    if (!el || !lengthOf(el)) return;
    const r = e.currentTarget.getBoundingClientRect();
    el.currentTime = ((e.clientX - r.left) / r.width) * lengthOf(el);
  }

  return (
    <div className="flex items-center gap-2">
      <button className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-current/15" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? '❚❚' : url ? '▶' : '⬇'}
      </button>
      <div className="flex h-8 flex-1 cursor-pointer items-center gap-[2px]" onClick={seek} role="slider" aria-valuenow={Math.round(pos * 100)} aria-label="Seek">
        {bars.map((b, i) => (
          <span key={i} className="flex-1 rounded-full bg-current transition-opacity" style={{ height: `${Math.max(12, (b / 255) * 100)}%`, opacity: i / bars.length <= pos ? 0.95 : 0.35 }} />
        ))}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-0.5">
        <span className="text-[10px] tabular-nums opacity-70">{formatDuration(pos ? pos * duration : duration)}</span>
        <button className="rounded bg-current/10 px-1 text-[10px]" onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!)} aria-label="Playback speed">
          {speed}×
        </button>
      </div>
      {url && (
        <button className="shrink-0 text-xs opacity-60 hover:opacity-100" onClick={() => saveAs(url, a.name)} aria-label="Download voice note">
          ⬇
        </button>
      )}
    </div>
  );
}

/** Voice note recorder: hold the session open, show a live level meter, cancel or send. */
export function VoiceRecorder({ onCancel, onSend }: { onCancel: () => void; onSend: (blob: Blob, meta: { durationMs: number; waveform: number[]; mime: string }) => void }) {
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState<number[]>([]);
  const [error, setError] = useState('');
  useOverlay(onCancel);
  const rec = useRef<{ recorder: MediaRecorder; stream: MediaStream; chunks: Blob[]; started: number; ctx: AudioContext; raf: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const mime = recorderMime();
      if (!mime) return setError('Voice recording is not supported in this browser.');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        const recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 });
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        recorder.start(250);
        const ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        const started = Date.now();
        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
          setLevel((l) => [...l.slice(-39), peak]);
          setElapsed(Date.now() - started);
          if (rec.current) rec.current.raf = requestAnimationFrame(tick);
        };
        rec.current = { recorder, stream, chunks, started, ctx, raf: requestAnimationFrame(tick) };
      } catch {
        setError('Microphone access was denied. Allow it in your browser settings to record voice notes.');
      }
    })();
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  function stop() {
    const r = rec.current;
    if (!r) return null;
    rec.current = null;
    cancelAnimationFrame(r.raf);
    void r.ctx.close();
    return new Promise<Blob>((resolve) => {
      r.recorder.onstop = () => {
        r.stream.getTracks().forEach((t) => t.stop());
        resolve(new Blob(r.chunks, { type: r.recorder.mimeType }));
      };
      if (r.recorder.state !== 'inactive') r.recorder.stop();
      else resolve(new Blob(r.chunks, { type: r.recorder.mimeType }));
    });
  }

  async function send() {
    const mime = rec.current?.recorder.mimeType ?? recorderMime();
    const started = rec.current?.started ?? Date.now();
    const blob = await stop();
    if (!blob || blob.size === 0) return onCancel();
    let durationMs = Date.now() - started;
    let waveform: number[] = [];
    try {
      const r = await analyseAudio(blob);
      waveform = r.waveform;
      if (r.durationMs) durationMs = r.durationMs;
    } catch {
      /* waveform is cosmetic */
    }
    onSend(blob, { durationMs, waveform, mime });
  }

  if (error) {
    return (
      <div className="flex items-center justify-between gap-3 text-sm text-red-600">
        {error}
        <button className="btn-ghost" onClick={onCancel}>
          Close
        </button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3">
      <button className="btn-ghost !p-2 text-red-600" onClick={() => (void stop(), onCancel())} aria-label="Cancel recording">
        <IconX />
      </button>
      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
      <span className="w-12 text-sm tabular-nums">{formatDuration(elapsed)}</span>
      <div className="flex h-8 flex-1 items-center gap-[2px] overflow-hidden">
        {level.map((v, i) => (
          <span key={i} className="w-1 rounded-full bg-ink-500" style={{ height: `${Math.max(8, Math.min(100, (v / 64) * 100))}%` }} />
        ))}
      </div>
      <button className="btn-primary" onClick={send} disabled={elapsed < 500}>
        Send
      </button>
    </div>
  );
}
