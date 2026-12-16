/**
 * Ridgeline maps: an arena of boxes (walls, containers, crates, towers, stairs). Pure data and geometry
 * queries, the same on every device: movement with collision and step-up, ray casts for shots and line of
 * sight, and a walkable grid for the computer players. Every map is mirrored across x = 0, so both teams
 * get exactly the same ground.
 */
export type V3 = [number, number, number];
export type BoxKind = 'ground' | 'wall' | 'container' | 'crate' | 'sandbag' | 'rock' | 'tower' | 'stairs' | 'building' | 'roof' | 'pipe' | 'shield';
export interface Box {
  min: V3;
  max: V3;
  kind: BoxKind;
  /** Colour variety for containers and crates. */
  tint: number;
}
export interface Palette {
  sky: [string, string];
  fog: string;
  ground: string;
  ground2: string;
  wall: string;
  container: string[];
  crate: string;
  sandbag: string;
  rock: string;
  sun: string;
  ambient: string;
}
export interface MapDef {
  id: number;
  name: string;
  /** Half extents of the playable area. */
  hx: number;
  hz: number;
  boxes: Box[];
  spawns: [V3[], V3[]];
  palette: Palette;
  /** Broadphase: box indices per 4 m cell. */
  cells: Map<number, number[]>;
  /** Walkable 1 m cells at ground level (1 = free). */
  walk: Uint8Array;
  gw: number;
  gd: number;
}

const PALETTES: Record<number, { name: string; p: Palette }> = {
  1: {
    name: 'Outpost',
    p: { sky: ['#7fb2e0', '#f3d9b0'], fog: '#e6cfa6', ground: '#c9a56d', ground2: '#b38d55', wall: '#cbb79a', container: ['#b5482f', '#2f6b8f', '#6f7d3a', '#c58a2a'], crate: '#9a7040', sandbag: '#a8916a', rock: '#9c8467', sun: '#fff0d2', ambient: '#bfa98a' },
  },
  2: {
    name: 'Frostline',
    p: { sky: ['#9fb8d3', '#e8eef5'], fog: '#dfe7ef', ground: '#e9eef3', ground2: '#cfd9e3', wall: '#8d98a6', container: ['#2f5d4a', '#7a2f2f', '#3e4f7a', '#55606d'], crate: '#6b5a44', sandbag: '#9ea6a0', rock: '#7d8792', sun: '#f4f8ff', ambient: '#a9b8c8' },
  },
};

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return s / 4294967296;
  };
}

const B = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: BoxKind, tint = 0): Box => ({ min: [Math.min(x0, x1), y0, Math.min(z0, z1)], max: [Math.max(x0, x1), y1, Math.max(z0, z1)], kind, tint });
/** A box by centre and size, standing on y0. */
const C = (cx: number, cz: number, sx: number, sz: number, y0: number, h: number, kind: BoxKind, tint = 0) => B(cx - sx / 2, y0, cz - sz / 2, cx + sx / 2, y0 + h, cz + sz / 2, kind, tint);

export function buildMap(id: number): MapDef {
  const pal = PALETTES[id] ?? PALETTES[1]!;
  const R = rng(id * 7919);
  const hx = 55;
  const hz = 34;
  const half: Box[] = []; // the x < 0 side; mirrored below
  const mid: Box[] = []; // symmetric already

  // perimeter
  mid.push(B(-hx - 1, 0, -hz - 1, hx + 1, 4.5, -hz, 'wall'), B(-hx - 1, 0, hz, hx + 1, 4.5, hz + 1, 'wall'));
  mid.push(B(-hx - 1, 0, -hz, -hx, 4.5, hz, 'wall'), B(hx, 0, -hz, hx + 1, 4.5, hz, 'wall'));

  // centre compound: four walls with doorways, a roof you can climb to from outside stairs
  const bw = 7;
  const bd = 5;
  const H = 3.4;
  const T = 0.4;
  // north and south walls with a 2 m door in the middle
  for (const z of [-bd, bd]) {
    mid.push(B(-bw, 0, z - T / 2, -1.1, H, z + T / 2, 'building'), B(1.1, 0, z - T / 2, bw, H, z + T / 2, 'building'));
    mid.push(B(-1.1, 2.3, z - T / 2, 1.1, H, z + T / 2, 'building')); // lintel
  }
  // east and west walls with a door
  for (const x of [-bw, bw]) {
    mid.push(B(x - T / 2, 0, -bd, x + T / 2, H, -1, 'building'), B(x - T / 2, 0, 1, x + T / 2, H, bd, 'building'));
    mid.push(B(x - T / 2, 2.3, -1, x + T / 2, H, 1, 'building'));
  }
  mid.push(B(-bw - 0.2, H, -bd - 0.2, bw + 0.2, H + 0.3, bd + 0.2, 'roof'));
  // roof parapet (cover up top)
  mid.push(B(-bw - 0.2, H + 0.3, -bd - 0.2, bw + 0.2, H + 1.2, -bd + 0.1, 'building'), B(-bw - 0.2, H + 0.3, bd - 0.1, bw + 0.2, H + 1.2, bd + 0.2, 'building'));
  // inside: a pillar of crates
  mid.push(C(0, 0, 1.2, 1.2, 0, 1.2, 'crate', 1), C(0, 0, 1.2, 1.2, 1.2, 1.2, 'crate', 2));

  if (id === 2) {
    // Frostline: a long pipeline across the middle lane and a depot of containers
    mid.push(C(0, -18, 30, 1.6, 0, 1.4, 'pipe'), C(0, 18, 30, 1.6, 0, 1.4, 'pipe'));
  }

  // stairs to the roof, on both ends (x<0 side; mirrored): steps rising toward the building's west wall
  const stairs = (x0: number, z: number, dir: 1 | -1, top: number, width = 2) => {
    const n = Math.round(top / 0.4);
    for (let i = 0; i < n; i++) half.push(B(x0 + dir * i * 0.5, 0, z - width / 2, x0 + dir * (i + 1) * 0.5, (i + 1) * 0.4, z + width / 2, 'stairs'));
  };
  stairs(-bw - 0.2 - 4.5, -bd - 1.4, 1, H + 0.3);

  // sniper towers: platform on posts, a parapet, and stairs
  const tower = (x: number, z: number) => {
    const ty = 3.6;
    for (const [dx, dz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) half.push(C(x + dx!, z + dz!, 0.3, 0.3, 0, ty, 'tower'));
    half.push(C(x, z, 3.2, 3.2, ty, 0.25, 'tower'));
    half.push(C(x, z - 1.5, 3.2, 0.2, ty + 0.25, 1, 'tower'), C(x, z + 1.5, 3.2, 0.2, ty + 0.25, 1, 'tower'), C(x + 1.5, z, 0.2, 3.2, ty + 0.25, 1, 'tower'));
    stairs(x - 1.6 - (ty + 0.25) / 0.4 * 0.5, z, 1, ty + 0.25, 1.4);
  };
  tower(id === 2 ? -36 : -40, id === 2 ? 22 : -24);

  // containers in the flanks, one stack of two
  const cont = (x: number, z: number, along: 'x' | 'z', stack = 1) => {
    for (let k = 0; k < stack; k++) half.push(along === 'x' ? C(x, z, 6, 2.4, k * 2.6, 2.6, 'container', Math.floor(R() * 4)) : C(x, z, 2.4, 6, k * 2.6, 2.6, 'container', Math.floor(R() * 4)));
  };
  if (id === 2) {
    cont(-20, -8, 'z');
    cont(-26, 10, 'x', 2);
    cont(-14, 24, 'x');
    cont(-30, -22, 'z');
    cont(-44, 6, 'z');
  } else {
    cont(-22, 14, 'x');
    cont(-18, -12, 'z');
    cont(-30, 26, 'z', 2);
    cont(-34, -6, 'x');
    cont(-12, 26, 'x');
  }

  // sandbag lines near spawn and mid
  const bags = (x: number, z: number, along: 'x' | 'z', len = 4) => half.push(along === 'x' ? C(x, z, len, 0.8, 0, 1.05, 'sandbag') : C(x, z, 0.8, len, 0, 1.05, 'sandbag'));
  bags(-42, -6, 'z');
  bags(-42, 6, 'z');
  bags(-26, 0, 'z', 5);
  bags(-12, -20, 'x');
  bags(-12, 14, 'x', 3);

  // crate clusters, placed by the seed, kept out of the lanes and spawns
  const clear = (x: number, z: number, r: number) => [...half, ...mid].every((b) => x + r < b.min[0] - 1.2 || x - r > b.max[0] + 1.2 || z + r < b.min[2] - 1.2 || z - r > b.max[2] + 1.2);
  let placed = 0;
  for (let k = 0; k < 200 && placed < 9; k++) {
    const x = -46 + R() * 38;
    const z = -hz + 4 + R() * (2 * hz - 8);
    if (Math.abs(z) < 3 && x < -38) continue; // spawn lane
    if (!clear(x, z, 2)) continue;
    placed++;
    const n = 1 + Math.floor(R() * 3);
    for (let i = 0; i < n; i++) {
      const ox = i === 1 ? 1.25 : 0;
      const oz = i === 2 ? 1.25 : 0;
      half.push(C(x + ox, z + oz, 1.2, 1.2, 0, 1.2, 'crate', Math.floor(R() * 3)));
    }
    if (n > 1 && R() < 0.5) half.push(C(x, z, 1.2, 1.2, 1.2, 1.2, 'crate', Math.floor(R() * 3)));
  }
  // rocks along the edges
  for (let k = 0; k < 60 && placed < 15; k++) {
    const x = -50 + R() * 40;
    const z = (R() < 0.5 ? -1 : 1) * (hz - 3 - R() * 6);
    if (!clear(x, z, 2)) continue;
    placed++;
    const sx = 2 + R() * 2.5;
    const sz = 2 + R() * 2;
    half.push(C(x, z, sx, sz, 0, 1.2 + R() * 1.6, 'rock', Math.floor(R() * 3)));
  }

  const mirror = (b: Box): Box => ({ ...b, min: [-b.max[0], b.min[1], b.min[2]], max: [-b.min[0], b.max[1], b.max[2]] });
  const boxes = [...mid, ...half, ...half.map(mirror)];

  const spawns: [V3[], V3[]] = [[], []];
  for (let i = 0; i < 4; i++) {
    const z = (i - 1.5) * 3.2;
    spawns[0].push([-48, 0, z]);
    spawns[1].push([48, 0, z]);
  }

  // broadphase
  const cells = new Map<number, number[]>();
  const key = (cx: number, cz: number) => (cx + 64) * 256 + (cz + 64);
  boxes.forEach((b, i) => {
    for (let cx = Math.floor(b.min[0] / 4); cx <= Math.floor(b.max[0] / 4); cx++)
      for (let cz = Math.floor(b.min[2] / 4); cz <= Math.floor(b.max[2] / 4); cz++) {
        const k = key(cx, cz);
        const l = cells.get(k);
        if (l) l.push(i);
        else cells.set(k, [i]);
      }
  });

  // walkable grid (1 m), for the computer players
  const gw = hx * 2;
  const gd = hz * 2;
  const walk = new Uint8Array(gw * gd).fill(1);
  for (const b of boxes) {
    if (b.min[1] > 1.0 || b.max[1] < 0.5) continue; // overhead or flat: doesn't block walking
    for (let x = Math.floor(b.min[0] - 0.45 + hx); x <= Math.floor(b.max[0] + 0.45 + hx); x++)
      for (let z = Math.floor(b.min[2] - 0.45 + hz); z <= Math.floor(b.max[2] + 0.45 + hz); z++) if (x >= 0 && z >= 0 && x < gw && z < gd) walk[z * gw + x] = 0;
  }
  return { id, name: pal.name, hx, hz, boxes, spawns, palette: pal.p, cells, walk, gw, gd };
}

export const MAP_NAMES: Record<number, string> = { 1: PALETTES[1]!.name, 2: PALETTES[2]!.name };

/** Boxes near a point (within the 4 m cells overlapping the given radius). */
function near(map: MapDef, x: number, z: number, r: number, out: Set<number>) {
  out.clear();
  for (let cx = Math.floor((x - r) / 4); cx <= Math.floor((x + r) / 4); cx++)
    for (let cz = Math.floor((z - r) / 4); cz <= Math.floor((z + r) / 4); cz++) {
      const l = map.cells.get((cx + 64) * 256 + (cz + 64));
      if (l) for (const i of l) out.add(i);
    }
  return out;
}
const scratch = new Set<number>();

export interface Body {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
}
export const RADIUS = 0.32;
/**
 * Moves a standing body (a box RADIUS wide, `h` tall) by its velocity with collision: axis by axis, stepping
 * up ledges under 0.45 m (stairs, kerbs), landing on tops, bumping heads on ceilings.
 */
export function move(map: MapDef, b: Body, h: number, dt: number) {
  const ids = near(map, b.x, b.z, 3, scratch);
  const hits = (x: number, y: number, z: number) => {
    for (const i of ids) {
      const o = map.boxes[i]!;
      if (x + RADIUS > o.min[0] && x - RADIUS < o.max[0] && z + RADIUS > o.min[2] && z - RADIUS < o.max[2] && y + h > o.min[1] && y < o.max[1]) return o;
    }
    return null;
  };
  // horizontal, one axis at a time, with step-up
  for (const ax of [0, 2] as const) {
    const d = (ax === 0 ? b.vx : b.vz) * dt;
    if (!d) continue;
    const nx = ax === 0 ? b.x + d : b.x;
    const nz = ax === 2 ? b.z + d : b.z;
    const o = hits(nx, b.y, nz);
    if (!o) {
      b.x = nx;
      b.z = nz;
      continue;
    }
    const step = o.max[1] - b.y;
    if (b.onGround && step > 0 && step <= 0.45 && !hits(nx, o.max[1] + 0.01, nz)) {
      b.x = nx;
      b.z = nz;
      b.y = o.max[1] + 0.001;
      continue;
    }
    if (ax === 0) b.vx = 0;
    else b.vz = 0;
  }
  // vertical
  b.vy -= 20 * dt;
  const ny = b.y + b.vy * dt;
  b.onGround = false;
  if (ny <= 0) {
    b.y = 0;
    b.vy = 0;
    b.onGround = true;
  } else {
    const o = hits(b.x, ny, b.z);
    if (o) {
      if (b.vy <= 0) {
        b.y = o.max[1] + 0.001;
        b.onGround = true;
      }
      b.vy = 0;
    } else b.y = ny;
    // standing on something just below? (so walking off a ledge works, and standing still stays grounded)
    if (!b.onGround && b.vy <= 0 && hits(b.x, b.y - 0.03, b.z)) b.onGround = true;
  }
  b.x = Math.max(-map.hx + RADIUS, Math.min(map.hx - RADIUS, b.x));
  b.z = Math.max(-map.hz + RADIUS, Math.min(map.hz - RADIUS, b.z));
}

/** Ray against the map's boxes and the ground. Returns the distance and the surface normal, or null. */
export function raycast(map: MapDef, o: V3, d: V3, maxT: number): { t: number; n: V3; box: Box | null } | null {
  let best = maxT;
  let n: V3 = [0, 1, 0];
  let hitBox: Box | null = null;
  if (d[1] < 0) {
    const t = -o[1] / d[1];
    if (t > 0 && t < best) ((best = t), (n = [0, 1, 0]));
  }
  // walk the 4 m cells along the ray (coarse but robust): gather candidate boxes
  const cand = new Set<number>();
  const steps = Math.ceil(Math.min(best, maxT) / 2) + 1;
  for (let k = 0; k <= steps; k++) {
    const t = Math.min(best, (k / steps) * Math.min(best, maxT));
    const x = o[0] + d[0] * t;
    const z = o[2] + d[2] * t;
    const l = map.cells.get((Math.floor(x / 4) + 64) * 256 + (Math.floor(z / 4) + 64));
    if (l) for (const i of l) cand.add(i);
  }
  for (const i of cand) {
    const b = map.boxes[i]!;
    let t0 = 0;
    let t1 = best;
    let axis = -1;
    let sign = 1;
    let ok = true;
    for (let a = 0; a < 3; a++) {
      const inv = 1 / (d[a] || 1e-12);
      let tn = (b.min[a]! - o[a]!) * inv;
      let tf = (b.max[a]! - o[a]!) * inv;
      let s = -1;
      if (tn > tf) ((tn = [tf, (tf = tn)][0]!), (s = 1));
      if (tn > t0) ((t0 = tn), (axis = a), (sign = s));
      if (tf < t1) t1 = tf;
      if (t0 > t1) {
        ok = false;
        break;
      }
    }
    if (ok && axis >= 0 && t0 < best && t0 > 0) {
      best = t0;
      n = [0, 0, 0];
      n[axis] = sign;
      hitBox = b;
    }
  }
  return best < maxT ? { t: best, n, box: hitBox } : null;
}

/** Can a see b? (eye to eye, through nothing solid) */
export function los(map: MapDef, a: V3, b: V3) {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(d[0], d[1], d[2]) || 1;
  return !raycast(map, a, [d[0] / L, d[1] / L, d[2] / L], L - 0.05);
}

/** Path over the walkable grid (A*, 8 directions). Returns world points, or null. */
export function path(map: MapDef, from: V3, to: V3, maxNodes = 4000): V3[] | null {
  const { gw, gd, walk } = map;
  const cell = (x: number, z: number) => [Math.max(0, Math.min(gw - 1, Math.floor(x + map.hx))), Math.max(0, Math.min(gd - 1, Math.floor(z + map.hz)))] as const;
  const free = (cx: number, cz: number) => cx >= 0 && cz >= 0 && cx < gw && cz < gd && walk[cz * gw + cx] === 1;
  let [sx, sz] = cell(from[0], from[2]);
  const [tx, tz] = cell(to[0], to[2]);
  if (!free(sx, sz)) {
    // nudge out of a blocked start cell
    outer: for (let r = 1; r < 4; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (free(sx + dx, sz + dz)) ((sx += dx), (sz += dz));
    if (!free(sx, sz)) return null;
  }
  const start = sz * gw + sx;
  const goal = tz * gw + tx;
  const g = new Map<number, number>([[start, 0]]);
  const came = new Map<number, number>();
  const open: [number, number][] = [[0, start]];
  const h = (i: number) => Math.hypot((i % gw) - tx, Math.floor(i / gw) - tz);
  let closest = start;
  let closestH = h(start);
  let n = 0;
  while (open.length && n++ < maxNodes) {
    // small binary-heap-free open list: pick the best (lists stay short with the node cap)
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i]![0] < open[bi]![0]) bi = i;
    const [, cur] = open.splice(bi, 1)[0]!;
    if (cur === goal) {
      closest = cur;
      break;
    }
    const cx = cur % gw;
    const cz = Math.floor(cur / gw);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        if (!dx && !dz) continue;
        const nx = cx + dx;
        const nz = cz + dz;
        if (!free(nx, nz)) continue;
        if (dx && dz && (!free(cx + dx, cz) || !free(cx, cz + dz))) continue; // no corner cutting
        const ni = nz * gw + nx;
        const ng = g.get(cur)! + (dx && dz ? 1.414 : 1);
        if (ng < (g.get(ni) ?? Infinity)) {
          g.set(ni, ng);
          came.set(ni, cur);
          const hh = h(ni);
          if (hh < closestH) ((closestH = hh), (closest = ni));
          open.push([ng + hh, ni]);
        }
      }
  }
  const pts: V3[] = [];
  for (let c: number | undefined = closest; c !== undefined && c !== start; c = came.get(c)) pts.push([(c % gw) - map.hx + 0.5, 0, Math.floor(c / gw) - map.hz + 0.5]);
  pts.reverse();
  // thin it: keep every 3rd point (the mover steers between them)
  return pts.filter((_, i) => i % 3 === 2 || i === pts.length - 1);
}

const cellKeys = (b: Box) => {
  const out: number[] = [];
  for (let cx = Math.floor(b.min[0] / 4); cx <= Math.floor(b.max[0] / 4); cx++) for (let cz = Math.floor(b.min[2] / 4); cz <= Math.floor(b.max[2] / 4); cz++) out.push((cx + 64) * 256 + (cz + 64));
  return out;
};
/** Adds a box during play (a deployed shield wall); returns its index. */
export function addBox(map: MapDef, b: Box) {
  const i = map.boxes.length;
  map.boxes.push(b);
  for (const k of cellKeys(b)) {
    const l = map.cells.get(k);
    if (l) l.push(i);
    else map.cells.set(k, [i]);
  }
  return i;
}
/** Takes a box added with addBox out of play (its slot stays, collapsed, so other indices keep). */
export function removeBox(map: MapDef, i: number) {
  const b = map.boxes[i];
  if (!b) return;
  for (const k of cellKeys(b)) {
    const l = map.cells.get(k);
    const j = l?.indexOf(i) ?? -1;
    if (l && j >= 0) l.splice(j, 1);
  }
  b.min = [0, -50, 0];
  b.max = [0, -50, 0];
}
