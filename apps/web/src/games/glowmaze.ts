import { particles, popups, rng, roundRect, shaker, text, type CreateGame, type Game, type Input, type Rng } from './core';
import { palette } from './palette';
import { sfx } from './audio';
import { skin } from './skins';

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
  let dying = 0;
  let eatenDots = 0;
  let fruit: { x: number; y: number; t: number; kind: number } | null = null;
  const FRUITS = ['#ff5d73', '#ffb703', '#8ac926', '#c77dff'];
  const fx = particles();
  const pops = popups();
  const shake = shaker();
  const cx = (x: number) => x * C + C / 2;
  const cy = (y: number) => TOP + y * C + C / 2;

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
    fruit = null;
    eatenDots = 0;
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

  const game: Game = {
    width: COLS * C,
    height: ROWS * C + TOP + 24,
    score: 0,
    over: false,
    bg: P.bg,
    update(dt: number, input: Input) {
      fx.update(dt);
      pops.update(dt);
      shake.update(dt);
      if (dying) {
        dying += dt;
        if (dying > 1.3) {
          dying = 0;
          if (lives <= 0) game.over = true;
          else reset();
        }
        return;
      }
      if (fruit && (fruit.t -= dt) <= 0) fruit = null;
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
      if (dots.delete(k)) {
        game.score += 10;
        sfx('tick', 0.25);
        eatenDots++;
        if ((eatenDots === 60 || eatenDots === 140) && !fruit) fruit = { x: 9, y: 15, t: 9, kind: (level - 1) % FRUITS.length };
        while (fruit && !open(fruit.x, fruit.y)) fruit.y--;
      }
      if (fruit && hero.x === fruit.x && hero.y === fruit.y) {
        const pts = 100 * level + 200;
        game.score += pts;
        sfx('coin');
        fx.burst(cx(fruit.x), cy(fruit.y), [FRUITS[fruit.kind]!, '#fff'], 20, 110, { shape: 'star' });
        pops.add(cx(fruit.x), cy(fruit.y) - 10, `+${pts}`, FRUITS[fruit.kind]!, 10);
        fruit = null;
      }
      if (sparks.delete(k)) {
        game.score += 50;
        sfx('power');
        shake.kick(3);
        fx.burst(cx(hero.x), cy(hero.y), [P.gold, '#fff'], 18, 120);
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
            const wp = pos(w);
            sfx('capture');
            fx.burst(cx(wp.x), cy(wp.y), ['#6d83f2', '#fff'], 16, 120);
            pops.add(cx(wp.x), cy(wp.y) - 8, `${200 * chainEat}`, '#fff', 10);
            shake.kick(2);
            w.eaten = 3;
            w.scared = 0;
          } else {
            lives--;
            dying = 0.0001;
            shake.kick(8);
            sfx('hit');
            navigator.vibrate?.(90);
            const hp = pos(hero);
            fx.burst(cx(hp.x), cy(hp.y), [P.accent, '#fff'], 30, 140, { life: 1 });
            return;
          }
        }
      }
      if (!dots.size && !sparks.size) {
        level++;
        game.score += 500;
        pops.add(game.width / 2, game.height / 2, `LEVEL ${level}`, P.gold, 16);
        sfx('level');
        fx.burst(game.width / 2, game.height / 2, [P.gold, P.accent, '#fff'], 40, 180, { shape: 'star', life: 1.1 });
        R = rng(seed + level * 7919);
        build();
      }
    },
    draw(g: CanvasRenderingContext2D, t: number) {
      g.fillStyle = P.bg;
      g.fillRect(-10, -10, game.width + 20, game.height + 20);
      text(g, `LEVEL ${level}`, 6, 11, 10, P.dim);
      text(g, `${dots.size} left`, game.width / 2, 11, 10, P.dim, 'center');
      for (let i = 0; i < lives; i++) {
        g.fillStyle = P.accent;
        roundRect(g, game.width - 14 - i * 14, 5, 10, 10, 3);
        g.fill();
      }
      if (fright) {
        g.fillStyle = '#6d83f2';
        g.fillRect(0, game.height - 6, (game.width * fright) / Math.max(3, 7 - level * 0.5), 3);
      }
      const o = shake.offset();
      g.save();
      g.translate(o.x, TOP + o.y);
      const glow = 0.5 + Math.sin(t * 2) * 0.15;
      g.fillStyle = theme.dark ? 'rgba(120,200,255,0.16)' : 'rgba(40,80,140,0.16)';
      g.strokeStyle = theme.dark ? `rgba(140,210,255,${glow})` : `rgba(40,80,140,${glow * 0.9})`;
      if (theme.dark) {
        g.shadowColor = 'rgba(120,200,255,0.6)';
        g.shadowBlur = 6;
      }
      g.lineWidth = 1;
      for (let y = 0; y < ROWS; y++)
        for (let x = 0; x < COLS; x++)
          if (maze[y]![x]) {
            roundRect(g, x * C + 1.5, y * C + 1.5, C - 3, C - 3, 3);
            g.fill();
            g.stroke();
          }
      g.shadowBlur = 0;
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
      if (fruit) {
        const fxp = fruit.x * C + C / 2;
        const fyp = fruit.y * C + C / 2 + Math.sin(t * 5) * 1.2;
        g.globalAlpha = fruit.t < 2 ? 0.4 + 0.6 * Math.abs(Math.sin(t * 10)) : 1;
        g.fillStyle = FRUITS[fruit.kind]!;
        g.beginPath();
        g.arc(fxp, fyp, 5, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#3f9b3a';
        g.fillRect(fxp - 1, fyp - 8, 2, 4);
        g.globalAlpha = 1;
      }
      for (const w of wisps) {
        if (w.eaten > 0) {
          // eyes drifting home
          const p = pos(w);
          g.fillStyle = '#fff';
          g.fillRect(p.x * C + C / 2 - 3, p.y * C + C / 2 - 2, 2, 2);
          g.fillRect(p.x * C + C / 2 + 1, p.y * C + C / 2 - 2, 2, 2);
          continue;
        }
        if (dying) continue;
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
      const sc = dying ? Math.max(0, 1 - dying) : 1 + Math.sin(t * 14) * 0.06 * (hero.dx || hero.dy ? 1 : 0);
      const glowCol = ({ magenta: '#ff2bd6', lime: '#b6ff3b', amber: '#ffb020' } as Record<string, string>)[skin('glowmaze', 'glow')] ?? P.accent;
      g.shadowColor = glowCol;
      g.shadowBlur = 8 + Math.sin(t * 4) * 3;
      g.fillStyle = glowCol;
      roundRect(g, hx - 6 * sc, hy - 6 * sc, 12 * sc, 12 * sc, 4 * sc);
      g.fill();
      g.shadowBlur = 0;
      g.fillStyle = '#111';
      const lx = hero.dx * 1.5;
      const ly = hero.dy * 1.5;
      g.fillRect(hx - 3 + lx, hy - 2 + ly, 2, 3);
      g.fillRect(hx + 1 + lx, hy - 2 + ly, 2, 3);
      g.restore();
      g.save();
      g.translate(o.x, o.y);
      fx.draw(g);
      pops.draw(g);
      g.restore();
      if (pause > 0 && !game.over) text(g, pause > 0.6 ? 'READY' : 'GO!', game.width / 2, TOP + 12.5 * C, 12 + (pause < 0.6 ? 4 : 0), P.gold, 'center');
    },
  };
  return game;
};
