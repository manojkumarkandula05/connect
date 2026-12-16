import { useSyncExternalStore } from 'react';

/**
 * Personal touches for every game: pen styles, balls, avatars, themes… Each game lists its options here; the
 * choice is saved on this device and read by the game while it draws, so a change shows at once.
 */
export interface SkinOption {
  id: string;
  label: string;
  /** Up to three colours for the little preview swatch. */
  swatch: string[];
  /** Or an emoji for the preview. */
  emoji?: string;
}
export interface SkinSlot {
  key: string;
  label: string;
  options: SkinOption[];
}

const o = (id: string, label: string, swatch: string[], emoji?: string): SkinOption => ({ id, label, swatch, emoji });

export const SKINS: Record<string, SkinSlot[]> = {
  penfight: [
    { key: 'pen', label: 'Your pen', options: [o('classic', 'Classic ballpoint', ['#2f6fe4', '#e8eef9']), o('fountain', 'Gold fountain pen', ['#141414', '#d4a542']), o('neon', 'Neon gel', ['#19f5c1', '#ff3fd8']), o('pencil', 'Pencil', ['#f2b82e', '#f39fa0', '#3a3a3a']), o('marker', 'Fat marker', ['#e23b3b', '#f5f5f5']), o('carbon', 'Carbon stealth', ['#1d1f22', '#5a6068'])] },
    { key: 'desk', label: 'Desk', options: [o('oak', 'Oak', ['#a8743f', '#7a5129']), o('walnut', 'Dark walnut', ['#4a2f1d', '#2d1b10']), o('marble', 'White marble', ['#eeeae4', '#b9b4ad']), o('glass', 'Smoked glass', ['#26313a', '#6c8696'])] },
  ],
  hopquest: [
    { key: 'hero', label: 'Hero', options: [o('fox', 'Fox', ['#f0812f'], '🦊'), o('frog', 'Frog', ['#55c157'], '🐸'), o('robot', 'Robot', ['#9aa7b8'], '🤖'), o('ninja', 'Ninja', ['#2b2b33'], '🥷'), o('bunny', 'Bunny', ['#f3e9e2'], '🐰')] },
    { key: 'world', label: 'World', options: [o('meadow', 'Meadow', ['#bfe7a8', '#5aa64a']), o('desert', 'Desert', ['#f6d9a0', '#d99a4e']), o('snow', 'Snow', ['#eaf4ff', '#9cc3e8']), o('night', 'Night', ['#18213a', '#3b4f7d'])] },
  ],
  rebound: [{ key: 'ball', label: 'Ball', options: [o('rubber', 'Red rubber', ['#e5484d']), o('tennis', 'Tennis', ['#d7f24a']), o('basket', 'Basketball', ['#e8792c']), o('beach', 'Beach ball', ['#ffffff', '#e5484d', '#3d8bfd']), o('planet', 'Planet', ['#6b5cff', '#ff9bd2']), o('eye', 'Eyeball', ['#ffffff', '#3d8bfd'])] }],
  flapjump: [
    { key: 'theme', label: 'Theme', options: [o('day', 'Sunny day', ['#8fd3ff', '#55c157']), o('sunset', 'Sunset', ['#ff9a62', '#7a3b8f']), o('night', 'Night city', ['#0f1530', '#ffd54a']), o('candy', 'Candy land', ['#ffc6e5', '#7ee0d2']), o('space', 'Outer space', ['#07071a', '#9b7bff'])] },
    { key: 'bird', label: 'Flyer', options: [o('chick', 'Chick', ['#ffd23f'], '🐥'), o('owl', 'Owl', ['#9c6b3f'], '🦉'), o('bee', 'Bee', ['#f5c518', '#222'], '🐝'), o('ghost', 'Ghost', ['#f1f1ff'], '👻'), o('rocket', 'Rocket', ['#e5484d', '#ddd'], '🚀')] },
  ],
  skyline: [{ key: 'theme', label: 'City', options: [o('neon', 'Neon future', ['#0b0820', '#ff2bd6', '#19e3ff']), o('sunset', 'Sunset synth', ['#2a0f3d', '#ff7a45']), o('aurora', 'Aurora', ['#04141c', '#38f2a5']), o('mono', 'Monochrome', ['#111', '#eee'])] }],
  stackfall: [{ key: 'blocks', label: 'Blocks', options: [o('classic', 'Classic', ['#e5484d', '#3d8bfd', '#f5c518']), o('pastel', 'Pastel', ['#ffc6d9', '#bde0fe', '#cdeac0']), o('neon', 'Neon', ['#ff2bd6', '#19e3ff', '#b6ff3b']), o('glass', 'Glass', ['#a5d8ff', '#e7f5ff'])] }],
  serpent: [{ key: 'skin', label: 'Snake', options: [o('emerald', 'Emerald', ['#2fbf71']), o('coral', 'Coral', ['#ff6b6b', '#ffd166']), o('rainbow', 'Rainbow', ['#ff595e', '#ffca3a', '#1982c4']), o('gold', 'Golden', ['#f5c518', '#b8860b']), o('shadow', 'Shadow', ['#2b2d42', '#8d99ae'])] }],
  marbles: [{ key: 'set', label: 'Marbles', options: [o('gem', 'Gems', ['#e5484d', '#3d8bfd', '#2fbf71']), o('candy', 'Candy', ['#ff9ecd', '#9be7ff', '#ffe08a']), o('planets', 'Planets', ['#c2703d', '#4a7bd1', '#d9b26f'])] }],
  glowmaze: [{ key: 'glow', label: 'Glow', options: [o('cyan', 'Cyan', ['#19e3ff']), o('magenta', 'Magenta', ['#ff2bd6']), o('lime', 'Lime', ['#b6ff3b']), o('amber', 'Amber', ['#ffb020'])] }],
  bunker: [{ key: 'sight', label: 'Crosshair', options: [o('green', 'Green dot', ['#4ade80']), o('red', 'Red dot', ['#ef4444']), o('cyan', 'Cyan ring', ['#22d3ee']), o('gold', 'Gold', ['#f5c518'])] }],
  hoops: [
    { key: 'ball', label: 'Ball', options: [o('classic', 'Classic', ['#e8792c']), o('retro', 'Retro stripes', ['#e5484d', '#ffffff', '#3d8bfd']), o('gold', 'Gold edition', ['#f5c518']), o('night', 'Glow', ['#19e3ff'])] },
    { key: 'court', label: 'Court', options: [o('arena', 'Arena', ['#c98d52', '#1d2a44']), o('street', 'Street', ['#5d6670', '#f5a524']), o('night', 'Neon night', ['#0b0820', '#ff2bd6']), o('beach', 'Beach', ['#f6d9a0', '#3db8e8'])] },
  ],
  cuppong: [
    { key: 'cups', label: 'Cups', options: [o('red', 'Party red', ['#e5484d']), o('blue', 'Blue', ['#3d8bfd']), o('neon', 'Neon', ['#b6ff3b']), o('gold', 'Gold', ['#f5c518'])] },
    { key: 'table', label: 'Table', options: [o('wood', 'Wood', ['#a8743f']), o('pro', 'Pro green', ['#1f6f4a']), o('glass', 'Glass', ['#26313a', '#6c8696']), o('club', 'Club night', ['#120d24', '#ff2bd6'])] },
  ],
  tictactoe: [{ key: 'marks', label: 'Marks', options: [o('classic', 'Classic', ['#4ade80', '#ef5a4c']), o('neon', 'Neon', ['#19e3ff', '#ff2bd6']), o('pets', 'Cat vs Dog', ['#f5c518'], '🐱'), o('fruit', 'Fruit', ['#e5484d'], '🍓')] }],
  fourrow: [{ key: 'discs', label: 'Discs', options: [o('classic', 'Classic', ['#4ade80', '#ef5a4c']), o('mono', 'Ink & paper', ['#111111', '#f2f0ea']), o('ocean', 'Ocean', ['#22d3ee', '#6366f1']), o('sunset', 'Sunset', ['#fb923c', '#e11d48'])] }],
  dots: [{ key: 'paper', label: 'Paper', options: [o('notebook', 'Notebook', ['#fbfaf5', '#5b8def']), o('chalk', 'Blackboard', ['#1f3a2e', '#e8f0e8']), o('blueprint', 'Blueprint', ['#123a73', '#cfe3ff']), o('kraft', 'Kraft', ['#c9a678', '#5b3a1e'])] }],
  ludo: [
    { key: 'board', label: 'Board', options: [o('classic', 'Classic', ['#e5484d', '#2fbf71', '#f5c518', '#3d8bfd']), o('royal', 'Royal wood', ['#7a5129', '#d4a542']), o('neon', 'Neon night', ['#0b0820', '#19e3ff', '#ff2bd6']), o('pastel', 'Pastel', ['#ffc6d9', '#bde0fe', '#cdeac0'])] },
    { key: 'dice', label: 'Dice', options: [o('ivory', 'Ivory', ['#fffdf7', '#222']), o('ruby', 'Ruby', ['#c8102e', '#fff']), o('onyx', 'Onyx', ['#16181c', '#f5c518']), o('glass', 'Crystal', ['#cfe9ff', '#1d4ed8'])] },
  ],
  bingo: [{ key: 'card', label: 'Card', options: [o('classic', 'Classic', ['#4ade80']), o('lounge', 'Lounge', ['#d4a542', '#1d1f22']), o('pop', 'Pop', ['#ff2bd6', '#19e3ff'])] }],
  memory: [{ key: 'deck', label: 'Deck', options: [o('animals', 'Animals', ['#f5c518'], '🐼'), o('fruit', 'Fruit', ['#e5484d'], '🍉'), o('space', 'Space', ['#6b5cff'], '🪐'), o('sports', 'Sports', ['#2fbf71'], '⚽')] }],
  sudoku: [{ key: 'theme', label: 'Theme', options: [o('paper', 'Paper', ['#fbfaf5', '#222']), o('ink', 'Night ink', ['#14161a', '#a5d8ff']), o('mint', 'Mint', ['#e6fcf5', '#099268'])] }],
  npat: [{ key: 'accent', label: 'Letter tile', options: [o('green', 'Green', ['#4ade80']), o('violet', 'Violet', ['#8b5cf6']), o('orange', 'Orange', ['#fb923c']), o('blue', 'Blue', ['#3b82f6'])] }],
  wordchain: [{ key: 'tiles', label: 'Tiles', options: [o('wood', 'Wooden', ['#e9c48a', '#7a5129']), o('neon', 'Neon', ['#0b0820', '#19e3ff']), o('pastel', 'Pastel', ['#ffc6d9', '#bde0fe'])] }],
  sketch: [{ key: 'paper', label: 'Canvas', options: [o('white', 'White paper', ['#ffffff']), o('chalk', 'Chalkboard', ['#1f3a2e']), o('kraft', 'Kraft', ['#c9a678'])] }],
  carrom: [
    { key: 'board', label: 'Board', options: [o('maple', 'Maple', ['#e9c48a', '#7a3b1d']), o('teak', 'Teak', ['#b07a43', '#3b2414']), o('arena', 'Night arena', ['#1b2230', '#19e3ff'])] },
    { key: 'striker', label: 'Striker', options: [o('ivory', 'Ivory', ['#fffdf7']), o('jade', 'Jade', ['#2fbf71']), o('ruby', 'Ruby', ['#c8102e']), o('gold', 'Gold', ['#d4a542'])] },
  ],
  snakes: [{ key: 'board', label: 'Board', options: [o('jungle', 'Jungle', ['#2fbf71', '#f5c518']), o('candy', 'Candy', ['#ff9ecd', '#9be7ff']), o('temple', 'Temple', ['#c2703d', '#f6d9a0']), o('space', 'Space', ['#0b0820', '#9b7bff'])] }],
  cards: [{ key: 'back', label: 'Card back', options: [o('midnight', 'Midnight', ['#1d2340', '#d4a542']), o('crimson', 'Crimson', ['#8a1027', '#f5f5f5']), o('mint', 'Mint', ['#0f766e', '#ccfbf1']), o('holo', 'Holo', ['#ff2bd6', '#19e3ff'])] }],
  tugwar: [
    { key: 'team', label: 'Your team', options: [o('red', 'Red Rhinos', ['#e5484d'], '🦏'), o('blue', 'Blue Bears', ['#3d8bfd'], '🐻'), o('green', 'Green Geckos', ['#2fbf71'], '🦎'), o('gold', 'Gold Lions', ['#f5c518'], '🦁')] },
    { key: 'arena', label: 'Arena', options: [o('mud', 'Mud pit', ['#6b4a2b', '#9ccc65']), o('beach', 'Beach', ['#f6d9a0', '#3db8e8']), o('lava', 'Lava', ['#2a0d0d', '#ff6a00']), o('ice', 'Ice', ['#e6f4ff', '#7cc4ff'])] },
  ],
  bumpers: [
    { key: 'ball', label: 'Your bumper', options: [o('chrome', 'Chrome', ['#d9dee5', '#7a8594']), o('magma', 'Magma', ['#ff6a00', '#2a0d0d']), o('plasma', 'Plasma', ['#19e3ff', '#6b5cff']), o('toxic', 'Toxic', ['#b6ff3b', '#1b3a0b'])] },
    { key: 'arena', label: 'Arena', options: [o('neon', 'Neon grid', ['#0b0820', '#ff2bd6']), o('volcano', 'Volcano', ['#2a0d0d', '#ff6a00']), o('ice', 'Ice rink', ['#e6f4ff', '#7cc4ff']), o('space', 'Orbit', ['#05050f', '#9b7bff'])] },
  ],
};

const KEY = 'games.skins';
let state: Record<string, Record<string, string>> = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Record<string, string>>;
  } catch {
    return {};
  }
})();
const subs = new Set<() => void>();

/** The chosen option for a game's slot (the first option if none was chosen). Cheap enough to call while drawing. */
export function skin(game: string, key: string): string {
  return state[game]?.[key] ?? SKINS[game]?.find((s) => s.key === key)?.options[0]?.id ?? '';
}
export function setSkin(game: string, key: string, value: string) {
  state = { ...state, [game]: { ...state[game], [key]: value } };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* private mode */
  }
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
/** React: re-renders when the choice changes. */
export function useSkin(game: string, key: string) {
  return useSyncExternalStore(subscribe, () => skin(game, key));
}

/**
 * Winnings: some options are not chosen but taken. In Pen Duel the winner keeps the loser's pen, so a pen
 * is yours once you have beaten someone who brought it (the classic ballpoint and the pencil you start with).
 */
const WON_KEY = 'games.won';
let won: Record<string, string[]> = (() => {
  try {
    return JSON.parse(localStorage.getItem(WON_KEY) || '{}') as Record<string, string[]>;
  } catch {
    return {};
  }
})();
const STARTERS: Record<string, string[]> = { 'penfight.pen': ['classic', 'pencil'] };
/** Whether an option has to be won first, and is not yet. */
export function locked(game: string, key: string, id: string) {
  const starters = STARTERS[`${game}.${key}`];
  if (!starters) return false;
  // a pen chosen before pens could be won stays yours
  return !starters.includes(id) && !(won[`${game}.${key}`] ?? []).includes(id) && state[game]?.[key] !== id;
}
/** Records a won option. Returns true when it is new to the collection. */
export function addWon(game: string, key: string, id: string) {
  if (!locked(game, key, id)) return false;
  const k = `${game}.${key}`;
  won = { ...won, [k]: [...(won[k] ?? []), id] };
  try {
    localStorage.setItem(WON_KEY, JSON.stringify(won));
  } catch {
    /* private mode */
  }
  subs.forEach((f) => f());
  return true;
}
