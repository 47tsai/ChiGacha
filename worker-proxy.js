// ChiGacha Worker Proxy（Cloudflare Worker 範本，使用者自行部署在自己的帳號）
// 用途：瀏覽器直連官方抽卡 API 會被 CORS 擋下，改走自己帳號的 Worker 轉發。
// 安全：
//   - 只允許轉發到官方抽卡 API 主機（allowlist），其他一律 403。
//   - HoYo 只轉發 GET（getGachaLog／getLdGachaLog／getBeyondGachaLog），不轉發 Cookie / Authorization。
//   - 鳴潮只轉發 POST 到 /gacha/record/query（Kuro 喚取紀錄 API），body 原樣轉發（只有 cardPoolId／
//     cardPoolType／languageCode／playerId／recordId／serverId，沒有 Cookie / Authorization）。
//   - 不記錄、不儲存 authkey／record_id 與回傳內容（Worker 內無任何 log / KV / D1 寫入）。
//   - authkey／record_id 只會經過「使用者自己的 Worker」到官方，不會經過任何第三方。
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
  // 鳴潮 Kuro API：國際服 .net、國服 .com
  'gmserver-api.aki-game2.net',
  'gmserver-api.aki-game2.com',
]);

// 鳴潮 Kuro 主機：只允許 POST /gacha/record/query
const WW_HOSTS = new Set(['gmserver-api.aki-game2.net', 'gmserver-api.aki-game2.com']);

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders() });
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
    // 鳴潮：只允許 POST 到 /gacha/record/query
    if (WW_HOSTS.has(targetUrl.hostname)) {
      if (request.method !== 'POST' || targetUrl.pathname !== '/gacha/record/query') {
        return new Response('Only POST /gacha/record/query', { status: 403, headers: corsHeaders() });
      }
      const upstream = await fetch(targetUrl.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'ChiGacha/0.1.0', Accept: 'application/json' },
        body: request.body,
      });
      const headers = corsHeaders();
      headers.set('Content-Type', 'application/json');
      headers.set('Cache-Control', 'no-store');
      return new Response(upstream.body, { status: upstream.status, headers });
    }
    // HoYo：只允許 GET 到抽卡紀錄端點（含千星奇遇 getBeyondGachaLog、崩鐵聯動池 getLdGachaLog）
    if (request.method !== 'GET') {
      return new Response('Only GET', { status: 405, headers: corsHeaders() });
    }
    if (!targetUrl.pathname.includes('getGachaLog') && !targetUrl.pathname.includes('getLdGachaLog') && !targetUrl.pathname.includes('getBeyondGachaLog')) {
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
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
}
