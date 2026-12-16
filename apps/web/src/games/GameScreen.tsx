import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { loadChunk } from '../lib/chunks';
import { client, useApp } from '../lib/engine';
import { idbKV } from '../lib/idb';
import { botDriver, botNames, games, isBot, playerName, useGames, type Session } from '../lib/gameplay';
import { DEFAULT_KEYS, gameMeta, type Ctl, type GameMeta } from './meta';
import { resolveColor, type CreateGame, type Game, type Input, type Key, type Theme } from './core';
import type { BoardProps, Net, Seat } from './net';
import { IconX } from '../ui/icons';
import { audioSettings, duckMusic, playMusic, sfx, unlockAudio } from './audio';
import { SKINS, setSkin, useSkin, locked } from './skins';
import { Avatar } from '../ui/kit';
import { Setup, defaultOpts, type SetupCfg } from './Setup';

const LOADERS: Record<string, () => Promise<{ create: CreateGame }>> = {
  hopquest: () => loadChunk(() => import('./hopquest')),
  bunker: () => loadChunk(() => import('./bunker')),
  stackfall: () => loadChunk(() => import('./stackfall')),
  rebound: () => loadChunk(() => import('./rebound')),
  serpent: () => loadChunk(() => import('./serpent')),
  marbles: () => loadChunk(() => import('./marbles')),
  skyline: () => loadChunk(() => import('./skyline')),
  glowmaze: () => loadChunk(() => import('./glowmaze')),
  flapjump: () => loadChunk(() => import('./flapjump')),
  hoops: () => loadChunk(() => import('./hoops')),
  cuppong: () => loadChunk(() => import('./cuppong')),
  tugwar: () => loadChunk(() => import('./tugwar')),
  bumpers: () => loadChunk(() => import('./bumpers')),
};
const BOARDS: Record<string, ComponentType<BoardProps>> = {
  sudoku: lazy(() => loadChunk(() => import('./Sudoku'))),
  tictactoe: lazy(() => loadChunk(() => import('./TicTacToe'))),
  fourrow: lazy(() => loadChunk(() => import('./FourRow'))),
  dots: lazy(() => loadChunk(() => import('./Dots'))),
  ludo: lazy(() => loadChunk(() => import('./Ludo'))),
  bingo: lazy(() => loadChunk(() => import('./Bingo'))),
  memory: lazy(() => loadChunk(() => import('./Memory'))),
  npat: lazy(() => loadChunk(() => import('./Npat'))),
  penfight: lazy(() => loadChunk(() => import('./PenFight'))),
  ridgeline: lazy(() => loadChunk(() => import('./Ridgeline'))),
  snakes: lazy(() => loadChunk(() => import('./Snakes'))),
  carrom: lazy(() => loadChunk(() => import('./Carrom'))),
  cards: lazy(() => loadChunk(() => import('./Cards'))),
  wordchain: lazy(() => loadChunk(() => import('./WordChain'))),
  sketch: lazy(() => loadChunk(() => import('./Sketch'))),
};


/** Shown instead of a blank screen if a game can't load or stops with an error. */
function GameError({ detail }: { detail?: string }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-white p-8 text-center dark:bg-ink-950">
      <div className="text-[16px] font-semibold">This game couldn’t start</div>
      <div className="max-w-xs text-[13.5px] muted">Reload CONNECT to get the latest version, then open the game again.{detail ? ` (${detail})` : ''}</div>
      <button className="btn-primary mt-1 !px-6" onClick={() => location.reload()}>
        Reload
      </button>
    </div>
  );
}
class GameBoundary extends Component<{ children: ReactNode }, { error?: string }> {
  state: { error?: string } = {};
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  componentDidCatch(e: unknown) {
    console.error(e);
  }
  render() {
    return this.state.error ? <GameError detail={this.state.error} /> : this.props.children;
  }
}

function Loading() {
  return (
    <div className="absolute inset-0 grid place-items-center">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-accent/30 border-t-accent" aria-label="Loading game" />
    </div>
  );
}

export const bestKey = (id: string) => `games.best.${id}`;
export async function getBest(id: string) {
  return (await idbKV.get<number>(bestKey(id))) ?? 0;
}

const isTouch = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

function useViewport() {
  const [v, setV] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setV({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', on);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('orientationchange', on);
      vv?.removeEventListener('resize', on);
    };
  }, []);
  return v;
}

/**
 * Phones: the game's own orientation, locked where the phone allows it without going full screen
 * (an installed app). Full screen is only on request (the header button): browsers cover the game with a
 * "drag from top to exit" banner each time a page goes full screen, so it never happens by itself.
 */
function useImmersive(meta: GameMeta | undefined, touch: boolean) {
  useEffect(() => {
    if (!meta || !touch) return;
    void (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> } | undefined)?.lock?.(meta.orientation).catch(() => undefined);
    return () => {
      try {
        screen.orientation?.unlock?.();
      } catch {
        /* nothing to undo */
      }
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [meta?.id, touch]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Which way the phone itself is held: unlike the window's shape, this doesn't flip when the keyboard opens. */
function heldLandscape(vp: { w: number; h: number }) {
  const t = typeof screen !== 'undefined' ? screen.orientation?.type : undefined;
  if (t) return t.startsWith('landscape');
  const o = (window as unknown as { orientation?: number }).orientation;
  if (typeof o === 'number') return Math.abs(o) === 90;
  return vp.w > vp.h;
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  else
    void document.documentElement
      .requestFullscreen?.({ navigationUI: 'hide' })
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.(gameMeta(useGames.getState().open?.id ?? '')?.orientation ?? 'portrait'))
      .catch(() => undefined);
}

/** Full-screen game: solo, a live race, or a shared table game with friends. */
export function GameScreen() {
  const open = useGames((s) => s.open);
  const meta = open ? gameMeta(open.id) : undefined;
  const [touch] = useState(isTouch);
  const vp = useViewport();
  useImmersive(meta, touch);

  // Tell friends what we're playing (only people who can see us online; can be turned off in Privacy).
  useEffect(() => {
    if (!open) return;
    client.setActivity(open.id);
    return () => client.setActivity(null);
  }, [open?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !document.pointerLockElement && games.close();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);

  if (!open || !meta) return null;
  // Phones: if the phone is held the other way and couldn't be locked, turn the game a quarter so it fills the screen.
  const phone = touch && Math.min(screen.width || vp.w, screen.height || vp.h) < 620;
  const landscapeNow = phone ? heldLandscape(vp) : vp.w > vp.h;
  const rotate = phone && (meta.orientation === 'landscape') !== landscapeNow;
  const W = rotate ? vp.h : vp.w;
  const H = rotate ? vp.w : vp.h;
  // On a phone the layout follows the game, not the window: the keyboard shrinking the window mustn't turn it.
  const layout: 'portrait' | 'landscape' = phone ? meta.orientation : W > H ? 'landscape' : 'portrait';

  return createPortal(
    <div className="fixed inset-0 z-[65] animate-fade overflow-hidden bg-white dark:bg-ink-950" role="dialog" aria-label={meta.name} onPointerDownCapture={unlockAudio} onKeyDownCapture={unlockAudio}>
      <div
        className="absolute left-0 top-0 flex flex-col"
        style={{
          width: W,
          height: H,
          transformOrigin: '0 0',
          transform: rotate ? `translateX(${vp.w}px) rotate(90deg)` : undefined,
          paddingTop: rotate ? 0 : 'env(safe-area-inset-top)',
          paddingBottom: rotate ? 0 : 'env(safe-area-inset-bottom)',
          paddingLeft: rotate ? 0 : 'env(safe-area-inset-left)',
          paddingRight: rotate ? 0 : 'env(safe-area-inset-right)',
        }}
      >
        <Play key={`${open.id}-${open.s?.session ?? 'solo'}`} meta={meta} touch={touch} layout={layout} rotated={rotate} />
      </div>
    </div>,
    document.body,
  );
}

function Play({ meta, touch, layout, rotated }: { meta: GameMeta; touch: boolean; layout: 'portrait' | 'landscape'; rotated: boolean }) {
  const open = useGames((s) => s.open)!;
  const s = open.s;
  const [score, setScore] = useState(0);
  const [over, setOver] = useState(false);
  const [best, setBest] = useState(0);
  const [run, setRun] = useState(0);
  const [seed, setSeed] = useState(open.seed);
  const [keysOpen, setKeysOpen] = useState(false);
  // Every game starts with its setup screen (players, names, options) unless it's an online game.
  const [cfg, setCfg] = useState<SetupCfg | null>(null);
  useEffect(() => void getBest(meta.id).then(setBest), [meta.id, run]);
  // Each game's own soundtrack, while it's open.
  useEffect(() => {
    playMusic(meta.id);
    return () => playMusic(null);
  }, [meta.id]);
  useEffect(() => void duckMusic(over), [over]);

  // Race: send the score as it changes, at most a little more than once a second.
  const lastSent = useRef(0);
  useEffect(() => {
    if (!s || meta.mode !== 'race' || s.phase !== 'playing' || over) return;
    const t = setTimeout(() => {
      if (score !== lastSent.current) {
        lastSent.current = score;
        games.score(score);
      }
    }, 800);
    return () => clearTimeout(t);
  }, [score, s?.phase, over]); // eslint-disable-line react-hooks/exhaustive-deps

  const playing = (!s && !!cfg) || (!!s && (s.phase === 'playing' || (s.phase === 'done' && meta.mode === 'turn')));
  const running = !over && playing;
  const begin = (c: SetupCfg) => {
    if (meta.mode === 'race' && c.racers > 1) {
      games.close();
      games.raceBots(meta.id, c.racers - 1);
      return;
    }
    setCfg(c);
  };

  const onOver = (final: number) => {
    setOver(true);
    setScore(final);
    if (meta.mode === 'race') sfx(final > best && final > 0 ? 'win' : 'lose');
    if (final > best) {
      setBest(final);
      void idbKV.set(bestKey(meta.id), final);
    }
    if (s && meta.mode === 'race') games.finish(final);
  };
  const again = () => {
    setOver(false);
    setScore(0);
    setSeed((x) => ((x * 1103515245 + 12345) >>> 1) || 7);
    setRun((r) => r + 1);
  };

  const compact = layout === 'landscape';
  const others = s ? s.players.filter((p) => p !== s.me) : [];
  return (
    <>
      <header className={`relative z-20 flex shrink-0 items-center gap-2 px-2 ${compact ? 'h-11' : 'h-14'}`}>
        <button className="icon-btn" onClick={() => games.close()} aria-label="Close game">
          <IconX width={compact ? 19 : 22} height={compact ? 19 : 22} />
        </button>
        <div className="min-w-0 flex-1">
          <div className={`truncate font-semibold tracking-tight ${compact ? 'text-[14px]' : 'text-[16px]'}`}>{meta.name}</div>
          {!compact && <div className="truncate text-[12px] muted">{s ? (!s.chat ? `Racing ${s.players.length - 1} computer player${s.players.length > 2 ? 's' : ''}` : s.group ? 'Group game' : `With ${playerName(s, others[0] ?? s.chat)}`) : meta.mode === 'turn' && meta.solo > 1 ? 'Against the computer' : `Best ${best.toLocaleString()}`}</div>}
        </div>
        {s && meta.mode === 'race' && others.length > 0 && (
          <div className="no-scrollbar flex max-w-[55%] gap-1.5 overflow-x-auto">
            {others.map((p) => (
              <div key={p} className={`flex shrink-0 items-center gap-1.5 rounded-full bg-black/[0.05] px-2.5 py-1 text-[12px] font-semibold tabular-nums dark:bg-white/[0.08] ${s.left.includes(p) ? 'opacity-40' : ''}`}>
                <span className="max-w-16 truncate opacity-60">{playerName(s, p)}</span>
                <span>{(s.scores[p] ?? 0).toLocaleString()}</span>
                {s.done[p] && <span className="opacity-60">✓</span>}
              </div>
            ))}
          </div>
        )}
        {meta.kind === 'canvas' && !touch && meta.keys && (
          <button className="rounded-full px-2.5 py-1.5 text-[12px] font-medium muted hover:bg-black/[0.05] dark:hover:bg-white/[0.06]" onClick={() => setKeysOpen(true)}>
            Keys
          </button>
        )}
        <GameMenu meta={meta} touch={touch} compact={compact} />
        {meta.mode === 'race' && (
          <div className="min-w-14 rounded-full bg-accent/15 px-3 py-1.5 text-center text-[13px] font-bold tabular-nums text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent">{score.toLocaleString()}</div>
        )}
      </header>

      <div className="relative min-h-0 flex-1">
        {!s && !cfg ? (
          <Setup meta={meta} onStart={begin} onCancel={() => games.close()} />
        ) : (
        <GameBoundary key={`${seed}-${run}`}>
          {meta.kind === 'canvas' ? (
            <CanvasGame meta={meta} seed={s ? open.seed : seed} running={running} touch={touch} layout={layout} rotated={rotated} onScore={setScore} onOver={onOver} />
          ) : (
            <Suspense fallback={<Loading />}>
              <Board meta={meta} cfg={cfg} seed={s ? open.seed : seed} running={running} touch={touch} rotated={rotated} onScore={setScore} onOver={onOver} onAgain={again} />
            </Suspense>
          )}
        </GameBoundary>
        )}
        {s && <SessionOverlay s={s} meta={meta} over={over} />}
        {!s && over && meta.mode === 'race' && (
          <Panel>
            <div className="text-[13px] font-semibold uppercase tracking-wider muted">{meta.id === 'sudoku' ? 'Solved' : 'Game over'}</div>
            <div className="mt-1 text-[40px] font-bold tabular-nums tracking-tight">{score.toLocaleString()}</div>
            <div className="text-[13px] muted">{score >= best && score > 0 ? 'New best!' : `Best ${best.toLocaleString()}`}</div>
            <div className="mt-5 flex gap-2">
              <button className="btn-primary flex-1" onClick={again}>
                Play again
              </button>
              <button className="flex-1 rounded-full bg-black/[0.06] py-2.5 font-semibold dark:bg-white/10" onClick={() => games.close()}>
                Close
              </button>
            </div>
          </Panel>
        )}
      </div>
      {keysOpen && <KeySettings meta={meta} onClose={() => setKeysOpen(false)} />}
    </>
  );
}

/** Table and party games: a React component fed by the shared move lists (or computer players when alone). */
function Board({ meta, cfg, seed, running, touch, rotated, onScore, onOver, onAgain }: { meta: GameMeta; cfg: SetupCfg | null; seed: number; running: boolean; touch: boolean; rotated: boolean; onScore: (n: number) => void; onOver: (n: number) => void; onAgain: () => void }) {
  const s = useGames((x) => x.open?.s);
  const me = useApp((x) => x.me);
  const seatsCfg = cfg?.seats ?? [{ name: 'You', kind: 'me' as const }];
  const [soloLogs, setSoloLogs] = useState<unknown[][]>(() => seatsCfg.map(() => []));
  useEffect(() => setSoloLogs(seatsCfg.map(() => [])), [seed]); // eslint-disable-line react-hooks/exhaustive-deps
  // Pass and play: whoever's turn it is (when they share this device) plays as "me".
  const [active, setActive] = useState(0);
  const hotseat = seatsCfg.some((x) => x.kind === 'local');
  const Comp = BOARDS[meta.id]!;

  const net: Net = useMemo(() => {
    if (!s) {
      const list: Seat[] = seatsCfg.map((c, i) => ({ id: c.kind === 'me' ? (me?.id ?? 'me') : `${c.kind === 'bot' ? 'bot' : 'local'}:${i}:${c.name}`, name: c.name, me: i === active, bot: c.kind === 'bot', left: false }));
      return {
        seed,
        seats: list,
        me: active,
        logs: soloLogs,
        solo: true,
        drivesBots: true,
        opts: { ...defaultOpts(meta), ...cfg?.opts },
        hotseat,
        onTurn: hotseat ? (t: number) => seatsCfg[t] && seatsCfg[t].kind !== 'bot' && setActive(t) : undefined,
        play: (m) => setSoloLogs((l) => l.map((x, i) => (i === active ? [...x, m] : x))),
        bot: (seat, m) => setSoloLogs((l) => l.map((x, i) => (i === seat ? [...x, m] : x))),
        over: () => undefined,
        again: () => {
          setActive(0);
          onAgain();
        },
      };
    }
    const list: Seat[] = s.players.map((id) => ({ id, name: s.names?.[id] || playerName(s, id), me: id === s.me, bot: isBot(id), left: s.left.includes(id) }));
    return {
      seed: s.seed,
      seats: list,
      me: Math.max(0, s.players.indexOf(s.me)),
      logs: s.players.map((id) => s.logs[id] ?? []),
      solo: false,
      drivesBots: botDriver(s) === s.me,
      opts: { ...defaultOpts(meta), ...s.opts },
      session: s.session,
      play: (m) => games.move(m),
      bot: (seat, m) => games.botMove(s.players[seat]!, m),
      over: (r) => games.over(r.text),
      again: () => void games.challenge(s.chat, meta.id, s.opts),
    };
  }, [s, soloLogs, seed, me?.id, active, cfg]); // eslint-disable-line react-hooks/exhaustive-deps

  if (s && s.phase !== 'playing' && s.phase !== 'done') return null;
  return <Comp key={`${seed}-${seatsCfg.length}`} seed={net.seed} running={running} onScore={onScore} onOver={onOver} net={net} touch={touch} rotated={rotated} />;
}

/** In an online lobby: the name I play under in this game. */
function LobbyName({ s }: { s: Session }) {
  const [v, setV] = useState(s.names?.[s.me] ?? localStorage.getItem('games.name') ?? '');
  return (
    <label className="mt-4 flex items-center gap-2 rounded-2xl bg-black/[0.04] px-3 py-2 text-left dark:bg-white/[0.06]">
      <span className="shrink-0 text-[13px] font-medium muted">Your name</span>
      <input value={v} maxLength={16} placeholder="Name in this game" onChange={(e) => setV(e.target.value)} onBlur={() => games.setName(v)} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold outline-none" />
    </label>
  );
}

/** Header controls: music and sound on/off, the game's personal style, and full screen on phones. */
function GameMenu({ meta, touch, compact }: { meta: GameMeta; touch: boolean; compact: boolean }) {
  const [open, setOpen] = useState<null | 'sound' | 'style'>(null);
  const [a, setA] = useState(audioSettings.get());
  useEffect(() => audioSettings.subscribe(() => setA(audioSettings.get())), []);
  const slots = SKINS[meta.id] ?? [];
  const muted = !a.music && !a.sfx;
  const sz = compact ? 'h-8 w-8 text-[15px]' : 'h-9 w-9 text-[17px]';
  return (
    <>
      <button className={`grid ${sz} shrink-0 place-items-center rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.07]`} onClick={() => setOpen(open === 'sound' ? null : 'sound')} aria-label="Sound settings" title="Music and sounds">
        {muted ? '🔇' : a.music ? '🎵' : '🔈'}
      </button>
      {slots.length > 0 && (
        <button className={`grid ${sz} shrink-0 place-items-center rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.07]`} onClick={() => setOpen(open === 'style' ? null : 'style')} aria-label="Customise" title="Customise">
          🎨
        </button>
      )}
      {touch && (
        <button className={`grid ${sz} shrink-0 place-items-center rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.07]`} onClick={toggleFullscreen} aria-label="Full screen" title="Full screen">
          ⛶
        </button>
      )}
      {open && (
        <div className="fixed inset-0 z-40" onClick={() => setOpen(null)}>
          <div
            className="absolute right-2 top-14 max-h-[75%] w-[min(92vw,330px)] animate-pop overflow-y-auto rounded-[22px] bg-white/95 p-4 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.5)] backdrop-blur-xl dark:bg-ink-900/95"
            onClick={(e) => e.stopPropagation()}
          >
            {open === 'sound' ? (
              <div className="space-y-1">
                <div className="pb-1 text-[12px] font-semibold uppercase tracking-wider muted">{meta.name}</div>
                {(
                  [
                    ['music', 'Music', 'This game’s own soundtrack'],
                    ['sfx', 'Sound effects', 'Hits, bounces, wins…'],
                  ] as const
                ).map(([k, label, hint]) => (
                  <button key={k} className="flex w-full items-center gap-3 rounded-[14px] px-2 py-2.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.05]" onClick={() => audioSettings.set({ [k]: !a[k] })}>
                    <span className="flex-1">
                      <span className="block text-[15px] font-medium">{label}</span>
                      <span className="block text-[12px] muted">{hint}</span>
                    </span>
                    <span className={`relative h-6 w-10 rounded-full transition ${a[k] ? 'bg-accent' : 'bg-black/15 dark:bg-white/15'}`}>
                      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${a[k] ? 'left-[18px]' : 'left-0.5'}`} />
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-4">
                {slots.map((slot) => (
                  <StylePicker key={slot.key} game={meta.id} slot={slot} />
                ))}
                <div className="text-[11.5px] muted">Saved on this device. Changes show straight away.</div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function StylePicker({ game, slot }: { game: string; slot: (typeof SKINS)[string][number] }) {
  const cur = useSkin(game, slot.key);
  useSkin(game, '__won'); // re-render when something is won
  return (
    <div>
      <div className="mb-2 text-[12px] font-semibold uppercase tracking-wider muted">{slot.label}</div>
      <div className="grid grid-cols-3 gap-2">
        {slot.options.map((op) => {
          const shut = locked(game, slot.key, op.id);
          return (
            <button
              key={op.id}
              onClick={() => (shut ? sfx('error') : (setSkin(game, slot.key, op.id), sfx('tap')))}
              title={shut ? 'Win it in a match: the winner keeps the loser’s' : undefined}
              className={`relative flex flex-col items-center gap-1.5 rounded-[16px] p-2 text-center transition active:scale-95 ${cur === op.id ? 'bg-accent/15 ring-2 ring-accent' : 'bg-black/[0.04] dark:bg-white/[0.05]'} ${shut ? 'opacity-55' : ''}`}
            >
              <span className={`grid h-10 w-10 place-items-center overflow-hidden rounded-full text-[22px] shadow-inner ${shut ? 'grayscale' : ''}`} style={{ background: op.swatch.length > 1 ? `linear-gradient(135deg, ${op.swatch.join(', ')})` : op.swatch[0] }}>
                {shut ? '🔒' : op.emoji}
              </span>
              <span className="text-[11.5px] font-medium leading-tight">{op.label}</span>
              {shut && <span className="text-[10px] leading-tight muted">Win it</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/60 p-6 backdrop-blur-sm dark:bg-black/50">
      <div className="max-h-full w-full max-w-xs animate-pop overflow-y-auto rounded-[24px] bg-white p-6 text-center shadow-[0_24px_60px_-20px_rgba(0,0,0,0.45)] dark:bg-ink-900">{children}</div>
    </div>
  );
}

function SessionOverlay({ s, meta, over }: { s: Session; meta: GameMeta; over: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (s.phase !== 'countdown') return;
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [s.phase]);
  useEffect(() => {
    if (s.phase === 'countdown' && s.startsAt && now >= s.startsAt) games.started();
  }, [now, s.phase, s.startsAt]);

  const soloInstead = () => {
    games.close();
    games.playSolo(meta.id, s.seed);
  };
  const host = s.host === s.me;
  // Computer players can fill empty seats in games that have them (not word games).
  const botsOk = meta.mode === 'turn' ? meta.solo > 1 || !!meta.bots : !!meta.typical;
  const free = Math.max(0, s.max - s.joined.length);
  const bots = Math.min(s.wantBots ?? 0, free);
  const seated = s.joined.length + bots;
  const vsComputer = () => {
    games.close();
    if (meta.mode === 'race') games.raceBots(meta.id, 2);
    else games.playSolo(meta.id, s.seed);
  };
  if (s.phase === 'lobby')
    return (
      <Panel>
        <div className="mx-auto mb-3 h-10 w-10 animate-spin rounded-full border-[3px] border-accent/25 border-t-accent" />
        <div className="text-[17px] font-semibold">{host ? (s.group ? 'Waiting for friends to join' : `Waiting for ${playerName(s, s.chat)}…`) : `Waiting for ${playerName(s, s.host)} to start`}</div>
        <div className="mt-1 text-[13px] muted">{host ? 'Your challenge is in the chat.' : 'The game starts when the host is ready.'}</div>
        {s.group && (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {s.joined.map((p) => (
              <span key={p} className="flex animate-pop items-center gap-1.5 rounded-full bg-black/[0.05] py-1 pl-1 pr-3 text-[12.5px] font-medium dark:bg-white/[0.07]">
                <Avatar name={playerName(s, p)} size={22} userId={p} />
                {playerName(s, p)}
              </span>
            ))}
          </div>
        )}
        <LobbyName s={s} />
        {host &&
          (meta.setup ?? []).map((o) => (
            <div key={o.key} className="mt-3 text-left">
              <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wider muted">{o.label}</div>
              <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${o.choices.length}, minmax(0, 1fr))` }}>
                {o.choices.map((c) => (
                  <button key={c.v} type="button" onClick={() => games.setOpt(o.key, c.v)} className={`rounded-xl py-2 text-[13px] font-bold transition ${(s.opts?.[o.key] ?? o.def) === c.v ? 'bg-accent text-ink-950' : 'bg-black/[0.05] dark:bg-white/[0.07]'}`}>
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        {!host && (meta.setup ?? []).length > 0 && <div className="mt-3 text-[12.5px] muted">{(meta.setup ?? []).map((o) => `${o.label}: ${o.choices.find((c) => c.v === (s.opts?.[o.key] ?? o.def))?.label ?? ''}`).join(' · ')}</div>}
        {host && botsOk && free > 0 && (
          <div className="mt-4 flex items-center justify-between rounded-2xl bg-black/[0.04] px-3 py-2 dark:bg-white/[0.06]">
            <span className="text-left text-[13px] font-medium">Computer players</span>
            <span className="flex items-center gap-2">
              <button aria-label="Fewer computer players" className="grid h-8 w-8 place-items-center rounded-full bg-black/[0.07] text-[16px] font-bold disabled:opacity-30 dark:bg-white/10" disabled={bots <= 0} onClick={() => games.setBots(bots - 1)}>
                −
              </button>
              <span className="w-4 text-center text-[15px] font-bold tabular-nums">{bots}</span>
              <button aria-label="More computer players" className="grid h-8 w-8 place-items-center rounded-full bg-black/[0.07] text-[16px] font-bold disabled:opacity-30 dark:bg-white/10" disabled={bots >= free} onClick={() => games.setBots(bots + 1)}>
                +
              </button>
            </span>
          </div>
        )}
        {host && (s.group || bots > 0) && (
          <button className="btn-primary mt-3 w-full disabled:opacity-40" disabled={seated < Math.max(2, s.min)} onClick={() => games.start()}>
            {seated < Math.max(2, s.min) ? `Need ${Math.max(2, s.min) - seated} more` : bots ? `Start · ${s.joined.length} + ${bots} computer` : `Start with ${s.joined.length}`}
          </button>
        )}
        <button className="mt-2 w-full rounded-full bg-black/[0.06] py-2.5 font-semibold dark:bg-white/10" onClick={soloInstead}>
          Play solo instead
        </button>
      </Panel>
    );
  if (s.phase === 'cancelled')
    return (
      <Panel>
        <div className="text-[17px] font-semibold">{s.reason === 'declined' ? `${playerName(s, s.chat)} can’t play right now` : s.reason === 'full' ? 'This game started without you' : 'The host left the game'}</div>
        {botsOk && (
          <button className="btn-primary mt-5 w-full" onClick={vsComputer}>
            Play computer players
          </button>
        )}
        <button className={botsOk ? 'mt-2 w-full rounded-full bg-black/[0.06] py-2.5 font-semibold dark:bg-white/10' : 'btn-primary mt-5 w-full'} onClick={soloInstead}>
          Play solo
        </button>
      </Panel>
    );
  if (s.phase === 'countdown') {
    const n = Math.max(1, Math.ceil(((s.startsAt ?? now) - now) / 1000));
    return (
      <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2">
        <div key={n} className="animate-pop text-[96px] font-black tabular-nums text-accent drop-shadow-[0_6px_20px_rgba(0,0,0,0.35)]">
          {n}
        </div>
        <div className="rounded-full bg-black/60 px-4 py-1.5 text-[13px] font-medium text-white">{s.players.map((p) => playerName(s, p)).join(' · ')}</div>
      </div>
    );
  }
  if (meta.mode === 'turn') return null; // the board shows turns and the result itself

  const ranked = [...s.players].sort((a, b) => (s.scores[b] ?? 0) - (s.scores[a] ?? 0));
  if (s.phase === 'done')
    return (
      <Panel>
        <div className="text-[34px]">{ranked[0] === s.me ? '🏆' : '🎯'}</div>
        <div className="mt-1 text-[20px] font-bold">{s.result}</div>
        <Standings s={s} ranked={ranked} />
        <div className="mt-5 flex gap-2">
          <button className="btn-primary flex-1" onClick={() => (s.chat ? void games.challenge(s.chat, meta.id) : (games.close(), games.raceBots(meta.id, s.players.filter(isBot).length)))}>
            {s.chat ? 'Rematch' : 'Race again'}
          </button>
          <button className="flex-1 rounded-full bg-black/[0.06] py-2.5 font-semibold dark:bg-white/10" onClick={() => games.close()}>
            Done
          </button>
        </div>
      </Panel>
    );
  if (over)
    return (
      <Panel>
        <div className="text-[13px] font-semibold uppercase tracking-wider muted">Your score</div>
        <div className="mt-1 text-[36px] font-bold tabular-nums">{(s.scores[s.me] ?? 0).toLocaleString()}</div>
        <div className="mt-1 text-[13px] muted">Waiting for the others to finish…</div>
        <Standings s={s} ranked={ranked} />
      </Panel>
    );
  const gone = s.left.filter((p) => p !== s.me);
  if (gone.length)
    return (
      <div className="pointer-events-none absolute inset-x-0 top-3 z-30 flex justify-center">
        <div className="animate-pop rounded-full bg-black/70 px-4 py-1.5 text-[13px] font-medium text-white">{gone.map((p) => playerName(s, p)).join(', ')} left · keep going</div>
      </div>
    );
  return null;
}

function Standings({ s, ranked }: { s: Session; ranked: string[] }) {
  return (
    <div className="mt-4 space-y-1.5 text-left">
      {ranked.map((p, i) => (
        <div key={p} className={`flex items-center gap-2.5 rounded-2xl px-3 py-2 ${p === s.me ? 'bg-accent/15' : 'bg-black/[0.04] dark:bg-white/[0.06]'}`}>
          <span className="w-5 text-center text-[14px]">{['🥇', '🥈', '🥉'][i] ?? i + 1}</span>
          <span className="min-w-0 flex-1 truncate text-[14px] font-medium">
            {playerName(s, p)}
            {isBot(p) && <span className="ml-1 text-[11px] opacity-60" title="Computer player">🤖</span>}
          </span>
          <span className="text-[14px] font-bold tabular-nums">{s.left.includes(p) && !s.done[p] ? 'left' : (s.scores[p] ?? 0).toLocaleString()}</span>
          {!s.done[p] && !s.left.includes(p) && <span className="h-2 w-2 animate-pulse rounded-full bg-accent" title="still playing" />}
        </div>
      ))}
    </div>
  );
}

// ---------- Keys (desktop) ----------

const keysKey = (id: string) => `games.keys.${id}`;
function loadKeys(id: string): Record<string, Key> {
  try {
    const saved = JSON.parse(localStorage.getItem(keysKey(id)) ?? 'null') as Record<string, Key> | null;
    if (saved && typeof saved === 'object') return saved;
  } catch {
    /* fall back to defaults */
  }
  return DEFAULT_KEYS;
}
const keyLabel = (code: string) =>
  ({ ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: 'Space', Enter: 'Enter', ShiftLeft: 'Shift', ShiftRight: 'R-Shift' })[code] ?? code.replace(/^Key|^Digit/, '');

function KeySettings({ meta, onClose }: { meta: GameMeta; onClose: () => void }) {
  const [map, setMap] = useState(() => loadKeys(meta.id));
  const [waiting, setWaiting] = useState<Key | null>(null);
  useEffect(() => {
    if (!waiting) return;
    const on = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') return setWaiting(null);
      const next: Record<string, Key> = {};
      for (const [code, k] of Object.entries(map)) if (k !== waiting && code !== e.code) next[code] = k;
      next[e.code] = waiting;
      setMap(next);
      localStorage.setItem(keysKey(meta.id), JSON.stringify(next));
      setWaiting(null);
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [waiting, map, meta.id]);
  return (
    <Panel>
      <div className="text-[17px] font-semibold">Keys for {meta.name}</div>
      <div className="mt-1 text-[12.5px] muted">Click an action, then press the key you want.</div>
      <div className="mt-4 space-y-1.5 text-left">
        {(Object.entries(meta.keys ?? {}) as [Key, string][]).map(([k, label]) => (
          <button key={k} onClick={() => setWaiting(k)} className={`flex w-full items-center gap-2 rounded-2xl px-3 py-2 transition ${waiting === k ? 'bg-accent/20' : 'bg-black/[0.04] hover:bg-black/[0.07] dark:bg-white/[0.06]'}`}>
            <span className="flex-1 text-[14px]">{label}</span>
            {waiting === k ? (
              <span className="text-[12.5px] font-semibold text-accent">Press a key…</span>
            ) : (
              Object.entries(map)
                .filter(([, v]) => v === k)
                .map(([code]) => (
                  <kbd key={code} className="rounded-md border hairline bg-white px-1.5 py-0.5 text-[11.5px] font-semibold dark:bg-white/10">
                    {keyLabel(code)}
                  </kbd>
                ))
            )}
          </button>
        ))}
      </div>
      {meta.mouse && <div className="mt-3 text-[12.5px] muted">Mouse: {meta.mouse}</div>}
      <div className="mt-5 flex gap-2">
        <button
          className="flex-1 rounded-full bg-black/[0.06] py-2.5 font-semibold dark:bg-white/10"
          onClick={() => {
            localStorage.removeItem(keysKey(meta.id));
            setMap(DEFAULT_KEYS);
          }}
        >
          Reset
        </button>
        <button className="btn-primary flex-1" onClick={onClose}>
          Done
        </button>
      </div>
    </Panel>
  );
}

// ---------- Canvas games ----------

function CanvasGame({ meta, seed, running, touch, layout, rotated, onScore, onOver }: { meta: GameMeta; seed: number; running: boolean; touch: boolean; layout: 'portrait' | 'landscape'; rotated: boolean; onScore: (n: number) => void; onOver: (n: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const game = useRef<Game | null>(null);
  const input = useRef<Input>({ held: new Set(), pressed: new Set(), pointer: { x: 0, y: 0, down: false, tapped: false }, look: 0, stick: { x: 0, y: 0 } });
  const runningRef = useRef(running);
  runningRef.current = running;
  const [size, setSize] = useState({ w: meta.width, h: meta.height });
  const [scale, setScale] = useState(1);
  const [bg, setBg] = useState<string | undefined>();
  const [buttons, setButtons] = useState(() => touch || localStorage.getItem('games.buttons') === '1');
  const cb = useRef({ onScore, onOver });
  cb.current = { onScore, onOver };
  const [status, setStatus] = useState<'loading' | 'ready' | { error: string }>('loading');
  const keys = useMemo(() => loadKeys(meta.id), [meta.id]);
  const look = meta.id === 'bunker' && !touch;

  // Load the game and run its loop.
  useEffect(() => {
    let raf = 0;
    let alive = true;
    setStatus('loading');
    const fail = (e: unknown) => alive && setStatus({ error: e instanceof Error ? e.message : String(e) });
    void LOADERS[meta.id]!()
      .then(({ create }) => {
        if (!alive || !canvas.current || !box.current) return;
        const theme: Theme = { accent: resolveColor('var(--accent)'), dark: document.documentElement.classList.contains('dark') };
        // Stretchy games take the shape of the screen; the others keep theirs.
        let w = meta.width;
        let h = meta.height;
        if (meta.flex) {
          const bw = Math.max(100, box.current.clientWidth);
          const bh = Math.max(100, box.current.clientHeight);
          h = Math.round(Math.max(meta.height * 0.75, Math.min(meta.height * 1.45, (w * bh) / bw)));
        }
        const g = create(seed, theme, { width: w, height: h });
        setSize({ w: g.width, h: g.height });
        setBg(g.bg);
        setStatus('ready');
        game.current = g;
        let last = performance.now();
        let lastScore = -1;
        let ended = false;
        const ctx = canvas.current.getContext('2d')!;
        const frame = (t: number) => {
          if (!alive || !canvas.current) return;
          try {
            step(t);
          } catch (e) {
            console.error(e);
            return fail(e); // stop the loop and say so, rather than freezing on a blank frame
          }
          raf = requestAnimationFrame(frame);
        };
        const step = (t: number) => {
          const dt = Math.min(0.05, (t - last) / 1000);
          last = t;
          if (runningRef.current && !g.over && document.visibilityState === 'visible') g.update(dt, input.current);
          input.current.pressed.clear();
          input.current.pointer.tapped = false;
          input.current.pointer.released = false;
          const c = canvas.current!;
          const k = c.width / g.width || 1;
          ctx.setTransform(k, 0, 0, k, 0, 0);
          ctx.imageSmoothingEnabled = !!meta.flex;
          g.draw(ctx, t / 1000);
          if (g.score !== lastScore) cb.current.onScore((lastScore = g.score));
          if (g.over && !ended) {
            ended = true;
            if (document.pointerLockElement) document.exitPointerLock();
            cb.current.onOver(g.score);
          }
        };
        raf = requestAnimationFrame(frame);
      })
      .catch(fail);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [meta.id, seed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fit the canvas to the space available, keeping its shape.
  useEffect(() => {
    const el = box.current!;
    const fit = () => {
      const s = Math.max(0.1, Math.min(el.clientWidth / size.w, el.clientHeight / size.h));
      setScale(s);
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      canvas.current!.width = Math.round(size.w * s * dpr);
      canvas.current!.height = Math.round(size.h * s * dpr);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size]);

  // Keyboard (desktop), with this game's own keys.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const k = keys[e.code];
      if (!k || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      e.preventDefault();
      if (!input.current.held.has(k)) input.current.pressed.add(k);
      input.current.held.add(k);
    };
    const up = (e: KeyboardEvent) => {
      const k = keys[e.code];
      if (k) input.current.held.delete(k);
    };
    const blur = () => input.current.held.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [keys]);

  // Mouse-look (Bunker on desktop): the pointer is locked to the game while you play.
  useEffect(() => {
    if (!look) return;
    const move = (e: MouseEvent) => {
      if (document.pointerLockElement === canvas.current) input.current.look += e.movementX;
    };
    const down = (e: MouseEvent) => {
      if (document.pointerLockElement === canvas.current && e.button === 0) input.current.pressed.add('a');
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mousedown', down);
    return () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mousedown', down);
      if (document.pointerLockElement) document.exitPointerLock();
    };
  }, [look]);

  /** Screen point → game point, allowing for a game turned on its side. */
  const toGame = (cx: number, cy: number) => {
    const r = canvas.current!.getBoundingClientRect();
    if (rotated) return { x: ((cy - r.top) / r.height) * size.w, y: ((r.right - cx) / r.width) * size.h };
    return { x: ((cx - r.left) / r.width) * size.w, y: ((cy - r.top) / r.height) * size.h };
  };
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const press = (k: Key, on: boolean) => {
    const i = input.current;
    if (on) {
      if (!i.held.has(k)) i.pressed.add(k);
      i.held.add(k);
      navigator.vibrate?.(8);
    } else i.held.delete(k);
  };

  const ctl = meta.controls;
  const showPad = buttons && ctl && (ctl.left.length > 0 || ctl.right.length > 0);
  const side = (items: Ctl[], align: 'start' | 'end') => {
    const el = (c: Ctl, i: number) => <Control key={i} c={c} press={press} input={input} rotated={rotated} />;
    if (layout === 'landscape')
      return <div className="flex flex-col items-center justify-center gap-3">{items.map(el)}</div>;
    // Portrait: the main control sits at the outer edge; small buttons stack in a column beside it, so the pad fits narrow phones.
    const small = items.filter((c) => c.kind === 'button' && c.size !== 'big');
    const main = items.filter((c) => !small.includes(c));
    const column = small.length > 0 && <div className="flex flex-col items-center gap-2">{small.map((c) => el(c, items.indexOf(c)))}</div>;
    return (
      <div className={`flex items-center gap-2.5 ${align === 'end' ? 'flex-row-reverse' : ''}`}>
        {main.map((c) => el(c, items.indexOf(c)))}
        {column}
      </div>
    );
  };

  const canvasEl = (
    <div ref={box} className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center">
      {status === 'loading' && <Loading />}
      {typeof status === 'object' && <GameError detail={status.error} />}
      <canvas
        ref={canvas}
        className={layout === 'landscape' || meta.flex ? '' : 'rounded-[10px]'}
        style={{ width: size.w * scale, height: size.h * scale, touchAction: 'none', imageRendering: meta.flex ? 'auto' : 'pixelated' }}
        onContextMenu={(e) => {
          e.preventDefault();
          input.current.pressed.add('b');
        }}
        onPointerDown={(e) => {
          if (look && document.pointerLockElement !== canvas.current) {
            void (canvas.current!.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => undefined);
            return;
          }
          if (e.button === 2) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = toGame(e.clientX, e.clientY);
          Object.assign(input.current.pointer, p, { down: true, tapped: true, startX: p.x, startY: p.y, startT: performance.now() });
          swipe.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => Object.assign(input.current.pointer, toGame(e.clientX, e.clientY))}
        onPointerUp={(e) => {
          const i = input.current;
          if (!i.pointer.down) return;
          Object.assign(i.pointer, toGame(e.clientX, e.clientY), { down: false, released: true });
          const st = swipe.current;
          swipe.current = null;
          if (!st || !ctl || ctl.tap === 'pointer') return;
          let dx = e.clientX - st.x;
          let dy = e.clientY - st.y;
          if (rotated) [dx, dy] = [dy, -dx];
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) {
            if (ctl.tap) i.pressed.add(ctl.tap);
            return;
          }
          if (ctl.swipe) i.pressed.add(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up');
        }}
        onPointerCancel={() => {
          input.current.pointer.down = false;
          swipe.current = null;
        }}
      />
      {look && status === 'ready' && <LookHint canvas={canvas} />}
    </div>
  );

  return (
    <div className="absolute inset-0 flex flex-col" style={{ background: bg }}>
      {showPad && layout === 'landscape' ? (
        <div className="flex min-h-0 flex-1 items-stretch">
          <div className="flex w-[150px] shrink-0 items-center justify-center px-2">{side(ctl!.left, 'start')}</div>
          {canvasEl}
          <div className="flex w-[150px] shrink-0 items-center justify-center px-2">{side(ctl!.right, 'end')}</div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 p-1.5">{canvasEl}</div>
      )}
      {showPad && layout === 'portrait' && (
        <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-4 pt-2" style={{ minHeight: 150 }}>
          {side(ctl!.left, 'start')}
          {side(ctl!.right, 'end')}
        </div>
      )}
      {!touch && (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 px-3 pb-2 pt-1 text-[11.5px]">
          <span className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-full bg-black/55 px-3 py-1 text-white/85">
            {(Object.entries(meta.keys ?? {}) as [Key, string][]).map(([k, label]) => {
              const codes = Object.entries(keys)
                .filter(([, v]) => v === k)
                .map(([c]) => keyLabel(c))
                .slice(0, 2);
              return codes.length ? (
                <span key={k}>
                  <b className="font-semibold text-white">{codes.join(' / ')}</b> {label}
                </span>
              ) : null;
            })}
            {meta.mouse && <span>🖱 {meta.mouse}</span>}
            {ctl && (ctl.left.length > 0 || ctl.right.length > 0) && (
              <button
                className="font-semibold text-white underline-offset-2 hover:underline"
                onClick={() => {
                  setButtons((b) => !b);
                  localStorage.setItem('games.buttons', buttons ? '0' : '1');
                }}
              >
                {buttons ? 'Hide buttons' : 'Show buttons'}
              </button>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

function LookHint({ canvas }: { canvas: React.RefObject<HTMLCanvasElement | null> }) {
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    const on = () => setLocked(document.pointerLockElement === canvas.current);
    document.addEventListener('pointerlockchange', on);
    return () => document.removeEventListener('pointerlockchange', on);
  }, [canvas]);
  if (locked) return null;
  return <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/65 px-3 py-1 text-[12px] font-medium text-white">Click the game to aim with the mouse · Esc frees it</div>;
}

function Control({ c, press, input, rotated }: { c: Ctl; press: (k: Key, on: boolean) => void; input: React.RefObject<Input>; rotated: boolean }) {
  const base = 'grid select-none place-items-center rounded-full bg-black/[0.07] text-ink-700 shadow-[inset_0_-2px_0_rgba(0,0,0,0.08)] transition active:scale-90 active:bg-accent/35 dark:bg-white/[0.1] dark:text-ink-100';
  const btn = (k: Key, label: ReactNode, cls: string) => (
    <button
      key={k}
      className={`${base} ${cls}`}
      style={{ touchAction: 'none' }}
      onPointerDown={(e) => (e.preventDefault(), e.currentTarget.setPointerCapture(e.pointerId), press(k, true))}
      onPointerUp={() => press(k, false)}
      onPointerCancel={() => press(k, false)}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={typeof label === 'string' ? label : k}
    >
      {label}
    </button>
  );
  if (c.kind === 'dpad')
    return (
      <div className="grid grid-cols-3 grid-rows-3 gap-1.5" style={{ width: 150, height: 150 }}>
        <span />
        {btn('up', '▲', 'h-full w-full text-[15px]')}
        <span />
        {btn('left', '◀', 'h-full w-full text-[15px]')}
        <span />
        {btn('right', '▶', 'h-full w-full text-[15px]')}
        <span />
        {btn('down', '▼', 'h-full w-full text-[15px]')}
        <span />
      </div>
    );
  if (c.kind === 'lr')
    return (
      <div className="flex gap-2">
        {btn('left', '◀', 'h-[62px] w-[62px] text-[18px]')}
        {btn('right', '▶', 'h-[62px] w-[62px] text-[18px]')}
      </div>
    );
  if (c.kind === 'stick') return <Stick input={input} rotated={rotated} />;
  const big = c.size === 'big';
  return btn(c.key, c.label, `${big ? 'h-[78px] w-[78px] bg-accent/25 text-[14px] text-[color-mix(in_oklab,var(--accent)_60%,black)] dark:text-accent' : 'h-[54px] w-[54px] text-[11px]'} font-bold tracking-wide`);
}

/** Analog thumb-stick: sets the arrow keys (and the analog value) from how far you push. */
function Stick({ input, rotated }: { input: React.RefObject<Input>; rotated: boolean }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const R = 52;
  const set = (x: number, y: number) => {
    const i = input.current!;
    i.stick = { x, y };
    const dirs: [Key, boolean][] = [
      ['left', x < -0.35],
      ['right', x > 0.35],
      ['up', y < -0.35],
      ['down', y > 0.35],
    ];
    for (const [k, on] of dirs) {
      if (on && !i.held.has(k)) (i.held.add(k), i.pressed.add(k));
      if (!on) i.held.delete(k);
    }
  };
  const move = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    if (rotated) [dx, dy] = [dy, -dx]; // into the game's own (turned) directions
    const d = Math.hypot(dx, dy);
    if (d > R) ((dx *= R / d), (dy *= R / d));
    setKnob({ x: dx, y: dy });
    set(dx / R, dy / R);
  };
  const end = () => {
    setKnob({ x: 0, y: 0 });
    set(0, 0);
  };
  return (
    <div
      ref={ref}
      className="relative grid h-[132px] w-[132px] touch-none select-none place-items-center rounded-full bg-black/[0.06] shadow-[inset_0_2px_10px_rgba(0,0,0,0.12)] dark:bg-white/[0.07]"
      onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), move(e))}
      onPointerMove={(e) => e.buttons && move(e)}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div className="h-[58px] w-[58px] rounded-full bg-white shadow-[0_6px_16px_-6px_rgba(0,0,0,0.5)] dark:bg-ink-700" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
    </div>
  );
}
