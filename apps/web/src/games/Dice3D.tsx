import { useEffect, useRef, useState } from 'react';
import { sfx } from './audio';

/**
 * A real-looking die: a CSS 3D cube that is thrown (tumbles, bounces, settles) and lands on the rolled face.
 * `k` changes on every throw; `value` is the face it lands on.
 */
const FACE_ROT: Record<number, [number, number]> = { 1: [0, 0], 6: [0, 180], 3: [0, -90], 4: [0, 90], 5: [-90, 0], 2: [90, 0] };
const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[26, 26], [50, 50], [74, 74]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};
export const DICE_STYLES: Record<string, { face: string; edge: string; pip: string; one?: string; glass?: boolean }> = {
  ivory: { face: 'linear-gradient(145deg,#ffffff,#efe9dc)', edge: '#d9d1bf', pip: '#1f1f1f', one: '#d9232e' },
  ruby: { face: 'linear-gradient(145deg,#e0283f,#8f0c1f)', edge: '#6d0816', pip: '#ffffff' },
  onyx: { face: 'linear-gradient(145deg,#2a2d33,#0d0e10)', edge: '#000000', pip: '#f5c518' },
  glass: { face: 'linear-gradient(145deg,rgba(220,240,255,0.85),rgba(120,170,255,0.55))', edge: 'rgba(80,130,220,0.6)', pip: '#1d4ed8', glass: true },
};

export function Dice3D({ value, k, size = 64, style = 'ivory', onClick, disabled, glow }: { value: number | null; k: number; size?: number; style?: string; onClick?: () => void; disabled?: boolean; glow?: string }) {
  const st = DICE_STYLES[style] ?? DICE_STYLES.ivory!;
  const [rot, setRot] = useState<[number, number, number]>(() => {
    const [x, y] = FACE_ROT[value ?? 1]!;
    return [x - 18, y + 24, 0];
  });
  const [throwing, setThrowing] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (value == null) return;
    const [x, y] = FACE_ROT[value]!;
    // Several full turns on each axis, then the target face: lands on the right number every time.
    const spinsX = 2 + Math.floor(Math.random() * 2);
    const spinsY = 2 + Math.floor(Math.random() * 2);
    setThrowing(true);
    sfx('roll');
    setRot(([px, py]) => [Math.ceil(px / 360) * 360 + spinsX * 360 + x - 18, Math.ceil(py / 360) * 360 + spinsY * 360 + y + 24, (Math.random() - 0.5) * 30]);
    const a = setTimeout(() => sfx('clack', 0.8), 620);
    const b = setTimeout(() => (setThrowing(false), sfx('thud', 0.45)), 980);
    return () => (clearTimeout(a), clearTimeout(b));
  }, [k]); // eslint-disable-line react-hooks/exhaustive-deps

  const h = size / 2;
  const face = (n: number, transform: string) => (
    <div
      className="absolute inset-0 rounded-[18%]"
      style={{
        transform,
        background: st.face,
        boxShadow: `inset 0 0 0 ${Math.max(1, size * 0.03)}px ${st.edge}, inset 0 ${-size * 0.08}px ${size * 0.16}px rgba(0,0,0,0.18), inset 0 ${size * 0.06}px ${size * 0.12}px rgba(255,255,255,0.5)`,
        backfaceVisibility: 'hidden',
        backdropFilter: st.glass ? 'blur(2px)' : undefined,
      }}
    >
      {PIPS[n]!.map(([px, py], i) => (
        <span
          key={i}
          className="absolute rounded-full"
          style={{
            left: `${px}%`,
            top: `${py}%`,
            width: size * (n === 1 ? 0.24 : 0.17),
            height: size * (n === 1 ? 0.24 : 0.17),
            transform: 'translate(-50%,-50%)',
            background: n === 1 && st.one ? st.one : st.pip,
            boxShadow: 'inset 0 2px 3px rgba(0,0,0,0.55), 0 1px 0 rgba(255,255,255,0.35)',
          }}
        />
      ))}
    </div>
  );
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={value ? `Die showing ${value}` : 'Roll the die'}
      className="relative grid place-items-center outline-none"
      style={{ width: size * 1.5, height: size * 1.7, perspective: size * 9 }}
    >
      {/* shadow on the table: shrinks while the die is in the air */}
      <span
        className="absolute rounded-[50%] bg-black/30 blur-[6px] transition-all"
        style={{ bottom: size * 0.12, width: size * (throwing ? 0.6 : 1.05), height: size * 0.22, opacity: throwing ? 0.35 : 0.6, transitionDuration: '450ms' }}
      />
      {glow && !disabled && <span className="absolute animate-ping rounded-[22%]" style={{ width: size * 1.1, height: size * 1.1, top: size * 0.25, background: glow, opacity: 0.25 }} />}
      <div style={{ width: size, height: size, animation: throwing ? `dice-hop 980ms cubic-bezier(.3,.7,.4,1)` : undefined, transformStyle: 'preserve-3d' }}>
        <div
          className="relative h-full w-full"
          style={{
            transformStyle: 'preserve-3d',
            transform: `rotateX(${rot[0]}deg) rotateY(${rot[1]}deg) rotateZ(${rot[2]}deg)`,
            transition: throwing ? 'transform 950ms cubic-bezier(.15,.75,.25,1.04)' : 'transform 300ms ease-out',
          }}
        >
          {face(1, `translateZ(${h}px)`)}
          {face(6, `rotateY(180deg) translateZ(${h}px)`)}
          {face(3, `rotateY(90deg) translateZ(${h}px)`)}
          {face(4, `rotateY(-90deg) translateZ(${h}px)`)}
          {face(5, `rotateX(90deg) translateZ(${h}px)`)}
          {face(2, `rotateX(-90deg) translateZ(${h}px)`)}
        </div>
      </div>
    </button>
  );
}
