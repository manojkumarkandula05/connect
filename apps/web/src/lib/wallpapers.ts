/**
 * Built-in chat wallpapers, drawn entirely with CSS gradients and inline SVG patterns:
 * nothing is downloaded, and every preset has a light and a dark rendering.
 * Only ids from this list are ever rendered, so a synced id can't inject CSS.
 */

export interface WallpaperPreset {
  id: string;
  name: string;
  group: 'Soft' | 'Gradients' | 'Patterns';
  light: string;
  dark: string;
}

const svg = (body: string, size: number) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}' viewBox='0 0 ${size} ${size}'>${body}</svg>`)}")`;

const dots = (c: string) => svg(`<circle cx='2' cy='2' r='1.4' fill='${c}'/>`, 18);
const grid = (c: string) => svg(`<path d='M24 0H0V24' fill='none' stroke='${c}' stroke-width='1'/>`, 24);
const waves = (c: string) => svg(`<path d='M0 20 Q 15 8 30 20 T 60 20' fill='none' stroke='${c}' stroke-width='1.4'/><path d='M0 50 Q 15 38 30 50 T 60 50' fill='none' stroke='${c}' stroke-width='1.4'/>`, 60);
const diag = (c: string) => svg(`<path d='M0 16 16 0M-4 4 4-4M12 20 20 12' stroke='${c}' stroke-width='1.2'/>`, 16);
const plus = (c: string) => svg(`<path d='M14 9v10M9 14h10' stroke='${c}' stroke-width='1.4' stroke-linecap='round'/>`, 28);
const leaves = (c: string) =>
  svg(
    `<g fill='none' stroke='${c}' stroke-width='1.3' stroke-linecap='round'><path d='M12 30c6-10 16-12 22-10-2 8-10 14-22 10Z'/><path d='M14 29l16-8'/><path d='M50 62c-4-9 0-18 6-21 4 6 3 16-6 21Z'/><path d='M50 60l5-17'/><circle cx='60' cy='14' r='2.2'/><circle cx='24' cy='60' r='1.6'/></g>`,
    76,
  );
const bubbles = (c: string) =>
  svg(`<g fill='none' stroke='${c}' stroke-width='1.3'><circle cx='14' cy='16' r='7'/><circle cx='50' cy='40' r='11'/><circle cx='22' cy='58' r='4'/><circle cx='62' cy='8' r='3'/></g>`, 72);
const hearts = (c: string) =>
  svg(`<path d='M20 30s-9-5.6-9-11.5A4.9 4.9 0 0 1 20 16a4.9 4.9 0 0 1 9 2.5C29 24.4 20 30 20 30Z' fill='none' stroke='${c}' stroke-width='1.3' stroke-linejoin='round'/>`, 48);

const on = (pattern: string, base: string) => `${pattern}, ${base}`;

export const WALLPAPERS: WallpaperPreset[] = [
  // Soft solids
  { id: 'mist', name: 'Mist', group: 'Soft', light: '#f3f5f3', dark: '#111311' },
  { id: 'mint', name: 'Mint', group: 'Soft', light: '#e9f6e7', dark: '#0f1a10' },
  { id: 'sky', name: 'Sky', group: 'Soft', light: '#e8f1fb', dark: '#0d1520' },
  { id: 'sand', name: 'Sand', group: 'Soft', light: '#f7f1e6', dark: '#1a160f' },
  { id: 'blush', name: 'Blush', group: 'Soft', light: '#fbecef', dark: '#1d1013' },
  { id: 'lilac', name: 'Lilac', group: 'Soft', light: '#f1ecfb', dark: '#15101f' },
  // Gradients
  { id: 'meadow', name: 'Meadow', group: 'Gradients', light: 'linear-gradient(160deg,#eaf7e6 0%,#d6f0d2 45%,#f4fbe9 100%)', dark: 'linear-gradient(160deg,#0c1a0e 0%,#12301a 55%,#0a140b 100%)' },
  { id: 'dawn', name: 'Dawn', group: 'Gradients', light: 'linear-gradient(170deg,#fff1e6 0%,#ffe0e3 50%,#efe6ff 100%)', dark: 'linear-gradient(170deg,#24150f 0%,#2a1420 50%,#191433 100%)' },
  { id: 'lagoon', name: 'Lagoon', group: 'Gradients', light: 'linear-gradient(160deg,#e4f7f4 0%,#dcecfb 60%,#eef4ff 100%)', dark: 'linear-gradient(160deg,#0a1d1b 0%,#0c1a2c 60%,#0b1020 100%)' },
  { id: 'peach', name: 'Peach', group: 'Gradients', light: 'linear-gradient(180deg,#fff6ec 0%,#ffe6d2 100%)', dark: 'linear-gradient(180deg,#1f150c 0%,#2e1a0d 100%)' },
  { id: 'aurora', name: 'Aurora', group: 'Gradients', light: 'radial-gradient(90% 60% at 15% 10%,#d9f5d0 0%,transparent 60%),radial-gradient(80% 60% at 90% 30%,#dbe8ff 0%,transparent 60%),radial-gradient(90% 70% at 40% 100%,#f6e4ff 0%,transparent 60%),#fbfcfb', dark: 'radial-gradient(90% 60% at 15% 10%,#123a1a 0%,transparent 60%),radial-gradient(80% 60% at 90% 30%,#14234a 0%,transparent 60%),radial-gradient(90% 70% at 40% 100%,#2c1440 0%,transparent 60%),#080a09' },
  { id: 'night', name: 'Night', group: 'Gradients', light: 'linear-gradient(180deg,#e9edf5 0%,#d9e0ee 100%)', dark: 'linear-gradient(180deg,#05070d 0%,#111a33 100%)' },
  // Patterns
  { id: 'dots', name: 'Dots', group: 'Patterns', light: on(dots('#cfd8cf'), '#f7f9f7'), dark: on(dots('#253025'), '#0c0e0c') },
  { id: 'grid', name: 'Grid', group: 'Patterns', light: on(grid('#e3e8e3'), '#fbfcfb'), dark: on(grid('#1b211b'), '#0b0d0b') },
  { id: 'waves', name: 'Waves', group: 'Patterns', light: on(waves('#cde9c8'), '#f3faf1'), dark: on(waves('#1d3320'), '#0b120c') },
  { id: 'lines', name: 'Lines', group: 'Patterns', light: on(diag('#e6e2f3'), '#faf9fd'), dark: on(diag('#1f1b2c'), '#0c0b10') },
  { id: 'plus', name: 'Plus', group: 'Patterns', light: on(plus('#d6e4f3'), '#f6f9fd'), dark: on(plus('#1b2738'), '#0a0d12') },
  { id: 'leaves', name: 'Leaves', group: 'Patterns', light: on(leaves('#bfe0b9'), '#f2f9f0'), dark: on(leaves('#22402a'), '#0a110b') },
  { id: 'bubbles', name: 'Bubbles', group: 'Patterns', light: on(bubbles('#cfe3f0'), '#f4f9fc'), dark: on(bubbles('#1a2c38'), '#0a0f12') },
  { id: 'hearts', name: 'Hearts', group: 'Patterns', light: on(hearts('#f1c9d3'), '#fdf5f7'), dark: on(hearts('#3c1d26'), '#120a0c') },
];

export const presetById = (id?: string) => WALLPAPERS.find((w) => w.id === id);

/** CSS background for a preset, or undefined for "no wallpaper". */
export function presetBackground(id: string | undefined, dark: boolean) {
  const p = presetById(id);
  return p ? (dark ? p.dark : p.light) : undefined;
}

export function isDarkMode() {
  return document.documentElement.classList.contains('dark');
}
