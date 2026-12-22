/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope;

// App shell only: hashed JS/CSS/HTML/icons. API and socket traffic is never cached.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/socket\.io\//] }));

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') void self.skipWaiting();
});
// A new version takes over straight away (the page reloads itself if it then misses a file of the old version).
self.addEventListener('install', () => void self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

type Data = { count?: number; ids?: string[]; page?: boolean; at?: number };
const TAGS = ['connect', 'connect-sos'];
/** Read a moment ago, in case "read" overtakes the message's own push. */
const alreadyRead = new Set<string>();
// One change to the notifications at a time, so counts stay right when several pushes arrive together.
let chain: Promise<unknown> = Promise.resolve();
const inTurn = <T>(job: () => Promise<T>) => {
  const next = chain.then(job, job);
  chain = next.catch(() => undefined);
  return next;
};

/** Messages were read on this or another device: their notification goes, or shows only what is still unread. */
async function clearRead(ids: string[], all = false) {
  for (const id of ids) alreadyRead.add(id);
  for (const id of alreadyRead) {
    if (alreadyRead.size <= 500) break;
    alreadyRead.delete(id);
  }
  for (const tag of TAGS) {
    for (const n of await self.registration.getNotifications({ tag })) {
      const d = (n.data ?? {}) as Data;
      const known = d.ids ?? [];
      const left = known.filter((id) => !ids.includes(id));
      if (all || !left.length) n.close();
      else if (left.length < known.length) {
        await self.registration.showNotification(tag === 'connect-sos' ? 'Emergency message' : 'CONNECT', {
          body: tag === 'connect-sos' ? 'Someone sent you an SOS. Open CONNECT.' : left.length > 1 ? `You have ${left.length} new messages.` : 'You have a new message.',
          tag,
          renotify: false,
          silent: true,
          data: { count: left.length, ids: left },
          icon: '/pwa-192x192.png',
          badge: '/pwa-64x64.png',
          requireInteraction: tag === 'connect-sos',
        } as NotificationOptions);
      }
    }
  }
}
self.addEventListener('message', (e) => {
  const m = e.data as { type?: string; ids?: string[]; all?: boolean } | null;
  if (m?.type === 'read') e.waitUntil(inTurn(() => clearRead(m.ids ?? [], m.all)));
});

// Push messages carry no sender or content: just "something arrived" and the message's random id,
// or "read" with the ids of messages that were read on another device.
self.addEventListener('push', (e) => {
  let type = 'message';
  let id: string | undefined;
  let ids: string[] = [];
  try {
    const p = e.data?.json() as { type?: string; id?: string; ids?: string[] } | undefined;
    type = p?.type ?? 'message';
    id = p?.id;
    ids = p?.ids ?? [];
  } catch {
    /* empty payload */
  }
  if (type === 'read') return e.waitUntil(inTurn(() => clearRead(ids)));
  e.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // The open app shows its own notifications.
      if (type !== 'test' && clients.some((c) => c.visibilityState === 'visible')) return;
      if (type === 'test') {
        await self.registration.showNotification('CONNECT', { body: 'Notifications are working ✓', tag: 'connect-test', icon: '/pwa-192x192.png', badge: '/pwa-64x64.png' });
        return;
      }
      // Count what arrived since the notification was last cleared, and alert (sound + vibration) for every one:
      // renotify makes the phone ring again even though the notification replaces the previous one.
      const tag = type === 'emergency' ? 'connect-sos' : 'connect';
      // The app may still be running in the background and announce the message itself (with the sender's
      // name and its own sound). Give it a moment, and don't ring twice for the same message.
      const pageAnnounced = async () => {
        const n = (await self.registration.getNotifications({ tag }))[0];
        const d = n?.data as { page?: boolean; at?: number } | undefined;
        return !!d?.page && Date.now() - (d.at ?? 0) < 5000;
      };
      if (clients.length) await new Promise((r) => setTimeout(r, 1500));
      await inTurn(async () => {
      if ((id && alreadyRead.has(id)) || (await pageAnnounced())) return;
      const previous = (await self.registration.getNotifications({ tag }))[0]?.data as Data | undefined;
      const all = [...new Set([...(previous?.ids ?? []), ...(id ? [id] : [])])];
      const count = Math.max(all.length, id ? 0 : (previous?.count ?? 0) + 1);
      await self.registration.showNotification(type === 'emergency' ? 'Emergency message' : 'CONNECT', {
        body: type === 'emergency' ? 'Someone sent you an SOS. Open CONNECT.' : count > 1 ? `You have ${count} new messages.` : 'You have a new message.',
        tag,
        renotify: true,
        silent: false,
        vibrate: type === 'emergency' ? [400, 150, 400, 150, 400] : [180, 90, 180],
        data: { count, ids: all },
        timestamp: Date.now(),
        icon: '/pwa-192x192.png',
        badge: '/pwa-64x64.png',
        requireInteraction: type === 'emergency',
      } as NotificationOptions);
      });
    })(),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = clients[0];
      if (existing) return void (await existing.focus());
      await self.clients.openWindow('/');
    })(),
  );
});
