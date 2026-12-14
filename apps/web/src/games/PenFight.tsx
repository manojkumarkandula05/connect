import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { rng } from './core';
import { localPoint, SEAT_COLORS, type BoardProps } from './net';
import { DESK_D, DESK_W, DT, MAX_DRAG, PEN_L, PEN_R, POWER, applyFlick, clonePen, planFlick, resting, simulate, startPens, step, type Flick, type Pen } from './penphysics';
import { Players, ResultPanel, TurnLine, resultText, useBot, useResult } from './TableKit';

/**
 * Pen Duel 3D: take turns flicking your pen to knock the other off the desk. Best of three rounds.
 * A move is the flick plus where both pens ended up (worked out by the player who flicked, so every
 * device shows the same result); the others replay the flick to animate it.
 */
const WIN = 2;
type End = [number, number, number, 0 | 1];
interface Move extends Flick {
  end: [End, End];
}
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
}

function replay(seed: number, logs: Move[][], left: boolean[]) {
  const jitter = (round: number) => {
    const R = rng((seed ^ Math.imul(round + 3, 0x45d9f3b)) >>> 0);
    return () => R.next();
  };
  const startFor = (round: number) => {
    const j = jitter(round);
    const vals = Array.from({ length: 8 }, j);
    return startPens(round, (k) => vals[k]!);
  };
  let round = 0;
  const wins = [0, 0];
  let pens = startFor(0);
  let turn = 0;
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
    const before = pens.map(clonePen);
    const after = m.end.map(fromEnd);
    let roundOver = false;
    if (after[turn]!.fell) ((wins[1 - turn]! += 1), (roundOver = true));
    else if (after[1 - turn]!.fell) ((wins[turn]! += 1), (roundOver = true));
    if (roundOver) {
      round++;
      pens = startFor(round);
      turn = round % 2;
    } else {
      pens = after;
      turn = 1 - turn;
    }
    last = { n, seat: shooter, flick: { s: m.s, jx: m.jx, jz: m.jz }, before, after, roundOver, next: pens.map(clonePen) };
  }
  const quit = left.findIndex((l) => l);
  const done = wins[0]! >= WIN || wins[1]! >= WIN || quit >= 0;
  const winners = quit >= 0 ? [1 - quit] : done ? [wins[0]! >= WIN ? 0 : 1] : [];
  return { round, wins, pens, turn, last, done, winners, n };
}

// ---------- 3D scene ----------

function woodTexture(dark: boolean) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = dark ? '#6b4528' : '#b8814f';
  g.fillRect(0, 0, c.width, c.height);
  for (let y = 0; y < c.height; y += 2) {
    const v = Math.sin(y * 0.045 + Math.sin(y * 0.011) * 3) * 0.5 + 0.5;
    g.fillStyle = `rgba(${dark ? '40,22,10' : '90,52,22'},${0.08 + v * 0.16})`;
    g.fillRect(0, y, c.width, 2);
  }
  for (let i = 0; i < 70; i++) {
    const y = Math.random() * c.height;
    g.strokeStyle = `rgba(60,30,10,${0.05 + Math.random() * 0.12})`;
    g.lineWidth = 1 + Math.random() * 2;
    g.beginPath();
    for (let x = 0; x <= c.width; x += 16) g.lineTo(x, y + Math.sin(x * 0.01 + i) * 6 + Math.sin(x * 0.003 + i * 2) * 10);
    g.stroke();
  }
  // a couple of knots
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
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function makePen(color: string) {
  const group = new THREE.Group();
  const body = new THREE.Group(); // spins around its own axis when rolling
  group.add(body);
  const barrelMat = new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.12 });
  const dark = new THREE.MeshStandardMaterial({ color: '#1f2226', roughness: 0.85 });
  const metal = new THREE.MeshStandardMaterial({ color: '#d8dbe0', roughness: 0.22, metalness: 0.95 });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.rotation.z = Math.PI / 2;
    m.position.x = x;
    m.castShadow = true;
    m.receiveShadow = true;
    body.add(m);
    return m;
  };
  const L = PEN_L;
  add(new THREE.CylinderGeometry(PEN_R, PEN_R, L * 0.6, 28), barrelMat, -L * 0.05);
  add(new THREE.CylinderGeometry(PEN_R * 1.06, PEN_R * 1.06, L * 0.2, 28), dark, L * 0.33);
  add(new THREE.CylinderGeometry(PEN_R * 0.55, PEN_R, L * 0.08, 28), metal, L * 0.47);
  const tip = add(new THREE.ConeGeometry(PEN_R * 0.55, L * 0.05, 20), metal, L * 0.535);
  tip.rotation.z = -Math.PI / 2;
  add(new THREE.CylinderGeometry(PEN_R * 1.1, PEN_R * 1.1, L * 0.12, 28), new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color).multiplyScalar(0.7), roughness: 0.3, clearcoat: 1 }), -L * 0.42);
  add(new THREE.SphereGeometry(PEN_R * 1.1, 20, 12), new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color).multiplyScalar(0.7), roughness: 0.3, clearcoat: 1 }), -L * 0.48);
  const clip = new THREE.Mesh(new THREE.BoxGeometry(L * 0.26, 0.022, 0.045), metal);
  clip.position.set(-L * 0.3, PEN_R * 1.12, 0);
  clip.castShadow = true;
  body.add(clip);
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

interface Scene {
  set(pens: Pen[]): void;
  play(shot: Shot, onDone: () => void): void;
  setTurn(seat: number | null): void;
  aim(a: { seat: number; s: number; dx: number; dz: number } | null): void;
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
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 20 });
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 4;
  scene.add(sun);
  const lamp = new THREE.PointLight('#ffcf8a', dark ? 14 : 6, 9, 2);
  lamp.position.set(-2.6, 2.6, -1.6);
  scene.add(lamp);

  // Desk
  const wood = woodTexture(dark);
  const top = new THREE.Mesh(new THREE.BoxGeometry(DESK_W, 0.28, DESK_D), [
    new THREE.MeshStandardMaterial({ color: dark ? '#4a2f1b' : '#8a5a33', roughness: 0.7 }),
    new THREE.MeshStandardMaterial({ color: dark ? '#4a2f1b' : '#8a5a33', roughness: 0.7 }),
    new THREE.MeshStandardMaterial({ map: wood, roughness: 0.5, metalness: 0.02 }),
    new THREE.MeshStandardMaterial({ color: '#3a2414', roughness: 0.8 }),
    new THREE.MeshStandardMaterial({ color: dark ? '#4a2f1b' : '#8a5a33', roughness: 0.7 }),
    new THREE.MeshStandardMaterial({ color: dark ? '#4a2f1b' : '#8a5a33', roughness: 0.7 }),
  ]);
  top.position.y = -0.14;
  top.receiveShadow = true;
  top.castShadow = true;
  scene.add(top);
  const legMat = new THREE.MeshStandardMaterial({ color: dark ? '#2b1c11' : '#5e3d22', roughness: 0.8 });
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

  const pens = [makePen(SEAT_COLORS[0]!), makePen(SEAT_COLORS[1]!)];
  for (const p of pens) scene.add(p.group);
  const arrow = makeArrow();
  scene.add(arrow.g);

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
    view = ps.map((p) => ({ ...p, y: p.fell ? -3.28 + PEN_R : 0, vy: 0, roll: 0, tilt: 0, tiltV: 0 }));
  };
  set(startPens(0, () => 0.5));
  let playing: { pens: Pen[]; t: number; hitsDone: boolean; shot: Shot; onDone: () => void; restT: number } | null = null;
  let turn: number | null = null;
  let shake = 0;
  let aiming: { seat: number; s: number; dx: number; dz: number } | null = null;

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
  const camBase = new THREE.Vector3(0, 5.4, 5.0 * side);
  const look = new THREE.Vector3(0, -0.2, 0.25 * side);
  let last = performance.now();
  let raf = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = now / 1000;
    // physics playback
    if (playing) {
      playing.t += dt;
      let steps = Math.round(dt / DT);
      while (steps-- > 0) {
        const h = step(playing.pens, DT);
        if (h) {
          burst(h.x, h.z, h.strength);
          shake = Math.max(shake, 0.06 + h.strength * 0.18);
          navigator.vibrate?.(Math.round(10 + h.strength * 30));
        }
      }
      playing.pens.forEach((p, i) => {
        const v = view[i]!;
        const wasFell = v.fell;
        Object.assign(v, { x: p.x, z: p.z, a: p.a, vx: p.vx, vz: p.vz, w: p.w, fell: p.fell });
        if (p.fell && !wasFell) ((v.vy = 0.5), (v.tiltV = (Math.random() - 0.5) * 6));
        // roll around its own axis with sideways motion
        const side = -Math.sin(p.a) * p.vx + Math.cos(p.a) * p.vz;
        v.roll += (side / PEN_R) * dt * 0.5;
      });
      // falling pens: carry on through the air, then land on the floor
      for (const v of view) {
        if (!v.fell) continue;
        v.vy -= 16 * dt;
        v.y += v.vy * dt;
        v.x += v.vx * dt * 0.9;
        v.z += v.vz * dt * 0.9;
        v.tilt += v.tiltV * dt;
        if (v.y < -3.28 + PEN_R) {
          v.y = -3.28 + PEN_R;
          v.vy = Math.abs(v.vy) > 2 ? -v.vy * 0.3 : 0;
          v.vx *= 0.6;
          v.vz *= 0.6;
          v.tiltV *= 0.5;
          if (Math.abs(v.vy) > 1) shake = Math.max(shake, 0.05);
        }
      }
      const settled = resting(playing.pens) && view.every((v) => !v.fell || v.y <= -3.28 + PEN_R + 0.001);
      if (settled) playing.restT += dt;
      if (playing.restT > (playing.shot.roundOver ? 1.1 : 0.15) || playing.t > 9) {
        const done = playing;
        playing = null;
        if (done.shot.roundOver) set(done.shot.next);
        else set(done.shot.after);
        done.onDone();
      }
    }
    // pens
    view.forEach((v, i) => {
      const p = pens[i]!;
      p.group.position.set(v.x, PEN_R + (v.fell ? v.y : 0), v.z);
      p.group.rotation.set(0, -v.a, 0);
      p.body.rotation.x = v.roll;
      p.group.rotation.x = v.fell ? v.tilt * 0.3 : 0;
      p.group.rotation.z = v.fell ? v.tilt : 0;
      const ringMat = p.ring.material as THREE.MeshBasicMaterial;
      ringMat.opacity = turn === i && !playing && !v.fell ? 0.35 + Math.sin(t * 4) * 0.25 : Math.max(0, ringMat.opacity - dt * 3);
      p.ring.visible = !v.fell;
    });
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
    } else arrow.g.visible = false;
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
    // camera: a gentle sway, plus shake on hits
    shake = Math.max(0, shake - dt * 0.6);
    camera.position.copy(camBase).add(new THREE.Vector3(Math.sin(t * 0.35) * 0.12 + (Math.random() - 0.5) * shake, Math.sin(t * 0.5) * 0.05 + (Math.random() - 0.5) * shake, 0));
    camera.lookAt(look);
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
      applyFlick(ps[shot.seat]!, shot.flick);
      playing = { pens: ps, t: 0, hitsDone: false, shot, onDone, restT: 0 };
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
  const st = useMemo(() => replay(net.seed, logs, net.seats.map((s) => s.left)), [net.seed, logs, net.seats]);
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);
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
    sc.play(st.last, () => {
      setAnimating(false);
      setShownRound(st.round);
    });
  }, [st.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const myTurn = !st.done && !animating && st.turn === net.me;
  useEffect(() => scene.current?.setTurn(st.done || animating ? null : st.turn), [st.turn, st.done, animating]);

  const shoot = (seat: number, f: Flick): Move => {
    const { pens } = simulate(st.pens, seat, f);
    return { s: r4(f.s), jx: r4(f.jx), jz: r4(f.jz), end: [toEnd(pens[0]!), toEnd(pens[1]!)] };
  };
  useBot(net, st.turn, st.done || animating, () => shoot(st.turn, planFlick(st.pens, st.turn, 0.78)), 900, animating);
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
    e.currentTarget.setPointerCapture(e.pointerId);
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
  const onMove = (e: React.PointerEvent) => {
    const a = aimFrom(e);
    if (a) scene.current?.aim({ seat: net.me, ...a });
  };
  const onUp = (e: React.PointerEvent) => {
    const a = aimFrom(e);
    drag.current = null;
    scene.current?.aim(null);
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
      <div ref={host} className="absolute inset-0" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => ((drag.current = null), scene.current?.aim(null))} />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-center">
        <Players net={net} turn={st.done || animating ? undefined : st.turn} scores={st.wins} />
        <TurnLine net={net} turn={st.turn} done={st.done || animating} />
      </div>
      {!animating && !st.done && (
        <div key={shownRound} className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-black/55 px-6 py-3 text-[22px] font-black tracking-wide text-white" style={{ animation: 'pop 420ms var(--ease-spring), fade 400ms ease 1.2s reverse forwards' }}>
          Round {shownRound + 1}
        </div>
      )}
      {myTurn && hint && <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 animate-pulse whitespace-nowrap rounded-full bg-black/65 px-4 py-1.5 text-[13px] font-medium text-white">Press on your pen, pull back, let go</div>}
      {st.done && !animating && <ResultPanel net={net} winners={st.winners} detail={`${st.wins[0]} – ${st.wins[1]}`} />}
    </div>
  );
}

