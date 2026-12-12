const CACHE_NAME = 'myvocab-reader-v1';
const APP_SHELL_URLS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css?v=4',
  './css/reader.css?v=1',
  './js/data.js?v=4',
  './js/storage.js?v=4',
  './js/srs.js?v=4',
  './js/audio.js?v=4',
  './js/sync.js?v=4',
  './js/study.js?v=4',
  './js/reader-db.js?v=1',
  './js/reader-dict.js?v=1',
  './js/reader-epub.js?v=1',
  './js/reader-pdf.js?v=1',
  './js/reader.js?v=1',
  './js/app.js?v=4'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(APP_SHELL_URLS).catch(function () {
        return undefined;
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (k) {
          if (k !== CACHE_NAME) return caches.delete(k);
          return undefined;
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = req.url || '';

  // Không cache API động (GitHub Gist, Gemini, Translate, Dictionary)
  if (
    url.indexOf('api.github.com') !== -1 ||
    url.indexOf('generativelanguage.googleapis.com') !== -1 ||
    url.indexOf('translate.googleapis.com') !== -1 ||
    url.indexOf('api.dictionaryapi.dev') !== -1 ||
    url.indexOf('api.mymemory.translated.net') !== -1 ||
    url.indexOf('api.datamuse.com') !== -1
  ) {
    return;
  }

  // CDN thư viện JSZip / PDF.js -> Cache-first
  if (url.indexOf('cdn.jsdelivr.net') !== -1) {
    event.respondWith(
      caches.match(req).then(function (cached) {
        if (cached) return cached;
        return fetch(req).then(function (res) {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then(function (c) { c.put(req, clone); });
          }
          return res;
        });
      })
    );
    return;
  }

  // App shell cùng origin -> Network-first fallback Cache
  if (url.indexOf(self.location.origin) === 0) {
    event.respondWith(
      fetch(req)
        .then(function (res) {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then(function (c) { c.put(req, clone); });
          }
          return res;
        })
        .catch(function () {
          return caches.match(req);
        })
    );
  }
});
