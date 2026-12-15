import { useEffect, useMemo, useState } from 'react';
import { useGames } from '../lib/gameplay';

/** Sudoku: generated puzzles with exactly one solution; notes, mistakes and a timer. */

import { BASE, generate, peers, type Level } from './sudokuGen';
import { sfx } from './audio';
import { useSkin } from './skins';

export default function Sudoku({ seed, running, onScore, onOver }: { seed: number; running: boolean; onScore: (n: number) => void; onOver: (n: number) => void }) {
  const racing = useGames((s) => !!s.open?.s);
  const [level, setLevel] = useState<Level | null>(racing ? 'medium' : null);
  if (!level)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6">
        <div className="text-[15px] font-semibold">Choose a difficulty</div>
        {(['easy', 'medium', 'hard'] as const).map((l) => (
          <button key={l} className="w-56 rounded-full bg-black/[0.05] py-3 text-[15px] font-semibold capitalize transition hover:bg-accent/15 active:scale-95 dark:bg-white/[0.07]" onClick={() => setLevel(l)}>
            {l}
          </button>
        ))}
      </div>
    );
  return <Board seed={seed} level={level} running={running} onScore={onScore} onOver={onOver} />;
}

const SUDOKU_THEMES: Record<string, React.CSSProperties | undefined> = {
  ink: { background: '#14161a', color: '#a5d8ff', borderColor: '#a5d8ff' },
  mint: { background: '#e6fcf5', color: '#087f5b', borderColor: '#099268' },
};

function Board({ seed, level, running, onScore, onOver }: { seed: number; level: Level; running: boolean; onScore: (n: number) => void; onOver: (n: number) => void }) {
  const theme = useSkin('sudoku', 'theme');
  const { puzzle, solution } = useMemo(() => generate(seed, level), [seed, level]);
  const [grid, setGrid] = useState<number[]>(() => [...puzzle]);
  const [notes, setNotes] = useState<number[]>(() => Array(81).fill(0));
  const [sel, setSel] = useState<number>(() => puzzle.findIndex((v) => !v));
  const [noteMode, setNoteMode] = useState(false);
  const [mistakes, setMistakes] = useState(0);
  const [wrong, setWrong] = useState<number | null>(null);
  const [secs, setSecs] = useState(0);
  const [done, setDone] = useState(false);
  const score = Math.max(100, BASE[level] - secs * 2 - mistakes * 150);

  useEffect(() => {
    if (!running || done) return;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [running, done]);
  // While playing, the score shows progress (so a racing friend sees you moving); the final score replaces it.
  const filled = grid.filter((v, i) => v && !puzzle[i]).length;
  useEffect(() => onScore(done ? score : filled * 10), [done, filled]); // eslint-disable-line react-hooks/exhaustive-deps

  const put = (d: number) => {
    if (!running || done || sel < 0 || puzzle[sel]) return;
    if (d === 0) {
      sfx('tap');
      setGrid((g) => g.map((v, i) => (i === sel ? 0 : v)));
      setNotes((n) => n.map((v, i) => (i === sel ? 0 : v)));
      return;
    }
    if (noteMode) {
      sfx('draw');
      if (!grid[sel]) setNotes((n) => n.map((v, i) => (i === sel ? v ^ (1 << d) : v)));
      return;
    }
    if (solution[sel] !== d) {
      setWrong(sel);
      sfx('error');
      setTimeout(() => setWrong(null), 600);
      const m = mistakes + 1;
      setMistakes(m);
      navigator.vibrate?.(40);
      if (m >= 3) {
        setDone(true);
        onOver(0);
      }
      return;
    }
    const next = grid.map((v, i) => (i === sel ? d : v));
    setGrid(next);
    // a finished row, column or box gets a little chime
    const r = Math.floor(sel / 9);
    const c = sel % 9;
    const b0 = Math.floor(r / 3) * 27 + Math.floor(c / 3) * 3;
    const units = [Array.from({ length: 9 }, (_, k) => r * 9 + k), Array.from({ length: 9 }, (_, k) => k * 9 + c), Array.from({ length: 9 }, (_, k) => b0 + Math.floor(k / 3) * 9 + (k % 3))];
    sfx(units.some((u) => u.every((i) => next[i])) ? 'match' : 'place');
    // Remove this digit from notes in the same row, column and box.
    setNotes((n) => n.map((v, i) => (peers[sel]!.includes(i) ? v & ~(1 << d) : i === sel ? 0 : v)));
    if (next.every((v, i) => v === solution[i])) {
      setDone(true);
      onOver(score);
    }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (/^[1-9]$/.test(e.key)) put(Number(e.key));
      else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') put(0);
      else if (e.key === 'n' || e.key === 'N') setNoteMode((m) => !m);
      else if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -9, ArrowDown: 9 }[e.key] ?? 0;
        setSel((s) => Math.min(80, Math.max(0, (s < 0 ? 0 : s) + d)));
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const selVal = sel >= 0 ? grid[sel] : 0;
  const remaining = (d: number) => 9 - grid.filter((v) => v === d).length;
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');

  return (
    <div className="mx-auto flex h-full w-full max-w-[460px] flex-col items-center gap-3 overflow-y-auto px-3 pb-4">
      <div className="flex w-full items-center justify-between text-[13px] muted">
        <span className="capitalize">{level}</span>
        <span className="tabular-nums">
          {mm}:{ss}
        </span>
        <span>Mistakes {mistakes}/3</span>
      </div>
      <div className="grid aspect-square w-full grid-cols-9 overflow-hidden rounded-[14px] border-2 border-ink-800 bg-white dark:border-ink-300 dark:bg-ink-900" style={SUDOKU_THEMES[theme]}>
        {grid.map((v, i) => {
          const r = Math.floor(i / 9);
          const c = i % 9;
          const related = sel >= 0 && (peers[sel]!.includes(i) || i === sel);
          const same = !!v && v === selVal;
          return (
            <button
              key={i}
              onClick={() => setSel(i)}
              className={`relative flex items-center justify-center border-ink-200 text-[clamp(16px,5vw,24px)] transition-colors dark:border-white/10 ${c % 3 === 2 && c < 8 ? 'border-r-2 !border-r-ink-800 dark:!border-r-ink-300' : c < 8 ? 'border-r' : ''} ${r % 3 === 2 && r < 8 ? 'border-b-2 !border-b-ink-800 dark:!border-b-ink-300' : r < 8 ? 'border-b' : ''} ${i === sel ? 'bg-accent/30' : same ? 'bg-accent/15' : related ? 'bg-black/[0.035] dark:bg-white/[0.04]' : ''} ${wrong === i ? '!bg-[#ef4444]/30' : ''}`}
              aria-label={`Row ${r + 1} column ${c + 1}${v ? `, ${v}` : ''}`}
            >
              {v ? (
                <span className={puzzle[i] ? 'font-semibold' : 'font-medium text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent'}>{v}</span>
              ) : notes[i] ? (
                <span className="grid h-full w-full grid-cols-3 p-[2px] text-[clamp(7px,2vw,10px)] leading-none muted">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                    <span key={d} className="flex items-center justify-center">
                      {notes[i]! & (1 << d) ? d : ''}
                    </span>
                  ))}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div className="grid w-full grid-cols-9 gap-1">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
          <button key={d} disabled={!remaining(d)} onClick={() => put(d)} className="flex flex-col items-center rounded-xl bg-black/[0.04] py-2 transition active:scale-90 disabled:opacity-25 dark:bg-white/[0.06]">
            <span className="text-[22px] font-semibold text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent">{d}</span>
            <span className="text-[10px] muted">{remaining(d)}</span>
          </button>
        ))}
      </div>
      <div className="flex w-full gap-2">
        <button onClick={() => put(0)} className="flex-1 rounded-full bg-black/[0.05] py-2.5 text-[14px] font-semibold dark:bg-white/[0.07]">
          Erase
        </button>
        <button onClick={() => setNoteMode((m) => !m)} className={`flex-1 rounded-full py-2.5 text-[14px] font-semibold transition ${noteMode ? 'bg-accent text-white' : 'bg-black/[0.05] dark:bg-white/[0.07]'}`}>
          Notes {noteMode ? 'on' : 'off'}
        </button>
      </div>
    </div>
  );
}
