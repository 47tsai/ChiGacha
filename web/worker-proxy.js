// ChiGacha Worker Proxy（Cloudflare Worker 範本，使用者自行部署在自己的帳號）
// 用途：瀏覽器直連官方 getGachaLog 會被 CORS 擋下，改走自己帳號的 Worker 轉發。
// 安全：
//   - 只允許轉發到官方抽卡 API 主機（allowlist），其他一律 403。
//   - 只轉發 GET，不轉發 Cookie / Authorization。
//   - 不記錄、不儲存 authkey 與回傳內容（Worker 內無任何 log / KV / D1 寫入）。
//   - authkey 只會經過「使用者自己的 Worker」到官方，不會經過任何第三方。
// 部署：Cloudflare Dashboard → Workers & Pages → Create → 貼上此檔 → Deploy，
//      把得到的 https://<name>.<subdomain>.workers.dev 貼到網頁版的「轉發 Proxy」欄位。
//      （網頁版會以 ?url=<encoded 官方網址> 呼叫它。）

const ALLOWED_HOSTS = new Set([
  'public-operation-hk4e.mihoyo.com',
  'public-operation-hk4e-sg.hoyoverse.com',
  'public-operation-hkrpg.mihoyo.com',
  'public-operation-hkrpg-sg.hoyoverse.com',
  'public-operation-nap.mihoyo.com',
  'public-operation-nap-sg.hoyoverse.com',
]);

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders() });
    }
    if (request.method !== 'GET') {
      return new Response('Only GET', { status: 405, headers: corsHeaders() });
    }
    const target = new URL(request.url).searchParams.get('url');
    if (!target) {
      return new Response('Missing ?url=', { status: 400, headers: corsHeaders() });
    }
    let targetUrl;
    try {
      targetUrl = new URL(target);
    } catch {
      return new Response('Bad url', { status: 400, headers: corsHeaders() });
    }
    if (targetUrl.protocol !== 'https:' || !ALLOWED_HOSTS.has(targetUrl.hostname)) {
      return new Response('Host not allowed', { status: 403, headers: corsHeaders() });
    }
    if (!targetUrl.pathname.includes('getGachaLog') && !targetUrl.pathname.includes('getLdGachaLog')) {
      return new Response('Only gacha log endpoints', { status: 403, headers: corsHeaders() });
    }
    const upstream = await fetch(targetUrl.toString(), {
      method: 'GET',
      headers: { 'User-Agent': 'ChiGacha/0.1.0', Accept: 'application/json' },
    });
    const headers = corsHeaders();
    headers.set('Content-Type', 'application/json');
    headers.set('Cache-Control', 'no-store');
    return new Response(upstream.body, { status: upstream.status, headers });
  },
};

function corsHeaders() {
  return new Headers({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
}
