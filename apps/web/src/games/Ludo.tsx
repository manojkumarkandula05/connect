import { useEffect, useMemo, useRef, useState } from 'react';
import { aiChoose, boardFor, geometry, replay, type Move } from './ludoBoard';
import { opt, type BoardProps } from './net';
import { Players, ResultPanel, TurnLine, resultText, useBot, useResult } from './TableKit';
import { Dice3D } from './Dice3D';
import { sfx } from './audio';
import { useSkin } from './skins';

/**
 * Ludo for 2–8. Moves: 'r' rolls the die (the value comes from the shared seed, so nobody can fake a roll),
 * then a token number. The board is built from arms around the centre: four arms (the classic board) for
 * 2–4 players, six for 5–6 and eight for 7–8. Each arm is three lanes of six cells: the outer lanes are the
 * shared track (13 cells per arm), the middle lane is the home column of the player who starts on that arm.
 * Progress p: -1 yard, 0..LAST the track, LAST+1..LAST+5 the home column, HOME home.
 */
const COLORS = ['#e5484d', '#30a46c', '#f5b40b', '#3e8cf0'];
/** Board styles: token/arm colours (eight), the board, the track cells, the yard insets and the table around it. */
const LOOKS: Record<string, { colors: string[]; more: string[]; board: string; cell: string; cellStroke: string; inset: string; star: string; table: string; frame: string }> = {
  classic: { colors: COLORS, more: ['#8e4ec6', '#e93d82', '#12a594', '#f76b15'], board: '#ffffff', cell: '#f4f4f2', cellStroke: 'rgba(0,0,0,0.1)', inset: '#ffffff', star: '#9ca3af', table: 'radial-gradient(circle at 50% 40%, #3b6b4f, #1d3a2a)', frame: '#ffffff' },
  royal: { colors: ['#b3263e', '#1f7a4d', '#d4a017', '#274c9e'], more: ['#6b2d8a', '#c2477a', '#1a7f7a', '#c4621d'], board: '#fbf3df', cell: '#fffaf0', cellStroke: 'rgba(120,80,20,0.3)', inset: '#fffaf0', star: '#b8860b', table: 'radial-gradient(circle at 50% 40%, #5a1d2a, #2a0b12)', frame: '#7a4a1c' },
  neon: { colors: ['#ff2bd6', '#3dff9a', '#ffe14d', '#19e3ff'], more: ['#a855ff', '#ff7a00', '#ff3b5c', '#b6ff3b'], board: '#0b0820', cell: '#141033', cellStroke: 'rgba(25,227,255,0.35)', inset: '#0b0820', star: '#19e3ff', table: 'radial-gradient(circle at 50% 40%, #1b1440, #05040f)', frame: '#19e3ff' },
  pastel: { colors: ['#ff8fa3', '#7fd8b4', '#ffd36e', '#8fb8ff'], more: ['#c7a2ff', '#ffb38a', '#8fe3e8', '#ffa3d1'], board: '#fffaf3', cell: '#fff3e6', cellStroke: 'rgba(160,120,180,0.25)', inset: '#ffffff', star: '#c79bd8', table: 'linear-gradient(160deg, #ffe3ef, #e3f0ff)', frame: '#f4c6dd' },
};

/** Arm colour (seats take the colour of the arm they start on). */
function armColor(look: (typeof LOOKS)[string], A: number, arm: number) {
  if (A === 4) return look.colors[arm]!;
  const all = A === 6 ? [look.colors[0]!, look.colors[1]!, look.colors[2]!, look.colors[3]!, look.more[0]!, look.more[1]!] : [look.colors[0]!, look.more[0]!, look.colors[1]!, look.more[1]!, look.colors[2]!, look.more[2]!, look.colors[3]!, look.more[3]!];
  return all[arm]!;
}

export default function Ludo({ net }: BoardProps) {
  const n = net.seats.length;
  const T = Math.max(1, Math.min(4, opt(net, 'tokens', 4)));
  const B = useMemo(() => boardFor(n), [n]);
  const { A, ARM, K, START, arms, HOME, LAST } = B;
  const logs = net.logs as Move[][];
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left), T), [net.seed, logs, net.seats, T]);
  const myTurn = !st.done && st.turn === net.me;
  const look = LOOKS[useSkin('ludo', 'board')] ?? LOOKS.classic!;
  const diceStyle = useSkin('ludo', 'dice');
  const color = (arm: number) => armColor(look, A, arm);
  const seatColor = (seat: number) => color(arms[seat]!);
  const [rolling, setRolling] = useState(false);
  const [shakeK, setShakeK] = useState(0);
  const [burst, setBurst] = useState<{ x: number; y: number; color: string; k: number } | null>(null);
  const lastK = useRef(st.k);
  useEffect(() => {
    if (st.k === lastK.current) return;
    lastK.current = st.k;
    setRolling(true);
    const t = setTimeout(() => {
      setRolling(false);
      if (st.shown === 6) sfx('power', 0.6);
      if (st.event.endsWith('three')) sfx('error');
      else if (st.event.endsWith('stuck')) sfx('error', 0.5);
    }, 1000);
    return () => clearTimeout(t);
  }, [st.k]); // eslint-disable-line react-hooks/exhaustive-deps
  useBot(net, st.turn, st.done || rolling, () => aiChoose(st, st.turn, B), 650, rolling);
  useResult(net, 'ludo', st.done, st.winners, resultText(net, st.winners));

  // Animate tokens one square at a time.
  const [shown, setShown] = useState(st.tokens);
  useEffect(() => {
    const id = setInterval(() => {
      let stepped = false;
      setShown((cur) => {
        let changed = false;
        const nx = st.tokens.map((tk, s) =>
          tk.map((target, i) => {
            const p = cur[s]?.[i] ?? target;
            if (p === target) return p;
            changed = true;
            if (target < 0 || p < 0 || target < p || target - p > 6) return target; // captured, left the yard or a jump
            stepped = true;
            return p + 1;
          }),
        );
        return changed ? nx : cur;
      });
      if (stepped) sfx('step', 0.55);
    }, 150);
    return () => clearInterval(id);
  }, [st.tokens]);
  const moving = shown.some((tk, s) => tk.some((p, i) => p !== st.tokens[s]?.[i]));

  // Turn the board so my arm points at me (towards the bottom).
  const G = useMemo(() => geometry(B, arms[net.me] ?? 0), [B, arms, net.me]);
  const C = 10;
  const lastEvent = useRef(`${st.moves}:${st.event}`);
  useEffect(() => {
    const key = `${st.moves}:${st.event}`;
    if (moving || key === lastEvent.current) return;
    lastEvent.current = key;
    const what = st.event.split(':')[1];
    if (what === 'capture') {
      sfx('capture');
      sfx('boom', 0.5);
      setShakeK((k) => k + 1);
    } else if (what === 'home') {
      sfx('match');
      sfx('cheer', 0.5);
    } else if (what === 'out') sfx('pop');
    if ((what === 'capture' || what === 'home') && st.lastMove) {
      const [ms, mi] = st.lastMove;
      const [x, y] = G.cellOf(arms[ms]!, mi, st.tokens[ms]![mi]!);
      setBurst({ x: x * C, y: y * C, color: seatColor(ms), k: Date.now() });
    }
  }, [moving, st.moves]); // eslint-disable-line react-hooks/exhaustive-deps

  const playing = (arm: number) => arms.includes(arm);
  const deg = (arm: number) => (G.ang(arm) * 180) / Math.PI;
  const cell = (arm: number, u: number, v: number, key: string, fill: string, opacity = 1, stroke?: string) => {
    const [x, y] = G.at(arm, u, v);
    return <rect key={key} x={-C / 2 + 0.4} y={-C / 2 + 0.4} width={C - 0.8} height={C - 0.8} rx={1.6} fill={fill} stroke={stroke} strokeWidth={0.4} opacity={opacity} transform={`translate(${x * C} ${y * C}) rotate(${deg(arm)})`} />;
  };
  const E = G.extent * C + 4;
  const square = A === 4;

  const counts = new Map<string, number>();
  const tokenEls: { s: number; i: number; x: number; y: number; p: number }[] = [];
  shown.forEach((tk, s) =>
    tk.forEach((p, i) => {
      const [x, y] = G.cellOf(arms[s]!, i, p);
      const key = `${x.toFixed(1)},${y.toFixed(1)}`;
      const stack = counts.get(key) ?? 0;
      counts.set(key, stack + 1);
      tokenEls.push({ s, i, x: x * C + stack * 1.8, y: y * C - stack * 1.8, p });
    }),
  );
  const tokenScale = A === 4 ? 1 : 0.9;

  return (
    <div className="absolute inset-0 flex flex-col items-center" style={{ background: look.table }}>
      <Players net={net} colors={net.seats.map((_, i) => seatColor(i))} turn={st.done ? undefined : st.turn} scores={st.tokens.map((tk) => `${tk.filter((p) => p === HOME).length}/${T}`)} />
      <TurnLine net={net} turn={st.turn} done={st.done}>
        {st.event.endsWith('capture') && !moving ? (
          <div className="animate-pop rounded-full bg-black/80 px-4 py-1.5 text-[13.5px] font-semibold text-white">💥 Captured! Roll again</div>
        ) : myTurn ? (
          <div className="animate-pop rounded-full px-4 py-1.5 text-[13.5px] font-semibold text-white" style={{ background: seatColor(net.me) }}>
            {net.hotseat ? `${net.seats[net.me]!.name}: ` : ''}
            {st.roll === null ? (net.hotseat ? 'tap the die' : 'Your turn: tap the die') : 'pick a token'}
          </div>
        ) : undefined}
      </TurnLine>
      <div className="flex min-h-0 w-full flex-1 items-center justify-center px-2">
        <div className="aspect-square h-auto max-h-full w-full max-w-[560px]" style={{ perspective: 1100 }}>
          <svg key={shakeK} viewBox={`${-E} ${-E} ${E * 2} ${E * 2}`} className="h-full w-full" style={{ transform: 'rotateX(9deg)', transformOrigin: '50% 60%', filter: 'drop-shadow(0 22px 26px rgba(0,0,0,0.45))', animation: shakeK ? 'board-shake 420ms ease-out' : undefined }}>
            <defs>
              <radialGradient id="ludo-pawn" cx="35%" cy="30%" r="75%">
                <stop offset="0" stopColor="white" stopOpacity="0.85" />
                <stop offset="0.35" stopColor="white" stopOpacity="0" />
                <stop offset="1" stopColor="black" stopOpacity="0.35" />
              </radialGradient>
            </defs>
            {square ? (
              <>
                <rect x={-E} y={-E} width={E * 2} height={E * 2} rx="12" fill={look.frame} />
                <rect x={-E + 2} y={-E + 2} width={E * 2 - 4} height={E * 2 - 4} rx="10" fill={look.board} />
              </>
            ) : (
              <>
                <circle r={E} fill={look.frame} />
                <circle r={E - 2.5} fill={look.board} />
              </>
            )}
            {/* yards */}
            {Array.from({ length: A }, (_, arm) => {
              const [cx, cy] = G.yardCenter(arm);
              const Y = G.Y * C;
              return (
                <g key={`y${arm}`} opacity={playing(arm) ? 1 : 0.28}>
                  {square ? (
                    <>
                      <rect x={cx * C - Y} y={cy * C - Y} width={Y * 2} height={Y * 2} rx={6} fill={color(arm)} />
                      <rect x={cx * C - Y + 8} y={cy * C - Y + 8} width={Y * 2 - 16} height={Y * 2 - 16} rx={6} fill={look.inset} />
                    </>
                  ) : (
                    <>
                      <circle cx={cx * C} cy={cy * C} r={Y} fill={color(arm)} />
                      <circle cx={cx * C} cy={cy * C} r={Y - 4} fill={look.inset} />
                    </>
                  )}
                  {Array.from({ length: T }, (_, i) => {
                    const [yx, yy] = G.yardSpot(arm, i);
                    return <circle key={i} cx={yx * C} cy={yy * C} r={4.4 * tokenScale} fill={color(arm)} opacity={0.28} />;
                  })}
                </g>
              );
            })}
            {/* track */}
            {Array.from({ length: K * A }, (_, t) => {
              const [arm, u, v] = G.trackCell(t);
              const startArm = t % K === START ? arm : -1;
              const star = t % K === ARM - 3;
              const [x, y] = G.at(arm, u, v);
              return (
                <g key={`t${t}`}>
                  {cell(arm, u, v, 'c', startArm >= 0 ? color(startArm) : look.cell, startArm >= 0 && !playing(startArm) ? 0.35 : 1, startArm >= 0 ? undefined : look.cellStroke)}
                  {(star || startArm >= 0) && (
                    <text x={x * C} y={y * C + 0.4} textAnchor="middle" dominantBaseline="middle" fontSize={6.5} fill={startArm >= 0 ? 'white' : look.star}>
                      ★
                    </text>
                  )}
                </g>
              );
            })}
            {/* home columns */}
            {Array.from({ length: A }, (_, arm) => Array.from({ length: ARM - 1 }, (_, v) => cell(arm, 0, v, `h${arm}-${v}`, color(arm), playing(arm) ? 0.85 : 0.3)))}
            {/* the centre: one triangle per arm */}
            {Array.from({ length: A }, (_, arm) => {
              const f = G.ang(arm);
              const p1 = [Math.cos(f) * G.r0 - Math.sin(f) * 1.5, Math.sin(f) * G.r0 + Math.cos(f) * 1.5];
              const p2 = [Math.cos(f) * G.r0 + Math.sin(f) * 1.5, Math.sin(f) * G.r0 - Math.cos(f) * 1.5];
              return <polygon key={`c${arm}`} points={`${p1[0]! * C},${p1[1]! * C} ${p2[0]! * C},${p2[1]! * C} 0,0`} fill={color(arm)} opacity={playing(arm) ? 1 : 0.3} />;
            })}
            {tokenEls
              .sort((a, b) => a.y - b.y)
              .map(({ s, i, x, y, p }) => {
                const legal = myTurn && st.roll !== null && st.legal.includes(i) && s === net.me && !moving;
                const col = seatColor(s);
                return (
                  <g key={`${s}-${i}`} style={{ transform: `translate(${x}px, ${y}px) scale(${tokenScale})`, transition: 'transform 150ms cubic-bezier(.3,.7,.4,1)', cursor: legal ? 'pointer' : undefined }} onClick={() => legal && net.play(i)}>
                    {legal && <circle r={6.6} fill="none" stroke={col} strokeWidth={1.4} className="animate-ping" style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />}
                    <ellipse cx={0} cy={3.6} rx={3.8} ry={1.5} fill="rgba(0,0,0,0.3)" />
                    {/* the pawn hops on every square it steps onto */}
                    <g key={p} style={{ animation: `${legal ? 'pawn-bob 900ms ease-in-out infinite' : 'pawn-hop 150ms ease-out'}` }}>
                      <path d="M-3.8 3.2 Q-3.6 -0.6 -1.7 -2.2 L1.7 -2.2 Q3.6 -0.6 3.8 3.2 Z" fill={col} stroke="rgba(255,255,255,0.9)" strokeWidth={0.6} />
                      <path d="M-3.8 3.2 Q-3.6 -0.6 -1.7 -2.2 L1.7 -2.2 Q3.6 -0.6 3.8 3.2 Z" fill="url(#ludo-pawn)" />
                      <ellipse cx={0} cy={3.2} rx={3.8} ry={1.1} fill={col} stroke="rgba(255,255,255,0.9)" strokeWidth={0.5} />
                      <circle cx={0} cy={-3.6} r={2.5} fill={col} stroke="rgba(255,255,255,0.9)" strokeWidth={0.6} />
                      <circle cx={0} cy={-3.6} r={2.5} fill="url(#ludo-pawn)" />
                      {p === HOME && (
                        <text y={-2.6} textAnchor="middle" fontSize={3} fill="white">
                          ★
                        </text>
                      )}
                    </g>
                    {legal && <circle r={9} fill="transparent" />}
                  </g>
                );
              })}
            {burst && (
              <g key={burst.k} transform={`translate(${burst.x} ${burst.y})`}>
                {Array.from({ length: 12 }, (_, k) => {
                  const a = (k / 12) * Math.PI * 2;
                  return <circle key={k} r={1.4} fill={k % 2 ? burst.color : '#fff'} style={{ ['--dx' as string]: `${Math.cos(a) * 14}px`, ['--dy' as string]: `${Math.sin(a) * 14}px`, animation: 'spark-out 650ms ease-out forwards' }} />;
                })}
                <circle r={2} fill="none" stroke={burst.color} strokeWidth={1.2} style={{ animation: 'ring-out 600ms ease-out forwards', transformBox: 'fill-box', transformOrigin: 'center' }} />
              </g>
            )}
          </svg>
        </div>
      </div>
      <div className="flex h-28 shrink-0 items-center justify-center gap-3">
        <Dice3D value={st.shown || null} k={st.k} size={52} style={diceStyle} onClick={() => net.play('r')} disabled={!(myTurn && st.roll === null && !rolling && !moving)} glow={myTurn && st.roll === null && !rolling && !moving ? seatColor(net.me) : undefined} />
        <div className="w-28 text-[12.5px] font-medium text-white/80">{st.event.endsWith('three') ? 'Three sixes: turn lost' : st.event.endsWith('stuck') ? 'No move possible' : st.shown === 6 ? 'Six! Roll again after moving' : `Six to leave the yard · ${LAST + 1} squares round`}</div>
      </div>
      {st.done && !moving && <ResultPanel net={net} winners={st.winners} />}
    </div>
  );
}
