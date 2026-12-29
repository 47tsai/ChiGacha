// ChiGacha service worker：解決 GitHub Pages max-age=600 讓舊 HTML/JS
// 在第一次進站時被快取餵舊版側欄、要手動重整才變新版的問題。
// 策略：同源 GET 一律 network-first（先抓新版，失敗才用快取），
// 新版 SW 一安裝就 skipWaiting，啟用時清掉所有舊版快取並接管頁面。
const CACHE = 'chigacha-v1.0.7';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const fresh = await fetch(request);
      if (fresh.ok) {
        const cache = await caches.open(CACHE);
        cache.put(request, fresh.clone());
      }
      return fresh;
    } catch {
      const cached = await caches.match(request, { ignoreSearch: request.mode === 'navigate' });
      if (cached) return cached;
      if (request.mode === 'navigate') {
        const index = await caches.match('./index.html');
        if (index) return index;
      }
      throw new Error('offline and not cached');
    }
  })());
});
