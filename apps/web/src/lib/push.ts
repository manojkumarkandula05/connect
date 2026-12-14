import { client } from './engine';

/** Registers the service worker (production builds only: Vite dev has none). */
export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js');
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
