/**
 * Game music and sound effects, synthesised live with Web Audio (no audio files: nothing to download or license).
 * Every game has its own soundtrack recipe (tempo, scale, chords, instruments, drum groove) composed into a
 * looping piece from the game's id, and its own "voice" for effects, so each game sounds like itself.
 * Music and effects can be switched off separately; the choice is remembered on this device.
 */

export type Sfx =
  | 'tap' | 'jump' | 'land' | 'coin' | 'hit' | 'boom' | 'pop' | 'win' | 'lose' | 'level' | 'whoosh'
  | 'bounce' | 'swish' | 'rim' | 'place' | 'roll' | 'capture' | 'tick' | 'power' | 'error' | 'clack'
  | 'splash' | 'zap' | 'flip' | 'match' | 'draw' | 'cheer' | 'thud' | 'turn' | 'card' | 'shuffle' | 'step' | 'crowd'
  | 'rifle' | 'sniper' | 'shotgun' | 'pistol' | 'reload' | 'bolt' | 'empty' | 'hitmark' | 'headshot' | 'ricochet' | 'distant'
  | 'explode' | 'pin' | 'wall' | 'knock' | 'revive' | 'armor';

type Inst = 'square' | 'triangle' | 'sawtooth' | 'sine' | 'pluck' | 'bell' | 'pad' | 'epiano' | 'brass' | 'strings';
interface Recipe {
  bpm: number;
  /** MIDI note of the key's root. */
  root: number;
  /** Scale as semitones from the root. */
  scale: number[];
  /** Chords as scale degrees (0-based), one per bar. */
  prog: number[];
  lead?: Inst;
  bass?: Inst;
  pad?: Inst;
  /** Drum grid, 16 steps per bar: k kick, s snare, h hat, t tom, c clap, b tabla, r rim. */
  drums?: Partial<Record<'k' | 's' | 'h' | 't' | 'c' | 'b' | 'r', string>>;
  /** How busy the melody is, 0–1. */
  density?: number;
  swing?: number;
  /** Lead octave shift. */
  oct?: number;
  /** Brightness of the whole mix, Hz. */
  cutoff?: number;
  /** Effects voice: pitch factor and waveform. */
  voice?: { pitch: number; wave: OscillatorType };
  /** Arpeggio instead of a melody line. */
  arp?: boolean;
}

const MAJ = [0, 2, 4, 5, 7, 9, 11];
const MIN = [0, 2, 3, 5, 7, 8, 10];
const DOR = [0, 2, 3, 5, 7, 9, 10];
const MIX = [0, 2, 4, 5, 7, 9, 10];
const LYD = [0, 2, 4, 6, 7, 9, 11];
const PHR = [0, 1, 4, 5, 7, 8, 10]; // Phrygian dominant
const HMIN = [0, 2, 3, 5, 7, 8, 11];
const PENT = [0, 2, 4, 7, 9, 12, 14];
const RAGA = [0, 1, 4, 5, 7, 8, 11]; // like Bhairav

const FOUR = { k: 'x...x...x...x...', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' };

/** Each game's soundtrack. */
const RECIPES: Record<string, Recipe> = {
  hopquest: { bpm: 132, root: 60, scale: MAJ, prog: [0, 4, 5, 3], lead: 'square', bass: 'triangle', drums: FOUR, density: 0.6, voice: { pitch: 1.2, wave: 'square' } },
  bunker: { bpm: 96, root: 45, scale: MIN, prog: [0, 0, 5, 6], lead: 'sawtooth', bass: 'sawtooth', pad: 'pad', drums: { k: 'x..x..x...x..x..', s: '....x.......x..x', h: '..x...x...x...x.' }, density: 0.25, oct: -1, cutoff: 1400, voice: { pitch: 0.7, wave: 'sawtooth' } },
  rebound: { bpm: 140, root: 62, scale: PENT, prog: [0, 3, 1, 4], lead: 'pluck', bass: 'triangle', drums: { k: 'x.....x.x.......', s: '....x.......x...', h: '..x...x...x...x.' }, density: 0.55, voice: { pitch: 1.4, wave: 'triangle' } },
  ridgeline: { bpm: 104, root: 45, scale: DOR, prog: [0, 6, 5, 6], lead: 'brass', bass: 'sawtooth', pad: 'strings', drums: { k: 'x.....x...x.....', s: '....x.......x...', t: '..............xx', h: 'x.x.x.x.x.x.x.x.' }, density: 0.18, oct: -1, cutoff: 1800, voice: { pitch: 1, wave: 'triangle' } },
  penfight: { bpm: 80, root: 50, scale: HMIN, prog: [0, 5, 3, 4], lead: 'brass', bass: 'sawtooth', pad: 'strings', drums: { k: 'x.......x.x.....', t: '......x.......xx', h: '' }, density: 0.2, oct: -1, cutoff: 2600, voice: { pitch: 0.85, wave: 'triangle' } },
  stackfall: { bpm: 128, root: 57, scale: HMIN, prog: [0, 3, 4, 0], lead: 'square', bass: 'square', drums: FOUR, density: 0.7, voice: { pitch: 1, wave: 'square' } },
  serpent: { bpm: 112, root: 52, scale: PHR, prog: [0, 1, 0, 6], lead: 'pluck', bass: 'triangle', drums: { b: 'x..x..x.x..x..x.', h: '..x...x...x...x.' }, density: 0.5, voice: { pitch: 1.1, wave: 'triangle' } },
  marbles: { bpm: 100, root: 65, scale: LYD, prog: [0, 1, 4, 3], lead: 'bell', bass: 'sine', pad: 'pad', drums: { k: 'x.......x.......', h: '....x.......x...' }, density: 0.35, arp: true, voice: { pitch: 1.3, wave: 'sine' } },
  skyline: { bpm: 118, root: 57, scale: DOR, prog: [0, 5, 3, 4], lead: 'sawtooth', bass: 'sawtooth', pad: 'pad', drums: { k: 'x...x...x...x...', c: '....x.......x...', h: '..x...x...x...x.' }, arp: true, density: 0.6, cutoff: 3200, voice: { pitch: 1, wave: 'sawtooth' } },
  glowmaze: { bpm: 124, root: 50, scale: DOR, prog: [0, 0, 6, 5], lead: 'square', bass: 'sawtooth', pad: 'pad', drums: { k: 'x...x...x...x...', h: 'xxx.xxx.xxx.xxx.' }, arp: true, density: 0.5, cutoff: 2400, voice: { pitch: 0.9, wave: 'square' } },
  flapjump: { bpm: 150, root: 67, scale: MAJ, prog: [0, 3, 4, 0], lead: 'pluck', bass: 'triangle', drums: { k: 'x.......x.......', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' }, density: 0.55, voice: { pitch: 1.5, wave: 'triangle' } },
  hoops: { bpm: 90, root: 53, scale: DOR, prog: [0, 3, 6, 4], lead: 'epiano', bass: 'sine', drums: { k: 'x..x......x.....', s: '....x.......x...', h: 'x.x.x.x.x.xxx.x.' }, swing: 0.18, density: 0.35, voice: { pitch: 0.9, wave: 'sine' } },
  cuppong: { bpm: 112, root: 55, scale: MIX, prog: [0, 6, 3, 0], lead: 'epiano', bass: 'square', drums: { k: 'x..x..x...x.....', c: '....x.......x...', h: '.x.x.x.x.x.x.x.x' }, swing: 0.1, density: 0.45, voice: { pitch: 1.1, wave: 'square' } },
  tictactoe: { bpm: 76, root: 60, scale: MAJ, prog: [0, 5, 3, 4], lead: 'epiano', bass: 'sine', drums: { k: 'x.........x.....', s: '....x.......x...', h: '..x...x...x...x.' }, swing: 0.15, density: 0.3, cutoff: 1800, voice: { pitch: 1, wave: 'sine' } },
  fourrow: { bpm: 88, root: 58, scale: LYD, prog: [0, 4, 5, 3], lead: 'bell', pad: 'pad', bass: 'sine', drums: { k: 'x.......x.......', h: '....x.......x...' }, arp: true, density: 0.25, cutoff: 2200, voice: { pitch: 0.95, wave: 'sine' } },
  dots: { bpm: 104, root: 62, scale: MAJ, prog: [0, 3, 1, 4], lead: 'pluck', bass: 'pluck', drums: { k: 'x.......x.......', r: '....x.......x.x.' }, density: 0.5, voice: { pitch: 1.2, wave: 'triangle' } },
  ludo: { bpm: 100, root: 57, scale: RAGA, prog: [0, 3, 4, 0], lead: 'pluck', bass: 'triangle', pad: 'pad', drums: { b: 'x.xx..x.x.xx..x.', k: 'x.......x.......' }, density: 0.45, voice: { pitch: 1, wave: 'triangle' } },
  bingo: { bpm: 108, root: 55, scale: MIX, prog: [0, 3, 1, 4], lead: 'epiano', bass: 'pluck', drums: { k: 'x.......x.......', r: '..x...x...x...x.', h: 'x.xx.xx.x.xx.xx.' }, swing: 0.2, density: 0.4, voice: { pitch: 1.1, wave: 'sine' } },
  memory: { bpm: 92, root: 72, scale: MAJ, prog: [0, 5, 3, 4], lead: 'bell', bass: 'sine', density: 0.4, arp: true, voice: { pitch: 1.6, wave: 'sine' } },
  npat: { bpm: 120, root: 60, scale: MIX, prog: [0, 6, 3, 4], lead: 'pluck', bass: 'triangle', drums: { k: 'x.......x.......', r: 'x...x...x...x...' }, density: 0.35, voice: { pitch: 1.1, wave: 'triangle' } },
  sudoku: { bpm: 70, root: 57, scale: MAJ, prog: [0, 4, 5, 3], lead: 'epiano', pad: 'pad', bass: 'sine', density: 0.25, arp: true, cutoff: 1600, voice: { pitch: 1, wave: 'sine' } },
  wordchain: { bpm: 116, root: 62, scale: MAJ, prog: [0, 4, 5, 3], lead: 'pluck', bass: 'triangle', drums: { k: 'x...x...x...x...', h: '..x...x...x...x.', r: '....x.......x...' }, density: 0.45, voice: { pitch: 1.2, wave: 'triangle' } },
  sketch: { bpm: 96, root: 64, scale: LYD, prog: [0, 1, 4, 5], lead: 'bell', bass: 'pluck', drums: { k: 'x.......x.x.....', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' }, swing: 0.12, density: 0.35, voice: { pitch: 1.3, wave: 'sine' } },
  carrom: { bpm: 94, root: 53, scale: MIX, prog: [0, 3, 6, 4], lead: 'epiano', bass: 'pluck', drums: { b: 'x..x.x..x..x.x..', h: '..x...x...x...x.' }, swing: 0.14, density: 0.35, voice: { pitch: 0.9, wave: 'triangle' } },
  snakes: { bpm: 126, root: 60, scale: MAJ, prog: [0, 3, 4, 3], lead: 'square', bass: 'triangle', drums: { k: 'x...x...x...x...', s: '....x.......x...', h: '.x.x.x.x.x.x.x.x' }, density: 0.55, voice: { pitch: 1.25, wave: 'square' } },
  cards: { bpm: 122, root: 57, scale: DOR, prog: [0, 3, 6, 4], lead: 'epiano', bass: 'sawtooth', drums: { k: 'x..x..x...x.....', c: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' }, density: 0.45, cutoff: 2600, voice: { pitch: 1, wave: 'square' } },
  tugwar: { bpm: 138, root: 50, scale: MIN, prog: [0, 6, 5, 4], lead: 'brass', bass: 'sawtooth', pad: 'strings', drums: { k: 'x.x.x.x.x.x.x.x.', s: '....x.......x...', t: '..............xx' }, density: 0.35, cutoff: 3000, voice: { pitch: 0.8, wave: 'sawtooth' } },
  bumpers: { bpm: 128, root: 52, scale: PHR, prog: [0, 1, 6, 0], lead: 'sawtooth', bass: 'square', pad: 'pad', drums: { k: 'x...x...x...x...', c: '....x.......x...', h: 'xxx.xxx.xxx.xxx.' }, arp: true, density: 0.55, cutoff: 3400, voice: { pitch: 0.95, wave: 'sawtooth' } },
};

/* ── settings ─────────────────────────────────────────────── */
const KEY = 'games.audio';
type Settings = { music: boolean; sfx: boolean };
let settings: Settings = (() => {
  try {
    return { music: true, sfx: true, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return { music: true, sfx: true };
  }
})();
const listeners = new Set<() => void>();
export const audioSettings = {
  get: () => settings,
  set(p: Partial<Settings>) {
    settings = { ...settings, ...p };
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* private mode */
    }
    if (!settings.music) stopMusic();
    else if (current) startMusic(current);
    listeners.forEach((f) => f());
  },
  subscribe(f: () => void) {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
};

/* ── engine ───────────────────────────────────────────────── */
let ctx: AudioContext | null = null;
let master: GainNode;
let musicBus: GainNode;
let sfxBus: GainNode;
let noise: AudioBuffer;
let comp: DynamicsCompressorNode;
let musicFilter: BiquadFilterNode;
let echo: DelayNode;

function ac() {
  if (ctx) return ctx;
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  master = ctx.createGain();
  master.gain.value = 0.9;
  musicBus = ctx.createGain();
  musicBus.gain.value = 0;
  sfxBus = ctx.createGain();
  sfxBus.gain.value = 0.55;
  musicFilter = ctx.createBiquadFilter();
  musicFilter.type = 'lowpass';
  musicFilter.frequency.value = 4000;
  // a soft echo gives the music some space
  echo = ctx.createDelay(1);
  const fb = ctx.createGain();
  fb.gain.value = 0.28;
  const wet = ctx.createGain();
  wet.gain.value = 0.22;
  echo.connect(fb).connect(echo);
  echo.connect(wet).connect(master);
  musicBus.connect(musicFilter).connect(master);
  musicFilter.connect(echo);
  sfxBus.connect(master);
  master.connect(comp).connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) void ctx.suspend();
    else if (current) void ctx.resume();
  });
  return ctx;
}

/** Browsers start sound only after a tap: call on the first touch or click in a game. */
export function unlockAudio() {
  const c = ac();
  if (c && c.state !== 'running') void c.resume();
}

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

function env(g: GainNode, t: number, a: number, peak: number, d: number, sustain = 0, rel = 0.05) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, sustain || 0.0001), t + a + d);
  if (sustain) g.gain.exponentialRampToValueAtTime(0.0001, t + a + d + rel);
}

/** One note on an instrument into a bus. */
function note(inst: Inst, midi: number, t: number, len: number, vol: number, bus: AudioNode) {
  const c = ctx!;
  const f = hz(midi);
  const g = c.createGain();
  const out = c.createGain();
  out.gain.value = vol;
  g.connect(out).connect(bus);
  const osc = (type: OscillatorType, freq: number, detune = 0) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    o.connect(g);
    o.start(t);
    o.stop(t + len + 1.2);
    return o;
  };
  switch (inst) {
    case 'pluck':
      osc('triangle', f);
      osc('square', f, 4).connect(g);
      env(g, t, 0.004, 0.5, Math.min(0.5, len * 1.4));
      break;
    case 'bell':
      osc('sine', f);
      osc('sine', f * 2.76);
      osc('sine', f * 5.4);
      env(g, t, 0.003, 0.45, 1.1);
      break;
    case 'epiano': {
      osc('sine', f);
      const m = osc('triangle', f * 2, 3);
      m.connect(g);
      env(g, t, 0.006, 0.5, Math.max(0.35, len * 1.6));
      break;
    }
    case 'pad':
    case 'strings': {
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = inst === 'pad' ? 900 : 1600;
      g.disconnect();
      g.connect(lp).connect(out);
      osc('sawtooth', f, -9);
      osc('sawtooth', f, 9);
      if (inst === 'strings') osc('sawtooth', f / 2, 0);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.32, t + Math.min(0.45, len * 0.4));
      g.gain.setValueAtTime(0.32, t + len * 0.85);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.6);
      break;
    }
    case 'brass': {
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(500, t);
      lp.frequency.linearRampToValueAtTime(2400, t + 0.08);
      lp.frequency.exponentialRampToValueAtTime(900, t + len);
      g.disconnect();
      g.connect(lp).connect(out);
      osc('sawtooth', f, -5);
      osc('sawtooth', f, 5);
      env(g, t, 0.05, 0.42, len, 0.2, 0.15);
      break;
    }
    default:
      osc(inst, f);
      env(g, t, 0.005, inst === 'sine' || inst === 'triangle' ? 0.55 : 0.32, Math.max(0.12, len), 0, 0.05);
  }
}

function drum(kind: string, t: number, bus: AudioNode, vol = 1) {
  const c = ctx!;
  const g = c.createGain();
  g.connect(bus);
  const n = (hp: number, lp: number, dur: number, peak: number) => {
    const s = c.createBufferSource();
    s.buffer = noise;
    const f1 = c.createBiquadFilter();
    f1.type = 'highpass';
    f1.frequency.value = hp;
    const f2 = c.createBiquadFilter();
    f2.type = 'lowpass';
    f2.frequency.value = lp;
    s.connect(f1).connect(f2).connect(g);
    env(g, t, 0.001, peak * vol, dur);
    s.start(t);
    s.stop(t + dur + 0.05);
  };
  const tone = (from: number, to: number, dur: number, peak: number, type: OscillatorType = 'sine') => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const og = c.createGain();
    o.connect(og).connect(bus);
    env(og, t, 0.002, peak * vol, dur);
    o.start(t);
    o.stop(t + dur + 0.05);
  };
  if (kind === 'k') tone(140, 42, 0.32, 0.9);
  else if (kind === 's') (n(1200, 8000, 0.16, 0.38), tone(220, 160, 0.08, 0.25, 'triangle'));
  else if (kind === 'h') n(7000, 14000, 0.04, 0.16);
  else if (kind === 'c') (n(900, 5000, 0.12, 0.42), n(900, 5000, 0.08, 0.2));
  else if (kind === 't') tone(160, 80, 0.4, 0.6);
  else if (kind === 'r') tone(1800, 1600, 0.03, 0.22, 'square');
  else if (kind === 'b') (tone(420, 300, 0.16, 0.45), n(2000, 6000, 0.03, 0.1));
}

/* ── music ────────────────────────────────────────────────── */
let current: string | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let piece: { steps: { t: number; inst: Inst; midi: number; len: number; vol: number }[][]; drums: string[][]; stepDur: number; swing: number } | null = null;
let stepAt = 0;
let stepIdx = 0;

function seeded(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let x = h;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Composes a game's piece: 8 bars, phrase form A A' B A, from its recipe. */
function compose(id: string, r: Recipe) {
  const rnd = seeded(id);
  const deg = (d: number, oct = 0) => {
    const n = r.scale.length;
    const o = Math.floor(d / n);
    return r.root + r.scale[((d % n) + n) % n]! + 12 * (o + oct);
  };
  const bars = 8;
  const steps: { t: number; inst: Inst; midi: number; len: number; vol: number }[][] = Array.from({ length: bars * 16 }, () => []);
  const density = r.density ?? 0.4;
  // a rhythm motif for the melody, reused across phrases so it sounds composed
  const motifA = Array.from({ length: 16 }, (_, i) => (i % 4 === 0 ? rnd() < 0.85 : rnd() < density * (i % 2 ? 0.5 : 1)));
  const motifB = Array.from({ length: 16 }, (_, i) => (i % 4 === 0 ? rnd() < 0.7 : rnd() < density * 0.8 * (i % 2 ? 0.6 : 1)));
  const contourA = Array.from({ length: 16 }, () => Math.floor(rnd() * 5) - 2);
  const contourB = Array.from({ length: 16 }, () => Math.floor(rnd() * 5) - 2);
  const form = ['A', 'A', 'B', 'A', 'A', 'A', 'B', 'A'];
  let cur = 2;
  for (let b = 0; b < bars; b++) {
    const chord = r.prog[b % r.prog.length]!;
    const base = b * 16;
    const lastBar = b === bars - 1 || b === 3;
    if (r.pad) for (const k of [0, 2, 4]) steps[base]!.push({ t: 0, inst: r.pad, midi: deg(chord + k, 0), len: 16, vol: 0.07 });
    if (r.bass) {
      const pat = [0, 6, 8, 14];
      for (const s of pat) if (s === 0 || rnd() < 0.7) steps[base + s]!.push({ t: 0, inst: r.bass, midi: deg(chord + (s === 8 && rnd() < 0.4 ? 4 : 0), -2), len: s === 0 ? 4 : 2, vol: 0.28 });
    }
    if (!r.lead) continue;
    const phrase = form[b]!;
    const motif = phrase === 'B' ? motifB : motifA;
    const contour = phrase === 'B' ? contourB : contourA;
    if (r.arp) {
      const tones = [0, 2, 4, 7, 4, 2];
      for (let i = 0; i < 16; i += 2) steps[base + i]!.push({ t: 0, inst: r.lead, midi: deg(chord + tones[(i / 2) % tones.length]!, 1 + (r.oct ?? 0)), len: 1.5, vol: 0.12 });
      continue;
    }
    for (let i = 0; i < 16; i++) {
      if (!motif[i]) continue;
      // chord tones on the beat, scale steps between
      if (i % 4 === 0) {
        const options = [chord, chord + 2, chord + 4, chord + 7];
        cur = options.reduce((a, o) => (Math.abs(o - cur) < Math.abs(a - cur) ? o : a), options[0]!);
      } else cur += contour[i]! > 0 ? 1 : contour[i]! < 0 ? -1 : 0;
      cur = Math.max(-2, Math.min(9, cur));
      let len = 1;
      while (i + len < 16 && !motif[i + len] && len < 4) len++;
      const end = lastBar && i >= 12;
      steps[base + i]!.push({ t: 0, inst: r.lead, midi: deg(end ? chord : cur, 1 + (r.oct ?? 0)), len: end ? 4 : len, vol: 0.14 });
      if (end) break;
    }
  }
  const drums = Array.from({ length: bars * 16 }, (_, i) => {
    const out: string[] = [];
    for (const [k, p] of Object.entries(r.drums ?? {})) if (p && p[i % 16] === 'x') out.push(k);
    // a fill at the end of every fourth bar
    if (r.drums?.k && i % 64 >= 60 && rnd() < 0.6) out.push(r.drums.t !== undefined ? 't' : 's');
    return out;
  });
  return { steps, drums, stepDur: 60 / r.bpm / 4, swing: r.swing ?? 0 };
}

function tick() {
  if (!ctx || !piece) return;
  const ahead = ctx.currentTime + 0.15;
  while (stepAt < ahead) {
    const i = stepIdx % piece.steps.length;
    const sw = i % 2 ? piece.swing * piece.stepDur : 0;
    const t = Math.max(stepAt + sw, ctx.currentTime + 0.01);
    for (const n of piece.steps[i]!) note(n.inst, n.midi, t, n.len * piece.stepDur, n.vol, musicBus);
    for (const d of piece.drums[i]!) drum(d, t, musicBus, 0.55);
    stepAt += piece.stepDur;
    stepIdx++;
  }
}

function startMusic(id: string) {
  const c = ac();
  const r = RECIPES[id];
  if (!c || !r) return;
  stopTimer();
  piece = compose(id, r);
  musicFilter.frequency.setValueAtTime(r.cutoff ?? 4200, c.currentTime);
  echo.delayTime.value = (60 / r.bpm) * 0.75;
  stepAt = c.currentTime + 0.08;
  stepIdx = 0;
  musicBus.gain.cancelScheduledValues(c.currentTime);
  musicBus.gain.setValueAtTime(0.0001, c.currentTime);
  musicBus.gain.linearRampToValueAtTime(0.42, c.currentTime + 1.2);
  timer = setInterval(tick, 40);
}
function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}
function stopMusic() {
  stopTimer();
  if (ctx) {
    musicBus.gain.cancelScheduledValues(ctx.currentTime);
    musicBus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.12);
  }
}

/** Starts the game's soundtrack (if music is on); `null` stops it. */
export function playMusic(id: string | null): void {
  current = id;
  if (!id || !settings.music) return stopMusic();
  startMusic(id);
}
/** Quieter music under a dialog (results, pause). */
export function duckMusic(on: boolean): void {
  if (!ctx || !current || !settings.music) return;
  void musicBus.gain.setTargetAtTime(on ? 0.14 : 0.42, ctx.currentTime, 0.2);
}

/* ── effects ──────────────────────────────────────────────── */
let last: Record<string, number> = {};

/** Plays an effect in the current game's voice. `amount` 0–1 scales loudness (and pitch for some). */
export function sfx(name: Sfx, amount = 1): void {
  if (!settings.sfx) return;
  const c = ac();
  if (!c || c.state !== 'running') return;
  const now = c.currentTime;
  if (now - (last[name] ?? 0) < 0.035) return; // a burst of the same sound in one frame plays once
  last[name] = now;
  if (Object.keys(last).length > 64) last = {};
  const v = (current && RECIPES[current]?.voice) || { pitch: 1, wave: 'triangle' as OscillatorType };
  const p = v.pitch;
  const a = Math.max(0.15, Math.min(1, amount));
  const t = now + 0.005;
  const tone = (from: number, to: number, dur: number, vol: number, wave: OscillatorType = v.wave, at = t) => {
    const o = c.createOscillator();
    o.type = wave;
    o.frequency.setValueAtTime(from * p, at);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, to * p), at + dur);
    const g = c.createGain();
    o.connect(g).connect(sfxBus);
    env(g, at, 0.003, vol * a, dur);
    o.start(at);
    o.stop(at + dur + 0.05);
  };
  const hiss = (hp: number, lp: number, dur: number, vol: number, at = t, sweep?: number) => {
    const s = c.createBufferSource();
    s.buffer = noise;
    const f1 = c.createBiquadFilter();
    f1.type = 'highpass';
    f1.frequency.value = hp;
    const f2 = c.createBiquadFilter();
    f2.type = 'lowpass';
    f2.frequency.setValueAtTime(lp, at);
    if (sweep) f2.frequency.exponentialRampToValueAtTime(sweep, at + dur);
    const g = c.createGain();
    s.connect(f1).connect(f2).connect(g).connect(sfxBus);
    env(g, at, 0.002, vol * a, dur);
    s.start(at, Math.random() * 0.5);
    s.stop(at + dur + 0.05);
  };
  const arp = (notes: number[], gap: number, dur: number, vol: number, wave: OscillatorType = v.wave) =>
    notes.forEach((m, i) => tone(hz(m), hz(m) * 1.001, dur, vol, wave, t + i * gap));
  switch (name) {
    case 'tap': tone(900, 700, 0.05, 0.25, 'sine'); break;
    case 'jump': tone(300, 760, 0.16, 0.3); break;
    case 'land': (tone(180, 70, 0.1, 0.35, 'sine'), hiss(200, 1200, 0.08, 0.15)); break;
    case 'coin': (tone(988, 988, 0.06, 0.25, 'square'), tone(1319, 1319, 0.2, 0.25, 'square', t + 0.06)); break;
    case 'hit': (tone(220, 60, 0.14, 0.45, 'square'), hiss(300, 3000, 0.1, 0.3)); break;
    case 'boom': (tone(120, 30, 0.6, 0.8, 'sine'), hiss(40, 1800, 0.7, 0.55, t, 200)); break;
    case 'pop': tone(500, 1400, 0.07, 0.3, 'sine'); break;
    case 'win': arp([72, 76, 79, 84, 88], 0.09, 0.35, 0.28); break;
    case 'lose': arp([67, 63, 60, 55], 0.14, 0.4, 0.26, 'triangle'); break;
    case 'level': arp([67, 71, 74, 79], 0.07, 0.25, 0.25); break;
    case 'whoosh': hiss(300, 6000, 0.28, 0.35, t, 600); break;
    case 'bounce': tone(260, 140, 0.12, 0.5, 'sine'); break;
    case 'swish': (hiss(2500, 9000, 0.35, 0.3, t, 3000), arp([84, 91], 0.05, 0.3, 0.12, 'sine')); break;
    case 'rim': (tone(880, 860, 0.25, 0.3, 'triangle'), tone(1320, 1300, 0.2, 0.15, 'sine')); break;
    case 'place': (tone(420, 300, 0.08, 0.35, 'sine'), hiss(1500, 6000, 0.03, 0.15)); break;
    case 'roll': for (let i = 0; i < 6; i++) (tone(600 + Math.random() * 500, 400, 0.03, 0.2, 'square', t + i * 0.055 + Math.random() * 0.02), hiss(2000, 8000, 0.02, 0.12, t + i * 0.055)); break;
    case 'capture': (arp([76, 83], 0.06, 0.2, 0.25), hiss(1000, 5000, 0.1, 0.12)); break;
    case 'tick': tone(1500, 1500, 0.025, 0.18, 'square'); break;
    case 'power': tone(200, 1200, 0.45, 0.25, 'sawtooth'); break;
    case 'error': tone(180, 150, 0.22, 0.3, 'square'); break;
    case 'clack': (tone(2400, 1800, 0.03, 0.4, 'square'), tone(900, 600, 0.05, 0.3, 'sine')); break;
    case 'splash': hiss(400, 5000, 0.45, 0.4, t, 800); break;
    case 'zap': tone(1600, 200, 0.18, 0.25, 'sawtooth'); break;
    case 'flip': (hiss(3000, 9000, 0.06, 0.2), tone(700, 900, 0.05, 0.15, 'sine')); break;
    case 'match': arp([79, 84, 88], 0.06, 0.22, 0.24, 'sine'); break;
    case 'draw': hiss(2500, 7000, 0.12, 0.14); break;
    case 'cheer': for (let i = 0; i < 4; i++) hiss(600 + i * 300, 4000, 0.9, 0.12, t + i * 0.05); break;
    case 'crowd': hiss(500, 2500, 1.2, 0.2, t, 1200); break;
    case 'thud': (tone(110, 45, 0.25, 0.7, 'sine'), hiss(80, 700, 0.15, 0.3)); break;
    case 'turn': arp([72, 79], 0.08, 0.18, 0.18, 'sine'); break;
    case 'card': (hiss(1800, 8000, 0.07, 0.25), tone(500, 300, 0.04, 0.12, 'sine')); break;
    case 'shuffle': for (let i = 0; i < 8; i++) hiss(1800, 8000, 0.04, 0.18, t + i * 0.035); break;
    case 'step': tone(160, 120, 0.05, 0.2, 'sine'); break;
    // guns: a crack of filtered noise for the muzzle blast, a low thump for the body, and a tail
    case 'rifle': (hiss(900, 7000, 0.09, 0.55, t, 1800), tone(140, 55, 0.09, 0.5, 'sine'), hiss(200, 1200, 0.25, 0.15, t + 0.03, 300)); break;
    case 'sniper': (hiss(500, 9000, 0.12, 0.8, t, 900), tone(90, 30, 0.35, 0.8, 'sine'), hiss(80, 900, 1.1, 0.3, t + 0.05, 150)); break;
    case 'shotgun': (hiss(300, 5000, 0.16, 0.85, t, 700), tone(70, 28, 0.3, 0.85, 'sine'), hiss(100, 800, 0.6, 0.25, t + 0.04, 160)); break;
    case 'pistol': (hiss(1200, 8000, 0.07, 0.45, t, 2400), tone(200, 80, 0.06, 0.35, 'sine')); break;
    case 'reload': (tone(900, 600, 0.03, 0.25, 'square'), hiss(2000, 6000, 0.05, 0.25, t + 0.12), tone(500, 700, 0.04, 0.3, 'square', t + 0.35)); break;
    case 'bolt': (tone(700, 400, 0.05, 0.3, 'square'), tone(400, 900, 0.05, 0.3, 'square', t + 0.18)); break;
    case 'empty': tone(1800, 1500, 0.025, 0.25, 'square'); break;
    case 'hitmark': tone(2600, 2400, 0.035, 0.22, 'sine'); break;
    case 'headshot': (tone(3200, 3000, 0.05, 0.3, 'sine'), tone(1600, 1500, 0.08, 0.2, 'sine', t + 0.04)); break;
    case 'ricochet': tone(3000, 900, 0.22, 0.12, 'sine'); break;
    case 'explode': (tone(90, 22, 1.1, 1, 'sine'), hiss(30, 2600, 1.2, 0.8, t, 120), hiss(1500, 7000, 0.12, 0.4)); break;
    case 'pin': (tone(2400, 2200, 0.05, 0.25, 'square'), tone(1600, 1500, 0.06, 0.2, 'triangle', t + 0.06)); break;
    case 'wall': (tone(300, 520, 0.25, 0.35, 'triangle'), hiss(2000, 8000, 0.3, 0.25, t, 6000), tone(160, 120, 0.2, 0.4, 'sine', t + 0.05)); break;
    case 'knock': (tone(220, 90, 0.35, 0.5, 'sawtooth'), tone(140, 60, 0.4, 0.45, 'sine', t + 0.05)); break;
    case 'revive': (tone(440, 660, 0.15, 0.3, 'triangle'), tone(660, 990, 0.2, 0.3, 'triangle', t + 0.14)); break;
    case 'armor': (tone(1800, 900, 0.08, 0.3, 'square'), hiss(3000, 9000, 0.06, 0.2)); break;
    case 'distant': (hiss(150, 1500, 0.4, 0.22, t, 300), tone(80, 40, 0.3, 0.2, 'sine')); break;
  }
}
