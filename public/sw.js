// Service Worker dla powiadomień Push i PWA w Rodzinnym Planerze

const STATIC_CACHE_NAME = 'rp-static-v3.5.2';

// Pliki podstawowe do pamięci podręcznej offline
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS).catch((err) => {
        console.warn('[SW] Błąd precache:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== STATIC_CACHE_NAME) {
            console.log('[SW] Usuwanie starej pamięci podręcznej:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Strategia Network-First dla żądań HTTP (zgodność z PWABuilder)
self.addEventListener('fetch', (event) => {
  // Ignoruj żądania inne niż GET oraz zapytania do zewnętrznych API (np. Supabase)
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.location.origin)) {
    return;
  }

  // Dla nawigacji i dokumentów HTML zawsze wymuś pobranie świeżej wersji z sieci
  const isNavigate = event.request.mode === 'navigate' || event.request.destination === 'document';

  event.respondWith(
    fetch(event.request, isNavigate ? { cache: 'no-cache' } : {})
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
          const responseToCache = networkResponse.clone();
          caches.open(STATIC_CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return networkResponse;
      })
      .catch(async () => {
        const cachedResponse = await caches.match(event.request);
        if (cachedResponse) {
          return cachedResponse;
        }
        // Fallback dla nawigacji
        if (isNavigate) {
          const fallback = await caches.match('/');
          if (fallback) return fallback;
        }
        return new Response('Brak połączenia z siecią.', {
          status: 503,
          statusText: 'Service Unavailable',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })
  );
});

// Obsługa przychodzących powiadomień Web Push z serwera / chmury
// UWAGA (iOS Safari / WebKit): Każdy event 'push' MUSI wywołać self.registration.showNotification(),
// w przeciwnym razie po 3 "cichych" pushach iOS automatycznie unieważnia subskrypcję PWA!
self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let data = {
        title: 'Rodzinny Planer 🔔',
        body: 'Masz nowe powiadomienie od rodziny!',
        icon: '/icon-192.png',
        badge: '/badge-72.png',
        url: '/',
        tag: 'rodzinny-planer-notif',
      };

      if (event.data) {
        try {
          const parsed = event.data.json();
          if (parsed) {
            data = { ...data, ...parsed };
          }
        } catch {
          const text = event.data.text();
          if (text) {
            data.body = text;
          }
        }
      }

      const notificationTag = data.tag || `rp_${Date.now()}`;

      const options = {
        body: data.body,
        icon: data.icon && !data.icon.endsWith('.svg') ? data.icon : '/icon-192.png',
        badge: data.badge || '/badge-72.png',
        tag: notificationTag,
        renotify: true,
        requireInteraction: false,
        vibrate: [200, 100, 200],
        data: {
          url: data.url || '/',
          tag: notificationTag,
          dateOfArrival: Date.now(),
        },
        actions: [
          { action: 'open', title: 'Otwórz planer' },
          { action: 'dismiss', title: 'Zamknij' }
        ]
      };

      await self.registration.showNotification(data.title, options);
    })()
  );
});

// Obsługa kliknięcia w powiadomienie
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') {
    return;
  }

  const rawTargetUrl = event.notification.data?.url || '/';
  const tag = event.notification.data?.tag || event.notification.tag || '';
  let targetUrl = rawTargetUrl;
  if (tag) {
    try {
      const parsed = new URL(rawTargetUrl, self.location.origin);
      parsed.searchParams.set('notif_tag', tag);
      targetUrl = parsed.pathname + parsed.search + parsed.hash;
    } catch {
      targetUrl = rawTargetUrl;
    }
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      // Jeśli aplikacja jest już otwarta w którejś karcie/oknie:
      for (const client of clientList) {
        if (client.url.includes(self.location.origin)) {
          if ('focus' in client) {
            await client.focus();
          }
          // Poinformuj Reacta o konieczności przejścia do odpowiedniego menu
          client.postMessage({ type: 'NAVIGATE', url: rawTargetUrl, tag });

          // Jeśli klient wspiera navigate i nie znajduje się już dokładnie pod targetUrl
          if ('navigate' in client && client.url !== new URL(targetUrl, self.location.origin).href) {
            try {
              await client.navigate(targetUrl);
            } catch {
              // Ignore navigation abort
            }
          }
          return;
        }
      }
      // W przeciwnym razie otwieramy nowe okno aplikacji pod docelowym adresem
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
