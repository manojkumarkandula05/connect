import { useRef, useState, type CSSProperties } from 'react';
import { actions, errorText, notify, useApp } from '../lib/engine';
import { WALLPAPERS, presetBackground, type WallpaperPreset } from '../lib/wallpapers';
import { IconCheck, IconImage, IconX } from './icons';
import { Sheet } from './kit';

export interface ResolvedWallpaper {
  style: CSSProperties;
  dim: number;
}

/** What a chat actually shows: its own wallpaper, else the default from Settings, else nothing. */
export function useChatWallpaper(peer: string | null): ResolvedWallpaper | null {
  const conv = useApp((s) => s.conversations.find((c) => c.peer === peer));
  const url = useApp((s) => (peer ? s.wallpaperUrls[peer] : undefined));
  const dark = useApp((s) => s.dark);
  const fallback = useApp((s) => s.prefs.wallpaper);
  const wp = conv?.wallpaper;
  const dim = wp?.dim ?? 0;
  if (wp && (wp.custom || wp.local)) {
    if (url) return { style: { backgroundImage: `url("${url}")`, backgroundSize: 'cover', backgroundPosition: 'center' }, dim: Math.min(0.85, dim + (dark ? 0.25 : 0)) };
  } else if (wp?.preset === 'none') {
    return null;
  } else if (wp?.preset) {
    const bg = presetBackground(wp.preset, dark);
    if (bg) return { style: { background: bg }, dim };
  }
  const bg = presetBackground(fallback, dark);
  return bg ? { style: { background: bg }, dim: 0 } : null;
}

/** Full-bleed layer behind the messages. */
export function WallpaperLayer({ wp }: { wp: ResolvedWallpaper }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 animate-fade" style={wp.style}>
      {wp.dim > 0 && <div className="absolute inset-0 bg-black" style={{ opacity: wp.dim }} />}
    </div>
  );
}

function Preview({ wp }: { wp: ResolvedWallpaper | null }) {
  return (
    <div className="relative mx-auto mb-5 h-44 w-full overflow-hidden rounded-[22px] border border-ink-100 bg-white dark:border-white/10 dark:bg-ink-950">
      {wp && <WallpaperLayer wp={wp} />}
      <div className="relative flex h-full flex-col justify-end gap-2 p-4">
        <div className="w-fit max-w-[70%] rounded-[8px] bg-white/95 px-3 py-2 text-[13px] shadow-sm dark:bg-ink-900/95">Hey! Did you see the new wallpaper? 🌿</div>
        <div className="ml-auto w-fit max-w-[70%] rounded-[8px] bg-[color-mix(in_oklab,var(--accent)_24%,white)] px-3 py-2 text-[13px] text-ink-900 shadow-sm dark:bg-[color-mix(in_oklab,var(--accent)_32%,#111)] dark:text-white">Looks great on both my phone and laptop</div>
      </div>
    </div>
  );
}

function Swatch({ p, selected, onPick, dark }: { p: WallpaperPreset; selected: boolean; onPick: () => void; dark: boolean }) {
  return (
    <button onClick={onPick} aria-label={p.name} aria-pressed={selected} className="group flex flex-col items-center gap-1.5">
      <span
        className={`relative block aspect-[3/4] w-full overflow-hidden rounded-[16px] border transition duration-300 group-active:scale-95 ${selected ? 'border-accent ring-2 ring-accent/40' : 'border-ink-100 group-hover:border-ink-300 dark:border-white/10'}`}
        style={{ background: dark ? p.dark : p.light }}
      >
        {selected && (
          <span className="absolute right-1.5 top-1.5 flex h-5 w-5 animate-pop items-center justify-center rounded-full bg-accent text-white">
            <IconCheck width={12} height={12} strokeWidth={3} />
          </span>
        )}
      </span>
      <span className={`text-[11.5px] ${selected ? 'font-medium text-ink-900 dark:text-white' : 'text-ink-500'}`}>{p.name}</span>
    </button>
  );
}

/** Per-chat picker (with `peer`) or the default for all chats (without). */
export function WallpaperSheet({ peer, onClose }: { peer?: string; onClose: () => void }) {
  const conv = useApp((s) => s.conversations.find((c) => c.peer === peer));
  const prefs = useApp((s) => s.prefs);
  const dark = useApp((s) => s.dark);
  const resolved = useChatWallpaper(peer ?? null);
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const wp = conv?.wallpaper;
  const current = peer ? (!wp ? 'default' : wp.custom || wp.local ? 'custom' : (wp.preset ?? 'default')) : prefs.wallpaper || 'none';
  const pick = (id: string) => {
    if (!peer) return void actions.setPrefs({ wallpaper: id === 'none' ? '' : id });
    if (id === 'default') return void actions.setWallpaper(peer, null);
    void actions.setWallpaper(peer, { preset: id, dim: wp?.dim });
  };
  const defaultBg = presetBackground(prefs.wallpaper, dark);
  const preview = peer ? resolved : defaultBg ? { style: { background: defaultBg }, dim: 0 } : null;
  const groups = ['Soft', 'Gradients', 'Patterns'] as const;

  return (
    <Sheet title={peer ? 'Chat wallpaper' : 'Default wallpaper'} onClose={onClose} wide>
      <Preview wp={preview} />
      <div className="mb-5 grid grid-cols-3 gap-2.5">
        {peer && (
          <Tile selected={current === 'default'} onClick={() => pick('default')} label="Default" hint={prefs.wallpaper ? (WALLPAPERS.find((w) => w.id === prefs.wallpaper)?.name ?? 'None') : 'None'}>
            <span className="h-full w-full" style={{ background: defaultBg ?? undefined }} />
          </Tile>
        )}
        <Tile selected={current === 'none'} onClick={() => pick('none')} label="No wallpaper" hint="Plain">
          <IconX width={18} height={18} className="text-ink-400" />
        </Tile>
        {peer && (
          <Tile selected={current === 'custom'} onClick={() => file.current?.click()} label={busy ? 'Uploading…' : 'Your photo'} hint="From device">
            <IconImage width={20} height={20} className="text-ink-500" />
          </Tile>
        )}
      </div>
      <input
        ref={file}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f || !peer) return;
          setBusy(true);
          try {
            await actions.setCustomWallpaper(peer, f);
          } catch (err) {
            notify(errorText(err), 'error');
          } finally {
            setBusy(false);
          }
        }}
      />

      {peer && wp && current !== 'none' && current !== 'default' && (
        <div className="mb-6 rounded-[18px] border border-ink-100 px-4 py-3 dark:border-white/10">
          <div className="mb-2 flex items-center justify-between text-[14px]">
            <span>Dim</span>
            <span className="tabular-nums text-ink-400">{Math.round((wp.dim ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={0.6}
            step={0.05}
            value={wp.dim ?? 0}
            onChange={(e) => void actions.setWallpaper(peer, { dim: Number(e.target.value) })}
            className="w-full" style={{ accentColor: "var(--accent)" }}
            aria-label="Dim wallpaper"
          />
        </div>
      )}

      {groups.map((g) => (
        <div key={g} className="mb-5">
          <div className="mb-2.5 px-1 text-[13px] font-medium text-ink-500">{g}</div>
          <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-5">
            {WALLPAPERS.filter((w) => w.group === g).map((p) => (
              <Swatch key={p.id} p={p} dark={dark} selected={current === p.id} onPick={() => pick(p.id)} />
            ))}
          </div>
        </div>
      ))}
      <p className="pb-2 text-[12.5px] leading-relaxed text-ink-400">
        {peer
          ? 'Follows you to your other signed-in devices through an end-to-end encrypted sync message. Your own photos are encrypted on this device before upload, and the server keeps the encrypted copy for 30 days so your other devices can fetch it.'
          : 'Used for every chat that doesn’t have its own wallpaper. Syncs to your other signed-in devices.'}
      </p>
    </Sheet>
  );
}

function Tile({ selected, onClick, label, hint, children }: { selected: boolean; onClick: () => void; label: string; hint: string; children: React.ReactNode }) {
  return (
    <button onClick={onClick} aria-pressed={selected} className="group flex flex-col items-center gap-1.5">
      <span className={`relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-[16px] border bg-ink-50 transition duration-300 group-active:scale-95 dark:bg-white/[0.04] ${selected ? 'border-accent ring-2 ring-accent/40' : 'border-ink-100 group-hover:border-ink-300 dark:border-white/10'}`}>
        {children}
        {selected && (
          <span className="absolute right-1.5 top-1.5 flex h-5 w-5 animate-pop items-center justify-center rounded-full bg-accent text-white">
            <IconCheck width={12} height={12} strokeWidth={3} />
          </span>
        )}
      </span>
      <span className="text-center leading-tight">
        <span className={`block text-[12px] ${selected ? 'font-medium' : ''}`}>{label}</span>
        <span className="block text-[11px] text-ink-400">{hint}</span>
      </span>
    </button>
  );
}
