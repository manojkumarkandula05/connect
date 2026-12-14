import { shade, type Theme } from './core';

/** Colours shared by the games, so they all sit quietly in the app's light or dark look. */
export function palette(t: Theme) {
  return {
    bg: t.dark ? '#0e100e' : '#f3f4f0',
    panel: t.dark ? '#171a17' : '#e7e9e3',
    grid: t.dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)',
    ink: t.dark ? '#f2f4ef' : '#1b1f1a',
    dim: t.dark ? 'rgba(242,244,239,0.55)' : 'rgba(27,31,26,0.55)',
    accent: t.accent,
    accentDark: shade(t.accent, -0.35),
    accentLight: shade(t.accent, 0.35),
    danger: '#ef5a4c',
    gold: '#f2b33d',
    blue: '#4c9be8',
    violet: '#9a7cf0',
    pink: '#ee6fa6',
    orange: '#f08a3c',
  };
}
export type Palette = ReturnType<typeof palette>;
