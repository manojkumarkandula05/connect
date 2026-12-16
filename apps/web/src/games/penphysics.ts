/**
 * Pen Duel physics: pens (capsules) on a desk, seen from above (x, z). Rigid-body impulses with spin and
 * pen-to-pen collisions. Friction is anisotropic like a real pen: pushed sideways it rolls on its barrel
 * and keeps going; pushed along its length it slides and drags to a stop. Spinning about the vertical axis
 * scrubs the ends on the desk. Every kind of pen handles differently: heavy metal pens carry momentum and
 * are hard to shift, rubber grips stop short, a hexagonal pencil won't roll far, a fat marker rolls easily.
 * A pen whose centre of mass passes the edge tips off.
 */
export const DESK_W = 8.4;
export const DESK_D = 4.6;
export const PEN_L = 1.7;
export const PEN_R = 0.1;
const SPIN_FRICTION = 9; // rad/s²
const CONTACT_FRICTION = 0.25;
export const MAX_DRAG = 1.6;
export const POWER = 4.9;

export interface PenSpec {
  /** Relative mass: momentum in a collision, and how far a flick of the same strength sends it. */
  mass: number;
  /** Deceleration sliding along its length, and rolling across it (units/s²). */
  slide: number;
  roll: number;
  /** Barrel radius. */
  r: number;
  /** Bounciness in a collision. */
  bounce: number;
  /** For the stats card: 0–1 each. */
  stats: { weight: number; grip: number; roll: number };
  blurb: string;
}
export const PEN_SPECS: Record<string, PenSpec> = {
  classic: { mass: 1, slide: 4.8, roll: 2.4, r: 0.1, bounce: 0.55, stats: { weight: 0.45, grip: 0.45, roll: 0.6 }, blurb: 'All-rounder' },
  fountain: { mass: 1.3, slide: 5.4, roll: 3.1, r: 0.105, bounce: 0.45, stats: { weight: 0.85, grip: 0.6, roll: 0.5 }, blurb: 'Heavy metal body: hits hard, hard to move' },
  neon: { mass: 0.95, slide: 6.2, roll: 3.5, r: 0.1, bounce: 0.6, stats: { weight: 0.4, grip: 0.9, roll: 0.35 }, blurb: 'Rubber grip: stops short, stays on the desk' },
  pencil: { mass: 0.75, slide: 4.3, roll: 4.6, r: 0.1, bounce: 0.6, stats: { weight: 0.2, grip: 0.5, roll: 0.15 }, blurb: 'Light and hexagonal: barely rolls, flies when hit' },
  marker: { mass: 1.3, slide: 4.9, roll: 1.8, r: 0.135, bounce: 0.5, stats: { weight: 0.7, grip: 0.4, roll: 0.9 }, blurb: 'Fat and round: rolls a long way' },
  carbon: { mass: 0.95, slide: 4.4, roll: 2.6, r: 0.095, bounce: 0.6, stats: { weight: 0.4, grip: 0.3, roll: 0.7 }, blurb: 'Slick finish: glides far' },
};
export const specOf = (k?: string) => PEN_SPECS[k ?? 'classic'] ?? PEN_SPECS.classic!;

/** House rules (picked before the match). */
export interface Rules {
  /** 'centre': out when the pen falls (its centre goes past the edge). 'overhang': out if any part hangs over at rest. */
  edge: 'centre' | 'overhang';
}
export const DEFAULT_RULES: Rules = { edge: 'centre' };

export interface Pen {
  x: number;
  z: number;
  a: number; // angle of the pen's axis
  vx: number;
  vz: number;
  w: number;
  fell: boolean;
  /** Which kind of pen (see PEN_SPECS). */
  k?: string;
}
export interface Flick {
  /** Where along the pen it was struck, -L/2..L/2 from the centre. */
  s: number;
  /** Impulse. */
  jx: number;
  jz: number;
}
export interface Hit {
  t: number;
  x: number;
  z: number;
  strength: number;
}

export const clonePen = (p: Pen): Pen => ({ ...p });
const ends = (p: Pen) => {
  const hx = (Math.cos(p.a) * PEN_L) / 2;
  const hz = (Math.sin(p.a) * PEN_L) / 2;
  return [p.x - hx, p.z - hz, p.x + hx, p.z + hz] as const;
};

/** Closest points between segments p1-q1 and p2-q2. */
function closest(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number) {
  const d1x = bx - ax, d1z = bz - az, d2x = dx - cx, d2z = dz - cz;
  const rx = ax - cx, rz = az - cz;
  const a = d1x * d1x + d1z * d1z;
  const e = d2x * d2x + d2z * d2z;
  const f = d2x * rx + d2z * rz;
  const c = d1x * rx + d1z * rz;
  const b = d1x * d2x + d1z * d2z;
  const denom = a * e - b * b;
  let s = denom > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / denom)) : 0;
  let t = (b * s + f) / e;
  if (t < 0) ((t = 0), (s = Math.min(1, Math.max(0, -c / a))));
  else if (t > 1) ((t = 1), (s = Math.min(1, Math.max(0, (b - c) / a))));
  return { px: ax + d1x * s, pz: az + d1z * s, qx: cx + d2x * t, qz: cz + d2z * t };
}

const onDesk = (p: Pen) => Math.abs(p.x) <= DESK_W / 2 && Math.abs(p.z) <= DESK_D / 2;
/** Any part of the pen hanging past an edge. */
export const overhangs = (p: Pen) => {
  const [ax, az, bx, bz] = ends(p);
  const out = (x: number, z: number) => Math.abs(x) > DESK_W / 2 || Math.abs(z) > DESK_D / 2;
  return out(ax, az) || out(bx, bz);
};
/** How far past the edge the pen's furthest end reaches (0 when on the desk): drawn as a teeter. */
export const overhang = (p: Pen) => {
  const [ax, az, bx, bz] = ends(p);
  const o = (x: number, z: number) => Math.max(0, Math.abs(x) - DESK_W / 2, Math.abs(z) - DESK_D / 2);
  return Math.max(o(ax, az), o(bx, bz));
};

const inertia = (m: number) => (m * PEN_L * PEN_L) / 12;

/**
 * A flick: an impulse at a point along the pen. Struck in the middle it shoots straight; struck near an
 * end it also spins. A heavy pen takes the same flick more slowly (but carries more momentum).
 */
export function applyFlick(p: Pen, f: Flick) {
  const m = specOf(p.k).mass;
  const k = Math.pow(m, -0.7);
  const rx = Math.cos(p.a) * f.s;
  const rz = Math.sin(p.a) * f.s;
  p.vx += f.jx * k;
  p.vz += f.jz * k;
  p.w += ((rx * f.jz - rz * f.jx) * k * m) / inertia(m);
}

function collide(A: Pen, B: Pen): Hit | null {
  const sa = specOf(A.k);
  const sb = specOf(B.k);
  const [ax, az, bx, bz] = ends(A);
  const [cx, cz, dx, dz] = ends(B);
  const { px, pz, qx, qz } = closest(ax, az, bx, bz, cx, cz, dx, dz);
  let nx = px - qx;
  let nz = pz - qz;
  const dist = Math.hypot(nx, nz);
  const touch = sa.r + sb.r;
  if (dist >= touch || dist < 1e-6) return null;
  nx /= dist;
  nz /= dist;
  const mx = (px + qx) / 2;
  const mz = (pz + qz) / 2;
  const rAx = mx - A.x, rAz = mz - A.z, rBx = mx - B.x, rBz = mz - B.z;
  const vAx = A.vx - A.w * rAz, vAz = A.vz + A.w * rAx;
  const vBx = B.vx - B.w * rBz, vBz = B.vz + B.w * rBx;
  const rvx = vAx - vBx, rvz = vAz - vBz;
  const vn = rvx * nx + rvz * nz;
  // Push apart, the lighter pen giving way more.
  const pen = touch - dist;
  const share = sb.mass / (sa.mass + sb.mass);
  A.x += nx * pen * share;
  A.z += nz * pen * share;
  B.x -= nx * pen * (1 - share);
  B.z -= nz * pen * (1 - share);
  if (vn >= 0) return null;
  const IA = inertia(sa.mass);
  const IB = inertia(sb.mass);
  const crA = rAx * nz - rAz * nx;
  const crB = rBx * nz - rBz * nx;
  const e = (sa.bounce + sb.bounce) / 2;
  const j = (-(1 + e) * vn) / (1 / sa.mass + 1 / sb.mass + (crA * crA) / IA + (crB * crB) / IB);
  const apply = (P: Pen, m: number, I: number, rx: number, rz: number, ix: number, iz: number, sign: number) => {
    P.vx += (sign * ix) / m;
    P.vz += (sign * iz) / m;
    P.w += (sign * (rx * iz - rz * ix)) / I;
  };
  apply(A, sa.mass, IA, rAx, rAz, j * nx, j * nz, 1);
  apply(B, sb.mass, IB, rBx, rBz, j * nx, j * nz, -1);
  // Friction along the contact: a glancing blow drags the other pen round.
  const tx = -nz, tz = nx;
  const vt = rvx * tx + rvz * tz;
  const jt = Math.max(-CONTACT_FRICTION * j, Math.min(CONTACT_FRICTION * j, -vt / 4));
  apply(A, sa.mass, IA, rAx, rAz, jt * tx, jt * tz, 1);
  apply(B, sb.mass, IB, rBx, rBz, jt * tx, jt * tz, -1);
  return { t: 0, x: mx, z: mz, strength: Math.min(1, -vn / 5) };
}

/** One physics step. Returns a hit if two pens collided this step. */
export function step(pens: Pen[], dt: number): Hit | null {
  for (const p of pens) {
    if (p.fell) continue;
    const s = specOf(p.k);
    const sp = Math.hypot(p.vx, p.vz);
    if (sp > 0) {
      // split the velocity into along-the-pen (slides) and across (rolls), and slow each by its own friction
      const ux = Math.cos(p.a), uz = Math.sin(p.a);
      let va = p.vx * ux + p.vz * uz;
      let vl = -p.vx * uz + p.vz * ux;
      // a pen that is also rolling slides more easily (and vice versa): share the friction budget
      const k = sp > 1e-6 ? 1 / sp : 0;
      va = Math.sign(va) * Math.max(0, Math.abs(va) - s.slide * Math.abs(va) * k * dt);
      vl = Math.sign(vl) * Math.max(0, Math.abs(vl) - s.roll * Math.abs(vl) * k * dt - 0.15 * dt);
      const drag = 1 - 0.3 * dt; // air and the last bit of scuffing
      p.vx = (va * ux - vl * uz) * drag;
      p.vz = (va * uz + vl * ux) * drag;
    }
    const sw = Math.abs(p.w);
    if (sw > 0) p.w = Math.sign(p.w) * Math.max(0, sw - SPIN_FRICTION * dt) * (1 - 0.6 * dt);
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    p.a += p.w * dt;
    if (!onDesk(p)) p.fell = true;
  }
  let hit: Hit | null = null;
  for (let i = 0; i < pens.length; i++)
    for (let j = i + 1; j < pens.length; j++) {
      if (pens[i]!.fell || pens[j]!.fell) continue;
      hit = collide(pens[i]!, pens[j]!) ?? hit;
    }
  return hit;
}

export const resting = (pens: Pen[]) => pens.every((p) => p.fell || (Math.hypot(p.vx, p.vz) < 0.01 && Math.abs(p.w) < 0.02));

export const DT = 1 / 120;
/** Runs a flick to the end, without drawing (the result everyone agrees on, and the computer's planning). */
export function simulate(start: Pen[], seat: number, f: Flick, rules: Rules = DEFAULT_RULES) {
  const pens = start.map(clonePen);
  applyFlick(pens[seat]!, f);
  const hits: Hit[] = [];
  for (let i = 0; i < 120 * 9; i++) {
    const h = step(pens, DT);
    if (h) hits.push({ ...h, t: i * DT });
    if (resting(pens)) break;
  }
  for (const p of pens) {
    p.vx = p.vz = p.w = 0;
    if (rules.edge === 'overhang' && !p.fell && overhangs(p)) p.fell = true;
  }
  return { pens, hits };
}

export function startPens(_round: number, jitter: (k: number) => number): Pen[] {
  const j = (k: number) => (jitter(k) - 0.5) * 0.5;
  return [
    { x: -2.3 + j(1) * 0.5, z: j(2) * 1.8, a: Math.PI / 2 + j(3) * 2.4, vx: 0, vz: 0, w: 0, fell: false },
    { x: 2.3 + j(4) * 0.5, z: j(5) * 1.8, a: Math.PI / 2 + j(6) * 2.4, vx: 0, vz: 0, w: 0, fell: false },
  ];
}

/** Distance from a pen's centre to the nearest desk edge. */
export const edgeRoom = (p: Pen) => Math.min(DESK_W / 2 - Math.abs(p.x), DESK_D / 2 - Math.abs(p.z));

/** The computer's shot: try many flicks, keep the best outcome. */
export function planFlick(pens: Pen[], seat: number, skill = 0.8, rules: Rules = DEFAULT_RULES): Flick {
  const me = pens[seat]!;
  const them = pens[1 - seat]!;
  let best: Flick = { s: 0, jx: 0.5, jz: 0 };
  let top = -Infinity;
  const toward = Math.atan2(them.z - me.z, them.x - me.x);
  for (let i = 0; i < 34; i++) {
    const ang = toward + (Math.random() - 0.5) * (i < 24 ? 0.6 : 2.4);
    const power = (0.4 + Math.random() * 0.6) * MAX_DRAG * POWER;
    const f: Flick = { s: (Math.random() - 0.5) * PEN_L * 0.8, jx: Math.cos(ang) * power, jz: Math.sin(ang) * power };
    const { pens: out } = simulate(pens, seat, f, rules);
    let v = 0;
    if (out[seat]!.fell) v -= 100;
    if (out[1 - seat]!.fell) v += 100;
    v -= edgeRoom(out[1 - seat]!) * 12;
    v += edgeRoom(out[seat]!) * 4;
    v += Math.random() * (1 - skill) * 60;
    if (v > top) ((top = v), (best = f));
  }
  // Human error: a hand is never perfectly steady, in direction or in strength.
  const err = 1 + (Math.random() - 0.5) * (1 - skill) * 0.9;
  const turn = (Math.random() - 0.5) * (1 - skill) * 0.7;
  const c = Math.cos(turn), sn = Math.sin(turn);
  return { s: best.s + (Math.random() - 0.5) * (1 - skill) * 0.4, jx: (best.jx * c - best.jz * sn) * err, jz: (best.jx * sn + best.jz * c) * err };
}

/**
 * What a flick would do, for the aiming guide: the path of the flicked pen until it stops or first touches
 * the other pen, where that contact is, which way the other pen would be sent, and whether yours goes over.
 */
export function predict(start: Pen[], seat: number, f: Flick, rules: Rules = DEFAULT_RULES) {
  const pens = start.map(clonePen);
  applyFlick(pens[seat]!, f);
  const path: { x: number; z: number }[] = [{ x: pens[seat]!.x, z: pens[seat]!.z }];
  let impact: { x: number; z: number; dx: number; dz: number; strength: number } | null = null;
  for (let i = 0; i < 120 * 6; i++) {
    const other = pens[1 - seat]!;
    const before = { vx: other.vx, vz: other.vz };
    const h = step(pens, DT);
    if (i % 3 === 0) path.push({ x: pens[seat]!.x, z: pens[seat]!.z });
    if (h) {
      const dvx = other.vx - before.vx, dvz = other.vz - before.vz;
      const m = Math.hypot(dvx, dvz) || 1;
      impact = { x: h.x, z: h.z, dx: dvx / m, dz: dvz / m, strength: h.strength };
      path.push({ x: pens[seat]!.x, z: pens[seat]!.z });
      break;
    }
    if (pens[seat]!.fell || resting(pens)) break;
  }
  const mine = pens[seat]!;
  const falls = mine.fell || (!impact && resting(pens) && rules.edge === 'overhang' && overhangs(mine));
  return { path, impact, falls };
}

/** Pen styles a computer player might bring (so there is something to win off them). */
export const PEN_STYLES = ['classic', 'fountain', 'neon', 'pencil', 'marker', 'carbon'] as const;
export const PEN_NAMES: Record<string, string> = { classic: 'classic ballpoint', fountain: 'gold fountain pen', neon: 'neon gel pen', pencil: 'pencil', marker: 'fat marker', carbon: 'carbon stealth pen' };
