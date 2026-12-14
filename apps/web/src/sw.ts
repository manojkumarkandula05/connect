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
      await self.registration.showNotification(type === 'emergency' ? 'Emergency message' : 'CONNECT', {
        body: type === 'emergency' ? 'Someone sent you an SOS. Open CONNECT.' : 'You have new messages.',
        tag: type === 'emergency' ? 'connect-sos' : 'connect',
        icon: '/pwa-192x192.png',
        badge: '/pwa-64x64.png',
        requireInteraction: type === 'emergency',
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
