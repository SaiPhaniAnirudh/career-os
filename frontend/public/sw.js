// ─── Career OS: Progressive Web App Service Worker ───
const CACHE_NAME = 'career-os-v3';

const STATIC_PRECACHE = [
  '/',
  '/index.html',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable.png',
  '/icons/apple-touch-icon.png',
];

// Install: Cache core application shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(STATIC_PRECACHE).catch((err) => {
          console.warn('PWA Pre-cache partial warning:', err);
        })
      )
      .then(() => self.skipWaiting())
  );
});

// Activate: Cleanup stale caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => (key !== CACHE_NAME ? caches.delete(key) : Promise.resolve()))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Fetch: Network-first for navigations, Stale-while-revalidate for static assets
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Ignore non-HTTP(S) or extension requests
  if (!url.protocol.startsWith('http')) return;

  // Never intercept service worker updates, API routes, Supabase, Groq, or external backend calls
  if (
    url.pathname === '/sw.js' ||
    url.pathname.startsWith('/api') ||
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('onrender.com') ||
    url.hostname.includes('groq.com')
  ) {
    return;
  }

  // Only cache same-origin assets and Google Fonts
  const isSameOrigin = url.origin === self.location.origin;
  const isFontOrigin =
    url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!isSameOrigin && !isFontOrigin) {
    return;
  }

  // Navigation requests (HTML pages): network-first with clean offline fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const resClone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
          }
          return networkRes;
        })
        .catch(async () => {
          const cachedShell = await caches.match('/index.html');
          if (cachedShell) return cachedShell;
          const cachedReq = await caches.match(req);
          return cachedReq || Response.error();
        })
    );
    return;
  }

  // Static Assets (CSS, JS, Fonts, Images): stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cachedRes) => {
      const fetchPromise = fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const resClone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
          }
          return networkRes;
        })
        .catch(() => cachedRes || Response.error());

      return cachedRes || fetchPromise;
    })
  );
});
