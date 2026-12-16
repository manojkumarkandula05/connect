/**
 * Shared ball physics for the skill games (Hoop Shot, Cup Pong, Carrom), so a ball or a coin behaves the
 * same way everywhere: gravity, restitution on every contact, and friction that couples a ball's spin
 * to its travel. A ball carries backspin (`spin`, rad/s about its sideways axis; negative is backspin) and
 * sidespin (`side`, rad/s about the vertical axis). Positive spin is topspin. On a bounce, the contact patch grips the surface:
 * slip between the ball's speed and its spin is traded the way a solid sphere trades it (2/7 to travel,
 * 5/7 to spin), so backspin checks a ball up and sidespin kicks it sideways. In flight, spin curves the
 * path a little (the Magnus effect). Pen Duel keeps its own rigid-body pen model in penphysics.ts.
 */
export interface Ball3 {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spin: number;
  side?: number;
}

/** Free flight: gravity, plus a gentle Magnus curve from spin (k is how much spin bends the path). */
export function fly(b: Ball3, dt: number, g: number, k = 0) {
  if (k) {
    // backspin lifts, sidespin swerves; both scale with forward speed
    b.vy += -b.spin * k * Math.abs(b.vz) * dt * 0.01;
    b.vx += (b.side ?? 0) * k * Math.abs(b.vz) * dt * 0.01;
  }
  b.vy -= g * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.z += b.vz * dt;
}

/** Bounce on a flat surface (normal up) at height `top` for a ball of radius r. Returns the impact speed. */
export function bounceFlat(b: Ball3, top: number, r: number, e: number, grip: number) {
  if (b.y >= top + r || b.vy >= 0) return 0;
  const impact = -b.vy;
  b.y = top + r;
  b.vy = impact * e;
  // forward: slip = travel - spin·r (spin positive is topspin). A solid sphere trades it 2/7 : 5/7.
  const slip = b.vz - b.spin * r;
  const f = Math.min(1, grip * (1 + impact / 400));
  b.vz -= (slip * f * 2) / 7;
  b.spin += (slip * f * 5) / 7 / r;
  // sideways: sidespin kicks the ball off line, and grip takes some of the sideways speed
  const sideSlip = b.vx - (b.side ?? 0) * r * 0.5;
  b.vx -= (sideSlip * f * 2) / 7;
  if (b.side) b.side *= 1 - f * 0.5;
  return impact;
}

/**
 * Contact with a ring (a rim or cup lip) of radius R in the horizontal plane at (cx, cy, cz), for a ball of
 * radius r. Pushes the ball out and reflects it with restitution e; backspin softens the rebound, so a
 * well-spun shot that touches the rim tends to drop. Returns the normal speed (negative when it hit).
 */
export function ringContact(b: Ball3, cx: number, cy: number, cz: number, R: number, r: number, e: number) {
  const dx = b.x - cx;
  const dz = b.z - cz;
  const dh = Math.hypot(dx, dz) || 0.0001;
  const px = cx + (dx / dh) * R;
  const pz = cz + (dz / dh) * R;
  const nx = b.x - px;
  const ny = b.y - cy;
  const nz = b.z - pz;
  const d = Math.hypot(nx, ny, nz);
  if (d >= r || d < 1e-6) return 0;
  const ux = nx / d, uy = ny / d, uz = nz / d;
  const vn = b.vx * ux + b.vy * uy + b.vz * uz;
  if (vn < 0) {
    // backspin takes energy out of the bounce (the ball grips the rim and dies on it)
    const soft = Math.max(0, Math.min(0.35, (-b.spin * r) / (Math.hypot(b.vx, b.vy, b.vz) + 1) * 0.35));
    const k = 1 + e * (1 - soft);
    b.vx -= k * vn * ux;
    b.vy -= k * vn * uy;
    b.vz -= k * vn * uz;
    b.spin *= 0.6;
  }
  b.x = px + ux * r;
  b.y = cy + uy * r;
  b.z = pz + uz * r;
  return vn;
}

/** A flat wall facing -z (a backboard) at z = wz: reflects z with restitution, spin turns into a drop. */
export function wallZ(b: Ball3, wz: number, r: number, e: number) {
  if (b.vz <= 0 || b.z + r < wz) return 0;
  const impact = b.vz;
  b.z = wz - r;
  b.vz = -impact * e;
  // backspin against a board pulls the ball down (why a bank shot works)
  b.vy += b.spin * r * 0.25;
  b.spin *= 0.5;
  return impact;
}

// ---------- 2D (Carrom): discs sliding on a board ----------

export interface Disc {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  m: number;
}

/** Sliding friction: speed drops by `mu` per second. Returns false once the disc has stopped. */
export function slide(b: Disc, dt: number, mu: number, rest = 0.004) {
  const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
  if (v < rest) {
    b.vx = 0;
    b.vy = 0;
    return false;
  }
  const nv = Math.max(0, v - mu * dt);
  b.vx *= nv / v;
  b.vy *= nv / v;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  return true;
}

/** Elastic-ish collision between two discs with restitution e. Returns true if they struck. */
export function collide(a: Disc, c: Disc, e: number) {
  const dx = c.x - a.x;
  const dy = c.y - a.y;
  const rr = a.r + c.r;
  const d2 = dx * dx + dy * dy;
  if (d2 >= rr * rr || d2 === 0) return false;
  const d = Math.sqrt(d2);
  const nx = dx / d;
  const ny = dy / d;
  const rel = (a.vx - c.vx) * nx + (a.vy - c.vy) * ny;
  const overlap = rr - d;
  const tm = a.m + c.m;
  a.x -= nx * overlap * (c.m / tm);
  a.y -= ny * overlap * (c.m / tm);
  c.x += nx * overlap * (a.m / tm);
  c.y += ny * overlap * (a.m / tm);
  if (rel <= 0) return false;
  const imp = ((1 + e) * rel) / tm;
  a.vx -= imp * c.m * nx;
  a.vy -= imp * c.m * ny;
  c.vx += imp * a.m * nx;
  c.vy += imp * a.m * ny;
  return true;
}
