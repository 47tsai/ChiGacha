// core.mjs 單元測試（node --test）。只用假資料，不含真實 authkey / UID。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGachaUrl, buildApiUrl, fetchAllPools, fetchPool, mergeRecords, parseImportFile,
  exportUigfV4, exportCsv, summarize, apiRecordToUigf, findIncomplete, GAMES,
} from './core.mjs';

const FAKE_KEY = 'TESTKEY0123456789';
const GS_LINK = `https://gs.hoyoverse.com/nap/event/e20230424gacha-v3/index.html?authkey_ver=1&sign_type=2&auth_appid=webview_gacha&gacha_id=abc&timestamp=1796164768&init_log_gacha_type=2001&init_log_gacha_base_type=2&lang=zh-tw&region=prod_gf_jp&game_biz=nap_global&authkey=${FAKE_KEY}#/info`;

test('parseGachaUrl：解析 gs 連結，判別遊戲／伺服器／端點', () => {
  const p = parseGachaUrl(GS_LINK);
  assert.equal(p.game, 'nap');
  assert.equal(p.gameName, '絕區零');
  assert.equal(p.server, 'oversea');
  assert.equal(p.region, 'prod_gf_jp');
  assert.equal(p.lang, 'zh-tw');
  assert.equal(p.authkey, FAKE_KEY);
  assert.equal(p.endpoint, 'https://public-operation-nap-sg.hoyoverse.com/common/gacha_record/api/getGachaLog');
  // 頁面連結本身沒有 real_gacha_type；初始池看 init_log_gacha_base_type=2（獨家）
  // 與 init_log_gacha_type=2001（UIGF 型別）
  assert.equal(p.gachaType, null);
  assert.equal(p.initGachaType, 2);
  assert.equal(p.initLogGachaType, 2001);
});

test('parseGachaUrl：缺 authkey / 缺必填參數要明確報錯', () => {
  assert.throws(() => parseGachaUrl('https://example.com/?a=1'), /連結格式不正確/);
  assert.throws(() => parseGachaUrl('https://gs.hoyoverse.com/x?authkey=1&sign_type=2'), /缺少必填參數/);
  assert.throws(() => parseGachaUrl(GS_LINK.replace('nap_global', 'unknown_global')), /不支援的 game_biz/);
});

test('buildApiUrl：ZZZ 同時帶 gacha_type 與 real_gacha_type，size=20', () => {
  const p = parseGachaUrl(GS_LINK);
  const url = buildApiUrl(p, 2, '1796176800011391279');
  const q = new URL(url).searchParams;
  assert.equal(q.get('gacha_type'), '2');
  assert.equal(q.get('real_gacha_type'), '2');
  assert.equal(q.get('size'), '20');
  assert.equal(q.get('end_id'), '1796176800011391279');
  assert.equal(q.get('authkey'), FAKE_KEY);
});

test('fetchAllPools：mock fetch 分頁翻完、end_id 接力、四池都抓', async () => {
  // 假 API：每池 45 筆（20+20+5），第三頁回空；用 end_id 驗證接力正確
  const calls = [];
  const mockFetch = async (url) => {
    calls.push(url);
    const q = new URL(url).searchParams;
    const pool = Number(q.get('gacha_type'));
    const endId = q.get('end_id');
    const total = 45;
    const start = endId === '0' ? 0 : Number(endId.split('_').pop()) + 1;
    const page = [];
    for (let i = 0; i < 20 && start + i < total; i++) {
      const idx = start + i;
      page.push({
        uid: '1000000001', gacha_id: '0', gacha_type: String(pool),
        item_id: '12001', count: '1',
        time: `2026-11-${String(1 + (idx % 28)).padStart(2, '0')} 10:00:00`,
        name: '測試', lang: 'zh-tw', item_type: '音擎',
        rank_type: idx === 44 ? '4' : '2', id: `900000000000000000${pool}_${idx}`,
      });
    }
    return { retcode: 0, message: 'OK', data: { page: '0', size: '20', list: page, region: 'prod_gf_jp' } };
  };
  const p = parseGachaUrl(GS_LINK);
  const rows = await fetchAllPools(mockFetch, p);
  assert.equal(rows.length, 45 * 4);
  // 獨家池應為 UIGF 2001，且最後一筆為 S（rank 5）
  const exclusive = rows.filter((r) => r.gacha_type === '2001');
  assert.equal(exclusive.length, 45);
  assert.equal(exclusive.filter((r) => r.rank_type === '5').length, 1);
  // end_id 有被帶上（不是每次都 0）
  assert.ok(calls.some((u) => new URL(u).searchParams.get('end_id') !== '0'));
});

test('fetchAllPools：retcode 非 0 直接報錯、不重試', async () => {
  const p = parseGachaUrl(GS_LINK);
  await assert.rejects(
    () => fetchAllPools(async () => ({ retcode: -101, message: 'authkey error', data: null }), p),
    /retcode -101/,
  );
});

test('fetchAllPools：增量模式 stopAtEndId，只收更新的', async () => {
  const p = parseGachaUrl(GS_LINK);
  const mk = (id) => ({
    uid: '1000000001', gacha_id: '0', gacha_type: '2', item_id: '12001', count: '1',
    time: '2026-12-02 10:00:00', name: '測試', lang: 'zh-tw', item_type: '音擎', rank_type: '2', id,
  });
  const mockFetch = async () => ({
    retcode: 0, message: 'OK',
    data: { list: [mk('300'), mk('200'), mk('100')], region: 'prod_gf_jp' },
  });
  const rows = await fetchAllPools(mockFetch, p, {
    pools: [GAMES.nap.pools[1]],
    stopAtEndIds: { 2: '200' },
  });
  assert.deepEqual(rows.map((r) => r.id), ['300']);
});

test('mergeRecords：舊紀錄不被蓋掉、按 id 去重、UID 不一致拒絕', () => {
  const old = [
    { id: '1', uid: '1000000001', time: '2026-06-01 04:10:03', gacha_type: '2003', rank_type: '3', name: '舊常駐', item_id: '1', count: '1', gacha_id: '0', lang: 'zh-tw', item_type: '音擎' },
  ];
  const incoming = [
    { id: '1', uid: '1000000001', time: '2026-06-01 04:10:03', gacha_type: '2003', rank_type: '3', name: '被竄改的名字', item_id: '1', count: '1', gacha_id: '0', lang: 'zh-tw', item_type: '音擎' },
    { id: '2', uid: '1000000001', time: '2026-12-02 10:00:00', gacha_type: '2001', rank_type: '5', name: '新S', item_id: '2', count: '1', gacha_id: '0', lang: 'zh-tw', item_type: '代理人' },
  ];
  const { merged, added, skipped } = mergeRecords(old, incoming, '1000000001');
  assert.equal(merged.length, 2);
  assert.equal(added, 1);
  assert.equal(skipped, 1);
  assert.equal(merged.find((r) => r.id === '1').name, '舊常駐'); // 舊的保留
  assert.throws(
    () => mergeRecords(old, [{ ...incoming[1], uid: '9999999999' }], '1000000001'),
    /UID 不一致/,
  );
});

test('parseImportFile：UIGF v4 / v2、SRGF、CSV 都能匯入；SRGF 拒絕 ZZZ', () => {
  const uigf4 = JSON.stringify({
    info: { uid: '1000000001', lang: 'zh-tw', uigf_version: 'v4.0' },
    list: [{ uid: '1000000001', gacha_id: '0', gacha_type: '2001', item_id: '1601', count: '1', time: '2026-12-02 10:00:00', name: '測試S', lang: 'zh-tw', item_type: '代理人', rank_type: '5', id: '10' }],
  });
  const r1 = parseImportFile(uigf4, 'a.json', 'nap');
  assert.equal(r1.format, 'UIGF v4.0');
  assert.equal(r1.records.length, 1);

  const uigf2 = JSON.stringify({
    info: { uid: '1000000001', lang: 'zh-tw', uigf_version: 'v2.3' },
    list: [{ uid: '1000000001', gacha_id: '0', gacha_type: '301', item_id: '1', count: '1', time: '2024-01-01 00:00:00', name: 'x', lang: 'zh-tw', item_type: '角色', rank_type: '5', id: '11' }],
  });
  assert.equal(parseImportFile(uigf2, 'b.json', 'hk4e').records.length, 1);

  const csv = 'uid,gacha_id,gacha_type,item_id,count,time,name,lang,item_type,rank_type,id\n1000000001,0,2,12001,1,2026-06-01 04:10:03,測試,zh-tw,音擎,3,12';
  const r3 = parseImportFile(csv, 'c.csv', 'nap');
  assert.equal(r3.format.startsWith('CSV'), true);
  assert.equal(r3.records[0].gacha_type, '2001'); // CSV 官方型別 2 → UIGF 2001

  const srgf = JSON.stringify({ info: { uid: '1000000001', srgf_version: 'v1.0' }, list: [] });
  assert.throws(() => parseImportFile(srgf, 'd.json', 'nap'), /SRGF 是崩壞：星穹鐵道專用/);
  assert.equal(parseImportFile(srgf, 'd.json', 'hkrpg').format, 'SRGF v1.0');
});

test('exportUigfV4 匯出後可再匯入，總數不變', () => {
  const rows = [
    { uid: '1000000001', gacha_id: '0', gacha_type: '2001', item_id: '1601', count: '1', time: '2026-12-02 10:00:00', name: 'S', lang: 'zh-tw', item_type: '代理人', rank_type: '5', id: '20' },
    { uid: '1000000001', gacha_id: '0', gacha_type: '2003', item_id: '12001', count: '1', time: '2026-06-01 04:10:03', name: '舊', lang: 'zh-tw', item_type: '音擎', rank_type: '3', id: '21' },
  ];
  const out = exportUigfV4(rows, '1000000001');
  assert.equal(out.info.uigf_version, 'v4.0');
  assert.equal(out.list[0].id, '20'); // 時間倒序
  const back = parseImportFile(JSON.stringify(out), 'out.json', 'nap');
  assert.equal(back.records.length, 2);
  const sum = summarize(back.records);
  assert.equal(sum.total, 2);
  assert.equal(sum.byPool['2001'].s, 1);
  assert.equal(sum.byPool['2001'].pity, 0);
  assert.equal(sum.earliest, '2026-06-01 04:10:03');
});

test('exportCsv 欄位與 HoYo.Gacha 一致', () => {
  const csv = exportCsv([
    { uid: '1000000001', gacha_id: '0', gacha_type: '2001', item_id: '1601', count: '1', time: '2026-12-02 10:00:00', name: 'S', lang: 'zh-tw', item_type: '代理人', rank_type: '5', id: '20' },
  ]);
  assert.ok(csv.startsWith('uid,gacha_id,gacha_type,item_id,count,time,name,lang,item_type,rank_type,id'));
});

test('apiRecordToUigf：rank +1、池對照', () => {
  const rec = { uid: '1000000001', gacha_id: '0', item_id: '1601', count: '1', time: '2026-12-02 10:00:00', name: 'S', lang: 'zh-tw', item_type: '代理人', rank_type: '4', id: '99' };
  const out = apiRecordToUigf(rec, GAMES.nap.pools[1]);
  assert.equal(out.gacha_type, '2001');
  assert.equal(out.rank_type, '5');
});

test('requestWithRetry：-110 可重試（兩次忙碌後成功），-101 只打一次就報錯', async () => {
  const p = parseGachaUrl(GS_LINK);
  let calls110 = 0;
  const flaky = async () => {
    calls110 += 1;
    if (calls110 <= 2) return { retcode: -110, message: 'visit too frequently', data: null };
    return { retcode: 0, message: 'OK', data: { list: [], region: 'prod_gf_jp' } };
  };
  const rows = await fetchPool(flaky, p, GAMES.nap.pools[1]);
  assert.equal(calls110, 3); // 兩次 -110 重試後成功
  assert.equal(rows.length, 0);

  let calls101 = 0;
  await assert.rejects(
    () => fetchPool(async () => {
      calls101 += 1;
      return { retcode: -101, message: 'authkey error', data: null };
    }, p, GAMES.nap.pools[1]),
    /retcode -101/,
  );
  assert.equal(calls101, 1); // -101 不重試
});

test('fetchPool：睡眠時機與上游一致（第 6 頁前睡，不是第 5 頁前）', async () => {
  const p = parseGachaUrl(GS_LINK);
  const phases = [];
  const mockFetch = async (url) => {
    const q = new URL(url).searchParams;
    const endId = q.get('end_id');
    const start = endId === '0' ? 0 : Number(endId) + 1;
    const total = 105; // 20*5+5 → 共 6 頁
    const list = [];
    for (let i = 0; i < 20 && start + i < total; i++) {
      const idx = start + i;
      list.push({
        uid: '1000000001', gacha_id: '0', gacha_type: '2', item_id: '12001', count: '1',
        time: '2026-11-01 10:00:00', name: '測試', lang: 'zh-tw', item_type: '音擎',
        rank_type: '2', id: String(idx), // id 即序號，end_id 接力用
      });
    }
    return { retcode: 0, message: 'OK', data: { list, region: 'prod_gf_jp' } };
  };
  const rows = await fetchPool(mockFetch, p, GAMES.nap.pools[1], {
    onProgress: ({ phase, page }) => phases.push(`${phase}@${page}`),
  });
  assert.equal(rows.length, 105);
  const sleepPages = phases.filter((x) => x.startsWith('sleeping@')).map((x) => Number(x.split('@')[1]));
  assert.deepEqual(sleepPages, [6]); // 只在第 6 頁前睡一次
});

test('metadata 補值：API 空欄位用 item_id 查表補回；補不到的進 findIncomplete', () => {
  const pool = GAMES.nap.pools[1];
  const meta = { 1601: { name: '挽晝', rank: 4, type: '代理人' } };
  const empty = {
    uid: '1000000001', gacha_id: '0', item_id: '1601', count: '1',
    time: '2026-12-02 10:00:00', name: '', lang: 'zh-tw', item_type: '', rank_type: '', id: '50',
  };
  const filled = apiRecordToUigf(empty, pool, meta);
  assert.equal(filled.name, '挽晝');
  assert.equal(filled.rank_type, '5'); // API rank 4 → UIGF 5
  assert.equal(filled.item_type, '代理人');
  // 有值的欄位不被 metadata 蓋掉
  const full = apiRecordToUigf({ ...empty, name: '原本', rank_type: '3', item_type: '音擎', item_id: '1601' }, pool, meta);
  assert.equal(full.name, '原本');
  assert.equal(full.rank_type, '4');
  // 補不到的留在缺欄位清單
  const unknown = apiRecordToUigf({ ...empty, item_id: '999999' }, pool, meta);
  assert.deepEqual(findIncomplete([filled, unknown]).map((r) => r.id), ['50']);
  assert.deepEqual(findIncomplete([filled]), []);
});

test('buildApiUrl：ZZZ 參數差異備註——上游只送 real_gacha_type，本版雙送（12/04 實測 retcode 0）', () => {
  // 此測試鎖定目前已驗證的行為；若齊提供新連結實測上游單參數版也通，再改為單參數。
  const p = parseGachaUrl(GS_LINK);
  const url = buildApiUrl(p, 2, '0');
  const q = new URL(url).searchParams;
  assert.equal(q.get('gacha_type'), '2');
  assert.equal(q.get('real_gacha_type'), '2');
  assert.equal(q.get('init_log_gacha_base_type'), null); // 本版不送 init 參數
});
