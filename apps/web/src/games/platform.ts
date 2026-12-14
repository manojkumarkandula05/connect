/** Tile collision for the side-scrolling games: moves a box and stops it at solid tiles. */
export interface Body {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
}

export function moveBody(b: Body, dt: number, solid: (tx: number, ty: number) => boolean, T: number) {
  const out = { ground: false, wall: 0, head: null as null | { tx: number; ty: number }, landedOn: null as null | { tx: number; ty: number } };
  // Horizontal
  b.x += b.vx * dt;
  {
    const top = Math.floor(b.y / T);
    const bottom = Math.floor((b.y + b.h - 0.01) / T);
    if (b.vx > 0) {
      const tx = Math.floor((b.x + b.w) / T);
      for (let ty = top; ty <= bottom; ty++)
        if (solid(tx, ty)) {
          b.x = tx * T - b.w;
          b.vx = 0;
          out.wall = 1;
          break;
        }
    } else if (b.vx < 0) {
      const tx = Math.floor(b.x / T);
      for (let ty = top; ty <= bottom; ty++)
        if (solid(tx, ty)) {
          b.x = (tx + 1) * T;
          b.vx = 0;
          out.wall = -1;
          break;
        }
    }
  }
  // Vertical
  b.y += b.vy * dt;
  {
    const left = Math.floor(b.x / T);
    const right = Math.floor((b.x + b.w - 0.01) / T);
    if (b.vy > 0) {
      const ty = Math.floor((b.y + b.h) / T);
      for (let tx = left; tx <= right; tx++)
        if (solid(tx, ty)) {
          b.y = ty * T - b.h;
          out.ground = true;
          out.landedOn = { tx, ty };
          break;
        }
    } else if (b.vy < 0) {
      const ty = Math.floor(b.y / T);
      // Prefer the tile under the box's centre when hitting a ceiling.
      const order = [Math.floor((b.x + b.w / 2) / T), left, right];
      for (const tx of order)
        if (solid(tx, ty)) {
          b.y = (ty + 1) * T;
          b.vy = 0;
          out.head = { tx, ty };
          break;
        }
    }
  }
  return out;
}

export const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
