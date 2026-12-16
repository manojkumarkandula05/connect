import { rng } from './core';

/** Ludo rules and board geometry for 2–8 players (pure, shared by every device). */
export type Move = 'r' | number;

/** The board for n players: its arms, which arm each seat starts on, and the track sizes. */
export function boardFor(n: number) {
  const A = n <= 4 ? 4 : n <= 6 ? 6 : 8;
  const arms = A === 4 ? (n === 2 ? [0, 2] : n === 3 ? [0, 1, 2] : [0, 1, 2, 3]) : Array.from({ length: n }, (_, i) => i);
  // Arm length: six cells on the classic board, five on the bigger ones so a lap stays a sensible length.
  const ARM = A === 4 ? 6 : 5;
  const K = 2 * ARM + 1; // track cells per arm
  const L = K * A;
  const LAST = L - 2;
  const HOME = LAST + ARM;
  const START = ARM + 2; // index within an arm of the start cell
  const abs = (arm: number, p: number) => (K * arm + START + p) % L;
  const SAFE = new Set<number>();
  for (let a = 0; a < A; a++) (SAFE.add((K * a + START) % L), SAFE.add((K * a + START + K - 5) % L));
  return { A, ARM, K, START, arms, L, LAST, HOME, abs, SAFE };
}
export type Board = ReturnType<typeof boardFor>;

export interface State {
  tokens: number[][];
  turn: number;
  roll: number | null;
  shown: number;
  sixes: number;
  k: number;
  legal: number[];
  event: string;
  done: boolean;
  winners: number[];
  moves: number;
  lastMove: [number, number] | null;
}

export function replay(seed: number, logs: Move[][], left: boolean[], T: number): State {
  const n = logs.length;
  const B = boardFor(n);
  const { arms, abs, SAFE, LAST, HOME } = B;
  const tokens = logs.map(() => Array.from({ length: T }, () => -1));
  const pos = logs.map(() => 0);
  const R = (k: number) => rng((seed ^ Math.imul(k + 1, 0x2545f491)) >>> 0).int(1, 6);
  const next = (t: number) => {
    for (let s = 1; s <= n; s++) if (!left[(t + s) % n]) return (t + s) % n;
    return t;
  };
  let turn = left[0] ? next(0) : 0;
  let roll: number | null = null;
  let shown = 0;
  let sixes = 0;
  let k = 0;
  let event = '';
  let moves = 0;
  const legalFor = (t: number, r: number) =>
    tokens[t]!.map((_, i) => i).filter((i) => {
      const p = tokens[t]![i]!;
      if (p < 0) return r === 6;
      return p < HOME && p + r <= HOME;
    });
  let lastMove: [number, number] | null = null;
  const apply = (t: number, i: number, r: number) => {
    lastMove = [t, i];
    const from = tokens[t]![i]!;
    const to = from < 0 ? 0 : from + r;
    tokens[t]![i] = to;
    let extra = r === 6 || to === HOME;
    event = to === HOME ? `${t}:home` : from < 0 ? `${t}:out` : `${t}:move`;
    if (to <= LAST) {
      const a = abs(arms[t]!, to);
      if (!SAFE.has(a))
        for (let o = 0; o < n; o++) {
          if (o === t) continue;
          for (let j = 0; j < T; j++) {
            const q = tokens[o]![j]!;
            if (q >= 0 && q <= LAST && abs(arms[o]!, q) === a) {
              tokens[o]![j] = -1;
              extra = true;
              event = `${t}:capture`;
            }
          }
        }
    }
    roll = null;
    if (!extra || left[t]) ((turn = next(t)), (sixes = 0));
  };
  let winners: number[] = [];
  for (let g = 0; g < 20000; g++) {
    if (winners.length) break;
    const t = turn;
    const m = logs[t]?.[pos[t]!];
    if (m === undefined) break;
    if (roll === null) {
      if (m !== 'r') break;
      pos[t]!++;
      moves++;
      roll = R(k++);
      shown = roll;
      sixes = roll === 6 ? sixes + 1 : 0;
      event = `${t}:roll`;
      if (sixes === 3) {
        roll = null;
        sixes = 0;
        turn = next(t);
        event = `${t}:three`;
        continue;
      }
      const legal = legalFor(t, roll);
      if (!legal.length) {
        roll = null;
        sixes = 0;
        turn = next(t);
        event = `${t}:stuck`;
      } else if (legal.every((i) => tokens[t]![i] === tokens[t]![legal[0]!])) apply(t, legal[0]!, roll);
    } else {
      if (typeof m !== 'number' || !legalFor(t, roll).includes(m)) break;
      pos[t]!++;
      moves++;
      apply(t, m, roll);
    }
    winners = tokens.map((tk, i) => (tk.every((p) => p === HOME) ? i : -1)).filter((i) => i >= 0);
  }
  const active = logs.map((_, i) => i).filter((i) => !left[i]);
  if (!winners.length && active.length === 1 && n > 1) winners = active;
  return { tokens, turn, roll, shown, sixes, k, legal: roll === null ? [] : legalFor(turn, roll), event, done: winners.length > 0, winners, moves, lastMove };
}

export function aiChoose(st: State, seat: number, B: Board): Move {
  if (st.roll === null) return 'r';
  const { arms, abs, SAFE, LAST, HOME, L } = B;
  const r = st.roll;
  let best = st.legal[0]!;
  let top = -Infinity;
  for (const i of st.legal) {
    const p = st.tokens[seat]![i]!;
    const to = p < 0 ? 0 : p + r;
    let v = Math.random() * 2;
    if (to === HOME) v += 60;
    if (p < 0) v += 40;
    if (to <= LAST) {
      const a = abs(arms[seat]!, to);
      if (SAFE.has(a)) v += 15;
      for (let o = 0; o < st.tokens.length; o++)
        if (o !== seat)
          for (const q of st.tokens[o]!) {
            if (q >= 0 && q <= LAST && abs(arms[o]!, q) === a && !SAFE.has(a)) v += 80;
            // danger: an opponent 1–6 behind the new square
            if (q >= 0 && q <= LAST && !SAFE.has(a)) {
              const d = (a - abs(arms[o]!, q) + L) % L;
              if (d >= 1 && d <= 6) v -= 12;
            }
          }
    }
    if (to > LAST) v += 20;
    v += p * 0.3;
    if (v > top) ((top = v), (best = i));
  }
  return best;
}

/** Board geometry in cell units around the centre, turned so `myArm` points down the screen. */
export function geometry(B: Board, myArm: number) {
  const { A, ARM, K, LAST, HOME, abs } = B;
  const r0 = 1.5 / Math.tan(Math.PI / A);
  const ang = (arm: number) => Math.PI / 2 + ((arm - myArm) * 2 * Math.PI) / A;
  /** Point on arm `arm`: lateral u (−1..1), along v (0..5 from the centre outwards). */
  const at = (arm: number, u: number, v: number): [number, number] => {
    const f = ang(arm);
    const d = r0 + v + 0.5;
    return [Math.cos(f) * d - Math.sin(f) * u, Math.sin(f) * d + Math.cos(f) * u];
  };
  const trackCell = (t: number): [number, number, number] => {
    const arm = Math.floor(t / K);
    const j = t % K;
    const [u, v] = j < ARM ? [-1, j] : j === ARM ? [0, ARM - 1] : [1, 2 * ARM - j];
    return [arm, u, v];
  };
  const Y = A === 4 ? 3 : A === 6 ? 2.2 : 1.7; // yard half-size
  const yardCenter = (arm: number): [number, number] => {
    const f = ang(arm) + Math.PI / A;
    const rho = (1.5 + Y) / Math.sin(Math.PI / A);
    return [Math.cos(f) * rho, Math.sin(f) * rho];
  };
  const yardSpot = (arm: number, i: number): [number, number] => {
    const [cx, cy] = yardCenter(arm);
    const k = A === 4 ? 1 : Y * 0.42;
    const f = ang(arm);
    const [a, b] = ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const)[i % 4]!;
    // rotate the 2 × 2 grid with the arm
    return [cx + (Math.cos(f) * a - Math.sin(f) * b) * k, cy + (Math.sin(f) * a + Math.cos(f) * b) * k];
  };
  const cellOf = (arm: number, token: number, p: number): [number, number] => {
    if (p < 0) return yardSpot(arm, token);
    if (p <= LAST) {
      const [ta, u, v] = trackCell(abs(arm, p));
      return at(ta, u, v);
    }
    if (p < HOME) return at(arm, 0, ARM - 2 - (p - LAST - 1));
    const f = ang(arm);
    return [Math.cos(f) * r0 * 0.5, Math.sin(f) * r0 * 0.5];
  };
  const extent = A === 4 ? 7.5 : Math.max(r0 + ARM + 0.2, (1.5 + Y) / Math.sin(Math.PI / A) + Y + 0.3);
  return { r0, ang, at, trackCell, Y, yardCenter, yardSpot, cellOf, extent };
}

