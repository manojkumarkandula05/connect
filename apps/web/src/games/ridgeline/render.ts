import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CROUCH_EYE, EYE, WEAPONS, type Fighter, type WeaponId } from './combat';
import type { Box, MapDef, V3 } from './world';

/**
 * Ridgeline in three.js: the map (merged meshes per material, with generated textures), soldiers with
 * walk, crouch and fall animations, the first-person weapon (bob, sway, recoil, reload, aim), muzzle
 * flashes, tracers, impact puffs and marks, and name tags.
 */
const VM_SCALE = 0.5;
export const TEAM_COLORS = ['#ff8a2f', '#2fb8ff'] as const;
export const TEAM_NAMES = ['Ember', 'Glacier'] as const;

function tex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat?: [number, number]) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 4;
  return t;
}
const noise = (g: CanvasRenderingContext2D, w: number, h: number, n: number, a: number, light = false) => {
  for (let i = 0; i < n; i++) {
    g.fillStyle = light ? `rgba(255,255,255,${Math.random() * a})` : `rgba(0,0,0,${Math.random() * a})`;
    const s = 1 + Math.random() * 3;
    g.fillRect(Math.random() * w, Math.random() * h, s, s);
  }
};

/** A soldier: hips, two legs with knees, torso, head and helmet, arms holding a gun. */
function soldier(team: 0 | 1) {
  const col = new THREE.Color(TEAM_COLORS[team]);
  const dark = col.clone().multiplyScalar(0.45);
  const uniform = new THREE.MeshStandardMaterial({ color: team ? '#3d4a55' : '#5a4b3a', roughness: 0.9 });
  const vest = new THREE.MeshStandardMaterial({ color: dark, roughness: 0.75 });
  const band = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.35, roughness: 0.5 });
  const skin = new THREE.MeshStandardMaterial({ color: '#d9a679', roughness: 0.8 });
  const boots = new THREE.MeshStandardMaterial({ color: '#232323', roughness: 0.9 });
  const gunMat = new THREE.MeshStandardMaterial({ color: '#1f2226', roughness: 0.5, metalness: 0.6 });
  const box = (w: number, h: number, d: number, m: THREE.Material, y = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(0, y, 0);
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = true;
    return mesh;
  };
  const root = new THREE.Group();
  const body = new THREE.Group(); // tilts when falling
  root.add(body);
  const hips = new THREE.Group();
  hips.position.y = 0.92;
  body.add(hips);
  const leg = (x: number) => {
    const thigh = new THREE.Group();
    thigh.position.set(x, 0, 0);
    thigh.add(box(0.17, 0.46, 0.19, uniform, -0.23));
    const knee = new THREE.Group();
    knee.position.y = -0.46;
    knee.add(box(0.15, 0.42, 0.17, uniform, -0.21), box(0.17, 0.08, 0.27, boots, -0.43));
    thigh.add(knee);
    hips.add(thigh);
    return { thigh, knee };
  };
  const L = leg(-0.11);
  const R = leg(0.11);
  const torso = new THREE.Group();
  hips.add(torso);
  torso.add(box(0.44, 0.56, 0.25, uniform, 0.3), box(0.47, 0.4, 0.29, vest, 0.32), box(0.3, 0.34, 0.14, vest, 0.3).translateZ(0.2));
  // backpack
  torso.add(box(0.32, 0.36, 0.14, vest, 0.34).translateZ(0.2));
  const head = new THREE.Group();
  head.position.y = 0.66;
  torso.add(head);
  head.add(box(0.2, 0.22, 0.22, skin, 0.11));
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), vest);
  helmet.position.y = 0.17;
  helmet.castShadow = true;
  head.add(helmet);
  const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.016, 6, 20), band);
  stripe.rotation.x = Math.PI / 2;
  stripe.position.y = 0.19;
  head.add(stripe);
  // arms and the gun, held at the shoulder
  const arms = new THREE.Group();
  arms.position.set(0, 0.52, -0.05);
  torso.add(arms);
  const armR = box(0.12, 0.12, 0.5, uniform);
  armR.position.set(0.2, -0.08, -0.22);
  const armL = box(0.12, 0.12, 0.45, uniform);
  armL.position.set(-0.12, -0.1, -0.36);
  armL.rotation.y = 0.5;
  const bandMesh = box(0.13, 0.06, 0.13, band);
  bandMesh.position.set(0.2, -0.08, -0.02);
  const gun = new THREE.Group();
  gun.position.set(0.08, -0.06, -0.45);
  gun.add(box(0.07, 0.1, 0.7, gunMat), box(0.04, 0.04, 0.35, gunMat).translateZ(-0.5).translateY(0.02), box(0.05, 0.14, 0.07, gunMat).translateY(-0.1).translateZ(0.05));
  arms.add(armR, armL, bandMesh, gun);
  return { root, body, hips, torso, head, arms, gun, L, R, band };
}

function nameTag(text: string, color: string) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.font = 'bold 34px system-ui, sans-serif';
  const w = Math.min(250, g.measureText(text).width + 30);
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.beginPath();
  g.roundRect((256 - w) / 2, 8, w, 46, 23);
  g.fill();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false }));
  s.scale.set(1.1, 0.275, 1);
  return s;
}

/** First-person weapon models. */
function viewGun(id: WeaponId) {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: '#2a2e33', roughness: 0.4, metalness: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: '#16181b', roughness: 0.6, metalness: 0.4 });
  const wood = new THREE.MeshStandardMaterial({ color: '#7a4f2a', roughness: 0.7 });
  const tan = new THREE.MeshStandardMaterial({ color: '#8b7a5a', roughness: 0.8 });
  const glass = new THREE.MeshStandardMaterial({ color: '#2a6aa8', roughness: 0.1, metalness: 0.9, emissive: '#0a2a4a' });
  const skin = new THREE.MeshStandardMaterial({ color: '#c99a6e', roughness: 0.8 });
  const sleeve = new THREE.MeshStandardMaterial({ color: '#4a4a3a', roughness: 0.9 });
  const b = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };
  const cyl = (r: number, len: number, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 14), m);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };
  let muzzle = -0.6;
  if (id === 'rifle') {
    b(0.07, 0.11, 0.5, metal, 0, 0, -0.1);
    cyl(0.018, 0.38, dark, 0, 0.02, -0.52);
    b(0.06, 0.16, 0.08, dark, 0, -0.12, -0.12).rotation.x = 0.25; // magazine
    b(0.05, 0.1, 0.22, tan, 0, -0.02, 0.24); // stock
    b(0.05, 0.12, 0.06, dark, 0, -0.1, 0.07).rotation.x = -0.3; // grip
    b(0.08, 0.07, 0.24, tan, 0, 0.0, -0.36); // handguard
    b(0.02, 0.05, 0.02, dark, 0, 0.085, -0.02); // rear sight
    b(0.012, 0.045, 0.012, dark, 0, 0.08, -0.45); // front post
    muzzle = -0.72;
  } else if (id === 'sniper') {
    b(0.075, 0.1, 0.62, wood, 0, -0.01, 0.0);
    cyl(0.02, 0.72, metal, 0, 0.03, -0.62);
    cyl(0.035, 0.34, dark, 0, 0.12, -0.08);
    cyl(0.042, 0.02, glass, 0, 0.12, -0.25);
    b(0.02, 0.05, 0.02, metal, 0.05, 0.04, 0.12); // bolt
    b(0.055, 0.09, 0.07, dark, 0, -0.1, -0.05);
    muzzle = -0.98;
  } else if (id === 'shotgun') {
    b(0.08, 0.1, 0.4, metal, 0, 0, -0.05);
    cyl(0.026, 0.55, dark, 0, 0.03, -0.45);
    cyl(0.022, 0.45, dark, 0, -0.03, -0.42);
    b(0.08, 0.07, 0.18, wood, 0, -0.03, -0.42); // pump
    b(0.06, 0.12, 0.26, wood, 0, -0.03, 0.24);
    muzzle = -0.74;
  } else {
    b(0.045, 0.06, 0.24, metal, 0, 0.02, -0.08);
    b(0.04, 0.13, 0.06, dark, 0, -0.07, 0.0).rotation.x = -0.25;
    b(0.01, 0.02, 0.01, dark, 0, 0.06, -0.18);
    muzzle = -0.22;
  }
  // hands and sleeves
  const hand = b(0.07, 0.07, 0.1, skin, 0.01, -0.09, id === 'pistol' ? 0.02 : 0.08);
  hand.rotation.x = -0.3;
  b(0.09, 0.09, 0.4, sleeve, 0.06, -0.14, id === 'pistol' ? 0.24 : 0.3);
  if (id !== 'pistol') {
    b(0.07, 0.06, 0.1, skin, -0.02, -0.06, id === 'shotgun' ? -0.42 : -0.34);
    b(0.09, 0.09, 0.4, sleeve, -0.12, -0.12, id === 'shotgun' ? -0.24 : -0.16).rotation.y = -0.45;
  }
  g.traverse((o) => ((o as THREE.Mesh).isMesh ? ((o as THREE.Mesh).castShadow = false) : 0));
  return { g, muzzle };
}

export interface ShotFx {
  from: V3;
  ends: V3[];
  impacts: { at: V3; n: V3 }[];
  mine: boolean;
  w: WeaponId;
}

/** Things that come and go during a round: shield walls, grenades in flight, the throw preview. */
export interface WorldFx {
  shields: { id: string; min: V3; max: V3; hp: number; team: 0 | 1 }[];
  nades: { id: string; x: number; y: number; z: number }[];
  arc: V3[] | null;
}
export interface View {
  frame(dt: number, me: Fighter | null, fighters: Fighter[], cam: { x: number; y: number; z: number; yaw: number; pitch: number; zoom: number; thirdPerson: boolean }, vm: { reload: number; draw: number; recoil: number; moving: number; heal: boolean }, world: WorldFx): void;
  shot(fx: ShotFx): void;
  hit(at: V3, head: boolean): void;
  boom(at: V3): void;
  /** Screen position (pixels in the host) of a world point, or null when behind the camera. */
  project(at: V3): { x: number; y: number } | null;
  resize(): void;
  dispose(): void;
}

export function buildView(host: HTMLElement, map: MapDef, names: string[], myTeam: 0 | 1, lowEnd: boolean): View {
  const P = map.palette;
  const renderer = new THREE.WebGLRenderer({ antialias: !lowEnd, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(lowEnd ? 1 : 1.5, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.autoClear = false;
  host.appendChild(renderer.domElement);
  renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none';

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(P.fog, 40, 170);
  const camera = new THREE.PerspectiveCamera(74, 1, 0.05, 450);
  camera.rotation.order = 'YXZ';

  // sky dome
  const skyGeo = new THREE.SphereGeometry(400, 24, 12);
  const top = new THREE.Color(P.sky[0]);
  const bottom = new THREE.Color(P.sky[1]);
  const cols: number[] = [];
  const pos = skyGeo.attributes.position!;
  for (let i = 0; i < pos.count; i++) {
    const k = Math.max(0, pos.getY(i) / 400);
    const c = bottom.clone().lerp(top, Math.pow(k, 0.6));
    cols.push(c.r, c.g, c.b);
  }
  skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  scene.add(new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false })));
  // sun disc
  const sunDir = new THREE.Vector3(-0.5, 0.75, 0.35).normalize();
  const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(14, 24), new THREE.MeshBasicMaterial({ color: '#fff6e0', fog: false }));
  sunDisc.position.copy(sunDir.clone().multiplyScalar(380));
  sunDisc.lookAt(0, 0, 0);
  scene.add(sunDisc);

  // light
  scene.add(new THREE.HemisphereLight(P.sky[0], P.ground, 0.75));
  const sun = new THREE.DirectionalLight(P.sun, 2.1);
  sun.position.copy(sunDir.clone().multiplyScalar(80));
  sun.castShadow = true;
  sun.shadow.mapSize.set(lowEnd ? 1024 : 2048, lowEnd ? 1024 : 2048);
  const sc = sun.shadow.camera;
  sc.left = -70;
  sc.right = 70;
  sc.top = 50;
  sc.bottom = -50;
  sc.near = 10;
  sc.far = 200;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const flashLight = new THREE.PointLight('#ffcf7a', 0, 9, 2);
  scene.add(flashLight);

  // textures
  const groundTex = tex(512, 512, (g) => {
    g.fillStyle = P.ground;
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `${P.ground2}${Math.floor(30 + Math.random() * 60).toString(16)}`;
      g.beginPath();
      g.ellipse(Math.random() * 512, Math.random() * 512, 10 + Math.random() * 40, 6 + Math.random() * 20, Math.random() * 3, 0, Math.PI * 2);
      g.fill();
    }
    noise(g, 512, 512, 7000, 0.12);
    noise(g, 512, 512, 2000, 0.12, true);
  }, [30, 18]);
  const concrete = tex(256, 256, (g) => {
    g.fillStyle = P.wall;
    g.fillRect(0, 0, 256, 256);
    noise(g, 256, 256, 4000, 0.1);
    g.strokeStyle = 'rgba(0,0,0,0.12)';
    for (let y = 0; y < 256; y += 64) (g.beginPath(), g.moveTo(0, y), g.lineTo(256, y), g.stroke());
    for (let i = 0; i < 6; i++) ((g.fillStyle = 'rgba(80,60,40,0.12)'), g.fillRect(Math.random() * 256, Math.random() * 256, 30, 90));
  });
  const containerTex = (color: string) =>
    tex(256, 128, (g) => {
      g.fillStyle = color;
      g.fillRect(0, 0, 256, 128);
      for (let x = 0; x < 256; x += 8) {
        g.fillStyle = x % 16 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.18)';
        g.fillRect(x, 0, 4, 128);
      }
      noise(g, 256, 128, 1500, 0.15);
      for (let i = 0; i < 5; i++) ((g.fillStyle = 'rgba(120,60,20,0.25)'), g.fillRect(Math.random() * 256, Math.random() * 128, 12, 30));
    });
  const crateTex = tex(128, 128, (g) => {
    g.fillStyle = P.crate;
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    for (let y = 0; y < 128; y += 21) g.fillRect(0, y, 128, 2);
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = 8;
    g.strokeRect(4, 4, 120, 120);
    g.beginPath();
    g.moveTo(8, 8);
    g.lineTo(120, 120);
    g.stroke();
    noise(g, 128, 128, 800, 0.15);
  });
  const bagTex = tex(128, 64, (g) => {
    g.fillStyle = P.sandbag;
    g.fillRect(0, 0, 128, 64);
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) {
        g.fillStyle = 'rgba(0,0,0,0.18)';
        g.beginPath();
        g.ellipse(k * 32 + (r % 2) * 16 + 16, r * 16 + 8, 15, 7, 0, 0, Math.PI * 2);
        g.stroke();
      }
    noise(g, 128, 64, 600, 0.18);
  });

  // ground
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(map.hx * 2 + 300, map.hz * 2 + 300), new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  // distant hills
  const hillMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(P.rock).multiplyScalar(0.8), roughness: 1, flatShading: true });
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const r = 150 + (i % 3) * 25;
    const h = 20 + ((i * 37) % 30);
    const geo = new THREE.ConeGeometry(30 + (i % 4) * 8, h, 9, 3);
    const hp = geo.attributes.position!;
    for (let k = 0; k < hp.count; k++) if (hp.getY(k) < h / 2 - 0.1) hp.setXYZ(k, hp.getX(k) * (0.85 + Math.sin(k * 3.7 + i) * 0.15), hp.getY(k) * (0.8 + Math.cos(k * 2.3) * 0.12), hp.getZ(k) * (0.85 + Math.cos(k * 5.1 + i) * 0.15));
    geo.computeVertexNormals();
    const hill = new THREE.Mesh(geo, hillMat);
    hill.scale.y = 0.75;
    hill.position.set(Math.cos(a) * r, h / 2 - 2, Math.sin(a) * r * 0.8);
    scene.add(hill);
  }

  // map boxes, merged per material
  const groups = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  const add = (key: string, mat: () => THREE.Material, geo: THREE.BufferGeometry) => {
    let e = groups.get(key);
    if (!e) groups.set(key, (e = { mat: mat(), geos: [] }));
    e.geos.push(geo);
  };
  const uvScale = (geo: THREE.BufferGeometry, sx: number, sy: number, sz: number, k = 0.5) => {
    // box faces: scale UVs by the face's real size, so textures keep their density
    const uv = geo.attributes.uv!;
    const sizes = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
    for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) uv.setXY(f * 4 + v, uv.getX(f * 4 + v) * sizes[f]![0]! * k, uv.getY(f * 4 + v) * sizes[f]![1]! * k);
  };
  const boxGeo = (b: Box, k = 0.5) => {
    const sx = b.max[0] - b.min[0];
    const sy = b.max[1] - b.min[1];
    const sz = b.max[2] - b.min[2];
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    uvScale(geo, sx, sy, sz, k);
    geo.translate((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    return geo;
  };
  for (const b of map.boxes) {
    switch (b.kind) {
      case 'wall':
      case 'building':
      case 'roof':
      case 'stairs':
        add('concrete', () => new THREE.MeshStandardMaterial({ map: concrete, roughness: 0.95 }), boxGeo(b, 0.35));
        break;
      case 'container':
        add(`cont${b.tint}`, () => new THREE.MeshStandardMaterial({ map: containerTex(P.container[b.tint % P.container.length]!), roughness: 0.6, metalness: 0.3 }), boxGeo(b, 0.3));
        break;
      case 'crate':
        add('crate', () => new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.85 }), boxGeo(b, 1 / 1.2));
        break;
      case 'sandbag':
        add('bag', () => new THREE.MeshStandardMaterial({ map: bagTex, roughness: 1 }), boxGeo(b, 0.6));
        break;
      case 'tower':
        add('wood', () => new THREE.MeshStandardMaterial({ color: '#6b4e33', roughness: 0.9 }), boxGeo(b));
        break;
      case 'pipe': {
        const L = b.max[0] - b.min[0];
        const r = (b.max[1] - b.min[1]) / 2;
        const geo = new THREE.CylinderGeometry(r, r, L, 18);
        geo.rotateZ(Math.PI / 2);
        geo.translate((b.min[0] + b.max[0]) / 2, b.min[1] + r, (b.min[2] + b.max[2]) / 2);
        add('pipe', () => new THREE.MeshStandardMaterial({ color: '#7d8a93', roughness: 0.4, metalness: 0.7 }), geo);
        break;
      }
      case 'rock': {
        const geo = new THREE.IcosahedronGeometry(1, 1);
        const p = geo.attributes.position!;
        for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.9 + Math.sin(i * 12.9) * 0.12), p.getY(i), p.getZ(i) * (0.9 + Math.cos(i * 7.3) * 0.12));
        geo.scale((b.max[0] - b.min[0]) * 0.6, b.max[1] - b.min[1], (b.max[2] - b.min[2]) * 0.6);
        geo.translate((b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2);
        geo.computeVertexNormals();
        add('rock', () => new THREE.MeshStandardMaterial({ color: P.rock, roughness: 1, flatShading: true }), geo);
        break;
      }
    }
  }
  for (const { mat, geos } of groups.values()) {
    const mesh = new THREE.Mesh(mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g)), false), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // soldiers (rebuilt in the other team's colours if a player switches sides)
  const makeModel = (i: number, team: 0 | 1) => {
    const m = soldier(team);
    scene.add(m.root);
    const tag = nameTag(names[i] ?? '', TEAM_COLORS[team]);
    tag.position.y = 2.15;
    m.root.add(tag);
    const down = nameTag('KNOCKED', '#ff6b6b');
    down.position.y = 1.25;
    down.scale.set(0.9, 0.225, 1);
    down.visible = false;
    m.root.add(down);
    return { ...m, tag, team, fall: 0, lie: 0, down };
  };
  const models = names.map((_, i) => makeModel(i, (i % 2) as 0 | 1));
  const disposeModel = (m: (typeof models)[number]) => {
    scene.remove(m.root);
    m.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose?.();
      const mat = mesh.material as THREE.Material | undefined;
      (mat as THREE.SpriteMaterial | undefined)?.map?.dispose();
      mat?.dispose?.();
    });
  };

  // first-person weapon, drawn in its own pass so it never clips into walls
  const vmScene = new THREE.Scene();
  vmScene.add(new THREE.HemisphereLight('#ffffff', '#444444', 1.2));
  const vmSun = new THREE.DirectionalLight('#ffffff', 1.4);
  vmSun.position.set(-1, 2, 1);
  vmScene.add(vmSun);
  const vmCam = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
  const guns = Object.fromEntries((Object.keys(WEAPONS) as WeaponId[]).map((id) => [id, viewGun(id)])) as Record<WeaponId, ReturnType<typeof viewGun>>;
  const vmHolder = new THREE.Group();
  vmHolder.scale.setScalar(VM_SCALE);
  vmScene.add(vmHolder);
  for (const g of Object.values(guns)) ((g.g.visible = false), vmHolder.add(g.g));
  const flashTex = tex(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    r.addColorStop(0, 'rgba(255,255,230,1)');
    r.addColorStop(0.3, 'rgba(255,190,80,0.9)');
    r.addColorStop(1, 'rgba(255,120,0,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  });
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  flash.scale.setScalar(0.25);
  vmHolder.add(flash);
  let flashT = 0;
  let kick = 0;
  let bob = 0;
  let sway = { x: 0, y: 0 };
  let lastYaw = 0;
  let lastPitch = 0;
  let shownGun: WeaponId | null = null;

  // tracers, impact puffs and marks
  const tracers: { line: THREE.Line; life: number }[] = [];
  const tracerMat = new THREE.LineBasicMaterial({ color: '#ffe2a0', transparent: true, opacity: 0.9 });
  const PUFFS = 360;
  const puffGeo = new THREE.BufferGeometry();
  const puffPos = new Float32Array(PUFFS * 3).fill(-999);
  const puffVel = new Float32Array(PUFFS * 3);
  const puffLife = new Float32Array(PUFFS);
  const puffCol = new Float32Array(PUFFS * 3);
  puffGeo.setAttribute('position', new THREE.BufferAttribute(puffPos, 3));
  puffGeo.setAttribute('color', new THREE.BufferAttribute(puffCol, 3));
  const puffs = new THREE.Points(puffGeo, new THREE.PointsMaterial({ size: 0.09, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false }));
  scene.add(puffs);
  let puffI = 0;
  const burst = (at: V3, n: V3, color: THREE.Color, count: number, speed: number) => {
    for (let k = 0; k < count; k++) {
      const i = puffI++ % PUFFS;
      puffPos.set(at, i * 3);
      puffVel.set([(n[0] + (Math.random() - 0.5) * 1.4) * speed, (n[1] + Math.random() * 0.8) * speed, (n[2] + (Math.random() - 0.5) * 1.4) * speed], i * 3);
      puffLife[i] = 0.35 + Math.random() * 0.35;
      puffCol.set([color.r, color.g, color.b], i * 3);
    }
  };
  const MARKS = 60;
  const markMat = new THREE.MeshBasicMaterial({ color: '#1a1410', transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const markGeo = new THREE.CircleGeometry(0.05, 8);
  const marks: THREE.Mesh[] = [];
  let markI = 0;
  const dust = new THREE.Color(P.ground2);
  const spark = new THREE.Color('#ffd27a');
  const red = new THREE.Color('#b3261e');

  // shield walls, grenades, the throw arc, explosions
  const shieldMats = [0, 1].map((t) => {
    const c = new THREE.Color(TEAM_COLORS[t as 0 | 1]);
    return new THREE.MeshStandardMaterial({ color: c.clone().lerp(new THREE.Color('#dff6ff'), 0.55), emissive: c, emissiveIntensity: 0.25, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.88 });
  });
  const shieldMeshes = new Map<string, { mesh: THREE.Mesh; born: number }>();
  const nadeGeo = new THREE.SphereGeometry(0.09, 10, 8);
  const nadeMat = new THREE.MeshStandardMaterial({ color: '#3b4a2a', roughness: 0.6, metalness: 0.4 });
  const nadeMeshes = new Map<string, THREE.Mesh>();
  const ARC = 140;
  const arcGeo = new THREE.BufferGeometry();
  const arcPos = new Float32Array(ARC * 3).fill(-999);
  arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPos, 3));
  const arc = new THREE.Points(arcGeo, new THREE.PointsMaterial({ color: '#fff3b0', size: 0.12, transparent: true, opacity: 0.85, depthWrite: false }));
  arc.frustumCulled = false;
  scene.add(arc);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.0, 1, 40), new THREE.MeshBasicMaterial({ color: '#ff5a3c', transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  scene.add(ring);
  const blasts: { s: THREE.Sprite; life: number }[] = [];
  const fire = new THREE.Color('#ffb347');
  const smoke = new THREE.Color('#5b5550');
  const muzzle = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  muzzle.scale.setScalar(0.6);
  muzzle.visible = false;
  scene.add(muzzle);
  let muzzleT = 0;

  const resize = () => {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    vmCam.aspect = w / h;
    vmCam.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  const tmp = new THREE.Vector3();
  return {
    frame(dt, me, fighters, cam, vm, world) {
      camera.position.set(cam.x, cam.y, cam.z);
      camera.rotation.set(cam.pitch, cam.yaw, 0);
      const fov = 74 / cam.zoom;
      if (Math.abs(camera.fov - fov) > 0.01) ((camera.fov = fov), camera.updateProjectionMatrix());
      // keep the shadow box around the camera
      sun.position.set(cam.x + sunDir.x * 80, sunDir.y * 80, cam.z + sunDir.z * 80);
      sun.target.position.set(cam.x, 0, cam.z);

      // soldiers
      for (const f of fighters) {
        let m = models[f.i];
        if (!m) continue;
        if (m.team !== f.team) {
          disposeModel(m);
          m = models[f.i] = makeModel(f.i, f.team);
        }
        const isMe = me && f.i === me.i && !cam.thirdPerson;
        m.root.visible = !isMe;
        m.root.position.set(f.x, f.y, f.z);
        m.root.rotation.y = f.yaw;
        const speed = Math.hypot(f.vx, f.vz);
        const flat = f.prone || f.down;
        // lying down (prone, or knocked and crawling) eases in; legs straighten and arms reach forward
        m.lie += ((flat ? 1 : 0) - m.lie) * Math.min(1, dt * 9);
        const swing = Math.sin(f.stride * 2.2) * Math.min(flat ? 0.35 : 0.7, speed * (flat ? 0.5 : 0.14));
        const cr = f.crouch ? 1 : 0;
        m.L.thigh.rotation.x = swing - cr * 1.1;
        m.R.thigh.rotation.x = -swing - cr * 0.6;
        m.L.knee.rotation.x = (Math.max(0, -swing) * 1.2 + cr * 1.6) * (1 - m.lie) + (f.down ? 0.9 : 0);
        m.R.knee.rotation.x = (Math.max(0, swing) * 1.2 + cr * 1.1) * (1 - m.lie) + (f.down ? 0.4 : 0);
        m.hips.position.y = f.crouch ? 0.6 : 0.92 + Math.abs(Math.cos(f.stride * 2.2)) * Math.min(0.05, speed * 0.01) * (1 - m.lie);
        m.arms.rotation.x = f.down ? 1.3 + Math.sin(f.stride * 2.2) * 0.3 : f.pitch * 0.9 + m.lie * 1.5;
        m.gun.visible = !f.down;
        m.head.rotation.x = f.pitch * 0.4 + m.lie * 1.35;
        m.torso.rotation.x = f.crouch ? 0.25 : 0;
        // falling when out of the round, standing back up at a new round
        m.fall += ((f.alive ? 0 : 1) - m.fall) * Math.min(1, dt * (f.alive ? 20 : 5));
        m.body.rotation.x = -m.lie * 1.5 * (1 - m.fall) + m.fall * 1.45;
        m.body.position.y = m.lie * 0.16 - m.fall * 0.15;
        m.tag.visible = f.alive && !(me && f.i === me.i) && (f.team === myTeam || !!(me && Math.hypot(f.x - me.x, f.z - me.z) < 30));
        m.tag.position.y = flat ? 0.9 : f.crouch ? 1.6 : 2.15;
        m.down.visible = f.down;
      }

      // first-person weapon
      const w = me && me.alive && !cam.thirdPerson ? me.slots[me.slot]! : null;
      if (w !== shownGun) {
        for (const [id, g] of Object.entries(guns)) g.g.visible = id === w;
        shownGun = w;
      }
      const scoped = w === 'sniper' && cam.zoom > 2;
      vmHolder.visible = !!w && !scoped && !vm.heal;
      if (w) {
        const g = guns[w];
        bob += dt * vm.moving * 9;
        const dyaw = ((cam.yaw - lastYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        sway.x += (Math.max(-0.05, Math.min(0.05, -dyaw * 0.6)) - sway.x) * Math.min(1, dt * 10);
        sway.y += (Math.max(-0.05, Math.min(0.05, (cam.pitch - lastPitch) * 0.6)) - sway.y) * Math.min(1, dt * 10);
        kick += (0 - kick) * Math.min(1, dt * 14);
        const ads = cam.zoom > 1.05 ? Math.min(1, (cam.zoom - 1) / 0.12) : 0;
        const bobAmt = (1 - ads * 0.85) * vm.moving;
        // hip: low and to the right; aimed: the sight lined up with the centre of the screen
        const S = VM_SCALE;
        const sight = w === 'rifle' ? 0.098 : w === 'pistol' ? 0.07 : 0.06;
        const baseX = 0.16 * (1 - ads);
        const baseY = -0.15 * (1 - ads) - sight * S * ads;
        const baseZ = -0.4 + ads * 0.08;
        const reload = vm.reload > 0 ? Math.sin(Math.min(1, vm.reload) * Math.PI) : 0;
        const draw = vm.draw;
        vmHolder.position.set(baseX + Math.sin(bob) * 0.01 * bobAmt + sway.x * 0.6, baseY + Math.abs(Math.cos(bob)) * 0.008 * bobAmt + sway.y * 0.6 - reload * 0.08 - draw * 0.2, baseZ + kick * 0.05);
        vmHolder.rotation.set(kick * 0.25 + reload * 0.6 - draw * 0.8, ads ? 0 : 0.04, reload * 0.5);
        flash.position.set(0, 0.02, g.muzzle);
      }
      lastYaw = cam.yaw;
      lastPitch = cam.pitch;
      flashT -= dt;
      flash.visible = flashT > 0;
      flash.material.rotation = Math.random() * 6;
      flashLight.intensity = flashT > 0 ? 18 : 0;

      // shield walls (rise up when placed, crack and fade as they weaken)
      const live = new Set<string>();
      for (const sh of world.shields) {
        live.add(sh.id);
        let e = shieldMeshes.get(sh.id);
        if (!e) {
          const g = new THREE.BoxGeometry(sh.max[0] - sh.min[0], sh.max[1] - sh.min[1], sh.max[2] - sh.min[2]);
          const mesh = new THREE.Mesh(g, shieldMats[sh.team]!.clone());
          mesh.castShadow = mesh.receiveShadow = true;
          mesh.position.set((sh.min[0] + sh.max[0]) / 2, (sh.min[1] + sh.max[1]) / 2, (sh.min[2] + sh.max[2]) / 2);
          scene.add(mesh);
          e = { mesh, born: 0 };
          shieldMeshes.set(sh.id, e);
          burst([mesh.position.x, sh.min[1] + 0.1, mesh.position.z], [0, 1, 0], new THREE.Color('#e8fbff'), 14, 2.5);
        }
        e.born = Math.min(1, e.born + dt * 5);
        e.mesh.scale.y = 0.05 + e.born * 0.95;
        e.mesh.position.y = sh.min[1] + ((sh.max[1] - sh.min[1]) * e.mesh.scale.y) / 2;
        (e.mesh.material as THREE.MeshStandardMaterial).opacity = 0.45 + 0.43 * Math.min(1, sh.hp / 450);
      }
      for (const [id, e] of shieldMeshes)
        if (!live.has(id)) {
          burst([e.mesh.position.x, e.mesh.position.y, e.mesh.position.z], [0, 0.5, 0], new THREE.Color('#dff6ff'), 22, 4);
          scene.remove(e.mesh);
          e.mesh.geometry.dispose();
          (e.mesh.material as THREE.Material).dispose();
          shieldMeshes.delete(id);
        }
      // grenades in flight
      const flying = new Set<string>();
      for (const n of world.nades) {
        flying.add(n.id);
        let mesh = nadeMeshes.get(n.id);
        if (!mesh) ((mesh = new THREE.Mesh(nadeGeo, nadeMat)), (mesh.castShadow = true), scene.add(mesh), nadeMeshes.set(n.id, mesh));
        mesh.position.set(n.x, n.y, n.z);
        mesh.rotation.x += dt * 9;
      }
      for (const [id, mesh] of nadeMeshes) if (!flying.has(id)) (scene.remove(mesh), nadeMeshes.delete(id));
      // the throw arc, with the blast radius where it lands
      if (world.arc && world.arc.length) {
        for (let i = 0; i < ARC; i++) {
          const q = world.arc[i];
          arcPos.set(q ? q : [0, -999, 0], i * 3);
        }
        arcGeo.attributes.position!.needsUpdate = true;
        arc.visible = true;
        const end = world.arc[world.arc.length - 1]!;
        ring.visible = true;
        ring.position.set(end[0], Math.max(0.03, end[1] - 0.05), end[2]);
        ring.scale.setScalar(7);
      } else arc.visible = ring.visible = false;
      // explosions
      for (let i = blasts.length - 1; i >= 0; i--) {
        const b = blasts[i]!;
        b.life -= dt;
        b.s.scale.setScalar(2 + (1 - b.life / 0.45) * 7);
        b.s.material.opacity = Math.max(0, b.life / 0.45);
        if (b.life <= 0) (scene.remove(b.s), b.s.material.dispose(), blasts.splice(i, 1));
      }
      muzzleT -= dt;
      muzzle.visible = muzzleT > 0;
      muzzle.material.rotation = Math.random() * 6;

      // tracers
      for (let i = tracers.length - 1; i >= 0; i--) {
        const t = tracers[i]!;
        t.life -= dt;
        (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, t.life / 0.09);
        if (t.life <= 0) {
          scene.remove(t.line);
          t.line.geometry.dispose();
          (t.line.material as THREE.Material).dispose();
          tracers.splice(i, 1);
        }
      }
      // puffs
      for (let i = 0; i < PUFFS; i++) {
        if (puffLife[i]! <= 0) continue;
        puffLife[i]! -= dt;
        if (puffLife[i]! <= 0) {
          puffPos[i * 3 + 1] = -999;
          continue;
        }
        puffVel[i * 3 + 1]! -= 6 * dt;
        for (let a = 0; a < 3; a++) puffPos[i * 3 + a]! += puffVel[i * 3 + a]! * dt;
      }
      puffGeo.attributes.position!.needsUpdate = true;
      puffGeo.attributes.color!.needsUpdate = true;

      renderer.clear();
      renderer.render(scene, camera);
      if (vmHolder.visible) {
        renderer.clearDepth();
        renderer.render(vmScene, vmCam);
      }
    },
    shot(fx) {
      if (fx.mine) {
        flashT = 0.05;
        kick = 1;
        flashLight.position.set(camera.position.x, camera.position.y, camera.position.z);
      }
      // tracer from the muzzle (a little right of and below the eye, along the shot) to each end
      const from = new THREE.Vector3(...fx.from);
      const end0 = fx.ends[0] ? new THREE.Vector3(...fx.ends[0]) : from.clone();
      const dir = end0.clone().sub(from).normalize();
      const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
      if (fx.mine && shownGun) {
        tmp.set(0.18, -0.15, -0.6).applyEuler(camera.rotation);
        from.add(tmp);
      } else {
        from.addScaledVector(dir, 0.75).addScaledVector(right, 0.2).add(new THREE.Vector3(0, -0.12, 0));
        muzzle.position.copy(from);
        muzzleT = 0.05;
        flashLight.position.copy(from);
        flashLight.intensity = 10;
        flashT = Math.max(flashT, 0.03);
      }
      const n = fx.w === 'shotgun' ? 3 : 1;
      for (let k = 0; k < Math.min(n, fx.ends.length); k++) {
        const geo = new THREE.BufferGeometry().setFromPoints([from, new THREE.Vector3(...fx.ends[k]!)]);
        const line = new THREE.Line(geo, tracerMat.clone());
        scene.add(line);
        tracers.push({ line, life: 0.09 });
      }
      for (const im of fx.impacts.slice(0, 6)) {
        burst(im.at, im.n, dust, 5, 2.2);
        burst(im.at, im.n, spark, 2, 4);
        const mk = marks[markI % MARKS] ?? new THREE.Mesh(markGeo, markMat);
        if (!marks[markI % MARKS]) ((marks[markI % MARKS] = mk), scene.add(mk));
        markI++;
        mk.position.set(im.at[0] + im.n[0] * 0.01, im.at[1] + im.n[1] * 0.01, im.at[2] + im.n[2] * 0.01);
        mk.lookAt(im.at[0] + im.n[0], im.at[1] + im.n[1], im.at[2] + im.n[2]);
      }
    },
    boom(at) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      s.position.set(at[0], at[1] + 0.6, at[2]);
      scene.add(s);
      blasts.push({ s, life: 0.45 });
      burst(at, [0, 1, 0], fire, 40, 7);
      burst(at, [0, 1, 0], smoke, 40, 3.5);
      burst(at, [0, 1, 0], dust, 30, 5);
      flashLight.position.set(at[0], at[1] + 1, at[2]);
      flashT = 0.12;
    },
    project(at) {
      tmp.set(at[0], at[1], at[2]).project(camera);
      if (tmp.z > 1) return null;
      return { x: ((tmp.x + 1) / 2) * host.clientWidth, y: ((1 - tmp.y) / 2) * host.clientHeight };
    },
    hit(at, head) {
      burst(at, [0, 0.4, 0], red, head ? 10 : 6, head ? 2.4 : 1.6);
    },
    resize,
    dispose() {
      ro.disconnect();
      renderer.dispose();
      for (const s of [scene, vmScene])
        s.traverse((o) => {
          const m = o as THREE.Mesh;
          m.geometry?.dispose?.();
          const mat = m.material as THREE.Material | THREE.Material[] | undefined;
          (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => {
            (x as THREE.MeshStandardMaterial).map?.dispose();
            x.dispose();
          });
        });
      renderer.domElement.remove();
    },
  };
}
export { CROUCH_EYE, EYE };
