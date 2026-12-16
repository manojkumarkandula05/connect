/**
 * What a table or party game gets to play with: the seats, every seat's moves so far, and a way to add
 * mine. The game works out its whole state from the moves (the same on every device), so a game is just
 * a pure `replay(moves)` plus a board to show it. Alone, the other seats are computer players.
 */
export interface Seat {
  id: string;
  name: string;
  me: boolean;
  bot: boolean;
  /** Left a multiplayer game: their turns are skipped. */
  left: boolean;
}

export interface Net<M = unknown> {
  seed: number;
  seats: Seat[];
  /** My seat. */
  me: number;
  /** Each seat's moves, in order. */
  logs: M[][];
  solo: boolean;
  /** This device plays the computer seats (alone: always; with friends: the first player still in). */
  drivesBots: boolean;
  play(move: M): void;
  /** Plays a move for a computer seat. */
  bot(seat: number, move: M): void;
  /** Multiplayer: records the result in the chat (every device reaches the same result). */
  over(result: { text: string }): void;
  /** Play again (alone) or a rematch (with friends). */
  again(): void;
  /** Alone, in games for more than two: choose how many computer players. */
  setSeats?: (n: number) => void;
  /** Options picked before the start (board size, tokens…), the same on every device. */
  opts: Record<string, number>;
  /** Pass and play: friends share this device, and `me` follows whoever's turn it is. */
  hotseat?: boolean;
  /** Online: the game session's id (real-time games open their live link with it). */
  session?: string;
  /** Games report whose turn it is (pass and play hands the device to them). */
  onTurn?: (seat: number) => void;
}

/** An option picked before the start, or its default. */
export const opt = (net: Pick<Net, 'opts'>, key: string, def: number) => (typeof net.opts?.[key] === 'number' ? net.opts[key]! : def);

export interface BoardProps {
  seed: number;
  running: boolean;
  onScore(n: number): void;
  onOver(n: number): void;
  net: Net;
  touch: boolean;
  /** The game is shown turned a quarter (phone held the other way): screen → game coordinates need turning too. */
  rotated?: boolean;
}

/** Pointer position inside an element, in the element's own (possibly turned) coordinates. */
export function localPoint(el: Element, cx: number, cy: number, rotated?: boolean) {
  const r = el.getBoundingClientRect();
  if (rotated) return { x: cy - r.top, y: r.right - cx, w: r.height, h: r.width };
  return { x: cx - r.left, y: cy - r.top, w: r.width, h: r.height };
}

/**
 * Turn-based replay helper: takes moves from each seat's list in turn order. `next` says whose turn it
 * is after a move; the result is the order the moves were played in.
 */
export function interleave<M>(logs: M[][], first: number, next: (seat: number, move: M) => number, skip: (seat: number) => boolean = () => false) {
  const pos = logs.map(() => 0);
  const played: { seat: number; move: M }[] = [];
  let turn = first;
  for (let guard = 0; guard < 10000; guard++) {
    let tries = 0;
    while (skip(turn) && tries++ < logs.length) turn = (turn + 1) % logs.length;
    const m = logs[turn]?.[pos[turn]!];
    if (m === undefined) break;
    pos[turn]!++;
    played.push({ seat: turn, move: m });
    turn = next(turn, m);
  }
  return { played, turn };
}

/** Seat colours, shared by every table game. */
export const SEAT_COLORS = ['#4cbb4f', '#ef5a4c', '#4c9be8', '#f2b33d', '#9a7cf0', '#ee6fa6', '#3cc8c8', '#f08a3c'];
