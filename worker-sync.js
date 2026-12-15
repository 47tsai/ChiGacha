// ChiGacha 同步 Worker（Cloudflare Worker，使用者自行部署在自己的帳號）
// 用途：網站把合併後的抽卡紀錄交給這個 Worker，由它 commit 回 GitHub repo
//       的 data-*.json，讓站上預設資料更新、所有裝置看到同一份。
//       POST /trigger 是網站「立刻同步」按鈕：驗網站金鑰後，用 VPS 金鑰
//       轉呼叫 VPS 觸發服務（gacha-trigger.chi.qzz.io）跑原神／絕區零同步。
// 安全：
//   - GitHub token 只存在 Worker secret（GITHUB_TOKEN），瀏覽器永遠看不到。
//   - 寫入須帶同步金鑰（SYNC_KEY secret，Authorization: Bearer <金鑰>）；
//     VPS 自動同步另用一組 VPS_SYNC_KEY secret，兩組任一正確即可寫入，
//     網站那組金鑰不用跟著換。
//   - 只寫死四個資料檔路徑，其他路徑一律不碰；不記錄、不儲存紀錄內容到別處。
//   - CORS 只放行 ChiGacha 站與本機開發。
// 部署：Cloudflare Dashboard → Workers & Pages → Create → 貼上此檔 → Deploy，
//      再到該 Worker 的 Settings → Variables and Secrets 加兩個 secret：
//      GITHUB_TOKEN（fine-grained，只開 47tsai/ChiGacha 的 Contents 讀寫）、
//      SYNC_KEY（自己想一組長密碼，之後填進 ChiGacha 設定頁）。

const REPO = '47tsai/ChiGacha';
const BRANCH = 'main';
const GAMES = {
  hk4e: { file: 'data-genshin.json', key: 'hk4e', name: '原神' },
  hkrpg: { file: 'data-hsr.json', key: 'hkrpg', name: '崩壞：星穹鐵道' },
  nap: { file: 'data-zzz.json', key: 'nap', name: '絕區零' },
  ww: { file: 'data-ww.json', key: 'ww', name: '鳴潮' },
};
const ALLOWED_ORIGINS = new Set([
  'https://gacha.chi.qzz.io',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
]);
const MAX_RECORDS = 30000;

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const headers = new Headers({
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store',
  });
  if (ALLOWED_ORIGINS.has(origin)) headers.set('Access-Control-Allow-Origin', origin);
  return headers;
}

function json(request, status, obj) {
  const headers = corsHeaders(request);
  headers.set('Content-Type', 'application/json');
  return new Response(JSON.stringify(obj), { status, headers });
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function b64EncodeUtf8(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function b64DecodeUtf8(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function github(env, method, path, body) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ChiGacha-Sync/0.1.0',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* 非 JSON 回應 */ }
  return { status: res.status, data };
}

function listOf(wrapper, key) {
  const arr = wrapper?.[key];
  if (!Array.isArray(arr) || !arr[0] || !Array.isArray(arr[0].list)) return null;
  return arr[0].list;
}

async function syncGame(request, env, gameId, payload) {
  const game = GAMES[gameId];
  const mode = payload?.mode === 'overwrite' ? 'overwrite' : 'merge';
  const incoming = listOf(payload?.data, game.key);
  if (!incoming || incoming.length === 0 || incoming.length > MAX_RECORDS) {
    return json(request, 400, { ok: false, error: '紀錄格式不正確或筆數異常' });
  }
  for (const r of incoming) {
    if (!r || typeof r !== 'object' || !r.id || !r.time) {
      return json(request, 400, { ok: false, error: '紀錄缺少 id 或 time' });
    }
  }

  // 最多兩次：第二次是 commit 撞到 sha 衝突（另一台裝置剛同步完）時重抓重合併
  for (let attempt = 0; attempt < 2; attempt++) {
    const got = await github(env, 'GET',
      `/repos/${REPO}/contents/${game.file}?ref=${BRANCH}`);
    if (got.status !== 200 || !got.data?.content || !got.data?.sha) {
      return json(request, 502, { ok: false, error: `讀取 repo 資料檔失敗（GitHub ${got.status}）` });
    }
    let existing;
    try { existing = JSON.parse(b64DecodeUtf8(got.data.content)); }
    catch { return json(request, 502, { ok: false, error: 'repo 資料檔不是合法 JSON' }); }
    const existingList = listOf(existing, game.key);
    if (!existingList) return json(request, 502, { ok: false, error: 'repo 資料檔結構不正確' });
    const existingUid = String(existing[game.key][0].uid || '');
    const incomingUid = String(payload.data[game.key][0].uid || payload.uid || '');
    if (existingUid && incomingUid && existingUid !== incomingUid) {
      return json(request, 400, { ok: false, error: 'UID 與 repo 資料不一致，拒絕同步' });
    }

    let mergedList;
    let added = 0;
    if (mode === 'overwrite') {
      mergedList = incoming;
      added = incoming.length - existingList.length;
    } else {
      const byId = new Map(existingList.map((r) => [String(r.id), r]));
      for (const r of incoming) {
        if (!byId.has(String(r.id))) { byId.set(String(r.id), r); added += 1; }
      }
      if (added === 0) {
        return json(request, 200, { ok: true, game: gameId, added: 0, total: existingList.length, committed: false });
      }
      mergedList = [...byId.values()].sort((a, b) =>
        String(b.time).localeCompare(String(a.time)) || String(b.id).localeCompare(String(a.id)));
    }

    const wrapper = payload.data;
    wrapper[game.key][0].list = mergedList;
    if (wrapper.info && typeof wrapper.info === 'object') {
      wrapper.info.export_timestamp = Math.floor(Date.now() / 1000);
    }
    const put = await github(env, 'PUT', `/repos/${REPO}/contents/${game.file}`, {
      message: `sync: ${game.name} ${mergedList.length} records (${added >= 0 ? '+' : ''}${added})`,
      content: b64EncodeUtf8(JSON.stringify(wrapper)),
      sha: got.data.sha,
      branch: BRANCH,
    });
    if (put.status === 200 || put.status === 201) {
      return json(request, 200, {
        ok: true, game: gameId, added, total: mergedList.length, committed: true,
        commit: put.data?.commit?.sha || null,
      });
    }
    if (put.status === 409 && attempt === 0) continue; // sha 衝突，重抓再合併一次
    return json(request, 502, { ok: false, error: `commit 失敗（GitHub ${put.status}）` });
  }
  return json(request, 502, { ok: false, error: '同步衝突，重試後仍失敗' });
}

// 卡池表／metadata 自動更新（VPS 每日排程）：只允許這四個檔案，
// 且筆數不得比現有少（merge-only 的伺服器端保險），只接受 VPS 金鑰。
const DATA_FILES = {
  banners: 'banners.json',
  'metadata-hk4e': 'metadata-hk4e.json',
  'metadata-hkrpg': 'metadata-hkrpg.json',
  'metadata-nap': 'metadata-nap.json',
};

function dataCounts(name, data) {
  if (name === 'banners') {
    if (!data || typeof data !== 'object') return null;
    const counts = {};
    for (const game of ['hk4e', 'hkrpg', 'nap', 'ww']) {
      if (!Array.isArray(data[game])) return null;
      for (const e of data[game]) {
        if (!e || typeof e.type !== 'number' || !e.start || !e.end
          || !Array.isArray(e.up)) return null;
      }
      counts[game] = data[game].length;
    }
    return counts;
  }
  if (!data || typeof data !== 'object' || !data.items
    || typeof data.items !== 'object' || Array.isArray(data.items)) return null;
  for (const entry of Object.values(data.items)) {
    if (!entry || typeof entry !== 'object') return null;
  }
  return { items: Object.keys(data.items).length };
}

async function updateDataFile(request, env, name, payload) {
  const file = DATA_FILES[name];
  const incoming = payload?.data;
  const counts = dataCounts(name, incoming);
  if (!counts) return json(request, 400, { ok: false, error: '資料格式不正確' });
  const got = await github(env, 'GET', `/repos/${REPO}/contents/${file}?ref=${BRANCH}`);
  if (got.status !== 200 || !got.data?.content || !got.data?.sha) {
    return json(request, 502, { ok: false, error: `讀取 repo 資料檔失敗（GitHub ${got.status}）` });
  }
  let existing;
  try { existing = JSON.parse(b64DecodeUtf8(got.data.content)); }
  catch { return json(request, 502, { ok: false, error: 'repo 資料檔不是合法 JSON' }); }
  const existingCounts = dataCounts(name, existing);
  if (!existingCounts) return json(request, 502, { ok: false, error: 'repo 資料檔結構不正確' });
  for (const [k, v] of Object.entries(counts)) {
    if (v < existingCounts[k]) {
      return json(request, 400, { ok: false, error: `筆數不得減少（${k} ${existingCounts[k]} → ${v}）` });
    }
  }
  const content = JSON.stringify(incoming, null, 2) + '\n';
  if (content === b64DecodeUtf8(got.data.content)) {
    return json(request, 200, { ok: true, file, committed: false, counts });
  }
  const summary = String(payload?.summary || 'auto update').slice(0, 120);
  const put = await github(env, 'PUT', `/repos/${REPO}/contents/${file}`, {
    message: `data: ${file} ${summary}`,
    content: b64EncodeUtf8(content),
    sha: got.data.sha,
    branch: BRANCH,
  });
  if (put.status !== 200 && put.status !== 201) {
    return json(request, 502, { ok: false, error: `commit 失敗（GitHub ${put.status}）` });
  }
  return json(request, 200, {
    ok: true, file, committed: true, counts,
    commit: put.data?.commit?.sha || null,
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders(request) });
    }
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/') {
      return json(request, 200, { ok: true, service: 'chigacha-sync', configured: Boolean(env.SYNC_KEY && env.GITHUB_TOKEN) });
    }
    const m = url.pathname.match(/^\/sync\/(hk4e|hkrpg|nap|ww)$/);
    const dataMatch = url.pathname.match(/^\/data\/(banners|metadata-hk4e|metadata-hkrpg|metadata-nap)$/);
    const isTrigger = url.pathname === '/trigger';
    if (request.method !== 'POST' || (!m && !isTrigger && !dataMatch)) {
      return json(request, 404, { ok: false, error: 'Not found' });
    }
    if (!env.SYNC_KEY || !env.GITHUB_TOKEN) {
      return json(request, 503, { ok: false, error: '同步尚未設定完成（Worker 缺少 secret）' });
    }
    const auth = request.headers.get('Authorization') || '';
    const key = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const keyOk = key && (timingSafeEqual(key, env.SYNC_KEY)
      || (env.VPS_SYNC_KEY && timingSafeEqual(key, env.VPS_SYNC_KEY)));
    if (!keyOk) {
      return json(request, 401, { ok: false, error: '同步金鑰不正確' });
    }
    if (dataMatch) {
      // 資料檔寫入只接受 VPS 金鑰，網站金鑰不行
      if (!env.VPS_SYNC_KEY || !timingSafeEqual(key, env.VPS_SYNC_KEY)) {
        return json(request, 403, { ok: false, error: '資料檔更新只接受 VPS 金鑰' });
      }
      let payload;
      try { payload = await request.json(); }
      catch { return json(request, 400, { ok: false, error: '請求不是合法 JSON' }); }
      return updateDataFile(request, env, dataMatch[1], payload);
    }
    if (isTrigger) {
      // 網站「立刻同步」：驗完網站金鑰後，用 VPS 金鑰轉呼叫 VPS 觸發服務，
      // 等同步跑完把結果原樣回網站。VPS 金鑰不進瀏覽器。
      if (!env.VPS_SYNC_KEY) {
        return json(request, 503, { ok: false, error: '立刻同步尚未設定完成（Worker 缺少 VPS 金鑰）' });
      }
      let game = 'all';
      try {
        const payload = await request.json();
        if (['hk4e', 'nap', 'all'].includes(payload?.game)) game = payload.game;
      } catch { /* 沒帶 body 就兩款都跑 */ }
      let upstream;
      try {
        upstream = await fetch('https://gacha-trigger.chi.qzz.io/trigger', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.VPS_SYNC_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ game }),
        });
      } catch {
        return json(request, 502, { ok: false, error: '連不上 VPS 同步服務' });
      }
      let data = null;
      try { data = await upstream.json(); } catch { /* 非 JSON 回應 */ }
      return json(request, upstream.status,
        data || { ok: false, error: `VPS 同步服務回應異常（${upstream.status}）` });
    }
    let payload;
    try { payload = await request.json(); }
    catch { return json(request, 400, { ok: false, error: '請求不是合法 JSON' }); }
    return syncGame(request, env, m[1], payload);
  },
};
