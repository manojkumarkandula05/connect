import { useMemo, useState } from 'react';
import { useApp } from '../lib/engine';
import { botNames } from '../lib/gameplay';
import { GameArt } from './GameArt';
import { SEAT_COLORS } from './net';
import { sfx } from './audio';
import type { GameMeta, SetupOpt } from './meta';

/**
 * The screen before every game: how many players, who they are (you, computer players, or friends
 * sharing this device), their names, and the game's own options such as the board size.
 */
export interface SeatCfg {
  name: string;
  kind: 'me' | 'bot' | 'local';
}
export interface SetupCfg {
  seats: SeatCfg[];
  opts: Record<string, number>;
  /** Races: how many play (you + computer racers). */
  racers: number;
}

const storeKey = (id: string) => `games.setup.${id}`;
export const defaultOpts = (meta: GameMeta) => Object.fromEntries((meta.setup ?? []).map((o) => [o.key, o.def]));

export function playerRange(meta: GameMeta): [number, number] {
  if (meta.mode === 'race') return [1, meta.typical ? 6 : 1];
  return [meta.bots ? 1 : Math.max(2, meta.players[0]), meta.players[1]];
}

function load(meta: GameMeta, myName: string): SetupCfg {
  const [lo, hi] = playerRange(meta);
  const bots = botNames(meta.id.length * 7919 + 17, 8);
  const fresh = (n: number): SeatCfg[] => Array.from({ length: n }, (_, i) => (i === 0 ? { name: myName, kind: 'me' } : { name: bots[i - 1]!, kind: 'bot' }));
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey(meta.id)) ?? 'null') as SetupCfg | null;
    if (saved && Array.isArray(saved.seats) && saved.seats.length >= lo && saved.seats.length <= hi) {
      const seats = saved.seats.map((s, i) => ({ name: String(s.name || '').slice(0, 16) || (i ? bots[i - 1]! : myName), kind: i === 0 ? 'me' : s.kind === 'local' && meta.hotseat ? 'local' : 'bot' })) as SeatCfg[];
      return { seats, opts: { ...defaultOpts(meta), ...saved.opts }, racers: Math.min(hi, Math.max(lo, saved.racers ?? 1)) };
    }
  } catch {
    /* fall back to defaults */
  }
  const n = meta.mode === 'race' ? 1 : Math.min(hi, Math.max(lo, meta.solo));
  return { seats: fresh(n), opts: defaultOpts(meta), racers: 1 };
}

export function Setup({ meta, onStart, onCancel }: { meta: GameMeta; onStart: (cfg: SetupCfg) => void; onCancel: () => void }) {
  const me = useApp((x) => x.me);
  const myName = (me?.displayName || 'You').split(' ')[0]!.slice(0, 16);
  const [cfg, setCfg] = useState<SetupCfg>(() => load(meta, myName));
  const [lo, hi] = playerRange(meta);
  const pool = useMemo(() => botNames(meta.id.length * 7919 + 17, 8), [meta.id]);
  const count = meta.mode === 'race' ? cfg.racers : cfg.seats.length;

  const setCount = (n: number) => {
    sfx('tap', 0.5);
    if (meta.mode === 'race') return setCfg((c) => ({ ...c, racers: n }));
    setCfg((c) => {
      const seats = c.seats.slice(0, n);
      const used = new Set(seats.map((s) => s.name));
      while (seats.length < n) {
        const name = pool.find((p) => !used.has(p)) ?? `Player ${seats.length + 1}`;
        used.add(name);
        seats.push({ name, kind: 'bot' });
      }
      const opts = { ...c.opts };
      for (const o of meta.setup ?? []) if (o.auto?.[n] !== undefined) opts[o.key] = o.auto[n]!;
      return { ...c, seats, opts };
    });
  };
  const patchSeat = (i: number, p: Partial<SeatCfg>) => setCfg((c) => ({ ...c, seats: c.seats.map((s, k) => (k === i ? { ...s, ...p } : s)) }));
  const start = () => {
    const clean: SetupCfg = { ...cfg, seats: cfg.seats.map((s, i) => ({ ...s, name: s.name.trim().slice(0, 16) || (i ? pool[i - 1]! : myName) })) };
    localStorage.setItem(storeKey(meta.id), JSON.stringify(clean));
    localStorage.setItem('games.name', clean.seats[0]!.name);
    sfx('power', 0.6);
    onStart(clean);
  };
  const locals = cfg.seats.filter((s) => s.kind === 'local').length;

  return (
    <div className="absolute inset-0 z-30 overflow-y-auto bg-gradient-to-b from-[color-mix(in_oklab,var(--accent)_10%,transparent)] to-transparent">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col px-5 pb-6 pt-4">
        <div className="flex items-center gap-3">
          <span className="grid h-16 w-16 shrink-0 animate-pop place-items-center rounded-[20px] bg-accent/15 text-[color-mix(in_oklab,var(--accent)_75%,black)] shadow-[0_10px_30px_-12px_var(--accent)] dark:text-accent">
            <GameArt id={meta.id} size={42} />
          </span>
          <div className="min-w-0">
            <div className="text-[22px] font-bold tracking-tight">{meta.name}</div>
            <div className="truncate text-[13px] muted">{meta.tagline}</div>
          </div>
        </div>

        {hi > lo && (
          <section className="mt-6">
            <div className="mb-2 flex items-baseline justify-between">
              <h3 className="text-[13px] font-semibold uppercase tracking-wider muted">Players</h3>
              <span className="text-[12px] muted">{meta.mode === 'race' ? (count === 1 ? 'Just you' : `You + ${count - 1} computer racer${count > 2 ? 's' : ''}`) : `${lo}–${hi} for this game`}</span>
            </div>
            <div className="flex gap-2">
              {Array.from({ length: hi - lo + 1 }, (_, k) => lo + k).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCount(n)}
                  className={`h-11 min-w-0 flex-1 rounded-2xl text-[16px] font-bold tabular-nums transition-all duration-200 active:scale-95 ${n === count ? 'scale-[1.04] bg-accent text-ink-950 shadow-[0_8px_20px_-8px_var(--accent)]' : 'bg-black/[0.05] dark:bg-white/[0.07]'}`}
                >
                  {n}
                </button>
              ))}
            </div>
          </section>
        )}

        {meta.mode === 'turn' && (
          <section className="mt-6">
            <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-wider muted">Who’s playing</h3>
            <div className="space-y-2">
              {cfg.seats.map((s, i) => (
                <div key={i} className="flex animate-pop items-center gap-2.5 rounded-2xl bg-black/[0.04] p-2 pl-2.5 dark:bg-white/[0.06]" style={{ animationDelay: `${i * 30}ms` }}>
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[13px] font-bold text-white" style={{ background: SEAT_COLORS[i % SEAT_COLORS.length] }}>
                    {i + 1}
                  </span>
                  <input
                    aria-label={`Player ${i + 1} name`}
                    value={s.name}
                    maxLength={16}
                    onChange={(e) => patchSeat(i, { name: e.target.value })}
                    className="min-w-0 flex-1 rounded-xl bg-transparent px-2 py-1.5 text-[15px] font-semibold outline-none focus:bg-white/70 dark:focus:bg-black/30"
                  />
                  {i === 0 ? (
                    <span className="shrink-0 rounded-full bg-accent/20 px-3 py-1 text-[12px] font-semibold">You</span>
                  ) : meta.hotseat ? (
                    <div className="flex shrink-0 rounded-full bg-black/[0.06] p-0.5 text-[12px] font-semibold dark:bg-white/[0.08]">
                      {(['bot', 'local'] as const).map((k) => (
                        <button key={k} type="button" onClick={() => patchSeat(i, { kind: k })} className={`rounded-full px-2.5 py-1 transition ${s.kind === k ? 'bg-white text-ink-950 shadow-sm dark:bg-white/90' : 'muted'}`}>
                          {k === 'bot' ? '🤖 Computer' : '🙋 Friend'}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <span className="shrink-0 rounded-full bg-black/[0.06] px-3 py-1 text-[12px] font-semibold muted dark:bg-white/[0.08]">🤖 Computer</span>
                  )}
                </div>
              ))}
            </div>
            {meta.hotseat && <p className="mt-2 px-1 text-[12px] muted">{locals ? 'Friends play on this device: pass it round when it’s their turn.' : 'Make a seat “Friend” to pass and play on this device.'}</p>}
          </section>
        )}

        {(meta.setup ?? []).map((o: SetupOpt) => (
          <section key={o.key} className="mt-6">
            <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-wider muted">{o.label}</h3>
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${o.choices.length}, minmax(0, 1fr))` }}>
              {o.choices.map((c) => {
                const on = (cfg.opts[o.key] ?? o.def) === c.v;
                return (
                  <button
                    key={c.v}
                    type="button"
                    onClick={() => (sfx('tap', 0.5), setCfg((x) => ({ ...x, opts: { ...x.opts, [o.key]: c.v } })))}
                    className={`rounded-2xl px-2 py-2.5 text-center transition-all duration-200 active:scale-95 ${on ? 'bg-accent text-ink-950 shadow-[0_8px_20px_-8px_var(--accent)]' : 'bg-black/[0.05] dark:bg-white/[0.07]'}`}
                  >
                    <div className="text-[15px] font-bold">{c.label}</div>
                    {c.hint && <div className={`text-[11px] ${on ? 'opacity-70' : 'muted'}`}>{c.hint}</div>}
                  </button>
                );
              })}
            </div>
          </section>
        ))}

        <p className="mt-6 px-1 text-[12.5px] leading-relaxed muted">{meta.how}</p>
        <div className="mt-auto flex gap-2 pt-6">
          <button type="button" className="rounded-full bg-black/[0.06] px-5 py-3 font-semibold dark:bg-white/10" onClick={onCancel}>
            Back
          </button>
          <button type="button" className="btn-primary flex-1 py-3 text-[16px]" onClick={start}>
            Start game
          </button>
        </div>
      </div>
    </div>
  );
}
