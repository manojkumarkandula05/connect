/**
 * One sound for a run of messages: the first is loud, and everything in the 5 minutes after it is shown silently.
 * Shared by the open app and the service worker (closed app), so the two never ring one after the other.
 */
export const QUIET_MS = 5 * 60_000;
const CACHE = 'connect-alerts';
const KEY = '/last-sound';

/** Whether the notification about to be shown may make a sound; if so, the quiet time starts now. SOS and calls always may. */
export async function maySound(always = false): Promise<boolean> {
  if (always) return true;
  const decide = async () => {
    const cache = await caches.open(CACHE);
    const last = Number(await (await cache.match(KEY))?.text()) || 0;
    const now = Date.now();
    if (last <= now && now - last < QUIET_MS) return false;
    await cache.put(KEY, new Response(String(now)));
    return true;
  };
  try {
    return await (navigator.locks ? navigator.locks.request(CACHE, decide) : decide());
  } catch {
    return true; // storage unavailable: better heard than missed
  }
}

/** The matching notification options. (A silent notification must not have a vibration pattern.) */
export const sound = (loud: boolean, urgent = false): Record<string, unknown> =>
  loud ? { renotify: true, silent: false, vibrate: urgent ? [400, 150, 400, 150, 400] : [180, 90, 180] } : { renotify: false, silent: true };
