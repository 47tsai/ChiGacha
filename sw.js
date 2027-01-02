// ChiGacha service worker：解決 GitHub Pages max-age=600 讓舊 HTML/JS
// 在第一次進站時被快取餵舊版、要手動重整才變新版的問題。
// 策略（v1.0.8 修正）：
// - 帶 ?v= 版本號的資產（JS/CSS）：cache-first，版本變了 URL 就變，不會拿到舊的。
// - 其他同源 GET（HTML、JSON）：network-first 且 fetch 用 cache:'no-cache'
//   向伺服器重新驗證——舊版直接 fetch(request) 會吃 HTTP 快取的 max-age=600，
//   部署後 10 分鐘內拿到的還是舊頁面，這正是要重整兩次的根因。
// - 大型資料檔（紀錄／卡池表／名稱表）不寫入 SW 快取：每次都 network-first
//   本來就用不到快取副本，只白寫幾百 KB 磁碟；離線時紀錄頁會顯示載入失敗，
//   首頁與側欄（summary/games 有快取）仍打得開。
const CACHE = 'chigacha-v1.1.10';
// 外部角色圖示 runtime 快取（v1.1.5）：圖示 URL 內容不變（hash/ID 路徑），
// cache-first 跨版本保留，重訪紀錄頁不用再向外部主機抓 20–40 張頭像。
// 只快取 metadata 實際用到的主機、且只快取 image 請求；opaque 回應也存
// （no-cors 圖片本來就 opaque），載入失敗的圖 onerror 退回首字磚不受影響。
const ICON_CACHE = 'chigacha-icons-v1';
const ICON_HOSTS = new Set([
  'act-webstatic.hoyoverse.com', 'fastcdn.hoyoverse.com',
  'static.nanoka.cc', 'enka.network', 'raw.githubusercontent.com',
]);
const SKIP_CACHE = /\/(data-[^/]+|genshin-data|banners|metadata-[^/]+|paimon-items)\.json$/;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE && k !== ICON_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (request.destination === 'image' && ICON_HOSTS.has(url.hostname)) {
      event.respondWith((async () => {
        const cache = await caches.open(ICON_CACHE);
        const hit = await cache.match(request);
        if (hit) return hit;
        const fresh = await fetch(request);
        if (fresh.ok || fresh.type === 'opaque') cache.put(request, fresh.clone());
        return fresh;
      })());
    }
    return;
  }
  const versioned = url.searchParams.has('v');
  event.respondWith((async () => {
    if (versioned) {
      const hit = await caches.match(request);
      if (hit) return hit;
    }
    try {
      const fresh = await fetch(request, versioned ? undefined : { cache: 'no-cache' });
      if (fresh.ok && !SKIP_CACHE.test(url.pathname)) {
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
