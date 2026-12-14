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

// Push messages carry no sender or content: just "something arrived".
self.addEventListener('push', (e) => {
  let type = 'message';
  try {
    type = (e.data?.json() as { type?: string })?.type ?? 'message';
  } catch {
    /* empty payload */
  }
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
      if (await pageAnnounced()) return;
      const previous = (await self.registration.getNotifications({ tag }))[0];
      const count = ((previous?.data as { count?: number } | undefined)?.count ?? 0) + 1;
      await self.registration.showNotification(type === 'emergency' ? 'Emergency message' : 'CONNECT', {
        body: type === 'emergency' ? 'Someone sent you an SOS. Open CONNECT.' : count > 1 ? `You have ${count} new messages.` : 'You have a new message.',
        tag,
        renotify: true,
        silent: false,
        vibrate: type === 'emergency' ? [400, 150, 400, 150, 400] : [180, 90, 180],
        data: { count },
        timestamp: Date.now(),
        icon: '/pwa-192x192.png',
        badge: '/pwa-64x64.png',
        requireInteraction: type === 'emergency',
      } as NotificationOptions);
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
