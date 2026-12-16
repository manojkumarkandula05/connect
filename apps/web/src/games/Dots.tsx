import { useMemo, useRef, useState } from 'react';
import { opt, type BoardProps } from './net';
import { SEAT_COLORS } from './net';
import { Players, ResultPanel, TurnLine, useBot, useMoveSound, useResult } from './TableKit';
import { useSkin } from './skins';

/**
 * Dots & Boxes on a grid of dots picked before the start (4 × 5 up to 10 × 11). Moves are edge numbers.
 * Draw a line by dragging from one dot to the next (or tap two neighbouring dots, or tap the gap).
 */
/** Everything that depends on the board size (dot columns C × dot rows R). */
function makeGeom(C: number, R: number) {
const HN = R * (C - 1);
const VN = (R - 1) * C;
const E = HN + VN;
const h = (r: number, c: number) => r * (C - 1) + c;
const v = (r: number, c: number) => HN + r * C + c;
const BOXES = Array.from({ length: (R - 1) * (C - 1) }, (_, i) => {
  const r = Math.floor(i / (C - 1));
  const c = i % (C - 1);
  return [h(r, c), h(r + 1, c), v(r, c), v(r, c + 1)];
});
const boxesOf = Array.from({ length: E }, (_, e) => BOXES.map((b, i) => (b.includes(e) ? i : -1)).filter((i) => i >= 0));
/** The edge between two dots (by index), or -1 if they aren't neighbours. */
function edgeBetween(a: number, b: number) {
  const [ra, ca, rb, cb] = [Math.floor(a / C), a % C, Math.floor(b / C), b % C];
  if (ra === rb && Math.abs(ca - cb) === 1) return h(ra, Math.min(ca, cb));
  if (ca === cb && Math.abs(ra - rb) === 1) return v(Math.min(ra, rb), ca);
  return -1;
}

function replay(logs: number[][], left: boolean[]) {
  const n = logs.length;
  const edges: number[] = Array(E).fill(-1);
  const owner: number[] = Array(BOXES.length).fill(-1);
  const pos = logs.map(() => 0);
  let turn = 0;
  let last = -1;
  /** Boxes the current player has taken in a row this turn (for the "go again" toast). */
  let run = 0;
  let runBy = -1;
  let moves = 0;
  const nextSeat = (t: number) => {
    for (let k = 1; k <= n; k++) if (!left[(t + k) % n]) return (t + k) % n;
    return t;
  };
  if (left[0]) turn = nextSeat(0);
  for (let g = 0; g < E + 1; g++) {
    const m = logs[turn]?.[pos[turn]!];
    if (m === undefined || edges[m] !== -1) break;
    pos[turn]!++;
    edges[m] = turn;
    last = m;
    moves++;
    let closed = 0;
    for (const b of boxesOf[m]!) if (owner[b] === -1 && BOXES[b]!.every((e) => edges[e] !== -1)) ((owner[b] = turn), closed++);
    if (closed) {
      run = runBy === turn ? run + closed : closed;
      runBy = turn;
    } else {
      run = 0;
      runBy = -1;
    }
    if (!closed || left[turn]) turn = nextSeat(turn);
  }
  const scores = logs.map((_, i) => owner.filter((o) => o === i).length);
  const active = logs.map((_, i) => i).filter((i) => !left[i]);
  const done = owner.every((o) => o !== -1) || active.length <= 1;
  const top = Math.max(...active.map((i) => scores[i]!));
  const winners = done ? active.filter((i) => scores[i] === top) : [];
  return { edges, owner, turn, last, scores, done, winners, run, runBy, moves };
}

const sidesWith = (edges: number[], b: number, extra = -1) => BOXES[b]!.filter((e) => edges[e] !== -1 || e === extra).length;
/** Boxes this edge would leave with three sides: a gift for the next player. */
const gives = (edges: number[], e: number) => boxesOf[e]!.filter((b) => sidesWith(edges, b, e) === 3);
const closes = (edges: number[], e: number) => boxesOf[e]!.some((b) => sidesWith(edges, b) === 3);

function aiMove(edges: number[]): number {
  const free = edges.map((e, i) => (e === -1 ? i : -1)).filter((i) => i >= 0);
  const take = free.filter((e) => closes(edges, e));
  if (take.length) return take[Math.floor(Math.random() * take.length)]!;
  const safe = free.filter((e) => gives(edges, e).length === 0);
  // Like a person: usually careful, now and then careless.
  if (safe.length && Math.random() > 0.08) return safe[Math.floor(Math.random() * safe.length)]!;
  let best = free[0]!;
  let least = 99;
  for (const e of free) {
    const g = gives(edges, e).length + Math.random() * 0.5;
    if (g < least) ((least = g), (best = e));
  }
  return best;
}

const W = (C - 1) * S + P * 2;
const H = (R - 1) * S + P * 2;
const dotXY = (d: number) => [P + (d % C) * S, P + Math.floor(d / C) * S] as const;
/** The two end points of an edge, in board units. */
const ends = (e: number) => edgeDots(e).map(dotXY) as [readonly [number, number], readonly [number, number]];
function edgeDots(e: number): [number, number] {
  if (e < HN) {
    const r = Math.floor(e / (C - 1));
    const c = e % (C - 1);
    return [r * C + c, r * C + c + 1];
  }
  const k = e - HN;
  const r = Math.floor(k / C);
  const c = k % C;
  return [r * C + c, (r + 1) * C + c];
}

  return { C, R, HN, VN, E, h, v, BOXES, boxesOf, edgeBetween, replay, sidesWith, gives, closes, aiMove, W, H, dotXY, ends, edgeDots };
}

/** Paper looks (notebook uses the app's light/dark colours). */
const PAPERS: Record<string, { bg: string; grid: string; dot: string }> = {
  chalk: { bg: '#1f3a2e', grid: 'rgba(255,255,255,0.06)', dot: '#e8f0e8' },
  blueprint: { bg: '#123a73', grid: 'rgba(207,227,255,0.16)', dot: '#e8f1ff' },
  kraft: { bg: '#c9a678', grid: 'rgba(91,58,30,0.14)', dot: '#4a2e17' },
};

const S = 56; // dot spacing (svg units)
const P = 26;

export default function Dots({ net }: BoardProps) {
  const size = opt(net, 'size', 6);
  const geom = useMemo(() => makeGeom(size, size + 1), [size]);
  const { C, R, E, BOXES, replay, aiMove, W, H, dotXY, ends, edgeBetween, gives, closes } = geom;
  void BOXES;
  const logs = net.logs as number[][];
  const st = useMemo(() => replay(logs, net.seats.map((s) => s.left)), [logs, net.seats]);
  const myTurn = !st.done && st.turn === net.me;
  useBot(net, st.turn, st.done, () => aiMove(st.edges), 650);
  useMoveSound(net, () => (st.run > 0 ? 'capture' : 'draw'));
  const paper = PAPERS[useSkin('dots', 'paper')];
  const text = st.winners.length === 1 ? (st.winners[0] === net.me ? 'You won' : `${net.seats[st.winners[0]!]!.name} won`) : st.winners.length ? 'It’s a tie' : '';
  useResult(net, 'dots', st.done, st.winners, `${text} · ${st.scores.join('–')}`);

  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ from: number; x: number; y: number; moved: boolean } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const pressEdge = useRef<number | null>(null);
  const me = net.me;
  const myColor = SEAT_COLORS[me]!;

  /** Screen → board coordinates (works however the board is scaled or turned). */
  const toBoard = (cx: number, cy: number) => {
    const m = svg.current?.getScreenCTM();
    if (!m) return { x: -999, y: -999 };
    const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  const dotAt = (x: number, y: number, reach = 0.36) => {
    const c = Math.round((x - P) / S);
    const r = Math.round((y - P) / S);
    if (c < 0 || c >= C || r < 0 || r >= R) return -1;
    const [dx, dy] = dotXY(r * C + c);
    return Math.hypot(x - dx, y - dy) < S * reach ? r * C + c : -1;
  };
  const edgeAt = (x: number, y: number) => {
    let best = -1;
    let bd = S * 0.32;
    for (let e = 0; e < E; e++) {
      if (st.edges[e] !== -1) continue;
      const [a, b] = ends(e);
      const d = Math.hypot(x - (a[0] + b[0]) / 2, y - (a[1] + b[1]) / 2);
      if (d < bd) [bd, best] = [d, e];
    }
    return best;
  };
  const play = (e: number) => {
    if (e < 0 || st.edges[e] !== -1 || !myTurn) return;
    navigator.vibrate?.(closes(st.edges, e) ? [12, 40, 18] : 8);
    setSelected(null);
    setHover(null);
    net.play(e);
  };

  // What the finger is about to draw: a snapped edge, or a free rubber band.
  const snapped = drag ? (() => {
    const d = dotAt(drag.x, drag.y, 0.45);
    const e = d >= 0 && d !== drag.from ? edgeBetween(drag.from, d) : -1;
    return e >= 0 && st.edges[e] === -1 ? e : -1;
  })() : -1;
  const preview = snapped >= 0 ? snapped : hover;
  const risky = preview !== null && preview >= 0 && !closes(st.edges, preview) ? gives(st.edges, preview) : [];
  const good = preview !== null && preview >= 0 && closes(st.edges, preview);

  const onDown = (e: React.PointerEvent) => {
    if (!myTurn) return;
    const p = toBoard(e.clientX, e.clientY);
    const d = dotAt(p.x, p.y);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (d >= 0) {
      // Second tap of tap-tap: a neighbour of the selected dot.
      if (selected !== null && selected !== d) {
        const ed = edgeBetween(selected, d);
        if (ed >= 0 && st.edges[ed] === -1) return play(ed);
      }
      setDrag({ from: d, x: p.x, y: p.y, moved: false });
      return;
    }
    pressEdge.current = edgeAt(p.x, p.y);
    setHover(pressEdge.current >= 0 ? pressEdge.current : null);
  };
  const onMove = (e: React.PointerEvent) => {
    const p = toBoard(e.clientX, e.clientY);
    if (drag) {
      const [fx, fy] = dotXY(drag.from);
      setDrag({ ...drag, x: p.x, y: p.y, moved: drag.moved || Math.hypot(p.x - fx, p.y - fy) > S * 0.25 });
    } else if (myTurn && e.pointerType === 'mouse') {
      const ed = dotAt(p.x, p.y) >= 0 ? -1 : edgeAt(p.x, p.y);
      setHover(ed >= 0 ? ed : null);
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const p = toBoard(e.clientX, e.clientY);
    if (drag) {
      if (snapped >= 0) play(snapped);
      else if (!drag.moved) setSelected(selected === drag.from ? null : drag.from); // a tap on a dot selects it
      setDrag(null);
      return;
    }
    if (pressEdge.current !== null && pressEdge.current >= 0 && edgeAt(p.x, p.y) === pressEdge.current) play(pressEdge.current);
    pressEdge.current = null;
    if (e.pointerType !== 'mouse') setHover(null);
  };

  const total = BOXES.length;
  const turnColor = st.done ? 'transparent' : SEAT_COLORS[st.turn]!;
  const toast = st.run > 0 && st.runBy >= 0 && !st.done ? (st.runBy === me ? `+${st.run} box${st.run > 1 ? 'es' : ''} · go again!` : `${net.seats[st.runBy]!.name} took ${st.run} box${st.run > 1 ? 'es' : ''}`) : '';

  return (
    <div className="absolute inset-0 flex flex-col items-center">
      <Players net={net} turn={st.done ? undefined : st.turn} scores={st.scores} />
      {/* the space stays when the picker goes, so the board never jumps under a finger */}
      
      <TurnLine net={net} turn={st.turn} done={st.done}>
        {myTurn ? (
          <div className="animate-pop rounded-full px-4 py-1.5 text-[13.5px] font-semibold text-white" style={{ background: myColor }}>
            {selected !== null ? 'Now tap a dot next to it' : 'Your turn: drag between two dots'}
          </div>
        ) : undefined}
      </TurnLine>
      <div className="relative flex min-h-0 w-full flex-1 items-center justify-center px-3 pb-1">
        <div
          className="relative max-h-full w-full max-w-[460px] rounded-[26px] p-2 transition-shadow duration-500"
          style={{ aspectRatio: `${W} / ${H}`, boxShadow: `0 0 0 2px ${turnColor}55, 0 10px 40px -12px ${turnColor}`, background: 'var(--dots-paper, transparent)' }}
        >
          <svg
            ref={svg}
            viewBox={`0 0 ${W} ${H}`}
            className={`h-full w-full select-none rounded-[20px] ${paper ? '' : 'bg-[#fbfaf5] dark:bg-[#17191b]'}`}
            style={{ touchAction: 'none', background: paper?.bg }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerLeave={() => !drag && setHover(null)}
            onPointerCancel={() => (setDrag(null), setHover(null))}
          >
            {/* notebook paper */}
            <defs>
              <pattern id="dots-grid" width={S / 4} height={S / 4} patternUnits="userSpaceOnUse" x={P} y={P}>
                <path d={`M ${S / 4} 0 L 0 0 0 ${S / 4}`} fill="none" className={paper ? '' : 'stroke-[#5b8def]/[0.10] dark:stroke-white/[0.05]'} stroke={paper?.grid} strokeWidth={0.8} />
              </pattern>
              <filter id="dots-glow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="2.2" />
              </filter>
            </defs>
            <rect width={W} height={H} fill="url(#dots-grid)" />
            {/* boxes */}
            {st.owner.map((o, i) => {
              const r = Math.floor(i / (C - 1));
              const c = i % (C - 1);
              const [x, y] = dotXY(r * C + c);
              const warn = risky.includes(i);
              if (o < 0)
                return warn ? <rect key={i} x={x + 4} y={y + 4} width={S - 8} height={S - 8} rx={10} fill="#f59e0b" opacity={0.18} className="animate-pulse" /> : null;
              const col = SEAT_COLORS[o]!;
              const seat = net.seats[o]!;
              return (
                <g key={i}>
                  <g style={{ transformBox: 'fill-box', transformOrigin: 'center', animation: 'pop 420ms var(--ease-spring) backwards' }}>
                    <rect x={x + 4} y={y + 4} width={S - 8} height={S - 8} rx={11} fill={col} opacity={0.24} />
                    <rect x={x + 4} y={y + 4} width={S - 8} height={S - 8} rx={11} fill="none" stroke={col} strokeOpacity={0.35} strokeWidth={1.5} />
                    <text x={x + S / 2} y={y + S / 2 + 1} textAnchor="middle" dominantBaseline="middle" fontSize={19} fontWeight={800} fill={col}>
                      {seat.me ? '★' : seat.name.slice(0, 1).toUpperCase()}
                    </text>
                  </g>
                  <rect x={x + 4} y={y + 4} width={S - 8} height={S - 8} rx={11} fill="none" stroke={col} strokeWidth={3} style={{ transformBox: 'fill-box', transformOrigin: 'center', animation: 'ring-out 620ms ease-out forwards' }} />
                </g>
              );
            })}
            {/* empty edges: faint guides */}
            {Array.from({ length: E }, (_, e) => {
              if (st.edges[e] !== -1) return null;
              const [[x1, y1], [x2, y2]] = ends(e);
              return <line key={`g${e}`} x1={x1} y1={y1} x2={x2} y2={y2} className="stroke-black/[0.07] dark:stroke-white/[0.08]" strokeWidth={3} strokeLinecap="round" strokeDasharray="1 7" />;
            })}
            {/* drawn edges */}
            {Array.from({ length: E }, (_, e) => {
              const who = st.edges[e]!;
              if (who < 0) return null;
              const [[x1, y1], [x2, y2]] = ends(e);
              const col = SEAT_COLORS[who]!;
              const isLast = e === st.last;
              return (
                <g key={`e${e}`}>
                  {isLast && <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={col} strokeWidth={12} strokeLinecap="round" opacity={0.35} filter="url(#dots-glow)" />}
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={col} strokeWidth={isLast ? 7 : 6} strokeLinecap="round" pathLength={100} strokeDasharray={100} style={{ animation: 'draw-from 260ms ease-out both' }} />
                </g>
              );
            })}
            {/* preview: the line about to be drawn */}
            {preview !== null && preview >= 0 && (() => {
              const [[x1, y1], [x2, y2]] = ends(preview);
              const col = risky.length ? '#f59e0b' : myColor;
              return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={col} strokeWidth={good ? 7 : 6} strokeLinecap="round" opacity={0.55} strokeDasharray={risky.length ? '10 7' : undefined} />;
            })()}
            {drag && snapped < 0 && drag.moved && (() => {
              const [x1, y1] = dotXY(drag.from);
              return <line x1={x1} y1={y1} x2={drag.x} y2={drag.y} stroke={myColor} strokeWidth={4} strokeLinecap="round" opacity={0.45} strokeDasharray="6 6" />;
            })()}
            {/* dots */}
            {Array.from({ length: R * C }, (_, d) => {
              const [x, y] = dotXY(d);
              const from = drag?.from ?? selected;
              const active = from === d;
              const near = from !== null && from !== undefined && from !== d && (() => {
                const ed = edgeBetween(from, d);
                return ed >= 0 && st.edges[ed] === -1;
              })();
              return (
                <g key={d}>
                  {near && myTurn && <circle cx={x} cy={y} r={11} fill={myColor} opacity={0.22} className="animate-pulse" />}
                  {active && <circle cx={x} cy={y} r={13} fill={myColor} opacity={0.3} />}
                  <circle cx={x} cy={y + 1.2} r={6.6} fill="rgba(0,0,0,0.18)" />
                  <circle cx={x} cy={y} r={active ? 7.6 : 6.4} className={active || paper ? '' : 'fill-ink-800 dark:fill-ink-100'} fill={active ? myColor : paper?.dot} style={{ transition: 'r 150ms' }} />
                  <circle cx={x - 1.8} cy={y - 1.8} r={1.8} fill="white" opacity={0.55} />
                </g>
              );
            })}
          </svg>
          {toast && (
            <div key={`${st.moves}`} className="pointer-events-none absolute inset-x-0 top-4 flex justify-center">
              <div className="rounded-full px-4 py-1.5 text-[13px] font-bold text-white shadow-lg" style={{ background: SEAT_COLORS[st.runBy], animation: 'toast-up 1800ms ease-out forwards' }}>
                {toast}
              </div>
            </div>
          )}
        </div>
      </div>
      {/* who owns how much of the board */}
      <div className="w-full max-w-[460px] px-5 pb-1 pt-2">
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
          {st.scores.map((n, i) => (
            <div key={i} className="h-full transition-all duration-500" style={{ width: `${(n / total) * 100}%`, background: SEAT_COLORS[i] }} />
          ))}
        </div>
      </div>
      <div className="pb-3 pt-1 text-[12px] muted">{risky.length ? '⚠ That line gives away a box' : `${total - st.scores.reduce((a, b) => a + b, 0)} boxes left · close one to go again`}</div>
      {st.done && <ResultPanel net={net} winners={st.winners} detail={net.seats.map((s, i) => `${s.me ? 'You' : s.name} ${st.scores[i]}`).join(' · ')} />}
    </div>
  );
}
