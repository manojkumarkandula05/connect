import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { rng } from './core';
import { localPoint, opt, SEAT_COLORS, type BoardProps } from './net';
import { DESK_D, DESK_W, DT, MAX_DRAG, PEN_L, PEN_NAMES, PEN_R, PEN_STYLES, POWER, applyFlick, clonePen, overhang, planFlick, predict, resting, simulate, specOf, startPens, step, type Flick, type Pen, type Rules } from './penphysics';
import { Players, ResultPanel, TurnLine, resultText, useBot, useResult } from './TableKit';
import { sfx } from './audio';
import { addWon, locked, skin } from './skins';

/**
 * Pen Duel 3D: take turns flicking your pen to knock the other off the desk. Best of three rounds.
 * A move is the flick plus where both pens ended up (worked out by the player who flicked, so every
 * device shows the same result); the others replay the flick to animate it. Each pen handles like the
 * real thing (weight, grip, how it rolls), so a move also says which pens were on the desk.
 */
type End = [number, number, number, 0 | 1];
interface Move extends Flick {
  end: [End, End];
  /** The kinds of pen the shooter flicked with and against. */
  k?: [string, string];
  /** Whether the flicked pen touched the other one. */
  h?: 0 | 1;
}
const KINDS = ['classic', 'fountain', 'neon', 'pencil', 'marker', 'carbon'];
const kindOk = (k: unknown) => (typeof k === 'string' && KINDS.includes(k) ? k : 'classic');
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const toEnd = (p: Pen): End => [r4(p.x), r4(p.z), r4(p.a), p.fell ? 1 : 0];
const fromEnd = ([x, z, a, f]: End): Pen => ({ x, z, a, vx: 0, vz: 0, w: 0, fell: !!f });

interface Shot {
  n: number;
  seat: number;
  flick: Flick;
  before: Pen[];
  after: Pen[];
  roundOver: boolean;
  next: Pen[];
  /** Both pens went off in the same flick (the shooter loses the round). */
  both: boolean;
  /** Missed the other pen, and the house rule gives the rival two flicks. */
  bonus: boolean;
}

/**
 * The match from the moves. `kinds` is what this device knows of each seat's pen before they have played;
 * once a seat has flicked, everyone uses the pen it said it had.
 */
function replay(seed: number, logs: Move[][], left: boolean[], WIN: number, kinds0: [string, string], missRule: boolean) {
  const jitter = (round: number) => {
    const R = rng((seed ^ Math.imul(round + 3, 0x45d9f3b)) >>> 0);
    return () => R.next();
  };
  const startFor = (round: number) => {
    const j = jitter(round);
    const vals = Array.from({ length: 8 }, j);
    return startPens(round, (k) => vals[k]!);
  };
  const kinds: [string, string] = [...kinds0];
  const known = [false, false];
  const dress = (ps: Pen[], ks: readonly string[]) => ps.map((p, i) => ({ ...p, k: ks[i] }));
  let round = 0;
  const wins = [0, 0];
  let pens = dress(startFor(0), kinds);
  let turn = 0;
  const extra = [0, 0];
  const pos = [0, 0];
  let n = 0;
  let last: Shot | null = null;
  for (let g = 0; g < 400; g++) {
    if (wins[0]! >= WIN || wins[1]! >= WIN) break;
    const m = logs[turn]?.[pos[turn]!];
    if (!m || !Array.isArray(m.end)) break;
    pos[turn]!++;
    n++;
    const shooter = turn;
    // the pens as the shooter had them (so the animation matches their result exactly)
    const used: [string, string] = m.k ? [kindOk(m.k[0]), kindOk(m.k[1])] : [kinds[0], kinds[1]];
    kinds[shooter] = used[shooter]!;
    known[shooter] = true;
    if (!known[1 - shooter]) kinds[1 - shooter] = used[1 - shooter]!;
    const before = dress(pens, used);
    const after = dress(m.end.map(fromEnd), used);
    let roundOver = false;
    const both = after[turn]!.fell && after[1 - turn]!.fell;
    if (after[turn]!.fell) ((wins[1 - turn]! += 1), (roundOver = true));
    else if (after[1 - turn]!.fell) ((wins[turn]! += 1), (roundOver = true));
    let bonus = false;
    if (roundOver) {
      round++;
      pens = dress(startFor(round), kinds);
      turn = round % 2;
      extra[0] = extra[1] = 0;
    } else {
      pens = dress(after, kinds);
      if (extra[shooter]! > 0) extra[shooter]!--;
      else turn = 1 - turn;
      // house rule: a flick that never touches the other pen hands the rival two flicks in a row
      if (missRule && m.h === 0 && turn !== shooter) ((extra[turn] = 1), (bonus = true));
    }
    last = { n, seat: shooter, flick: { s: m.s, jx: m.jx, jz: m.jz }, before, after, roundOver, next: pens.map(clonePen), both, bonus };
  }
  const quit = left.findIndex((l) => l);
  const done = wins[0]! >= WIN || wins[1]! >= WIN || quit >= 0;
  const winners = quit >= 0 ? [1 - quit] : done ? [wins[0]! >= WIN ? 0 : 1] : [];
  return { round, wins, pens, turn, last, done, winners, n, kinds, extra: extra[turn]! };
}

// ---------- 3D scene ----------

type DeskKind = 'oak' | 'walnut' | 'marble' | 'glass';
function deskTexture(kind: DeskKind) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d')!;
  if (kind === 'marble') {
    g.fillStyle = '#eeeae4';
    g.fillRect(0, 0, c.width, c.height);
    // veins: layered wandering strokes
    for (let i = 0; i < 26; i++) {
      let x = Math.random() * c.width;
      let y = Math.random() * c.height;
      let a = Math.random() * Math.PI * 2;
      g.strokeStyle = `rgba(${90 + Math.random() * 60},${90 + Math.random() * 50},${100 + Math.random() * 50},${0.08 + Math.random() * 0.25})`;
      g.lineWidth = 0.6 + Math.random() * 2.2;
      g.beginPath();
      g.moveTo(x, y);
      for (let k = 0; k < 90; k++) {
        a += (Math.random() - 0.5) * 0.5;
        x += Math.cos(a) * 9;
        y += Math.sin(a) * 9;
        g.lineTo(x, y);
      }
      g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,0.25)';
    for (let i = 0; i < 400; i++) g.fillRect(Math.random() * c.width, Math.random() * c.height, 2, 2);
  } else if (kind === 'glass') {
    const grd = g.createLinearGradient(0, 0, c.width, c.height);
    grd.addColorStop(0, '#2a3640');
    grd.addColorStop(0.5, '#1c252c');
    grd.addColorStop(1, '#2f3e48');
    g.fillStyle = grd;
    g.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < 6; i++) {
      g.fillStyle = `rgba(255,255,255,${0.02 + Math.random() * 0.03})`;
      g.beginPath();
      const x = Math.random() * c.width;
      g.moveTo(x, 0);
      g.lineTo(x + 140, 0);
      g.lineTo(x - 60, c.height);
      g.lineTo(x - 200, c.height);
      g.fill();
    }
  } else {
    const dark = kind === 'walnut';
    g.fillStyle = dark ? '#5a3720' : '#b8814f';
    g.fillRect(0, 0, c.width, c.height);
    for (let y = 0; y < c.height; y += 2) {
      const v = Math.sin(y * 0.045 + Math.sin(y * 0.011) * 3) * 0.5 + 0.5;
      g.fillStyle = `rgba(${dark ? '30,16,6' : '90,52,22'},${0.08 + v * 0.18})`;
      g.fillRect(0, y, c.width, 2);
    }
    for (let i = 0; i < 70; i++) {
      const y = Math.random() * c.height;
      g.strokeStyle = `rgba(${dark ? '25,12,4' : '60,30,10'},${0.05 + Math.random() * 0.14})`;
      g.lineWidth = 1 + Math.random() * 2;
      g.beginPath();
      for (let x = 0; x <= c.width; x += 16) g.lineTo(x, y + Math.sin(x * 0.01 + i) * 6 + Math.sin(x * 0.003 + i * 2) * 10);
      g.stroke();
    }
    for (let k = 0; k < 3; k++) {
      const x = Math.random() * c.width;
      const y = Math.random() * c.height;
      for (let r = 26; r > 2; r -= 4) {
        g.strokeStyle = `rgba(70,35,12,${0.1 + (26 - r) / 120})`;
        g.beginPath();
        g.ellipse(x, y, r * 2.2, r * 0.8, 0, 0, Math.PI * 2);
        g.stroke();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

type PenStyle = 'classic' | 'fountain' | 'neon' | 'pencil' | 'marker' | 'carbon';
function makePen(color: string, style: PenStyle) {
  const group = new THREE.Group();
  const body = new THREE.Group(); // spins around its own axis when rolling
  group.add(body);
  const L = PEN_L;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, rotZ = Math.PI / 2) => {
    const m = new THREE.Mesh(geo, mat);
    m.rotation.z = rotZ;
    m.position.x = x;
    m.castShadow = true;
    m.receiveShadow = true;
    body.add(m);
    return m;
  };
  const metal = new THREE.MeshStandardMaterial({ color: '#d8dbe0', roughness: 0.18, metalness: 1 });
  const gold = new THREE.MeshStandardMaterial({ color: '#d4a542', roughness: 0.22, metalness: 1 });
  const lacquer = (c: string, extra: Partial<THREE.MeshPhysicalMaterialParameters> = {}) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.22, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08, ...extra });
  let glow: THREE.Color | null = null;
  if (style === 'pencil') {
    // hexagonal yellow barrel, sharpened wood cone, graphite tip, ferrule and eraser
    add(new THREE.CylinderGeometry(PEN_R, PEN_R, L * 0.74, 6), new THREE.MeshStandardMaterial({ color: '#f2b82e', roughness: 0.5 }), -L * 0.03);
    const cone = add(new THREE.ConeGeometry(PEN_R * 0.98, L * 0.14, 6), new THREE.MeshStandardMaterial({ color: '#e3c08f', roughness: 0.85 }), L * 0.41);
    cone.rotation.z = -Math.PI / 2;
    const lead = add(new THREE.ConeGeometry(PEN_R * 0.3, L * 0.045, 12), new THREE.MeshStandardMaterial({ color: '#2b2b2b', roughness: 0.4, metalness: 0.5 }), L * 0.49);
    lead.rotation.z = -Math.PI / 2;
    add(new THREE.CylinderGeometry(PEN_R * 1.04, PEN_R * 1.04, L * 0.07, 24), metal, -L * 0.43);
    add(new THREE.CylinderGeometry(PEN_R * 0.98, PEN_R * 0.98, L * 0.07, 24), new THREE.MeshStandardMaterial({ color: '#f39fa0', roughness: 0.9 }), -L * 0.49);
  } else if (style === 'marker') {
    const R2 = PEN_R * 1.35;
    add(new THREE.CylinderGeometry(R2, R2, L * 0.62, 32), lacquer('#f5f5f5', { roughness: 0.4 }), -L * 0.08);
    add(new THREE.CylinderGeometry(R2 * 1.08, R2 * 1.08, L * 0.3, 32), lacquer(color), L * 0.36);
    add(new THREE.SphereGeometry(R2 * 1.08, 24, 12), lacquer(color), L * 0.5);
    add(new THREE.CylinderGeometry(R2 * 1.02, R2 * 1.02, L * 0.06, 32), lacquer(color), -L * 0.42);
    const band = add(new THREE.CylinderGeometry(R2 * 1.005, R2 * 1.005, L * 0.12, 32), lacquer(color, { roughness: 0.5 }), -L * 0.1);
    band.scale.set(1, 1, 1);
  } else {
    const barrel =
      style === 'fountain' ? lacquer('#141414', { clearcoatRoughness: 0.03 }) :
      style === 'carbon' ? new THREE.MeshPhysicalMaterial({ color: '#1d1f22', roughness: 0.45, metalness: 0.6, clearcoat: 0.6, sheen: 1, sheenColor: new THREE.Color('#5a6068') }) :
      style === 'neon' ? new THREE.MeshPhysicalMaterial({ color: '#0e2a26', roughness: 0.1, transmission: 0.6, thickness: 0.2, emissive: new THREE.Color('#19f5c1'), emissiveIntensity: 0.6, clearcoat: 1 }) :
      lacquer(color);
    const trim = style === 'fountain' ? gold : metal;
    const grip = style === 'neon' ? new THREE.MeshStandardMaterial({ color: '#ff3fd8', emissive: '#ff3fd8', emissiveIntensity: 0.9, roughness: 0.4 }) : new THREE.MeshStandardMaterial({ color: style === 'carbon' ? '#0d0e10' : '#1f2226', roughness: 0.85 });
    add(new THREE.CylinderGeometry(PEN_R, PEN_R, L * 0.6, 32), barrel, -L * 0.05);
    add(new THREE.CylinderGeometry(PEN_R * 1.06, PEN_R * 1.06, L * 0.2, 32), grip, L * 0.33);
    if (style === 'fountain') {
      // gold nib: a flattened cone with a slit
      const nib = add(new THREE.ConeGeometry(PEN_R * 0.9, L * 0.14, 24), gold, L * 0.5);
      nib.rotation.z = -Math.PI / 2;
      nib.scale.set(1, 1, 0.45);
      for (const x of [-L * 0.2, L * 0.22]) add(new THREE.CylinderGeometry(PEN_R * 1.08, PEN_R * 1.08, L * 0.025, 32), gold, x);
    } else {
      add(new THREE.CylinderGeometry(PEN_R * 0.55, PEN_R, L * 0.08, 28), trim, L * 0.47);
      const tip = add(new THREE.ConeGeometry(PEN_R * 0.55, L * 0.05, 20), trim, L * 0.535);
      tip.rotation.z = -Math.PI / 2;
    }
    const capMat = style === 'classic' ? lacquer(new THREE.Color(color).multiplyScalar(0.7).getStyle()) : barrel;
    add(new THREE.CylinderGeometry(PEN_R * 1.1, PEN_R * 1.1, L * 0.12, 32), capMat, -L * 0.42);
    add(new THREE.SphereGeometry(PEN_R * 1.1, 24, 12), style === 'fountain' ? gold : capMat, -L * 0.48);
    const clip = new THREE.Mesh(new THREE.BoxGeometry(L * 0.26, 0.022, 0.045), trim);
    clip.position.set(-L * 0.3, PEN_R * 1.12, 0);
    clip.castShadow = true;
    body.add(clip);
    if (style === 'neon') glow = new THREE.Color('#19f5c1');
  }
  if (glow) {
    const light = new THREE.PointLight(glow, 1.2, 1.6, 2);
    light.position.y = 0.15;
    group.add(light);
  }
  // glow ring under the pen whose turn it is
  const ring = new THREE.Mesh(new THREE.RingGeometry(L * 0.56, L * 0.62, 64), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = -PEN_R + 0.004;
  group.add(ring);
  group.position.y = PEN_R;
  return { group, body, ring };
}

function makeArrow() {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: '#4cbb4f', transparent: true, opacity: 0.9, depthWrite: false });
  const shaft = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.09), mat);
  shaft.rotation.x = -Math.PI / 2;
  shaft.position.x = 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.17);
  shape.lineTo(0.3, 0);
  shape.lineTo(0, 0.17);
  shape.closePath();
  const head = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat);
  head.rotation.x = -Math.PI / 2;
  g.add(shaft, head);
  g.position.y = 0.01;
  g.visible = false;
  return { g, shaft, head, mat };
}

type Aim = { seat: number; s: number; dx: number; dz: number; guide?: ReturnType<typeof predict> };

/** The rival's pen for this match: one you have not won yet if there is one, picked from the match seed. */
function rivalPen(seed: number) {
  const order = PEN_STYLES.map((_, i) => PEN_STYLES[(i + (seed >>> 5)) % PEN_STYLES.length]!);
  return order.find((p) => locked('penfight', 'pen', p)) ?? order.find((p) => p !== skin('penfight', 'pen')) ?? 'classic';
}

interface Scene {
  set(pens: Pen[]): void;
  play(shot: Shot, onDone: () => void): void;
  setTurn(seat: number | null): void;
  aim(a: Aim | null): void;
  pick(nx: number, ny: number): { x: number; z: number } | null;
  dispose(): void;
}

function buildScene(host: HTMLDivElement, mySeat: number, dark: boolean): Scene {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  host.appendChild(renderer.domElement);
  renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;touch-action:none';

  const scene = new THREE.Scene();
  const bg = new THREE.Color(dark ? '#141210' : '#e9e4dc');
  scene.background = bg;
  scene.fog = new THREE.Fog(bg, 12, 26);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight(dark ? '#fff0dc' : '#fffaf2', dark ? '#2a2019' : '#8a7560', dark ? 0.55 : 0.85));
  const sun = new THREE.DirectionalLight('#ffffff', dark ? 1.7 : 1.9);
  sun.position.set(3, 8, 3.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 22 });
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 4;
  scene.add(sun);
  const lamp = new THREE.PointLight('#ffcf8a', dark ? 14 : 6, 9, 2);
  lamp.position.set(-2.6, 2.6, -1.6);
  scene.add(lamp);

  // Desk, in the chosen finish
  const deskKind = (['oak', 'walnut', 'marble', 'glass'].includes(skin('penfight', 'desk')) ? skin('penfight', 'desk') : 'oak') as DeskKind;
  const wood = deskTexture(deskKind);
  const edgeCol = { oak: '#8a5a33', walnut: '#3a2414', marble: '#d9d4cc', glass: '#3c5260' }[deskKind];
  const topMat =
    deskKind === 'marble' ? new THREE.MeshPhysicalMaterial({ map: wood, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 }) :
    deskKind === 'glass' ? new THREE.MeshPhysicalMaterial({ map: wood, roughness: 0.04, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.02, reflectivity: 1 }) :
    new THREE.MeshPhysicalMaterial({ map: wood, roughness: deskKind === 'walnut' ? 0.32 : 0.45, clearcoat: deskKind === 'walnut' ? 0.8 : 0.3, clearcoatRoughness: 0.2 });
  const sideMat = new THREE.MeshStandardMaterial({ color: edgeCol, roughness: deskKind === 'glass' ? 0.1 : 0.6, metalness: deskKind === 'glass' ? 0.4 : 0 });
  const top = new THREE.Mesh(new THREE.BoxGeometry(DESK_W, 0.28, DESK_D), [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
  top.position.y = -0.14;
  top.receiveShadow = true;
  top.castShadow = true;
  scene.add(top);
  const legMat = deskKind === 'glass' || deskKind === 'marble' ? new THREE.MeshStandardMaterial({ color: '#c9ccd1', roughness: 0.25, metalness: 0.95 }) : new THREE.MeshStandardMaterial({ color: dark ? '#2b1c11' : '#5e3d22', roughness: 0.8 });
  for (const [x, z] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3, 0.22), legMat);
    leg.position.set(x! * (DESK_W / 2 - 0.25), -1.78, z! * (DESK_D / 2 - 0.25));
    leg.castShadow = true;
    scene.add(leg);
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: dark ? '#1d1a17' : '#d6cfc4', roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -3.28;
  floor.receiveShadow = true;
  scene.add(floor);
  // pencil centre line
  const line = new THREE.Mesh(new THREE.PlaneGeometry(0.02, DESK_D * 0.86), new THREE.MeshBasicMaterial({ color: '#2a1a0e', transparent: true, opacity: 0.25 }));
  line.rotation.x = -Math.PI / 2;
  line.position.y = 0.002;
  scene.add(line);

  // Each pen in its own kind (yours as chosen; theirs as they brought it), in its seat colour.
  const pens = [0, 1].map((i) => ({ ...makePen(SEAT_COLORS[i]!, 'classic'), style: 'classic' as string }));
  const dressPen = (i: number, style: string) => {
    const cur = pens[i]!;
    if (cur.style === style) return;
    scene.remove(cur.group);
    cur.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | undefined;
      mat?.dispose?.();
    });
    pens[i] = { ...makePen(SEAT_COLORS[i]!, kindOk(style) as PenStyle), style };
    scene.add(pens[i]!.group);
  };
  // Desk props for scale and atmosphere: a notebook, a mug, an eraser, and dust in the lamp light.
  const notebook = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.05, 2), new THREE.MeshStandardMaterial({ color: '#2d4a6b', roughness: 0.8 }));
  notebook.position.set(DESK_W / 2 + 0.9, -3.25, -0.6);
  notebook.rotation.y = 0.3;
  notebook.castShadow = notebook.receiveShadow = true;
  scene.add(notebook);
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.3, 0.8, 32, 1, true), new THREE.MeshPhysicalMaterial({ color: '#f2efe9', roughness: 0.3, clearcoat: 1, side: THREE.DoubleSide }));
  mug.position.set(-DESK_W / 2 - 0.9, -2.88, 1.2);
  mug.castShadow = true;
  scene.add(mug);
  const DUST = 140;
  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new Float32Array(DUST * 3);
  for (let i = 0; i < DUST; i++) dustPos.set([(Math.random() - 0.5) * 8, Math.random() * 4, (Math.random() - 0.5) * 8], i * 3);
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: '#fff1d6', size: 0.02, transparent: true, opacity: dark ? 0.5 : 0.3, depthWrite: false }));
  scene.add(dust);
  for (const p of pens) scene.add(p.group);
  // the flicking fingertip: pulls back while you aim, snaps into the pen when you let go
  const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.22, 6, 14), new THREE.MeshStandardMaterial({ color: '#e0ad86', roughness: 0.7 }));
  finger.castShadow = true;
  finger.visible = false;
  scene.add(finger);
  const nail = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 8), new THREE.MeshStandardMaterial({ color: '#f3d3c4', roughness: 0.3 }));
  nail.scale.set(1, 0.4, 1.1);
  nail.position.set(0, 0.07, 0.11);
  finger.add(nail);
  let flickFx: { x: number; z: number; dx: number; dz: number; t: number } | null = null;
  const strike = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.1, 24), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
  strike.rotation.x = -Math.PI / 2;
  strike.visible = false;
  scene.add(strike);
  const placeFinger = (x: number, z: number, dx: number, dz: number, back: number) => {
    const L = Math.hypot(dx, dz) || 1;
    const ux = dx / L, uz = dz / L;
    finger.position.set(x - ux * (0.2 + back), PEN_R * 1.2, z - uz * (0.2 + back));
    finger.rotation.set(0, 0, 0);
    finger.lookAt(x, PEN_R * 1.2, z);
    finger.rotateX(Math.PI / 2);
  };
  const arrow = makeArrow();
  scene.add(arrow.g);
  // Aim guide: where your pen will travel (dots), where it meets the other pen (ring), and which way that one goes.
  const GUIDE = 80;
  const guideGeo = new THREE.BufferGeometry();
  const guidePos = new Float32Array(GUIDE * 3).fill(-99);
  guideGeo.setAttribute('position', new THREE.BufferAttribute(guidePos, 3));
  const guideMat = new THREE.PointsMaterial({ color: '#ffffff', size: 0.07, transparent: true, opacity: 0.85, depthWrite: false });
  const guide = new THREE.Points(guideGeo, guideMat);
  scene.add(guide);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.13, 0.19, 32), new THREE.MeshBasicMaterial({ color: '#ffd54a', transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  scene.add(ring);
  const push = makeArrow();
  push.mat.color.set('#ffd54a');
  push.mat.opacity = 0.75;
  scene.add(push.g);

  // Sparks on impact
  const SPARKS = 60;
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPos = new Float32Array(SPARKS * 3);
  const sparkVel: THREE.Vector3[] = Array.from({ length: SPARKS }, () => new THREE.Vector3());
  const sparkLife = new Float32Array(SPARKS);
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  const sparkMat = new THREE.PointsMaterial({ color: '#ffe3a3', size: 0.07, transparent: true, opacity: 0.95, depthWrite: false });
  scene.add(new THREE.Points(sparkGeo, sparkMat));
  let sparkNext = 0;
  const burst = (x: number, z: number, strength: number) => {
    const n = Math.round(10 + strength * 30);
    for (let i = 0; i < n; i++) {
      const k = sparkNext++ % SPARKS;
      sparkPos.set([x, PEN_R * 1.2, z], k * 3);
      sparkVel[k]!.set((Math.random() - 0.5) * 4, 1 + Math.random() * 2.5, (Math.random() - 0.5) * 4).multiplyScalar(0.6 + strength);
      sparkLife[k] = 0.5 + Math.random() * 0.4;
    }
  };

  // State drawn each frame
  let view: (Pen & { y: number; vy: number; roll: number; tilt: number; tiltV: number })[] = [];
  const set = (ps: Pen[]) => {
    ps.forEach((p, i) => dressPen(i, p.k ?? 'classic'));
    view = ps.map((p) => ({ ...p, y: p.fell ? -3.28 + PEN_R : 0, vy: 0, roll: 0, tilt: 0, tiltV: 0 }));
  };
  set(startPens(0, () => 0.5));
  let playing: { pens: Pen[]; t: number; hitsDone: boolean; shot: Shot; onDone: () => void; restT: number; acc: number } | null = null;
  // Cinematic state: slow motion after a big hit, a camera that leans in toward the action,
  // an opening crane shot, and a little drama when a pen goes over the edge.
  let slowT = 0;
  let intro = 1;
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  let camInit = false;
  let fallFocus: { x: number; z: number; t: number } | null = null;
  let turn: number | null = null;
  let shake = 0;
  let aiming: Aim | null = null;

  const resize = () => {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // keep the whole desk in view whatever the shape of the screen
    const fit = Math.max(1, 1.75 / camera.aspect);
    camera.fov = 40 * Math.min(1.6, fit);
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  const side = mySeat === 1 ? -1 : 1;
  const camBase = new THREE.Vector3(0, 6.6, 6.1 * side);
  const look = new THREE.Vector3(0, -0.25, 0.3 * side);
  let last = performance.now();
  let raf = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = now / 1000;
    // physics playback
    slowT = Math.max(0, slowT - dt);
    const timeScale = slowT > 0 ? 0.28 + (1 - Math.min(1, slowT / 0.7)) * 0.4 : 1;
    const pdt = dt * timeScale;
    if (playing) {
      playing.t += pdt;
      playing.acc += pdt;
      while (playing.acc >= DT) {
        playing.acc -= DT;
        const h = step(playing.pens, DT);
        if (h) {
          burst(h.x, h.z, h.strength);
          shake = Math.max(shake, 0.06 + h.strength * 0.18);
          sfx('clack', Math.min(1, 0.35 + h.strength));
          if (h.strength > 0.3) {
            slowT = 0.7;
            sfx('hit', 0.5);
          }
          navigator.vibrate?.(Math.round(10 + h.strength * 30));
        }
      }
      playing.pens.forEach((p, i) => {
        const v = view[i]!;
        const wasFell = v.fell;
        Object.assign(v, { x: p.x, z: p.z, a: p.a, vx: p.vx, vz: p.vz, w: p.w, fell: p.fell });
        if (p.fell && !wasFell) {
          v.vy = 0.5;
          v.tiltV = (Math.random() - 0.5) * 6;
          fallFocus = { x: p.x, z: p.z, t: 0 };
          slowT = Math.max(slowT, 0.9);
          sfx('whoosh', 0.8);
        }
        // roll around its own axis with sideways motion
        const side = -Math.sin(p.a) * p.vx + Math.cos(p.a) * p.vz;
        v.roll += (side / PEN_R) * pdt * 0.5;
      });
      // falling pens: carry on through the air, then land on the floor
      for (const v of view) {
        if (!v.fell) continue;
        v.vy -= 16 * pdt;
        v.y += v.vy * pdt;
        v.x += v.vx * pdt * 0.9;
        v.z += v.vz * pdt * 0.9;
        v.tilt += v.tiltV * pdt;
        if (v.y < -3.28 + PEN_R) {
          if (v.vy < -2) sfx('thud', Math.min(1, -v.vy / 10));
          v.y = -3.28 + PEN_R;
          v.vy = Math.abs(v.vy) > 2 ? -v.vy * 0.3 : 0;
          v.vx *= 0.6;
          v.vz *= 0.6;
          v.tiltV *= 0.5;
          if (Math.abs(v.vy) > 1) shake = Math.max(shake, 0.05);
        }
      }
      const settled = resting(playing.pens) && view.every((v) => !v.fell || v.y <= -3.28 + PEN_R + 0.001);
      if (settled) playing.restT += pdt;
      if (playing.restT > (playing.shot.roundOver ? 1.1 : 0.15) || playing.t > 9) {
        const done = playing;
        playing = null;
        if (done.shot.roundOver) {
          set(done.shot.next);
          sfx(done.shot.after[mySeat]!.fell ? 'lose' : 'cheer', 0.7);
          intro = 0.6;
        } else set(done.shot.after);
        fallFocus = null;
        done.onDone();
      }
    }
    // pens
    view.forEach((v, i) => {
      const p = pens[i]!;
      const r = specOf(v.k).r;
      p.group.position.set(v.x, r + (v.fell ? v.y : 0), v.z);
      p.group.rotation.set(0, -v.a, 0);
      p.body.rotation.x = v.roll;
      // hanging over the edge: the pen teeters, its loose end dipping (wobbling while it still moves)
      let teeter = 0;
      if (!v.fell) {
        const o = overhang(v);
        if (o > 0) {
          const endX = v.x + (Math.cos(v.a) * PEN_L) / 2;
          const endZ = v.z + (Math.sin(v.a) * PEN_L) / 2;
          const plusOut = Math.abs(endX) > DESK_W / 2 || Math.abs(endZ) > DESK_D / 2;
          const moving = Math.hypot(v.vx, v.vz) + Math.abs(v.w);
          teeter = (plusOut ? -1 : 1) * Math.min(0.3, o * 0.35) * (1 + Math.sin(t * 22) * Math.min(0.4, moving));
        }
      }
      p.group.rotation.x = v.fell ? v.tilt * 0.3 : 0;
      p.group.rotation.z = v.fell ? v.tilt : teeter;
      const ringMat = p.ring.material as THREE.MeshBasicMaterial;
      ringMat.opacity = turn === i && !playing && !v.fell ? 0.35 + Math.sin(t * 4) * 0.25 : Math.max(0, ringMat.opacity - dt * 3);
      p.ring.visible = !v.fell;
    });
    // the fingertip: following your pull while aiming, then the snap of the flick
    if (aiming) {
      const v = view[aiming.seat]!;
      const len = Math.hypot(aiming.dx, aiming.dz);
      const sx = v.x + Math.cos(v.a) * aiming.s;
      const sz = v.z + Math.sin(v.a) * aiming.s;
      finger.visible = len > 0.05;
      if (len > 0.05) placeFinger(sx, sz, aiming.dx, aiming.dz, len * 0.4);
      strike.visible = true;
      strike.position.set(sx, specOf(v.k).r * 2 + 0.01, sz);
    } else if (flickFx) {
      flickFx.t += dt;
      const k = Math.min(1, flickFx.t / 0.07);
      placeFinger(flickFx.x, flickFx.z, flickFx.dx, flickFx.dz, 0.45 * (1 - k) - (flickFx.t > 0.07 ? (flickFx.t - 0.07) * 0.8 : 0));
      finger.visible = flickFx.t < 0.35;
      strike.visible = false;
      if (flickFx.t > 0.35) flickFx = null;
    } else ((finger.visible = false), (strike.visible = false));
    // aim arrow
    if (aiming) {
      const v = view[aiming.seat]!;
      const px = v.x + Math.cos(v.a) * aiming.s;
      const pz = v.z + Math.sin(v.a) * aiming.s;
      const len = Math.hypot(aiming.dx, aiming.dz);
      arrow.g.visible = len > 0.08;
      arrow.g.position.set(px, 0.012, pz);
      arrow.g.rotation.y = -Math.atan2(aiming.dz, aiming.dx);
      const k = Math.min(1, len / MAX_DRAG);
      arrow.shaft.scale.x = 0.3 + k * 1.5;
      arrow.shaft.position.x = (0.3 + k * 1.5) / 2;
      arrow.head.position.x = 0.3 + k * 1.5;
      arrow.mat.color.setHSL((1 - k) * 0.33, 0.85, 0.5);
      const gd = aiming.guide;
      const pts = gd?.path ?? [];
      for (let i = 0; i < GUIDE; i++) {
        const p = pts[Math.min(pts.length - 1, Math.floor((i / GUIDE) * pts.length))];
        if (p && i < pts.length) guidePos.set([p.x, 0.02, p.z], i * 3);
        else guidePos.set([0, -99, 0], i * 3);
      }
      guideGeo.attributes.position!.needsUpdate = true;
      guide.visible = pts.length > 1;
      guideMat.color.set(gd?.falls ? '#ff5a5a' : '#ffffff');
      const imp = gd?.impact;
      ring.visible = !!imp;
      push.g.visible = !!imp;
      if (imp) {
        ring.position.set(imp.x, 0.025, imp.z);
        ring.scale.setScalar(1 + Math.sin(performance.now() / 150) * 0.12);
        push.g.position.set(imp.x, 0.03, imp.z);
        push.g.rotation.y = -Math.atan2(imp.dz, imp.dx);
        const L = 0.3 + imp.strength * 1.4;
        push.shaft.scale.x = L;
        push.shaft.position.x = L / 2;
        push.head.position.x = L;
      }
    } else ((arrow.g.visible = false), (guide.visible = false), (ring.visible = false), (push.g.visible = false));
    // sparks
    for (let k = 0; k < SPARKS; k++) {
      if (sparkLife[k]! <= 0) {
        sparkPos[k * 3 + 1] = -99;
        continue;
      }
      sparkLife[k]! -= dt;
      sparkVel[k]!.y -= 9 * dt;
      sparkPos[k * 3]! += sparkVel[k]!.x * dt;
      sparkPos[k * 3 + 1]! += sparkVel[k]!.y * dt;
      sparkPos[k * 3 + 2]! += sparkVel[k]!.z * dt;
    }
    sparkGeo.attributes.position!.needsUpdate = true;
    // dust drifting through the lamp light
    for (let i = 0; i < DUST; i++) {
      dustPos[i * 3 + 1]! += Math.sin(t * 0.3 + i) * 0.0008 + 0.0006;
      dustPos[i * 3]! += Math.cos(t * 0.2 + i * 1.7) * 0.0006;
      if (dustPos[i * 3 + 1]! > 4) dustPos[i * 3 + 1] = 0;
    }
    dustGeo.attributes.position!.needsUpdate = true;
    // camera: an opening crane shot, then a slow sway; during a shot it leans toward the moving pens,
    // pushes in during slow motion, and tilts down to watch a pen fall off the desk.
    shake = Math.max(0, shake - dt * 0.6);
    intro = Math.max(0, intro - dt * 0.45);
    const ease = intro * intro * (3 - 2 * intro);
    const wantPos = camBase.clone();
    const wantLook = look.clone();
    wantPos.add(new THREE.Vector3(Math.sin(t * 0.35) * 0.12 + ease * 3.5 * side, ease * 2.5, -ease * 1.5 * side));
    if (playing) {
      let mx = 0, mz = 0, n = 0;
      for (const v of view) if (!v.fell) ((mx += v.x), (mz += v.z), n++);
      if (n) {
        mx /= n;
        mz /= n;
        wantLook.x += mx * 0.4;
        wantLook.z += (mz - wantLook.z) * 0.3;
        const push = slowT > 0 ? 0.32 : 0.12;
        wantPos.lerp(new THREE.Vector3(mx, 0.6, mz), push);
      }
    }
    if (fallFocus) {
      fallFocus.t += dt;
      wantLook.set(fallFocus.x, -1.2, fallFocus.z);
      wantPos.lerp(new THREE.Vector3(fallFocus.x * 1.3, 2.2, fallFocus.z * 1.3 + 2.2 * side), 0.35);
    }
    if (!camInit) {
      camPos.copy(wantPos);
      camLook.copy(wantLook);
      camInit = true;
    }
    const k = 1 - Math.exp(-dt * 3.2);
    camPos.lerp(wantPos, k);
    camLook.lerp(wantLook, k);
    camera.position.copy(camPos).add(new THREE.Vector3((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, 0));
    camera.lookAt(camLook);
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  return {
    set,
    play(shot, onDone) {
      set(shot.before);
      const ps = shot.before.map(clonePen);
      const b = ps[shot.seat]!;
      flickFx = { x: b.x + Math.cos(b.a) * shot.flick.s, z: b.z + Math.sin(b.a) * shot.flick.s, dx: shot.flick.jx, dz: shot.flick.jz, t: 0 };
      applyFlick(ps[shot.seat]!, shot.flick);
      playing = { pens: ps, t: 0, hitsDone: false, shot, onDone, restT: 0, acc: 0 };
      sfx('flip', 0.6);
    },
    setTurn(seat) {
      turn = seat;
    },
    aim(a) {
      aiming = a;
    },
    pick(nx, ny) {
      ray.setFromCamera(new THREE.Vector2(nx, ny), camera);
      const hit = new THREE.Vector3();
      return ray.ray.intersectPlane(plane, hit) ? { x: hit.x, z: hit.z } : null;
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose());
      });
      wood.dispose();
      renderer.domElement.remove();
    },
  };
}

export default function PenFight({ net, rotated }: BoardProps) {
  const logs = net.logs as Move[][];
  const WIN = opt(net, 'rounds', 2);
  const rules: Rules = { edge: opt(net, 'edge', 1) === 2 ? 'overhang' : 'centre' };
  const missRule = opt(net, 'miss', 0) === 1;
  const rival = useMemo(() => rivalPen(net.seed), [net.seed]);
  const myKind = kindOk(skin('penfight', 'pen'));
  // what this device knows before anyone flicks: your pen, and the computer's (or, online, a plain ballpoint until they play)
  const kinds0 = useMemo(() => net.seats.map((s, i) => (i === net.me ? myKind : s.bot || net.hotseat ? rival : 'classic')) as [string, string], [net.seats, net.me, myKind, rival, net.hotseat]);
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left), WIN, kinds0, missRule), [net.seed, logs, net.seats, WIN, kinds0, missRule]);
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);
  const [toast, setToast] = useState<{ k: number; text: string } | null>(null);
  const [meter, setMeter] = useState<{ power: number; spin: number; falls: boolean; hits: boolean } | null>(null);
  // The winner keeps the loser's pen.
  const [taken, setTaken] = useState<string | null>(null);
  const [animating, setAnimating] = useState(false);
  const [shownRound, setShownRound] = useState(0);
  const [hint, setHint] = useState(true);
  const seen = useRef(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    try {
      scene.current = buildScene(host.current!, net.me, document.documentElement.classList.contains('dark'));
      scene.current.set(st.pens);
      seen.current = st.n;
    } catch (e) {
      console.error(e);
      setFailed(true);
    }
    return () => scene.current?.dispose();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Animate each new shot as it arrives.
  useEffect(() => {
    const sc = scene.current;
    if (!sc || st.n === seen.current || !st.last) return;
    seen.current = st.n;
    setAnimating(true);
    const shot = st.last;
    sc.play(shot, () => {
      setAnimating(false);
      setShownRound(st.round);
      if (shot.both) setToast({ k: Date.now(), text: 'Both pens went over: the flicker loses the round' });
      else if (shot.bonus) setToast({ k: Date.now(), text: `Missed! ${net.seats[1 - shot.seat]?.name ?? 'Rival'} gets two flicks` });
    });
  }, [st.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const myTurn = !st.done && !animating && st.turn === net.me;
  useEffect(() => scene.current?.setTurn(st.done || animating ? null : st.turn), [st.turn, st.done, animating]);

  const shoot = (seat: number, f: Flick): Move => {
    const { pens, hits } = simulate(st.pens, seat, f, rules);
    return { s: r4(f.s), jx: r4(f.jx), jz: r4(f.jz), end: [toEnd(pens[0]!), toEnd(pens[1]!)], k: [st.pens[0]!.k ?? 'classic', st.pens[1]!.k ?? 'classic'], h: hits.length ? 1 : 0 };
  };
  useBot(net, st.turn, st.done || animating, () => shoot(st.turn, planFlick(st.pens, st.turn, 0.78, rules)), 900, animating);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);
  // the winner keeps the loser's pen: the one they actually brought
  const loserPen = st.kinds[1 - net.me] ?? rival;
  useEffect(() => {
    if (st.done && !animating && !net.hotseat && st.winners.includes(net.me) && addWon('penfight', 'pen', loserPen)) (setTaken(loserPen), sfx('coin'));
  }, [st.done, animating]); // eslint-disable-line react-hooks/exhaustive-deps
  useResult(net, 'penfight', st.done, st.winners, `${resultText(net, st.winners)} · ${st.wins[0]}–${st.wins[1]}`);

  // Aiming: press on your pen, pull back, let go.
  const drag = useRef<{ s: number; x: number; z: number } | null>(null);
  const toNdc = (e: React.PointerEvent) => {
    const p = localPoint(e.currentTarget, e.clientX, e.clientY, rotated);
    return scene.current?.pick((p.x / p.w) * 2 - 1, -((p.y / p.h) * 2 - 1)) ?? null;
  };
  const onDown = (e: React.PointerEvent) => {
    if (!myTurn) return;
    const w = toNdc(e);
    if (!w) return;
    const pen = st.pens[net.me]!;
    const ax = Math.cos(pen.a);
    const az = Math.sin(pen.a);
    const s = Math.max(-PEN_L / 2, Math.min(PEN_L / 2, (w.x - pen.x) * ax + (w.z - pen.z) * az));
    const px = pen.x + ax * s;
    const pz = pen.z + az * s;
    if (Math.hypot(w.x - px, w.z - pz) > 0.6) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* not a live pointer */
    }
    drag.current = { s, x: w.x, z: w.z };
    setHint(false);
  };
  const aimFrom = (e: React.PointerEvent) => {
    const d = drag.current;
    const w = toNdc(e);
    if (!d || !w) return null;
    let dx = d.x - w.x;
    let dz = d.z - w.z;
    const len = Math.hypot(dx, dz);
    if (len > MAX_DRAG) ((dx *= MAX_DRAG / len), (dz *= MAX_DRAG / len));
    return { s: d.s, dx, dz };
  };
  const lastTick = useRef(0);
  const onMove = (e: React.PointerEvent) => {
    const a = aimFrom(e);
    if (!a) return;
    const guide = predict(st.pens, net.me, { s: a.s, jx: a.dx * POWER, jz: a.dz * POWER }, rules);
    scene.current?.aim({ seat: net.me, ...a, guide });
    const power = Math.min(1, Math.hypot(a.dx, a.dz) / MAX_DRAG);
    // spin: how far off-centre the pen is struck, and which way round that turns it
    const pen = st.pens[net.me]!;
    const cross = Math.cos(pen.a) * a.dz - Math.sin(pen.a) * a.dx;
    const spin = (a.s / (PEN_L / 2)) * Math.sign(cross || 1) * Math.min(1, Math.abs(cross) / (Math.hypot(a.dx, a.dz) || 1)) * 1;
    setMeter({ power, spin, falls: guide.falls, hits: !!guide.impact });
    const tick = Math.floor(power * 10);
    if (tick !== lastTick.current) {
      const zoneNow = zoneOf(power);
      if (zoneNow !== zoneOf(lastTick.current / 10)) (sfx('clack', 0.35), navigator.vibrate?.(12));
      else sfx('tick', 0.15 + power * 0.3);
      lastTick.current = tick;
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const a = aimFrom(e);
    drag.current = null;
    scene.current?.aim(null);
    setMeter(null);
    if (!a || Math.hypot(a.dx, a.dz) < 0.12 || !myTurn) return;
    net.play(shoot(net.me, { s: a.s, jx: a.dx * POWER, jz: a.dz * POWER }));
  };

  if (failed)
    return (
      <div className="absolute inset-0 grid place-items-center p-8 text-center text-[14px] muted">
        This device can’t show 3D graphics (WebGL is off or unsupported). Try another browser, or turn on hardware acceleration.
      </div>
    );
  return (
    <div className="absolute inset-0">
      <div ref={host} className="absolute inset-0" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => ((drag.current = null), scene.current?.aim(null), setMeter(null))} />
      {meter && (
        <div className="pointer-events-none absolute bottom-6 left-1/2 w-[min(80vw,300px)] -translate-x-1/2 rounded-2xl bg-black/60 px-4 py-2.5 text-white backdrop-blur">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-white/70">
            <span>Force</span>
            <span className="tabular-nums text-white">
              {ZONES[zoneOf(meter.power)]} · {Math.round(meter.power * 100)}%
            </span>
          </div>
          <div className="relative mt-1 h-2.5 overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full" style={{ width: `${meter.power * 100}%`, background: `linear-gradient(90deg, #4cbb4f, #ffd54a ${60}%, #ff4d4d)`, backgroundSize: `${100 / Math.max(0.05, meter.power)}% 100%` }} />
            {[0.35, 0.7].map((z) => (
              <div key={z} className="absolute top-0 h-full w-[2px] bg-black/60" style={{ left: `${z * 100}%` }} />
            ))}
          </div>
          <div className="mt-0.5 flex text-[9.5px] font-semibold uppercase tracking-wider text-white/45">
            <span className="w-[35%]">Nudge</span>
            <span className="w-[35%]">Shot</span>
            <span>Knockout</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-white/70">
            <span>Spin</span>
            <span className="text-white">{Math.abs(meter.spin) < 0.15 ? 'Straight' : `${meter.spin > 0 ? '↺' : '↻'} ${Math.round(Math.abs(meter.spin) * 100)}%`}</span>
          </div>
          <div className="relative mt-1 h-2 rounded-full bg-white/15">
            <div className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `${50 + meter.spin * 48}%` }} />
          </div>
          <div className={`mt-2 text-center text-[12px] font-semibold ${meter.falls ? 'text-[#ff7a7a]' : meter.hits ? 'text-[#ffd54a]' : 'text-white/70'}`}>{meter.falls ? 'Careful: your pen goes over the edge' : meter.hits ? 'On target: see the yellow arrow' : 'Misses: no contact'}</div>
        </div>
      )}
      {/* cinematic grade: vignette always, letterbox bars slide in while a shot plays */}
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,0.45) 100%)' }} />
      <div className="pointer-events-none absolute inset-x-0 top-0 bg-black transition-all duration-500" style={{ height: animating ? '7%' : 0 }} />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-black transition-all duration-500" style={{ height: animating ? '7%' : 0 }} />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-center">
        <Players net={net} turn={st.done || animating ? undefined : st.turn} scores={st.wins} />
        <TurnLine net={net} turn={st.turn} done={st.done || animating} />
      </div>
      {!animating && !st.done && (
        <div key={shownRound} className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-black/55 px-6 py-3 text-[22px] font-black tracking-wide text-white" style={{ animation: 'pop 420ms var(--ease-spring), fade 400ms ease 1.2s reverse forwards' }}>
          Round {shownRound + 1}
        </div>
      )}
      {!st.done && !animating && st.n === 0 && (
        <div className="pointer-events-none absolute left-1/2 top-[22%] -translate-x-1/2 whitespace-nowrap rounded-full bg-black/55 px-3.5 py-1 text-[12px] font-medium text-white/90">
          Winner keeps the loser’s pen · rival brought a {PEN_NAMES[rival]}
        </div>
      )}
      {toast && (
        <div key={toast.k} className="pointer-events-none absolute left-1/2 top-[30%] -translate-x-1/2 whitespace-nowrap rounded-full bg-black/70 px-4 py-1.5 text-[13px] font-semibold text-white" style={{ animation: 'pop 300ms var(--ease-spring)' }}>
          {toast.text}
        </div>
      )}
      {!animating && !st.done && !meter && (
        <div className="pointer-events-none absolute inset-x-2 bottom-2 flex justify-between gap-2">
          {[net.me, 1 - net.me].map((i) => (
            <PenCard key={i} kind={st.pens[i]?.k ?? 'classic'} who={i === net.me ? 'Your pen' : `${net.seats[i]?.name ?? 'Rival'}’s pen`} color={SEAT_COLORS[i]!} right={i !== net.me} />
          ))}
        </div>
      )}
      {myTurn && hint && <div className="pointer-events-none absolute bottom-[86px] left-1/2 -translate-x-1/2 animate-pulse whitespace-nowrap rounded-full bg-black/65 px-4 py-1.5 text-[13px] font-medium text-white">Press on your pen, pull back, let go</div>}
      {st.done && !animating && <ResultPanel net={net} winners={st.winners} detail={`${st.wins[0]} – ${st.wins[1]}${taken ? ` · You took their ${PEN_NAMES[taken]}! Pick it in 🎨` : ''}`} />}
    </div>
  );
}

const ZONES = ['Nudge', 'Shot', 'Knockout'];
const zoneOf = (p: number) => (p < 0.35 ? 0 : p < 0.7 ? 1 : 2);

/** A pen's character: how heavy, how grippy, how freely it rolls. */
function PenCard({ kind, who, color, right }: { kind: string; who: string; color: string; right: boolean }) {
  const sp = specOf(kind);
  const bar = (label: string, v: number) => (
    <div className="flex items-center gap-1.5">
      <span className="w-[42px] text-white/60">{label}</span>
      <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/15">
        <span className="block h-full rounded-full" style={{ width: `${v * 100}%`, background: color }} />
      </span>
    </div>
  );
  return (
    <div className={`w-[min(42vw,190px)] rounded-xl bg-black/55 px-2.5 py-1.5 text-[10px] text-white backdrop-blur ${right ? 'text-right' : ''}`}>
      <div className="text-[9.5px] font-semibold uppercase tracking-wider text-white/55">{who}</div>
      <div className="truncate text-[12px] font-bold capitalize">{PEN_NAMES[kind] ?? kind}</div>
      <div className="mb-1 truncate text-white/60">{sp.blurb}</div>
      {bar('Weight', sp.stats.weight)}
      {bar('Grip', sp.stats.grip)}
      {bar('Rolls', sp.stats.roll)}
    </div>
  );
}
