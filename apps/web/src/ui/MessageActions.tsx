import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconReply, IconSmilePlus } from './icons';
import { useOverlay } from '../lib/overlays';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const MORE_REACTIONS = ['🔥', '🎉', '😍', '🥰', '😁', '🤣', '😊', '😎', '🤔', '😅', '😭', '😡', '👏', '🙌', '💯', '✨', '🤝', '👌', '💪', '🙈', '😴', '🤯', '🥳', '😇', '💔', '✅', '👀', '🤍'];

export interface MessageAction {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  danger?: boolean;
}

const vibrate = (ms: number) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not supported */
  }
};

/**
 * Touch gestures on a message, as in WhatsApp: hold to open the reactions and actions,
 * swipe right to reply. Mouse users get right-click and double-click for the same menu.
 */
export function useMessageGestures({ onOpen, onReply, disabled }: { onOpen: () => void; onReply?: () => void; disabled?: boolean }) {
  const [dx, setDx] = useState(0);
  const st = useRef<{ x: number; y: number; id: number; timer?: ReturnType<typeof setTimeout>; mode: 'idle' | 'swipe' | 'scroll' | 'held'; fired: boolean } | null>(null);
  const clear = () => {
    if (st.current?.timer) clearTimeout(st.current.timer);
  };
  useEffect(() => clear, []);

  const handlers = disabled
    ? {}
    : {
        onPointerDown: (e: React.PointerEvent) => {
          if (e.pointerType === 'mouse') return;
          st.current = { x: e.clientX, y: e.clientY, id: e.pointerId, mode: 'idle', fired: false };
          st.current.timer = setTimeout(() => {
            if (st.current && st.current.mode === 'idle') {
              st.current.mode = 'held';
              vibrate(14);
              onOpen();
            }
          }, 420);
        },
        onPointerMove: (e: React.PointerEvent) => {
          const s = st.current;
          if (!s || s.id !== e.pointerId) return;
          const mx = e.clientX - s.x;
          const my = e.clientY - s.y;
          if (s.mode === 'idle' && (Math.abs(mx) > 8 || Math.abs(my) > 8)) {
            clear();
            s.mode = onReply && mx > 0 && Math.abs(mx) > Math.abs(my) * 1.4 ? 'swipe' : 'scroll';
          }
          if (s.mode === 'swipe') {
            // Rubber band: follows the finger, then resists past the trigger point.
            const d = Math.max(0, mx);
            const shown = d < 64 ? d : 64 + (d - 64) * 0.25;
            if (d >= 64 && !s.fired) {
              s.fired = true;
              vibrate(10);
            } else if (d < 64 && s.fired) s.fired = false;
            setDx(Math.min(shown, 96));
          }
        },
        onPointerUp: () => {
          const s = st.current;
          clear();
          if (s?.mode === 'swipe' && s.fired) onReply?.();
          st.current = null;
          setDx(0);
        },
        onPointerCancel: () => {
          clear();
          st.current = null;
          setDx(0);
        },
        onContextMenu: (e: React.MouseEvent) => {
          e.preventDefault();
          if (st.current?.mode !== 'held') onOpen();
        },
        onDoubleClick: () => onOpen(),
      };
  return { dx, handlers, swiping: dx > 0 };
}

/** The reply arrow that appears behind a message while it is being swiped. */
export function SwipeReplyHint({ dx }: { dx: number }) {
  if (dx <= 0) return null;
  const p = Math.min(1, dx / 64);
  return (
    <span className="pointer-events-none absolute left-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-black/[0.06] text-ink-600 dark:bg-white/10 dark:text-ink-200" style={{ opacity: p, transform: `translateY(-50%) scale(${0.5 + p * 0.5})` }} aria-hidden>
      <IconReply width={16} height={16} strokeWidth={2.2} />
    </span>
  );
}

/**
 * The long-press view: the message is lifted above a dimmed screen with a reaction bar
 * and an action menu. Touching anywhere outside (or Escape, scrolling, resizing) closes it.
 */
export function MessageFocus({ anchor, mine, myReaction, onReact, actions, onClose }: { anchor: HTMLElement; mine: boolean; myReaction?: string; onReact: (emoji: string) => void; actions: MessageAction[]; onClose: () => void }) {
  const [more, setMore] = useState(false);
  const [layout, setLayout] = useState<{ top: number; left: number; width: number; height: number; shift: number; vw: number; clip: boolean } | null>(null);
  const cloneHost = useRef<HTMLDivElement>(null);
  const clone = useRef<HTMLElement | null>(null);
  const menuH = actions.length * 46 + 12;
  const barH = 56;

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    // A long message gives way, so that every action fits on small phones too.
    const height = Math.min(r.height, vh * 0.42, Math.max(56, vh - 28 - barH - 28 - menuH));
    const need = barH + 10 + height + 18 + menuH;
    let top = r.top - barH - 10;
    const minTop = 14;
    const maxBottom = vh - 14;
    if (top < minTop) top = minTop;
    if (top + need > maxBottom) top = Math.max(minTop, maxBottom - need);
    setLayout({ top, left: r.left, width: r.width, height, shift: top + barH + 10 - r.top, vw, clip: r.height > height });
    // Copy of the bubble, so it can be lifted above the dimmed screen without moving the real one.
    const c = anchor.cloneNode(true) as HTMLElement;
    c.removeAttribute('id');
    c.style.margin = '0';
    c.style.transform = 'none';
    c.style.opacity = '1';
    c.classList.remove('opacity-0');
    c.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    clone.current = c;
  }, [anchor, menuH]);
  useLayoutEffect(() => {
    if (layout && clone.current) cloneHost.current?.replaceChildren(clone.current);
  }, [layout]);

  useEffect(() => {
    const close = () => onClose();
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [onClose]);
  useOverlay(onClose);

  if (!layout) return null;
  const side = (w: number) => (mine ? Math.max(10, Math.min(layout.left + layout.width - w, layout.vw - w - 10)) : Math.max(10, Math.min(layout.left, layout.vw - w - 10)));
  const barW = more ? Math.min(layout.vw - 20, 336) : 316;
  const menuW = 232;
  const bubbleTop = layout.top + barH + 10;

  return createPortal(
    <div className="fixed inset-0 z-[70]" onPointerDown={(e) => e.target === e.currentTarget && onClose()} onWheel={(e) => !(e.target as HTMLElement).closest('.overflow-y-auto') && onClose()} role="dialog" aria-label="Message actions">
      <div className="absolute inset-0 animate-fade bg-black/35 backdrop-blur-[3px] dark:bg-black/55" onPointerDown={onClose} />

      {/* the lifted message */}
      <div
        ref={cloneHost}
        className={`pointer-events-none absolute transition-transform duration-300 ease-[var(--ease-spring)] ${layout.clip ? 'overflow-hidden' : ''}`}
        style={{ top: bubbleTop - layout.shift, left: layout.left, width: layout.width, maxHeight: layout.height, transform: `translateY(${layout.shift}px) scale(1.02)`, transformOrigin: mine ? 'right center' : 'left center' }}
      />

      {/* reactions */}
      <div className={`absolute animate-pop rounded-[28px] bg-white p-1.5 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.35)] dark:bg-ink-800 ${mine ? 'origin-bottom-right' : 'origin-bottom-left'}`} style={{ top: layout.top, left: side(barW), width: barW }}>
        {more ? (
          <div className="no-scrollbar grid max-h-44 grid-cols-7 gap-0.5 overflow-y-auto">
            {[...QUICK_REACTIONS, ...MORE_REACTIONS].map((e) => (
              <button key={e} className={`grid h-10 place-items-center rounded-full text-[22px] transition active:scale-90 ${myReaction === e ? 'bg-accent/25' : 'hover:bg-black/5 dark:hover:bg-white/10'}`} onClick={() => (onReact(e), onClose())}>
                {e}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-between">
            {QUICK_REACTIONS.map((e, i) => (
              <button
                key={e}
                className={`grid h-11 w-11 place-items-center rounded-full text-[25px] transition duration-200 hover:scale-[1.18] active:scale-90 ${myReaction === e ? 'bg-accent/25' : ''}`}
                style={{ animation: `pop 380ms var(--ease-spring) ${i * 28}ms both` }}
                onClick={() => (onReact(e), onClose())}
                aria-label={`React ${e}`}
              >
                {e}
              </button>
            ))}
            <button className="grid h-10 w-10 place-items-center rounded-full bg-black/[0.05] text-ink-500 transition hover:bg-black/10 dark:bg-white/10 dark:text-ink-200" onClick={() => setMore(true)} aria-label="More reactions">
              <IconSmilePlus width={20} height={20} />
            </button>
          </div>
        )}
      </div>

      {/* actions */}
      <div
        className={`absolute animate-pop overflow-y-auto rounded-[18px] bg-white py-1.5 shadow-[0_18px_50px_-14px_rgba(0,0,0,0.4)] dark:bg-ink-800 ${mine ? 'origin-top-right' : 'origin-top-left'}`}
        style={{ top: bubbleTop + layout.height + 18, left: side(menuW), width: menuW, maxHeight: `calc(100% - ${bubbleTop + layout.height + 18 + 10}px)` }}
      >
        {actions.map((a) => (
          <button
            key={a.label}
            className={`flex h-[46px] w-full items-center justify-between px-4 text-left text-[15.5px] transition active:bg-black/5 dark:active:bg-white/10 ${a.danger ? 'text-[#ef4444]' : ''} hover:bg-black/[0.035] dark:hover:bg-white/[0.06]`}
            onClick={() => (onClose(), a.onClick())}
          >
            {a.label}
            <span className={a.danger ? '' : 'text-ink-500 dark:text-ink-300'}>{a.icon}</span>
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}

/** Reactions under a message, grouped with counts like WhatsApp. Tap to see who reacted. */
export function ReactionPill({ reactions, meId, mine, onOpen }: { reactions: Record<string, string>; meId: string; mine: boolean; onOpen: () => void }) {
  const entries = Object.entries(reactions);
  if (!entries.length) return null;
  const counts = new Map<string, number>();
  for (const [, e] of entries) counts.set(e, (counts.get(e) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const mineReacted = meId in reactions;
  return (
    <button
      onClick={onOpen}
      className={`absolute -bottom-[14px] z-[1] flex animate-pop items-center gap-0.5 rounded-full border-2 border-white bg-ink-50 px-1.5 py-[1px] text-[14px] leading-6 shadow-sm transition active:scale-95 dark:border-ink-950 dark:bg-ink-800 ${mine ? 'right-2' : 'left-2'} ${mineReacted ? 'ring-1 ring-accent/60' : ''}`}
      aria-label="See reactions"
    >
      {top.map(([e]) => (
        <span key={e}>{e}</span>
      ))}
      {entries.length > 1 && <span className="pl-0.5 pr-0.5 text-[12px] font-medium text-ink-500 dark:text-ink-300">{entries.length}</span>}
    </button>
  );
}

/** Quoted message inside a reply, as in WhatsApp: coloured bar, sender, snippet. Tap jumps to it. */
export function ReplyQuote({ name, text, mine, onJump }: { name: string; text: string; mine: boolean; onJump: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => (e.stopPropagation(), onJump())}
      className={`mb-1.5 flex w-full min-w-[160px] overflow-hidden rounded-[10px] text-left ${mine ? 'bg-black/[0.07] dark:bg-black/25' : 'bg-black/[0.05] dark:bg-white/[0.07]'}`}
    >
      <span className="w-[4px] shrink-0 bg-accent" />
      <span className="min-w-0 px-2.5 py-1.5">
        <span className="block truncate text-[12.5px] font-semibold text-[color-mix(in_oklab,var(--accent)_72%,black)] dark:text-accent">{name}</span>
        <span className="line-clamp-2 block text-[13px] leading-snug opacity-75">{text}</span>
      </span>
    </button>
  );
}

/** Scrolls to a message and flashes it. */
export function jumpToMessage(id: string) {
  const el = document.getElementById(`msg-${id}`);
  // Not on screen because it is further back in the chat: the chat shows it first, then jumps.
  if (!el) return void window.dispatchEvent(new CustomEvent('connect:jump', { detail: id }));
  // Glides only when it is near: a long glide takes ages and stops at the first change on the way.
  const near = Math.abs(el.getBoundingClientRect().top) < 2 * innerHeight;
  el.scrollIntoView({ block: 'center', behavior: near && document.visibilityState === 'visible' ? 'smooth' : 'auto' });
  el.classList.remove('animate-flash');
  void el.offsetWidth;
  el.classList.add('animate-flash');
  setTimeout(() => el.classList.remove('animate-flash'), 1600);
}
