import { client } from './engine';
import { overlayOpen } from './overlays';

/** Registers the service worker (production builds only: Vite dev has none). */
export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return null;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    // Look for a new version whenever the app comes back on screen (and hourly while it stays open).
    const check = () => void reg.update().catch(() => undefined);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
    setInterval(check, 60 * 60 * 1000);
    // A new version took over: reload so this tab runs it too, but never in the middle of a call or a game.
    const hadController = !!navigator.serviceWorker.controller;
    let pending = false;
    const reloadWhenIdle = async () => {
      const [{ useCall }, { useGames }] = await Promise.all([import('./calls'), import('./gameplay')]);
      const typing = () => {
        const el = document.activeElement;
        return (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) && !!el.value;
      };
      const busy = () => !!useCall.getState().call || !!useCall.getState().group || !!useGames.getState().open || overlayOpen() || typing();
      if (!busy()) return location.reload();
      if (pending) return;
      pending = true;
      const t = setInterval(() => !busy() && (clearInterval(t), location.reload()), 5000);
    };
    navigator.serviceWorker.addEventListener('controllerchange', () => hadController && void reloadWhenIdle());
    return reg;
  } catch {
    return null;
  }
}

const b64urlToBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));

export async function pushState(): Promise<'unsupported' | 'inactive' | 'unconfigured' | 'on' | 'off'> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return 'inactive';
  try {
    const { publicKey } = await client.api<{ publicKey: string | null }>('/push/config');
    if (!publicKey) return 'unconfigured';
  } catch {
    return 'unconfigured';
  }
  return (await reg.pushManager.getSubscription()) ? 'on' : 'off';
}

export async function enablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error('Install or reload CONNECT to enable background notifications.');
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site in your browser settings.');
  const { publicKey } = await client.api<{ publicKey: string | null }>('/push/config');
  if (!publicKey) throw new Error('Push is not configured on this server.');
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(publicKey) as BufferSource });
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await client.api('/push/subscription', { method: 'PUT', body: { endpoint: json.endpoint, keys: json.keys } });
  return 'on' as const;
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
  await client.api('/push/subscription', { method: 'DELETE' }).catch(() => undefined);
  return 'off' as const;
}

/** Waits briefly for the service worker registered at startup. */
async function readyRegistration(ms = 4000) {
  if (!('serviceWorker' in navigator)) return null;
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

/**
 * Called whenever the app opens while signed in: if the user already allowed notifications,
 * make sure this device is subscribed and the server has the subscription (it is per device).
 */
export async function ensurePush() {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (!(await readyRegistration())) return;
    const state = await pushState();
    if (state === 'off') await enablePush();
    else if (state === 'on') {
      const sub = await (await navigator.serviceWorker.getRegistration())!.pushManager.getSubscription();
      const json = sub!.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await client.api('/push/subscription', { method: 'PUT', body: { endpoint: json.endpoint, keys: json.keys } });
    }
  } catch {
    /* best effort; Settings shows the real state */
  }
}

/** Whether to offer the "turn on notifications" banner. */
export async function shouldOfferNotifications() {
  if (!('Notification' in window) || Notification.permission !== 'default') return false;
  if (!(await readyRegistration(2000))) return false;
  return (await pushState()) === 'off';
}

/** Asks for permission (must run from a tap) and subscribes this device. */
export async function turnOnNotifications() {
  if (!('Notification' in window)) throw new Error('This browser does not support notifications.');
  const reg = await readyRegistration();
  if (reg && (await pushState()) !== 'unconfigured') return enablePush();
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site in your browser settings.');
  return 'on' as const;
}

/** Asks the server to push this device in a few seconds (close or lock the app to see it arrive). */
export async function testPush() {
  return client.api<{ inSeconds: number }>('/push/test', { method: 'POST' });
}
