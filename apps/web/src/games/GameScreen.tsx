import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { loadChunk } from '../lib/chunks';
import { createPortal } from 'react-dom';
import { client, useApp } from '../lib/engine';
import { idbKV } from '../lib/idb';
import { games, useGames } from '../lib/gameplay';
import { gameMeta, type GameMeta } from './meta';
import { resolveColor, type CreateGame, type Game, type Input, type Key, type Theme } from './core';
import { IconX } from '../ui/icons';

const LOADERS: Record<string, () => Promise<{ create: CreateGame }>> = {
  hopquest: () => loadChunk(() => import('./hopquest')),
  bunker: () => loadChunk(() => import('./bunker')),
  stackfall: () => loadChunk(() => import('./stackfall')),
  rebound: () => loadChunk(() => import('./rebound')),
  serpent: () => loadChunk(() => import('./serpent')),
  marbles: () => loadChunk(() => import('./marbles')),
  skyline: () => loadChunk(() => import('./skyline')),
  glowmaze: () => loadChunk(() => import('./glowmaze')),
};
const Sudoku = lazy(() => loadChunk(() => import('./Sudoku')));

/** Shown instead of a blank screen if a game can't load or stops with an error. */
function GameError({ detail }: { detail?: string }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-8 text-center">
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

/** Full-screen game, solo or a live race against a friend. */
export function GameScreen() {
  const open = useGames((s) => s.open);
  const [score, setScore] = useState(0);
  const [over, setOver] = useState(false);
  const [best, setBest] = useState(0);
  const [run, setRun] = useState(0);
  const meta = open ? gameMeta(open.id) : undefined;
  const race = open?.race;
  const name = useApp((s) => (race ? (s.conversations.find((c) => c.peer === race.peer)?.name ?? 'Friend') : ''));

  // Tell friends what we're playing (only people who can see us online; can be turned off in Privacy).
  useEffect(() => {
    if (!open) return;
    client.setActivity(open.id);
    return () => client.setActivity(null);
  }, [open?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    setScore(0);
    setOver(false);
    void getBest(open.id).then(setBest);
  }, [open?.id, open?.seed, run]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && games.close();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);

  // Race: send the score as it changes, at most a little more than once a second.
  const lastSent = useRef(0);
  useEffect(() => {
    if (!race || race.phase !== 'playing' || over) return;
    const t = setTimeout(() => {
      if (score !== lastSent.current) {
        lastSent.current = score;
        games.score(score);
      }
    }, 800);
    return () => clearTimeout(t);
  }, [score, race?.phase, over]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open || !meta) return null;
  const running = !over && (!race || race.phase === 'playing' || (race.phase === 'left' && !race.myDone));

  const onOver = (final: number) => {
    setOver(true);
    setScore(final);
    if (final > best) {
      setBest(final);
      void idbKV.set(bestKey(open.id), final);
    }
    if (race) games.finish(final);
  };

  return createPortal(
    <div className="fixed inset-0 z-[65] flex animate-fade flex-col bg-white pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] dark:bg-ink-950" role="dialog" aria-label={meta.name}>
      <div className="flex h-14 shrink-0 items-center gap-2 px-2">
        <button className="icon-btn" onClick={() => games.close()} aria-label="Close game">
          <IconX width={22} height={22} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[16px] font-semibold tracking-tight">{meta.name}</div>
          <div className="text-[12px] muted">{race ? `Race with ${name}` : `Best ${best.toLocaleString()}`}</div>
        </div>
        {race && (
          <div className="flex items-center gap-1.5 rounded-full bg-black/[0.05] px-3 py-1.5 text-[12.5px] font-semibold tabular-nums dark:bg-white/[0.08]">
            <span className="max-w-20 truncate opacity-60">{name}</span>
            <span>{race.theirScore.toLocaleString()}</span>
            {race.theirDone && <span className="opacity-60">✓</span>}
          </div>
        )}
        <div className="min-w-16 rounded-full bg-accent/15 px-3 py-1.5 text-center text-[13px] font-bold tabular-nums text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent">{score.toLocaleString()}</div>
      </div>

      <div className="relative min-h-0 flex-1">
        {meta.id === 'sudoku' ? (
          <GameBoundary key={`${open.seed}-${run}`}>
            <Suspense fallback={<Loading />}>
              <Sudoku seed={open.seed} running={running} onScore={setScore} onOver={onOver} />
            </Suspense>
          </GameBoundary>
        ) : (
          <GameBoundary key={`${open.id}-${open.seed}-${run}`}>
            <CanvasGame meta={meta} seed={open.seed} running={running} onScore={setScore} onOver={onOver} />
          </GameBoundary>
        )}
        {race && <RaceOverlay name={name} over={over} />}
        {!race && over && (
          <Panel>
            <div className="text-[13px] font-semibold uppercase tracking-wider muted">Game over</div>
            <div className="mt-1 text-[40px] font-bold tabular-nums tracking-tight">{score.toLocaleString()}</div>
            <div className="text-[13px] muted">{score >= best && score > 0 ? 'New best!' : `Best ${best.toLocaleString()}`}</div>
            <div className="mt-5 flex gap-2">
              <button className="btn-primary flex-1" onClick={() => (games.playSolo(open.id), setRun((r) => r + 1))}>
                Play again
              </button>
              <button className="flex-1 rounded-full bg-black/[0.06] py-2.5 font-semibold dark:bg-white/10" onClick={() => games.close()}>
                Close
              </button>
            </div>
          </Panel>
        )}
      </div>
    </div>,
    document.body,
  );
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/60 p-6 backdrop-blur-sm dark:bg-black/50">
      <div className="w-full max-w-xs animate-pop rounded-[24px] bg-white p-6 text-center shadow-[0_24px_60px_-20px_rgba(0,0,0,0.45)] dark:bg-ink-900">{children}</div>
    </div>
  );
}

function RaceOverlay({ name, over }: { name: string; over: boolean }) {
  const open = useGames((s) => s.open)!;
  const race = open.race!;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (race.phase !== 'countdown') return;
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [race.phase]);
  useEffect(() => {
    if (race.phase === 'countdown' && race.startsAt && now >= race.startsAt) games.started();
  }, [now, race.phase, race.startsAt]);

  const soloInstead = () => {
    games.close();
    games.playSolo(open.id, open.seed);
  };
  if (race.phase === 'waiting')
    return (
      <Panel>
        <div className="mx-auto mb-3 h-10 w-10 animate-spin rounded-full border-[3px] border-accent/25 border-t-accent" />
        <div className="text-[17px] font-semibold">{race.host ? `Waiting for ${name}…` : `Starting with ${name}…`}</div>
        <div className="mt-1 text-[13px] muted">{race.host ? 'Your challenge is in your chat with them.' : 'The game starts when they are ready.'}</div>
        <button className="mt-5 w-full rounded-full bg-black/[0.06] py-2.5 font-semibold dark:bg-white/10" onClick={soloInstead}>
          Play solo instead
        </button>
      </Panel>
    );
  if (race.phase === 'countdown') {
    const n = Math.max(1, Math.ceil(((race.startsAt ?? now) - now) / 1000));
    return (
      <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
        <div key={n} className="animate-pop text-[96px] font-black tabular-nums text-accent drop-shadow-[0_6px_20px_rgba(0,0,0,0.35)]">
          {n}
        </div>
      </div>
    );
  }
  if (race.phase === 'declined')
    return (
      <Panel>
        <div className="text-[17px] font-semibold">{name} can’t play right now</div>
        <button className="btn-primary mt-5 w-full" onClick={soloInstead}>
          Play solo
        </button>
      </Panel>
    );
  if (over && race.phase !== 'done' && !race.theirDone)
    return (
      <Panel>
        <div className="text-[13px] font-semibold uppercase tracking-wider muted">Your score</div>
        <div className="mt-1 text-[36px] font-bold tabular-nums">{race.myScore.toLocaleString()}</div>
        <div className="mt-2 text-[14px] muted">
          {name} is still playing · <span className="font-semibold tabular-nums">{race.theirScore.toLocaleString()}</span>
        </div>
      </Panel>
    );
  if (race.phase === 'done' || (over && race.theirDone)) {
    const left = race.phase === 'left' || (race.theirDone && race.theirScore === 0 && race.myScore > 0 && race.phase !== 'done');
    const won = race.myScore > race.theirScore || left;
    const tie = !left && race.myScore === race.theirScore;
    return (
      <Panel>
        <div className="text-[34px]">{tie ? '🤝' : won ? '🏆' : '🎯'}</div>
        <div className="mt-1 text-[20px] font-bold">{tie ? 'It’s a tie' : won ? 'You win!' : `${name} wins`}</div>
        <div className="mt-3 grid grid-cols-2 gap-2 text-[13px]">
          <div className="rounded-2xl bg-black/[0.04] p-3 dark:bg-white/[0.06]">
            <div className="muted">You</div>
            <div className="text-[20px] font-bold tabular-nums">{race.myScore.toLocaleString()}</div>
          </div>
          <div className="rounded-2xl bg-black/[0.04] p-3 dark:bg-white/[0.06]">
            <div className="truncate muted">{name}</div>
            <div className="text-[20px] font-bold tabular-nums">{left && race.theirScore === 0 ? '—' : race.theirScore.toLocaleString()}</div>
          </div>
        </div>
        <button className="btn-primary mt-5 w-full" onClick={() => games.close()}>
          Done
        </button>
      </Panel>
    );
  }
  if (race.phase === 'left' && !over)
    return (
      <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center">
        <div className="animate-pop rounded-full bg-black/70 px-4 py-1.5 text-[13px] font-medium text-white">{name} left the game · keep going</div>
      </div>
    );
  return null;
}

const KEYMAP: Record<string, Key> = {
  ArrowLeft: 'left', a: 'left', A: 'left',
  ArrowRight: 'right', d: 'right', D: 'right',
  ArrowUp: 'up', w: 'up', W: 'up',
  ArrowDown: 'down', s: 'down', S: 'down',
  ' ': 'a', Enter: 'a', z: 'a', Z: 'a', j: 'a', J: 'a',
  x: 'b', X: 'b', Shift: 'b', k: 'b', K: 'b',
};

function CanvasGame({ meta, seed, running, onScore, onOver }: { meta: GameMeta; seed: number; running: boolean; onScore: (n: number) => void; onOver: (n: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const game = useRef<Game | null>(null);
  const input = useRef<Input>({ held: new Set(), pressed: new Set(), pointer: { x: 0, y: 0, down: false, tapped: false } });
  const runningRef = useRef(running);
  runningRef.current = running;
  const [scale, setScale] = useState(1);
  // On-screen controls for everyone (mouse or touch). They hide once you use the keyboard, and come back if you click them.
  const [keyboard, setKeyboard] = useState(() => localStorage.getItem('games.keyboard') === '1');
  const useKeyboard = (on: boolean) => {
    if (on === keyboard) return;
    setKeyboard(on);
    localStorage.setItem('games.keyboard', on ? '1' : '0');
  };
  const cb = useRef({ onScore, onOver });
  cb.current = { onScore, onOver };
  const [status, setStatus] = useState<'loading' | 'ready' | { error: string }>('loading');

  // Load the game and run its loop.
  useEffect(() => {
    let raf = 0;
    let alive = true;
    setStatus('loading');
    const fail = (e: unknown) => alive && setStatus({ error: e instanceof Error ? e.message : String(e) });
    void LOADERS[meta.id]!().then(({ create }) => {
      if (!alive || !canvas.current) return;
      const theme: Theme = { accent: resolveColor('var(--accent)'), dark: document.documentElement.classList.contains('dark') };
      const g = create(seed, theme);
      setStatus('ready');
      game.current = g;
      let last = performance.now();
      let lastScore = -1;
      let ended = false;
      const ctx = canvas.current!.getContext('2d')!;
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
        const c = canvas.current!;
        const dpr = Math.min(3, window.devicePixelRatio || 1);
        const k = (c.width / g.width) || dpr;
        ctx.setTransform(k, 0, 0, k, 0, 0);
        ctx.imageSmoothingEnabled = false;
        g.draw(ctx, t / 1000);
        if (g.score !== lastScore) cb.current.onScore((lastScore = g.score));
        if (g.over && !ended) {
          ended = true;
          cb.current.onOver(g.score);
        }
      };
      raf = requestAnimationFrame(frame);
    }).catch(fail);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [meta.id, seed]);

  // Fit the canvas to the space available, keeping its shape.
  useEffect(() => {
    const el = box.current!;
    const fit = () => {
      const s = Math.max(0.1, Math.min((el.clientWidth - 16) / meta.width, (el.clientHeight - 16) / meta.height)); // minus the p-2 padding
      setScale(s);
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      canvas.current!.width = Math.round(meta.width * s * dpr);
      canvas.current!.height = Math.round(meta.height * s * dpr);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [meta]);

  // Keyboard.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const k = KEYMAP[e.key];
      if (!k || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      e.preventDefault();
      useKeyboard(true);
      if (!input.current.held.has(k)) input.current.pressed.add(k);
      input.current.held.add(k);
    };
    const up = (e: KeyboardEvent) => {
      const k = KEYMAP[e.key];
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
  }, [keyboard]); // eslint-disable-line react-hooks/exhaustive-deps

  const toGame = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * meta.width, y: ((e.clientY - r.top) / r.height) * meta.height };
  };
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const press = (k: Key, on: boolean) => {
    if (on) {
      if (!input.current.held.has(k)) input.current.pressed.add(k);
      input.current.held.add(k);
      navigator.vibrate?.(6);
    } else input.current.held.delete(k);
  };
  const btn = (k: Key, label: ReactNode, cls: string) => (
    <button
      className={`grid select-none place-items-center rounded-full bg-black/[0.06] text-ink-700 transition active:scale-90 active:bg-accent/30 dark:bg-white/[0.08] dark:text-ink-100 ${cls}`}
      style={{ touchAction: 'none' }}
      onPointerDown={(e) => (e.preventDefault(), e.currentTarget.setPointerCapture(e.pointerId), press(k, true))}
      onPointerUp={() => press(k, false)}
      onPointerCancel={() => press(k, false)}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={k}
    >
      {label}
    </button>
  );

  return (
    <div className="flex h-full flex-col">
      <div ref={box} className="relative flex min-h-0 flex-1 items-center justify-center p-2">
        {status === 'loading' && <Loading />}
        {typeof status === 'object' && <GameError detail={status.error} />}
        <canvas
          ref={canvas}
          className="rounded-[14px] shadow-[0_10px_40px_-18px_rgba(0,0,0,0.5)]"
          style={{ width: meta.width * scale, height: meta.height * scale, touchAction: 'none', imageRendering: 'pixelated' }}
          onPointerDown={(e) => {
            const p = toGame(e);
            Object.assign(input.current.pointer, p, { down: true, tapped: true });
            swipe.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => Object.assign(input.current.pointer, toGame(e))}
          onPointerUp={(e) => {
            input.current.pointer.down = false;
            const s = swipe.current;
            swipe.current = null;
            if (!s || meta.controls !== 'dpad') return;
            const dx = e.clientX - s.x;
            const dy = e.clientY - s.y;
            if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return input.current.pressed.add(meta.tap ?? 'a');
            input.current.pressed.add(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up');
          }}
        />
      </div>
      {meta.controls === 'dpad' && keyboard && (
        <button className="mx-auto mb-3 shrink-0 rounded-full px-3 py-1 text-[12px] muted hover:bg-black/[0.05] dark:hover:bg-white/[0.06]" onClick={() => useKeyboard(false)}>
          Arrow keys to move · Space = A · X = B · show buttons
        </button>
      )}
      {meta.controls === 'dpad' && !keyboard && (
        <div className="flex shrink-0 items-center justify-between px-6 pb-4 pt-1">
          <div className="grid grid-cols-3 grid-rows-3 gap-1.5" style={{ width: 156, height: 156 }}>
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
          <div className="flex items-end gap-3">
            {btn('b', 'B', 'h-14 w-14 text-[16px] font-bold')}
            {btn('a', 'A', 'mb-8 h-[72px] w-[72px] bg-accent/20 text-[20px] font-bold text-[color-mix(in_oklab,var(--accent)_65%,black)] dark:text-accent')}
          </div>
        </div>
      )}
    </div>
  );
}
