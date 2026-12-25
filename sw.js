importScripts('validation.js?v=1');
const CACHE = 'zamen-v23';
const SHELL = [
  './index.html', './styles.css?v=20', './app.js?v=23', './validation.js?v=1', './manifest.webmanifest', './icon.svg',
  './icon-180.png', './icon-192.png', './icon-512.png',
  './fonts/plex-ar-regular.woff2', './fonts/plex-ar-semibold.woff2', './fonts/naskh-ar.woff2'
];
const DATA = ['news', 'sheets-news', 'images', 'licensed-articles', 'rss-classifications'].map(name => './data/' + name + '.json');
const scopedURL = path => new URL(path, self.registration.scope).href;
const shellURLs = new Set(SHELL.map(scopedURL));
const dataURLs = new Set(DATA.map(scopedURL));


// Reject malformed datasets before replacing the last usable offline copy.
async function validData(response, url) {
  if (!response.ok) return false;
  try {
    const data = await response.clone().json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    if (/\/(?:news|sheets-news)\.json$/.test(new URL(url).pathname)) {
      return ZamenValidation.validateFeed(data).ok;
    }
    return true;
  } catch { return false; }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map(path => new Request(scopedURL(path), {cache: 'reload'})));
    // Populate an offline first visit when the origin can supply the datasets.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    await Promise.allSettled(DATA.map(async path => {
      const url = scopedURL(path);
      const response = await fetch(new Request(url, {cache: 'no-cache', signal: controller.signal}));
      if (await validData(response, url)) await cache.put(url, response);
    }));
    clearTimeout(timeout);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    const cache = await caches.open(CACHE);
    for (const name of names.filter(name => name.startsWith('zamen-') && name !== CACHE)) {
      const old = await caches.open(name);
      for (const url of dataURLs) {
        const response = await old.match(url);
        if (response && await validData(response, url) && !(await cache.match(url))) await cache.put(url, response);
      }
      await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function cachedData(cache, request, fallback) {
  const saved = await cache.match(request);
  if (!saved) return fallback;
  const headers = new Headers(saved.headers);
  headers.set('X-Zamen-Offline', '1');
  return new Response(saved.body, {status: saved.status, headers});
}

self.addEventListener('fetch', event => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, {cache: 'no-cache'});
        if (response.ok) return response;
        return (await caches.match(scopedURL('./index.html'))) || response;
      } catch {
        return (await caches.match(scopedURL('./index.html'))) || Response.error();
      }
    })());
  } else if (dataURLs.has(url.href)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request, {cache: 'no-cache'});
        if (await validData(response, url.href)) {
          if (/\/(?:news|sheets-news)\.json$/.test(url.pathname)) {
            const previous = await cache.match(request);
            const prior = previous ? await previous.json().catch(() => null) : null;
            if (!ZamenValidation.accepts(await response.clone().json(), prior)) return cachedData(cache, request, response);
          }
          try { await cache.put(request, response.clone()); } catch {}
          return response;
        }
        return cachedData(cache, request, response);
      } catch {
        return cachedData(cache, request, Response.error());
      }
    })());
  } else if (shellURLs.has(url.href)) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(request)) || fetch(request)));
  }
});
