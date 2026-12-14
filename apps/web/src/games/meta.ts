/** The games in the hub. Every game is original: genres people know, with our own names, art and levels. */
export type GameId = 'hopquest' | 'bunker' | 'stackfall' | 'rebound' | 'serpent' | 'marbles' | 'skyline' | 'glowmaze' | 'sudoku';

export interface GameMeta {
  id: GameId;
  name: string;
  tagline: string;
  /** Kind of on-screen controls on touch screens. */
  controls: 'dpad' | 'tap' | 'none';
  /** Logical canvas size (canvas games). */
  width: number;
  height: number;
  /** What a quick tap on the game means (default: the A button). */
  tap?: 'a' | 'up';
}

export const GAMES: GameMeta[] = [
  { id: 'hopquest', name: 'Hop Quest', tagline: 'Run, jump and stomp to the beacon', controls: 'dpad', width: 256, height: 224 },
  { id: 'bunker', name: 'Bunker 3D', tagline: 'Find the exit, beat the sentries', controls: 'dpad', width: 320, height: 200 },
  { id: 'stackfall', name: 'Stackfall', tagline: 'Turn and drop blocks, clear lines', controls: 'dpad', width: 250, height: 340, tap: 'up' },
  { id: 'rebound', name: 'Rebound', tagline: 'Bounce through rings, mind the spikes', controls: 'dpad', width: 288, height: 200 },
  { id: 'serpent', name: 'Serpent', tagline: 'Eat, grow, don’t bite your tail', controls: 'dpad', width: 320, height: 320 },
  { id: 'marbles', name: 'Marble Chain', tagline: 'Match three before the chain arrives', controls: 'tap', width: 320, height: 320 },
  { id: 'skyline', name: 'Skyline', tagline: 'Stack the tallest tower in town', controls: 'tap', width: 240, height: 360 },
  { id: 'glowmaze', name: 'Glowmaze', tagline: 'Clear the maze, dodge the wisps', controls: 'dpad', width: 266, height: 316 },
  { id: 'sudoku', name: 'Sudoku', tagline: 'Classic 9 × 9 number puzzle', controls: 'none', width: 0, height: 0 },
];

export const gameMeta = (id: string) => GAMES.find((g) => g.id === id);
export const gameName = (id: string) => gameMeta(id)?.name ?? 'a game';
