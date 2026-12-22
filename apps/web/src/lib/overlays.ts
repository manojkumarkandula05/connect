import { useEffect, useRef } from 'react';

/**
 * Everything open on top of the app (sheets, photo viewers, menus, the voice recorder), newest last.
 * The phone's back gesture and the Escape key close only the topmost one, instead of leaving the chat beneath it.
 */
const stack: { close: () => void }[] = [];

export const overlayOpen = () => stack.length > 0;

/** Closes the topmost overlay; false when there is none. */
export function closeTopOverlay() {
  const top = stack.at(-1);
  top?.close();
  return !!top;
}

if (typeof window !== 'undefined') window.addEventListener('keydown', (e) => e.key === 'Escape' && !e.isComposing && closeTopOverlay());

export function useOverlay(onClose: () => void) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    const entry = { close: () => latest.current() };
    stack.push(entry);
    return () => void stack.splice(stack.indexOf(entry), 1);
  }, []);
}
