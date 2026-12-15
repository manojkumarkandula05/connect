import type { Key } from './core';

/**
 * The games in the hub. Every game is original: genres people know (and traditional table games),
 * with our own names, art and levels.
 */
export type GameId =
  | 'hopquest' | 'bunker' | 'rebound' | 'penfight'
  | 'stackfall' | 'serpent' | 'marbles' | 'skyline' | 'glowmaze' | 'flapjump' | 'hoops' | 'cuppong'
  | 'tictactoe' | 'fourrow' | 'dots' | 'ludo' | 'bingo' | 'memory' | 'npat' | 'sudoku'
  | 'carrom' | 'snakes' | 'cards' | 'wordchain' | 'sketch' | 'tugwar' | 'bumpers';

/** One on-screen control. */
export type Ctl =
  | { kind: 'dpad' } // four-way pad
  | { kind: 'lr' } // left / right only
  | { kind: 'stick' } // analog thumb-stick (sets the arrow keys)
  | { kind: 'button'; key: Key; label: string; size?: 'big' | 'small'; hold?: boolean };

export interface Controls {
  /** Thumb areas: left/right of the screen in landscape; left/right halves of the pad in portrait. */
  left: Ctl[];
  right: Ctl[];
  /** Swipes on the game turn into arrow presses (and a short tap into `tap`). */
  swipe?: boolean;
  /** What a tap on the game means. 'pointer' = the game reads the pointer itself. */
  tap?: Key | 'pointer';
}

export interface GameMeta {
  id: GameId;
  name: string;
  tagline: string;
  category: 'arcade' | 'table' | 'puzzle' | 'party';
  orientation: 'portrait' | 'landscape';
  /** canvas: drawn by a game loop; react: a component (board and party games). */
  kind: 'canvas' | 'react';
  /** race: everyone plays the same level at once and the best score wins. turn: one shared game, moves sent live. */
  mode: 'race' | 'turn';
  /** Players in a multiplayer game. */
  players: [number, number];
  /** Seats when playing alone (you + computer players); 1 = just you. */
  solo: number;
  /** Logical canvas size (canvas games). `flex` games stretch their height to the screen. */
  width: number;
  height: number;
  flex?: boolean;
  controls?: Controls;
  /** What each key does, for the keyboard legend and key settings (desktop). */
  keys?: Partial<Record<Key, string>>;
  /** Mouse support on desktop, shown in the legend. */
  mouse?: string;
  how: string;
  /** Races: a typical good score and how long a game usually lasts (seconds), for computer racers. */
  /** Computer players can fill seats even though playing alone starts with one seat (Name Place Animal Thing). */
  bots?: boolean;
  typical?: number;
  typicalTime?: [number, number];
}

const C = {
  hopquest: { left: [{ kind: 'lr' }], right: [{ kind: 'button', key: 'b', label: 'RUN', size: 'small', hold: true }, { kind: 'button', key: 'a', label: 'JUMP', size: 'big' }] },
  bunker: { left: [{ kind: 'stick' }], right: [{ kind: 'button', key: 'b', label: 'STRAFE', size: 'small', hold: true }, { kind: 'button', key: 'a', label: 'FIRE', size: 'big' }] },
  rebound: { left: [{ kind: 'lr' }], right: [{ kind: 'button', key: 'a', label: 'BOUNCE', size: 'big' }] },
  stackfall: { left: [{ kind: 'lr' }, { kind: 'button', key: 'down', label: '▼', size: 'small', hold: true }], right: [{ kind: 'button', key: 'c', label: 'HOLD', size: 'small' }, { kind: 'button', key: 'up', label: '⟳', size: 'big' }, { kind: 'button', key: 'a', label: 'DROP', size: 'small' }], swipe: true, tap: 'up' },
  serpent: { left: [], right: [{ kind: 'dpad' }], swipe: true },
  glowmaze: { left: [], right: [{ kind: 'dpad' }], swipe: true },
  marbles: { left: [{ kind: 'lr' }], right: [{ kind: 'button', key: 'b', label: 'SWAP', size: 'small' }, { kind: 'button', key: 'a', label: 'SHOOT', size: 'big' }], tap: 'pointer' },
  skyline: { left: [], right: [{ kind: 'button', key: 'a', label: 'DROP', size: 'big' }], tap: 'pointer' },
  flapjump: { left: [], right: [], tap: 'pointer' },
  hoops: { left: [], right: [], tap: 'pointer' },
  cuppong: { left: [], right: [], tap: 'pointer' },
  tugwar: { left: [{ kind: 'button', key: 'b', label: 'BRACE', size: 'big', hold: true }], right: [{ kind: 'button', key: 'a', label: 'PULL', size: 'big' }] },
  bumpers: { left: [{ kind: 'stick' }], right: [{ kind: 'button', key: 'b', label: 'HEAVY', size: 'small', hold: true }, { kind: 'button', key: 'a', label: 'DASH', size: 'big' }] },
} satisfies Record<string, Controls>;

export const GAMES: GameMeta[] = [
  // Arcade, landscape
  { id: 'hopquest', name: 'Hop Quest', tagline: 'Run, jump and stomp to the beacon', category: 'arcade', orientation: 'landscape', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 400, height: 224, controls: C.hopquest, keys: { left: 'Left', right: 'Right', a: 'Jump', b: 'Run' }, typical: 2600, typicalTime: [70, 200], how: 'Collect coins, stomp beetles, grab the star for a dash of invincibility and reach the beacon.' },
  { id: 'bunker', name: 'Bunker 3D', tagline: 'Find the exit, beat the sentries', category: 'arcade', orientation: 'landscape', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 356, height: 200, controls: C.bunker, keys: { up: 'Forward', down: 'Back', left: 'Turn left', right: 'Turn right', a: 'Fire', b: 'Strafe (hold)' }, mouse: 'Click the game to aim with the mouse, click to fire', typical: 1400, typicalTime: [60, 180], how: 'Find the glowing exit. Sentries shoot back; medkits heal you.' },
  { id: 'rebound', name: 'Rebound', tagline: 'Bounce through rings, mind the spikes', category: 'arcade', orientation: 'landscape', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 356, height: 200, controls: C.rebound, keys: { left: 'Left', right: 'Right', a: 'Bounce' }, typical: 1600, typicalTime: [50, 160], how: 'Roll through every ring, then reach the flag. Spikes pop you.' },
  { id: 'tugwar', name: 'Tug of War', tagline: 'Pull on the beat, brace for the heave', category: 'arcade', orientation: 'landscape', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 400, height: 224, controls: C.tugwar, keys: { a: 'Pull', b: 'Brace (hold)' }, typical: 2600, typicalTime: [60, 180], how: 'Tap PULL as the ring closes on the beat: perfect timing pulls hardest, mashing tires your team. When the rivals wind up a heave, hold BRACE. Five perfects in a row and your team roars. Win two rounds to face a tougher team.' },
  { id: 'bumpers', name: 'Ball Bumpers', tagline: 'Knock every rival off the arena', category: 'arcade', orientation: 'landscape', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 400, height: 224, controls: C.bumpers, keys: { up: 'Up', down: 'Down', left: 'Left', right: 'Right', a: 'Dash', b: 'Heavy (hold)' }, typical: 3000, typicalTime: [30, 120], how: 'Steer your bumper and DASH into rivals to knock them off the edge. Hold HEAVY to stand your ground. Grab ⚡ speed, 🛡 shield, 🧲 mass and 💥 shock dash. Clear every rival to go up a level; three lives.' },
  { id: 'penfight', name: 'Pen Duel 3D', tagline: 'Flick your pen, knock theirs off the desk', category: 'table', orientation: 'landscape', kind: 'react', mode: 'turn', players: [2, 2], solo: 2, width: 0, height: 0, mouse: 'Drag back from your pen and let go to flick', how: 'Take turns flicking your pen. Knock the other pen off the desk without falling off yourself. Best of three.' },
  // Arcade, portrait
  { id: 'stackfall', name: 'Stackfall', tagline: 'Turn and drop blocks, clear lines', category: 'arcade', orientation: 'portrait', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 300, height: 400, controls: C.stackfall, keys: { left: 'Left', right: 'Right', up: 'Turn', down: 'Soft drop', a: 'Hard drop', c: 'Hold' }, typical: 3500, typicalTime: [60, 200], how: 'Clear lines, chain clears for combos. Hold keeps a piece for later.' },
  { id: 'serpent', name: 'Serpent', tagline: 'Eat, grow, don’t bite your tail', category: 'arcade', orientation: 'portrait', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 300, height: 420, controls: C.serpent, keys: { up: 'Up', down: 'Down', left: 'Left', right: 'Right' }, typical: 450, typicalTime: [40, 150], how: 'Swipe or use the pad. Golden fruit is worth more; the blue one slows time.' },
  { id: 'marbles', name: 'Marble Chain', tagline: 'Match three before the chain arrives', category: 'arcade', orientation: 'portrait', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 320, height: 460, controls: C.marbles, keys: { left: 'Aim left', right: 'Aim right', a: 'Shoot', b: 'Swap' }, mouse: 'Point to aim, click to shoot, right-click to swap', typical: 1500, typicalTime: [50, 160], how: 'Tap where to shoot. Match three or more of a colour. Tap the shooter to swap marbles.' },
  { id: 'skyline', name: 'Skyline', tagline: 'Stack the tallest tower in town', category: 'arcade', orientation: 'portrait', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 240, height: 400, controls: C.skyline, keys: { a: 'Drop' }, mouse: 'Click to drop', typical: 260, typicalTime: [30, 110], how: 'Tap to drop each floor. Perfect drops build a combo and widen the tower.' },
  { id: 'glowmaze', name: 'Glowmaze', tagline: 'Clear the maze, dodge the wisps', category: 'arcade', orientation: 'portrait', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 266, height: 340, controls: C.glowmaze, keys: { up: 'Up', down: 'Down', left: 'Left', right: 'Right' }, typical: 2600, typicalTime: [50, 170], how: 'Eat every dot. Big orbs turn the wisps blue so you can catch them. Bonus fruit appears twice a level.' },
  { id: 'flapjump', name: 'Flap Jump', tagline: 'Tap to flap through the gaps', category: 'arcade', orientation: 'portrait', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 300, height: 520, flex: true, controls: C.flapjump, keys: { a: 'Flap' }, mouse: 'Click to flap', typical: 14, typicalTime: [12, 60], how: 'Tap to flap. Fly through the gaps between the chimneys; collect sparks for a bonus.' },
  { id: 'hoops', name: 'Hoop Shot', tagline: 'Flick the ball, sink the shot', category: 'arcade', orientation: 'portrait', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 320, height: 540, flex: true, controls: C.hoops, mouse: 'Drag up and let go to shoot', typical: 46, typicalTime: [60, 61], how: 'Swipe up to shoot. Swishes score more and streaks set the ball on fire. 60 seconds.' },
  { id: 'cuppong', name: 'Cup Pong', tagline: 'Bounce the ball into every cup', category: 'arcade', orientation: 'portrait', kind: 'canvas', mode: 'race', players: [2, 8], solo: 1, width: 320, height: 540, flex: true, controls: C.cuppong, mouse: 'Drag up and let go to throw', typical: 1300, typicalTime: [35, 75], how: 'Swipe up to throw. Sink all ten cups in as few balls as you can.' },
  // Table games
  { id: 'tictactoe', name: 'Tic Tac Toe', tagline: 'Three in a row, best of five', category: 'table', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 2], solo: 2, width: 0, height: 0, how: 'Get three in a row. First to three rounds wins.' },
  { id: 'fourrow', name: 'Four Up', tagline: 'Drop discs, connect four', category: 'table', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 2], solo: 2, width: 0, height: 0, how: 'Drop discs into the columns. Four in a row in any direction wins.' },
  { id: 'dots', name: 'Dots & Boxes', tagline: 'Close a box, take another turn', category: 'table', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 4], solo: 2, width: 0, height: 0, how: 'Draw a line between two dots. Close a box to own it and go again. Most boxes wins.' },
  { id: 'ludo', name: 'Ludo', tagline: 'Race your four tokens home', category: 'table', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 4], solo: 4, width: 0, height: 0, how: 'Roll a six to leave the yard. Land on a rival to send them home. Stars are safe. First to bring all four home wins.' },
  { id: 'snakes', name: 'Snakes & Ladders', tagline: 'Climb the ladders, dodge the snakes', category: 'table', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 4], solo: 4, width: 0, height: 0, how: 'Roll and move. Ladders take you up, snakes slide you down. A six rolls again. Land exactly on 100 to win.' },
  { id: 'carrom', name: 'Carrom', tagline: 'Flick the striker, sink your coins', category: 'table', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 2], solo: 2, width: 0, height: 0, mouse: 'Drag along your line to place the striker, then pull back from it and let go', how: 'Slide the striker along your line, pull back and let go. Pocket your coins to shoot again. The red queen is worth 3 but must be covered by one of your coins next. Pocketing the striker costs a coin. First to sink all nine wins.' },
  { id: 'cards', name: 'Colour Clash', tagline: 'Match colours, play action cards, empty your hand', category: 'table', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 4], solo: 4, width: 0, height: 0, how: 'Play a card that matches the top card by colour or symbol. Skip ⊘ jumps the next player, Turn ⇆ reverses play, +2 and Wild +4 make the next player draw. Wild ✦ picks the colour. Can’t play? Draw one. First to empty their hand wins.' },
  { id: 'bingo', name: 'Bingo', tagline: 'Call numbers, strike five lines', category: 'party', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 6], solo: 3, width: 0, height: 0, how: 'Take turns calling a number from your card. Every card strikes it. First to five full lines shouts BINGO.' },
  { id: 'memory', name: 'Memory Match', tagline: 'Flip two, find the pairs', category: 'party', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 4], solo: 2, width: 0, height: 0, how: 'Flip two cards. A pair is yours and you go again. Most pairs wins.' },
  { id: 'npat', name: 'Name Place Animal Thing', tagline: 'One letter, four answers, beat the clock', category: 'party', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 8], solo: 1, bots: true, width: 0, height: 0, how: 'Write a real name, place, animal and thing starting with the letter. Made-up words don’t count. Unique answers score 10, shared ones 5. Five rounds.' },
  { id: 'wordchain', name: 'Word Chain', tagline: 'Last letter starts the next word', category: 'party', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 8], solo: 1, bots: true, width: 0, height: 0, how: 'Say a real name, place, animal or thing that starts with the last letter of the word before. 15 seconds a turn, no repeats. Miss and you lose a heart; last one standing wins.' },
  { id: 'sketch', name: 'Sketch & Guess', tagline: 'Draw the word, guess the doodles', category: 'party', orientation: 'portrait', kind: 'react', mode: 'turn', players: [2, 8], solo: 4, width: 0, height: 0, how: 'Everyone draws once. Guess the others’ drawings fast for more points; the artist scores for every right guess. Letters appear as the clock runs down.' },
  { id: 'sudoku', name: 'Sudoku', tagline: 'Classic 9 × 9 number puzzle', category: 'puzzle', orientation: 'portrait', kind: 'react', mode: 'race', players: [2, 8], solo: 1, width: 0, height: 0, typical: 1500, typicalTime: [240, 600], how: 'Fill every row, column and box with 1–9. Same puzzle for everyone in a race.' },
];

export const gameMeta = (id: string) => GAMES.find((g) => g.id === id);
export const gameName = (id: string) => gameMeta(id)?.name ?? 'a game';

/** Default desktop keys (KeyboardEvent.code → action). Players can change them per game. */
export const DEFAULT_KEYS: Record<string, Key> = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  Space: 'a', Enter: 'a', KeyJ: 'a',
  KeyX: 'b', ShiftLeft: 'b', ShiftRight: 'b', KeyK: 'b',
  KeyC: 'c', KeyL: 'c',
};
