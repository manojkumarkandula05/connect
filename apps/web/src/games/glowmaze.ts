import { rng, roundRect, text, type CreateGame, type Input, type Rng } from './core';
import { palette } from './palette';

/** Glowmaze: clear every dot while four wisps hunt you. Sparks turn the tables. Each level is a new maze. */
export const COLS = 19;
export const ROWS = 21;
const C = 14;
const TOP = 22;

export function makeMaze(R: Rng) {
  // 1 = wall. Cells at odd coordinates; carve the left half with a random walk, mirror it, then add loops.
  const m = Array.from({ length: ROWS }, () => Array(COLS).fill(1));
  const seen = new Set<string>();
  const stack: [number, number][] = [[1, 1]];
  seen.add('1,1');
  m[1]![1] = 0;
  while (stack.length) {
    const [x, y] = stack[stack.length - 1]!;
    const options = ([[2, 0], [-2, 0], [0, 2], [0, -2]] as const).filter(([dx, dy]) => {
      const nx = x + dx;
      const ny = y + dy;
      return nx >= 1 && nx <= 9 && ny >= 1 && ny <= ROWS - 2 && !seen.has(`${nx},${ny}`);
    });
    if (!options.length) {
      stack.pop();
      continue;
    }
    const [dx, dy] = R.pick(options);
    m[y + dy / 2]![x + dx / 2] = 0;
    m[y + dy]![x + dx] = 0;
    seen.add(`${x + dx},${y + dy}`);
    stack.push([x + dx, y + dy]);
  }
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < 9; x++) m[y]![COLS - 1 - x] = m[y]![x];
  // Braid: open walls next to dead ends so there are loops to escape through.
  for (let y = 1; y < ROWS - 1; y += 2)
    for (let x = 1; x <= 9; x += 2) {
      const walls = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).filter(([dx, dy]) => m[y + dy]![x + dx] === 1);
      if (walls.length >= 3 || R.chance(0.12)) {
        const opts = walls.filter(([dx, dy]) => x + dx * 2 > 0 && x + dx * 2 < COLS - 1 && y + dy * 2 > 0 && y + dy * 2 < ROWS - 1);
        if (opts.length) {
          const [dx, dy] = R.pick(opts);
          m[y + dy]![x + dx] = 0;
          m[y + dy]![COLS - 1 - (x + dx)] = 0;
        }
      }
    }
  // The wisps' house in the middle: walled in (rows 8/12, columns 6/12) with a door on top that only wisps
  // use, and a corridor all the way round it so every part of the maze stays connected.
  for (let y = 7; y <= 13; y++)
    for (let x = 5; x <= 13; x++) {
      const ring = y === 7 || y === 13 || x === 5 || x === 13;
      const wall = y === 8 || y === 12 || x === 6 || x === 12;
      m[y]![x] = ring ? 0 : wall ? 1 : 0;
    }
  m[DOOR.y]![DOOR.x] = 0;
  return m;
}
export const DOOR = { x: 9, y: 8 };
/** The house and its door: wisps only. */
export const inHouse = (x: number, y: number) => y >= 8 && y <= 12 && x >= 6 && x <= 12;

export const create: CreateGame = (seed, theme) => {
  const P = palette(theme);
  let level = 1;
  let R = rng(seed);
  let maze = makeMaze(R);
  let dots = new Set<string>();
  let sparks = new Set<string>();
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < COLS && y < ROWS && maze[y]![x] === 0;
  type Mover = { x: number; y: number; px: number; py: number; dx: number; dy: number; t: number };
  const mover = (x: number, y: number): Mover => ({ x, y, px: x, py: y, dx: 0, dy: 0, t: 1 });
  let hero = mover(9, 15);
  let want = { dx: 0, dy: 0 };
  const WISP_COLORS = [P.danger, P.pink, P.blue, P.orange];
  type Wisp = Mover & { kind: number; scared: number; eaten: number; wait: number };
  let wisps: Wisp[] = [];
  let lives = 3;
  let fright = 0;
  let chainEat = 0;
  let pause = 1;

  const reset = () => {
    hero = mover(9, 15);
    while (!open(hero.x, hero.y)) hero.y--;
    hero.px = hero.x;
    hero.py = hero.y;
    want = { dx: 0, dy: 0 };
    wisps = [0, 1, 2, 3].map((k) => ({ ...mover(8 + (k % 3), 10), kind: k, scared: 0, eaten: 0, wait: 1.5 + k * 3 }));
    pause = 1.2;
  };
  const build = () => {
    maze = makeMaze(R);
    dots = new Set();
    sparks = new Set();
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) if (maze[y]![x] === 0 && !inHouse(x, y)) dots.add(`${x},${y}`);
    for (const [x, y] of [[1, 1], [COLS - 2, 1], [1, ROWS - 2], [COLS - 2, ROWS - 2]] as const) {
      dots.delete(`${x},${y}`);
      sparks.add(`${x},${y}`);
    }
    reset();
  };
  build();

  const heroOpen = (x: number, y: number) => open(x, y) && !inHouse(x, y);
  const step = (m: Mover, speed: number, dt: number, choose: (m: Mover) => void, can = open) => {
    m.t += speed * dt;
    while (m.t >= 1) {
      m.t -= 1;
      m.px = m.x;
      m.py = m.y;
      choose(m);
      if (can(m.x + m.dx, m.y + m.dy)) {
        m.x += m.dx;
        m.y += m.dy;
      } else {
        m.dx = 0;
        m.dy = 0;
        m.t = 1;
        break;
      }
    }
  };
  const pos = (m: Mover) => ({ x: m.px + (m.x - m.px) * Math.min(1, m.t), y: m.py + (m.y - m.py) * Math.min(1, m.t) });

  const game = {
    width: COLS * C,
    height: ROWS * C + TOP,
    score: 0,
    over: false,
    update(dt: number, input: Input) {
      for (const [k, dx, dy] of [['left', -1, 0], ['right', 1, 0], ['up', 0, -1], ['down', 0, 1]] as const)
        if (input.pressed.has(k) || input.held.has(k)) want = { dx, dy };
      if (pause > 0) return void (pause -= dt);
      fright = Math.max(0, fright - dt);
      const speed = 6.5 + level * 0.3;
      step(hero, speed, dt, (m) => {
        if (heroOpen(m.x + want.dx, m.y + want.dy)) [m.dx, m.dy] = [want.dx, want.dy];
      }, heroOpen);
      // Instant turn-around, no need to wait for the next crossing.
      if (want.dx === -hero.dx && want.dy === -hero.dy && (want.dx || want.dy)) {
        [hero.x, hero.px] = [hero.px, hero.x];
        [hero.y, hero.py] = [hero.py, hero.y];
        hero.t = 1 - hero.t;
        hero.dx = want.dx;
        hero.dy = want.dy;
      }
      const k = `${hero.x},${hero.y}`;
      if (dots.delete(k)) game.score += 10;
      if (sparks.delete(k)) {
        game.score += 50;
        fright = Math.max(3, 7 - level * 0.5);
        chainEat = 0;
        wisps.forEach((w) => w.eaten || ((w.scared = 1), (w.dx = -w.dx), (w.dy = -w.dy)));
      }
      if (!fright) wisps.forEach((w) => (w.scared = 0));
      for (const w of wisps) {
        if (w.wait > 0) {
          w.wait -= dt;
          continue;
        }
        if (w.eaten > 0) {
          if ((w.eaten -= dt) <= 0) Object.assign(w, mover(9, 10), { eaten: 0, scared: 0 });
          continue;
        }
        const ws = w.scared ? 3.8 : 5.2 + level * 0.35;
        step(w, ws, dt, (m) => {
          const home = inHouse(m.x, m.y);
          const target = home
            ? { x: DOOR.x, y: DOOR.y - 1 } // leave the house through the door first
            : w.kind === 0 ? hero
            : w.kind === 1 ? { x: hero.x + want.dx * 4, y: hero.y + want.dy * 4 }
            : w.kind === 2 ? (Math.abs(w.x - hero.x) + Math.abs(w.y - hero.y) > 8 ? hero : { x: 0, y: ROWS })
            : { x: R.int(0, COLS), y: R.int(0, ROWS) };
          const opts = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).filter(([dx, dy]) => open(m.x + dx, m.y + dy) && (home || !inHouse(m.x + dx, m.y + dy)) && !(dx === -m.dx && dy === -m.dy && (m.dx || m.dy)));
          const all: (readonly [number, number])[] = opts.length ? opts : [[-m.dx, -m.dy]];
          const pick = w.scared && !home ? R.pick(all) : all.reduce((b, o) => (Math.hypot(m.x + o[0] - target.x, m.y + o[1] - target.y) < Math.hypot(m.x + b[0] - target.x, m.y + b[1] - target.y) ? o : b));
          [m.dx, m.dy] = pick;
        });
        const a = pos(hero);
        const b = pos(w);
        if (Math.hypot(a.x - b.x, a.y - b.y) < 0.7) {
          if (w.scared) {
            chainEat++;
            game.score += 200 * chainEat;
            w.eaten = 3;
            w.scared = 0;
          } else {
            lives--;
            if (lives <= 0) game.over = true;
            else reset();
            return;
          }
        }
      }
      if (!dots.size && !sparks.size) {
        level++;
        game.score += 500;
        R = rng(seed + level * 7919);
        build();
      }
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      g.fillStyle = P.bg;
      g.fillRect(0, 0, game.width, game.height);
      text(g, `LEVEL ${level}`, 6, 11, 10, P.dim);
      text(g, '●'.repeat(lives), game.width - 6, 11, 10, P.accent, 'right');
      g.save();
      g.translate(0, TOP);
      g.fillStyle = theme.dark ? 'rgba(120,200,255,0.16)' : 'rgba(40,80,140,0.16)';
      g.strokeStyle = theme.dark ? 'rgba(140,210,255,0.5)' : 'rgba(40,80,140,0.45)';
      g.lineWidth = 1;
      for (let y = 0; y < ROWS; y++)
        for (let x = 0; x < COLS; x++)
          if (maze[y]![x]) {
            roundRect(g, x * C + 1.5, y * C + 1.5, C - 3, C - 3, 3);
            g.fill();
            g.stroke();
          }
      // The wisps' door.
      g.fillStyle = P.pink;
      g.fillRect(DOOR.x * C + 1, DOOR.y * C + C / 2 - 1, C - 2, 2);
      g.fillStyle = P.ink;
      for (const d of dots) {
        const [x, y] = d.split(',').map(Number);
        g.fillRect(x! * C + C / 2 - 1, y! * C + C / 2 - 1, 2, 2);
      }
      for (const s of sparks) {
        const [x, y] = s.split(',').map(Number);
        g.fillStyle = P.gold;
        g.beginPath();
        g.arc(x! * C + C / 2, y! * C + C / 2, 3.5 + Math.sin(t * 8) * 1, 0, Math.PI * 2);
        g.fill();
      }
      for (const w of wisps) {
        if (w.eaten > 0) continue;
        const p = pos(w);
        const cx = p.x * C + C / 2;
        const cy = p.y * C + C / 2 + Math.sin(t * 6 + w.kind) * 0.8;
        const blink = fright < 1.5 && Math.floor(t * 8) % 2;
        g.fillStyle = w.scared ? (blink ? '#fff' : '#6d83f2') : WISP_COLORS[w.kind]!;
        g.beginPath();
        g.moveTo(cx, cy - 6.5);
        g.lineTo(cx + 6, cy);
        g.lineTo(cx, cy + 6.5);
        g.lineTo(cx - 6, cy);
        g.closePath();
        g.fill();
        g.fillStyle = '#fff';
        g.fillRect(cx - 3, cy - 2, 2, 2);
        g.fillRect(cx + 1, cy - 2, 2, 2);
      }
      const h = pos(hero);
      const hx = h.x * C + C / 2;
      const hy = h.y * C + C / 2;
      g.shadowColor = P.accent;
      g.shadowBlur = 8;
      g.fillStyle = P.accent;
      roundRect(g, hx - 6, hy - 6, 12, 12, 4);
      g.fill();
      g.shadowBlur = 0;
      g.fillStyle = '#111';
      const lx = hero.dx * 1.5;
      const ly = hero.dy * 1.5;
      g.fillRect(hx - 3 + lx, hy - 2 + ly, 2, 3);
      g.fillRect(hx + 1 + lx, hy - 2 + ly, 2, 3);
      g.restore();
      if (pause > 0 && !game.over) text(g, 'READY', game.width / 2, TOP + 12.5 * C, 12, P.gold, 'center');
    },
  };
  return game;
};
