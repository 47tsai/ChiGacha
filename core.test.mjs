// core.mjs 單元測試（node --test）。只用假資料，不含真實 authkey / UID。
// 真實檔案測試讀 data-*.json（已補好的四份紀錄）與 banners.json。
// 這四份紀錄會隨同步／貼連結持續增加，所以總數、S 數、現墊不寫死當下數字：
// 改驗「由資料檔本身推導的交叉一致性」＋已驗證的歷史下限，關鍵墊數（過去的
// 特定出金）不隨新增紀錄改變，仍逐筆寫死驗證。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  parseGachaUrl, buildApiUrl, fetchAllPools, fetchPool, mergeRecords, parseImportFile,
  exportUigfV4, exportCsv, exportHoyoBuddy, exportSyncData, pushSync, exportHoyoBuddyText, hoyoBuddyFilename, summarize, apiRecordToUigf, applyImportMetadata, findIncomplete, GAMES,
  exportWuWaTracker, exportWuWaTrackerText, wuwaTrackerFilename, wwArchiveTimeToUtcIso, wwExportResourceId, wwExportName,
  exportPaimonMoe, exportPaimonMoeText, paimonMoeFilename, paimonComputeCounter, paimonBannerPeriods, paimonSiteTimeToServerTime,
  exportWuWaTrackerProfile, exportWuWaTrackerProfileText, wuwaTrackerProfileFilename,
  exportRngMoe, exportRngMoeText, rngMoeFilename, rngMoeBannerId, triggerDownload,
  exportStarRailStation, exportStarRailStationText, starRailStationFilename,
  parseWwConveneUrl, wwApiRecordToUigf, fetchWwPool, fetchWwPools, assignWwRecordIds,
  isSRecord, sPulls, poolLabel, pityInfo, barPct, BAR_FULL_PULLS, totalCostBarPct,
  TOTAL_COST_BAR_FULL_PULLS, mergeTotalCostRows, toTaipeiTime, buildBannerIndex,
  classifyLimitedPull, limitedStats, luckTitle, orderedPools, poolStats, summarizeGame, multiGoldStats, sortRecordsDesc,
  guaranteeState, recentSList, dashboardSummary, pityDistribution, monthlyPulls, extremeS, PULL_CURRENCY, importDiff,
} from './core.mjs';
import { compressToUTF16, decompressFromUTF16 } from './lz-string.mjs';
import { effectiveTheme, THEME_SYSTEM_EFFECTIVE_KEY } from './theme.mjs';

const readWeb = (name) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');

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

test('fetchAllPools：mock fetch 分頁翻完、end_id 接力、六池都抓', async () => {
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
  assert.equal(rows.length, 45 * 6); // 絕區六池：1／2／3／5／102／103
  // 獨家池應為 UIGF 2001，且最後一筆為 S（站內 rank 存官方 API rank，S=4，不 +1）
  const exclusive = rows.filter((r) => r.gacha_type === '2001');
  assert.equal(exclusive.length, 45);
  assert.equal(exclusive.filter((r) => r.rank_type === '4').length, 1);
  // 官方回傳伺服器牆上時間（亞服 UTC+8），站內存 UTC：10:00 → 02:00
  assert.ok(rows.every((r) => r.time.endsWith(' 02:00:00')));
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

test('parseImportFile：UIGF v4 多遊戲格式（HoyoBuddy 匯出：hk4e 陣列、帳號層 uid、每筆無 name）', () => {
  // 仿 HoyoBuddy v1.19 原神匯出：info 只有 version（無 uigf_version），每筆無 uid/name/item_type
  const hoyoBuddy = JSON.stringify({
    info: { export_timestamp: 1796403490, export_app: 'Hoyo Buddy', export_app_version: 'v1.19.0', version: 'v4.0' },
    hk4e: [{
      uid: '888888881', timezone: 0,
      list: [
        { id: '1791950760000066915', uigf_gacha_type: '200', gacha_type: '200', item_id: '12305', time: '2026-10-14 04:12:25', rank_type: '3' },
        { id: '1791950760000066916', uigf_gacha_type: '301', gacha_type: '400', item_id: '10000003', time: '2026-09-23 15:37:11', rank_type: '5' },
      ],
    }],
  });
  const r = parseImportFile(hoyoBuddy, 'genshin.json', 'hk4e');
  assert.equal(r.format, 'UIGF v4.0');
  assert.equal(r.game, 'hk4e');
  assert.equal(r.uid, '888888881');
  assert.equal(r.records.length, 2);
  // uid 由帳號層補進每筆；count / gacha_id 缺了補預設值
  assert.equal(r.records[0].uid, '888888881');
  assert.equal(r.records[0].count, '1');
  assert.equal(r.records[0].gacha_id, '0');
  // uigf_gacha_type 400（角色活動池-2）→ 池以 301 計
  assert.equal(r.records[1].gacha_type, '301');
  // 兩筆都缺 name，列入 incomplete
  assert.equal(r.incomplete.length, 2);
});

test('parseImportFile：UIGF v4 單一帳號物件版 {hk4e: {uid, list}}、多遊戲選池', () => {
  const single = JSON.stringify({
    info: { uid: '888888881', lang: 'zh-tw', uigf_version: 'v4.0' },
    hk4e: { uid: '888888881', list: [{ uid: '888888881', gacha_id: '0', gacha_type: '200', item_id: '1', count: '1', time: '2024-01-01 00:00:00', name: 'x', lang: 'zh-tw', item_type: '武器', rank_type: '3', id: '31' }] },
  });
  assert.equal(parseImportFile(single, 's.json', 'hk4e').records.length, 1);

  const multi = JSON.stringify({
    info: { uigf_version: 'v4.0' },
    hk4e: [{ uid: '888888881', list: [{ id: '41', gacha_type: '200', item_id: '1', time: '2024-01-01 00:00:00', rank_type: '3' }] }],
    nap: [{ uid: '1000000001', list: [{ id: '42', gacha_type: '2001', item_id: '1601', time: '2026-12-02 10:00:00', rank_type: '5' }] }],
  });
  assert.equal(parseImportFile(multi, 'm.json', 'nap').records[0].id, '42');
  assert.equal(parseImportFile(multi, 'm.json', 'hk4e').records[0].id, '41');
  assert.equal(parseImportFile(multi, 'm.json').records[0].id, '41'); // 沒指定遊戲取第一個非空區段
  assert.throws(() => parseImportFile(multi, 'm.json', 'hkrpg'), /可用的遊戲：hk4e、nap/);
});

test('parseImportFile：WuWaTracker 原生格式目前不支援（需先轉 UIGF／CSV 再匯入）', () => {
  // WuWaTracker 匯出（舊 0.0.1-beta 的 {data: [[cardPoolType, [records...]], ...]}
  // 與現行 0.0.2 的 {pulls: [...]}）都不是 UIGF；匯入頁只收 UIGF／CSV，
  // 轉檔由維護者事先做好（見 data-ww.json）。
  const wuwa = JSON.stringify({
    data: [[1, [{ num: 1, cardPoolType: 1, resourceId: 1203, qualityLevel: 5, name: 'Encore', resourceType: 'Resonator', count: 1, time: '2024-07-22T13:16:26+00:00' }]]],
    version: '0.0.1-beta', lastUpdated: '2025-04-12T09:55:16.958Z',
  });
  assert.throws(() => parseImportFile(wuwa, 'wuwatracker-pulls_700040763.json', 'ww'), /無法識別檔案格式/);
  const wuwaNew = JSON.stringify({
    siteVersion: 'v4.8.34', version: '0.0.2', date: '2026-12-07T03:43:59.557Z', playerId: '700040763',
    pulls: [{ cardPoolType: 1, resourceId: null, qualityLevel: 5, name: 'Encore', time: '2024-07-22T13:16:26+00:00', isSorted: true, group: 4 }],
  });
  assert.throws(() => parseImportFile(wuwaNew, 'wuwatracker-pulls_700040763.json', 'ww'), /無法識別檔案格式/);
});

test('parseImportFile：同一檔案多個不同 UID 帳號要拒絕', () => {
  const two = JSON.stringify({
    info: { uigf_version: 'v4.0' },
    hk4e: [
      { uid: '888888881', list: [{ id: '51', gacha_type: '200', item_id: '1', time: '2024-01-01 00:00:00', rank_type: '3' }] },
      { uid: '888888882', list: [{ id: '52', gacha_type: '200', item_id: '1', time: '2024-01-02 00:00:00', rank_type: '3' }] },
    ],
  });
  assert.throws(() => parseImportFile(two, 't.json', 'hk4e'), /多個帳號/);
});

test('parseImportFile：匯入時用 metadata 補 name / item_type，補不到的進 incomplete、rank 不動', () => {
  const meta = { items: { 10000003: { name: '測試角', rank: 5, type: '角色' } } };
  const data = JSON.stringify({
    info: { version: 'v4.0' },
    hk4e: [{
      uid: '888888881',
      list: [
        { id: '61', gacha_type: '301', item_id: '10000003', time: '2026-09-23 15:37:11', rank_type: '5' },
        { id: '62', gacha_type: '301', item_id: '19999999', time: '2026-09-24 15:37:11', rank_type: '4' },
      ],
    }],
  });
  const r = parseImportFile(data, 'g.json', 'hk4e', { metadata: meta });
  assert.equal(r.records.find((x) => x.id === '61').name, '測試角');
  assert.equal(r.records.find((x) => x.id === '61').item_type, '角色');
  assert.equal(r.records.find((x) => x.id === '61').rank_type, '5'); // rank 不動，不做 +1
  assert.deepEqual(r.incomplete.map((x) => x.id), ['62']); // 種子表沒有的列入提醒
  // applyImportMetadata 本身：已有 name / item_type 的不被蓋掉
  const kept = applyImportMetadata({ id: '63', item_id: '10000003', name: '原本', item_type: '武器', rank_type: '5' }, meta, 'hk4e');
  assert.equal(kept.name, '原本');
  assert.equal(kept.item_type, '武器');
});

test('apiRecordToUigf：rank 原樣存站內慣例、時間轉 UTC（貼連結同步不寫錯）', () => {
  // 原神：官方牆上時間 2026-09-23 23:37:11（亞服 UTC+8）→ 站內 UTC 15:37:11，星級不變
  const hkRec = { uid: '888888881', gacha_id: '0', item_id: '10000003', count: '1', time: '2026-09-23 23:37:11', name: '測試角', lang: 'zh-tw', item_type: '角色', rank_type: '5', id: '71' };
  const hk = apiRecordToUigf(hkRec, GAMES.hk4e.pools[2], null, 'hk4e');
  assert.equal(hk.rank_type, '5');
  assert.equal(hk.time, '2026-09-23 15:37:11');
  assert.equal(apiRecordToUigf({ ...hkRec, rank_type: '4' }, GAMES.hk4e.pools[2], null, 'hk4e').rank_type, '4');
  // 絕區零：官方 rank 4（S）原樣存 4，不 +1；時間同樣轉 UTC
  const napRec = { uid: '1000000001', gacha_id: '0', item_id: '1601', count: '1', time: '2026-12-02 10:33:56', name: '安比', lang: 'zh-tw', item_type: '代理人', rank_type: '3', id: '72' };
  const nap = apiRecordToUigf(napRec, GAMES.nap.pools[1], null, 'nap');
  assert.equal(nap.rank_type, '3');
  assert.equal(nap.time, '2026-12-02 02:33:56');
  // 崩鐵：同原神，星級不變、時間轉 UTC（Ascent 貼連結走這條）
  const hsrRec = { uid: '800000001', gacha_id: '0', item_id: '20007', count: '1', time: '2026-12-13 15:41:30', name: '離弦', lang: 'zh-tw', item_type: '光錐', rank_type: '3', id: '73' };
  const hsr = apiRecordToUigf(hsrRec, GAMES.hkrpg.pools[0], null, 'hkrpg');
  assert.equal(hsr.rank_type, '3');
  assert.equal(hsr.time, '2026-12-13 07:41:30');
  // 同步寫入格式（exportHoyoBuddy）須與站上資料檔慣例一致：UTC 時間、絕區零 API rank
  const out = exportHoyoBuddy([nap], '1000000001', 'nap');
  assert.equal(out.nap[0].list[0].time, '2026-12-02 02:33:56');
  assert.equal(out.nap[0].list[0].rank_type, '3');
  // metadata 補 rank：絕區零種子表 rank 是 UIGF 星級（A=4），補進站內須 -1 成 3
  const meta = { 1031: { name: '妮可', rank: 4, type: 'agent' } };
  const filled = apiRecordToUigf(
    { ...napRec, item_id: '1031', name: '', item_type: '', rank_type: '' },
    GAMES.nap.pools[0], meta, 'nap');
  assert.equal(filled.rank_type, '3');
  assert.equal(filled.name, '妮可');
  // 原神官方 API 不回 item_id（空字串）：以名稱反查種子表補回（2026-12-15 真連結實測
  // 436 筆 item_id 全空）；種子表傳入的是 {game, items} 包裝整份，須拆到 items 層
  const hkMeta = { game: 'hk4e', items: { 11306: { name: '飛天御劍', rank: 3, type: 'weapon' } } };
  const hkFilled = apiRecordToUigf(
    { ...hkRec, item_id: '', name: '飛天御劍', item_type: '武器', rank_type: '3' },
    GAMES.hk4e.pools[2], hkMeta, 'hk4e');
  assert.equal(hkFilled.item_id, '11306');
  // 同名多筆分不出來就不填，絕不亂猜
  const dupMeta = { items: { 10000005: { name: '旅行者', rank: 5, type: 'character' }, 10000007: { name: '旅行者', rank: 5, type: 'character' } } };
  const dup = apiRecordToUigf(
    { ...hkRec, item_id: '', name: '旅行者' }, GAMES.hk4e.pools[2], dupMeta, 'hk4e');
  assert.equal(dup.item_id, '');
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

test('exportHoyoBuddy：結構與 HoyoBuddy v1.19.0 原檔一模一樣（原／鐵／絕）', () => {
  const rows = [
    { uid: '1000000001', gacha_id: '0', gacha_type: '2001', uigf_gacha_type: '2001', item_id: '1601', count: '1', time: '2026-12-02 10:00:00', name: 'S', lang: 'zh-tw', item_type: '代理人', rank_type: '4', id: '20' },
    { uid: '1000000001', gacha_id: '0', gacha_type: '2003', uigf_gacha_type: '2003', item_id: '12001', count: '1', time: '2026-06-01 04:10:03', name: '舊', lang: 'zh-tw', item_type: '音擎', rank_type: '3', id: '21' },
  ];
  const before = Math.floor(Date.now() / 1000);
  const out = exportHoyoBuddy(rows, '1000000001', 'nap');
  // 頂層只有 info＋遊戲鍵；info 只有原檔那四個欄位（無 uid／lang／uigf_version／export_time）
  assert.deepEqual(Object.keys(out), ['info', 'nap']);
  assert.deepEqual(Object.keys(out.info), ['export_timestamp', 'export_app', 'export_app_version', 'version']);
  assert.equal(out.info.export_app, 'Hoyo Buddy');
  assert.equal(out.info.export_app_version, 'v1.19.0');
  assert.equal(out.info.version, 'v4.0');
  assert.ok(out.info.export_timestamp >= before && out.info.export_timestamp <= before + 5);
  // 帳號層：uid 是數字、timezone 0
  assert.equal(out.nap.length, 1);
  assert.strictEqual(out.nap[0].uid, 1000000001);
  assert.equal(out.nap[0].timezone, 0);
  // 每筆只有原檔的 6 個欄位（順序同原檔），rank 照原值（絕區零 API rank 4 不 +1）；
  // 池型別寫官方型別（內部 2001 → 原檔的 2），不是 UIGF
  assert.deepEqual(Object.keys(out.nap[0].list[0]), ['id', 'uigf_gacha_type', 'gacha_type', 'item_id', 'time', 'rank_type']);
  assert.deepEqual(out.nap[0].list[0], { id: '20', uigf_gacha_type: '2', gacha_type: '2', item_id: '1601', time: '2026-12-02 10:00:00', rank_type: '4' });
  assert.deepEqual(out.nap[0].list[1], { id: '21', uigf_gacha_type: '1', gacha_type: '1', item_id: '12001', time: '2026-06-01 04:10:03', rank_type: '3' });
  // 不重排：照傳入順序匯出
  assert.equal(out.nap[0].list[1].id, '21');
  // 崩鐵多尾欄 gacha_id: ''（原檔全空字串）；原神 6 欄、千星奇遇 rank '2' 照原值
  const hsr = exportHoyoBuddy([{ uid: '1', gacha_id: '0', gacha_type: '11', item_id: '1001', time: '2026-01-01 00:00:00', rank_type: '5', id: '7' }], '828342901', 'hkrpg');
  assert.deepEqual(Object.keys(hsr.hkrpg[0].list[0]), ['id', 'uigf_gacha_type', 'gacha_type', 'item_id', 'time', 'rank_type', 'gacha_id']);
  assert.equal(hsr.hkrpg[0].list[0].gacha_id, '');
  const gi = exportHoyoBuddy([{ uid: '1', gacha_type: '1000', uigf_gacha_type: '1000', item_id: '12305', time: '2026-05-12 07:19:16', rank_type: '2', id: '9' }], '888918815', 'hk4e');
  assert.deepEqual(Object.keys(gi.hk4e[0]), ['uid', 'timezone', 'list']);
  assert.equal(gi.hk4e[0].list[0].rank_type, '2');
  // 鳴潮不支援、UID 錯誤要報錯
  assert.throws(() => exportHoyoBuddy(rows, '1000000001', 'ww'), /不支援匯出 HoyoBuddy 格式/);
  assert.throws(() => exportHoyoBuddy(rows, 'abc', 'nap'), /UID 格式不正確/);
});

test('exportHoyoBuddy：真實檔案匯出後與原檔欄位／順序／值一致，可再匯入', () => {
  const cases = [
    ['data-genshin.json', 'hk4e', 'hk4e'],
    ['data-hsr.json', 'hkrpg', 'hkrpg'],
    ['data-zzz.json', 'nap', 'nap'],
  ];
  for (const [file, gameId, key] of cases) {
    const raw = JSON.parse(readWeb(file));
    const rawList = raw[key][0].list;
    const total = rawList.length; // 總數隨同步增加，以原檔筆數為準，不寫死
    const parsed = parseImportFile(readWeb(file), file, gameId);
    assert.equal(parsed.records.length, total);
    const out = exportHoyoBuddy(parsed.records, parsed.uid, gameId);
    const list = out[key][0].list;
    assert.equal(list.length, total);
    // 順序與原檔一致、每筆值與原檔一致（絕區零原檔混有 gacha_id 欄位的筆，匯出後一律只有 6 欄）
    for (let i = 0; i < rawList.length; i++) {
      const want = { id: rawList[i].id, uigf_gacha_type: rawList[i].uigf_gacha_type, gacha_type: rawList[i].gacha_type, item_id: rawList[i].item_id, time: rawList[i].time, rank_type: rawList[i].rank_type };
      if (gameId === 'hkrpg') want.gacha_id = '';
      assert.deepEqual(list[i], want);
    }
    // 匯出檔可再匯入，總數／S 數不變
    const back = parseImportFile(JSON.stringify(out), 'out.json', gameId);
    assert.equal(back.records.length, total);
    assert.equal(summarize(back.records, gameId).total, total);
  }
});

test('exportHoyoBuddyText／hoyoBuddyFilename：文字格式與檔名同原檔', () => {
  const rows = [{ uid: '1', gacha_type: '301', item_id: '10000003', time: '2026-01-01 00:00:00', rank_type: '5', id: '1' }];
  const text = exportHoyoBuddyText(rows, '888918815', 'hk4e');
  assert.ok(text.startsWith('{\n  "info": {\n    "export_timestamp": ')); // 2 空格縮排
  assert.ok(!text.endsWith('\n')); // 原檔無結尾換行
  assert.equal(JSON.parse(text).hk4e[0].list[0].item_id, '10000003');
  const name = hoyoBuddyFilename('888918815');
  assert.match(name, /^888918815_hoyo_buddy_gacha_log_export_uigf_v4_0_0_[a-z0-9]{4}\.json$/);
  assert.notEqual(name, hoyoBuddyFilename('888918815')); // 隨機 4 碼每次不同
});

test('paimonSiteTimeToServerTime：站內 UTC 時間加 8 小時回伺服器時間', () => {
  assert.equal(paimonSiteTimeToServerTime('2026-01-20 17:26:43'), '2026-01-21 01:26:43'); // 跨日
  assert.equal(paimonSiteTimeToServerTime('2024-01-01 00:00:00'), '2024-01-01 08:00:00');
  assert.equal(paimonSiteTimeToServerTime('not-a-time'), 'not-a-time');
});

test('paimonBannerPeriods：301／400 同期合併，featured／featuredRare 取 up／up4 的 slug', () => {
  const items = {
    10000001: { slug: 'c1' }, 10000002: { slug: 'r1' }, 10000003: { slug: 'c2' },
    10000004: { slug: 'r2' }, 11501: { slug: 'w1' }, 12501: { slug: 'w2' },
  };
  const entries = [
    { type: 301, start: '2024-01-01 00:00:00', end: '2024-02-01 00:00:00', up: ['10000001'], up4: ['10000002'] },
    { type: 400, start: '2024-01-01 00:00:00', end: '2024-02-01 00:00:00', up: ['10000003'], up4: ['10000004'] },
    { type: 302, start: '2024-01-01 00:00:00', end: '2024-02-01 00:00:00', up: ['11501'], up4: ['12501'] },
  ];
  const ce = paimonBannerPeriods(entries.filter((e) => e.type === 301 || e.type === 400), items);
  assert.equal(ce.length, 1); // 同期合併成一期
  assert.deepEqual([...ce[0].featured].sort(), ['c1', 'c2']);
  assert.deepEqual([...ce[0].featuredRare].sort(), ['r1', 'r2']);
  const we = paimonBannerPeriods(entries.filter((e) => e.type === 302), items);
  assert.equal(we.length, 1);
  assert.deepEqual(we[0].featured, ['w1']);
  assert.deepEqual(we[0].featuredRare, ['w2']);
});

test('paimonComputeCounter：墊數／rate／rateoff 與 paimon.moe 原始碼邏輯一致（手算案例）', () => {
  const start = Math.floor(new Date(2024, 0, 1).getTime() / 1000);
  const end = Math.floor(new Date(2024, 1, 1).getTime() / 1000);
  const periods = [{ start, end, featured: ['up_char'], featuredRare: ['up_rare'] }];
  const pulls = [
    { time: '2024-01-01 00:00:01', type: 'weapon', code: '301', id: 'w3a', rank: 3 },
    { time: '2024-01-01 00:00:02', type: 'weapon', code: '301', id: 'w3b', rank: 3 },
    { time: '2024-01-01 00:00:03', type: 'character', code: '301', id: 'off_char', rank: 4 },
    { time: '2024-01-01 00:00:04', type: 'weapon', code: '301', id: 'w3c', rank: 3 },
    { time: '2024-01-01 00:00:05', type: 'character', code: '301', id: 'up_rare', rank: 4 },
    { time: '2024-01-01 00:00:06', type: 'character', code: '301', id: 'off_char5', rank: 5 },
    { time: '2024-01-01 00:00:07', type: 'character', code: '301', id: 'up_char', rank: 5 },
    { time: '2024-01-01 00:00:08', type: 'weapon', code: '301', id: 'w3d', rank: 3 },
  ];
  const out = paimonComputeCounter(pulls, periods, true);
  assert.equal(out.total, 8);
  assert.equal(out.legendary, 1); // 最後一抽後距上次 5 星 1 抽
  assert.equal(out.rare, 3); // 距上次 4 星 3 抽（5 星不重置 4 星墊）
  assert.deepEqual(out.guaranteed, { legendary: false, rare: false });
  assert.deepEqual(out.rateoff.legendary, { total: 2, win: 0, lose: 1, prevPity: 1, totalPityFeatured: 7, avgPityFeatured: 7, featuredTotal: 1, maxStreak: 0, currentStreak: 0 });
  assert.deepEqual(out.rateoff.rare, { win: 0, lose: 1, maxStreak: 0, currentStreak: 0 });
  assert.deepEqual(out.pulls[2], { type: 'character', code: '301', id: 'off_char', time: '2024-01-01 00:00:03', pity: 3, rate: 0 });
  assert.equal(out.pulls[4].pity, 2);
  assert.equal(out.pulls[4].rate, 2); // 大保底 4 星
  assert.equal(out.pulls[5].pity, 6);
  assert.equal(out.pulls[5].rate, 0); // 輸 50/50
  assert.equal(out.pulls[6].pity, 1);
  assert.equal(out.pulls[6].rate, 2); // 大保底 5 星
  assert.equal(out.pulls[0].pity, 1);
  assert.ok(!('rate' in out.pulls[0])); // 3 星沒有 rate
  // 常駐池不算 rate：同樣 pulls、total／墊數相同，沒有 guaranteed／rateoff、pulls 沒有 rate
  const std = paimonComputeCounter(pulls, periods, false);
  assert.equal(std.total, 8);
  assert.equal(std.legendary, 1);
  assert.equal(std.rare, 3);
  assert.ok(!('guaranteed' in std) && !('rateoff' in std));
  assert.ok(std.pulls.every((p) => !('rate' in p)));
});

test('exportPaimonMoe：結構／千星奇遇排除／計數器／字典與範例備份檔一致（合成資料）', () => {
  const items = {
    10000001: { slug: 'up_char', name: 'UP角' },
    10000002: { slug: 'up_rare', name: 'UP四星' },
    10000003: { slug: 'off_char', name: '非UP角' },
    20000001: { slug: 'w3', name: '三星武器' },
    20000002: { slug: 'w3b', name: '三星武器B' },
  };
  const banners = [
    { type: 301, start: '2024-01-01 00:00:00', end: '2024-02-01 00:00:00', up: ['10000001'], up4: ['10000002'] },
    { type: 400, start: '2024-01-01 00:00:00', end: '2024-02-01 00:00:00', up: ['10000003'], up4: ['10000002'] },
  ];
  const rows = [
    { uid: '888918815', gacha_type: '301', item_id: '10000001', time: '2024-01-07 10:00:00', name: 'UP角', item_type: 'character', rank_type: '5', id: '10' },
    { uid: '888918815', gacha_type: '301', item_id: '20000001', time: '2024-01-07 10:00:00', name: '三星武器', item_type: 'weapon', rank_type: '3', id: '9' },
    { uid: '888918815', gacha_type: '400', item_id: '10000003', time: '2024-01-06 10:00:00', name: '非UP角', item_type: 'character', rank_type: '5', id: '8' },
    { uid: '888918815', gacha_type: '200', item_id: '20000002', time: '2024-01-05 10:00:00', name: '三星武器B', item_type: 'weapon', rank_type: '3', id: '7' },
    { uid: '888918815', gacha_type: '1000', item_id: '250101', time: '2024-01-04 10:00:00', name: '未知', item_type: 'weapon', rank_type: '3', id: '6' },
    { uid: '888918815', gacha_type: '301', item_id: '10000002', time: '2024-01-03 10:00:00', name: 'UP四星', item_type: 'character', rank_type: '4', id: '5' },
  ];
  const out = exportPaimonMoe(rows, '888918815', items, banners);
  // 頂層鍵順序同範例檔（字母順序），沒有武器池計數器（沒有 302 紀錄）
  assert.deepEqual(Object.keys(out), ['ar', 'characters', 'collectables-updated', 'converted', 'info', 'list', 'locale', 'update-time', 'weapons', 'wish-counter-character-event', 'wish-counter-setting', 'wish-counter-standard', 'wish-uid', 'wl']);
  assert.equal(out.ar, 60);
  assert.equal(out.wl, 9);
  assert.equal(out.locale, 'zh');
  assert.equal(out['collectables-updated'], true);
  assert.strictEqual(out['wish-uid'], 888918815);
  assert.deepEqual(out.info, { uid: '888918815', lang: 'zh-cn', export_time: out.info.export_time, export_timestamp: out.info.export_timestamp, export_app: 'ChiGacha', export_app_version: '0.1.0', uigf_version: 'v4.0' });
  assert.match(out.info.export_time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.ok(Number.isInteger(out.info.export_timestamp) && out.info.export_timestamp > 1700000000000);
  // list：1000 池排除、時間倒序、站內時間加 8 小時、欄位順序同範例檔
  assert.equal(out.list.length, 5);
  assert.deepEqual(Object.keys(out.list[0]), ['uid', 'gacha_type', 'item_id', 'count', 'time', 'name', 'lang', 'item_type', 'rank_type', 'id', '_isoTime', 'uigf_gacha_type']);
  assert.deepEqual(out.list[0], { uid: '888918815', gacha_type: '301', item_id: '', count: '1', time: '2024-01-07 18:00:00', name: 'UP角', lang: 'zh-cn', item_type: '角色', rank_type: '5', id: '10', _isoTime: '2024-01-07T18:00:00', uigf_gacha_type: '301' });
  const row400 = out.list.find((r) => r.id === '8');
  assert.equal(row400.gacha_type, '400'); // gacha_type 保留 400
  assert.equal(row400.uigf_gacha_type, '301'); // uigf 欄位寫 301，與範例檔一致
  // 計數器：角色池 4 抽（301 三抽＋400 一抽）、常駐 1 抽；同一秒的兩抽按站內倒序反轉回時間順序
  const ce = out['wish-counter-character-event'];
  assert.equal(ce.total, 4);
  assert.equal(ce.legendary, 0);
  assert.equal(ce.rare, 3);
  assert.deepEqual(ce.guaranteed, { legendary: false, rare: false });
  assert.deepEqual(ce.rateoff.legendary, { total: 2, win: 2, lose: 0, prevPity: 2, totalPityFeatured: 4, avgPityFeatured: 2, featuredTotal: 2, maxStreak: 2, currentStreak: 2 });
  assert.deepEqual(ce.rateoff.rare, { win: 1, lose: 0, maxStreak: 1, currentStreak: 1 });
  assert.equal(ce.pulls[0].id, 'up_rare'); // 時間升序第一抽
  assert.equal(ce.pulls[0].rate, 1);
  assert.equal(ce.pulls[2].id, 'w3'); // 同一秒：三星先、五星後（站內倒序反轉）
  assert.equal(ce.pulls[3].id, 'up_char');
  const std = out['wish-counter-standard'];
  assert.deepEqual(Object.keys(std), ['total', 'legendary', 'rare', 'pulls']);
  assert.equal(std.total, 1);
  assert.equal(std.pulls[0].pity, 1);
  // 字典：免費角 default 1、抽到的 wish 計數、武器另算
  assert.equal(Object.keys(out.characters).length, 12); // 9 免費角＋3 抽到的角
  assert.deepEqual(out.characters.amber, { default: 1, wish: 0, manual: 0 });
  assert.deepEqual(out.characters.up_char, { default: 0, wish: 1, manual: 0 });
  assert.deepEqual(out.characters.off_char, { default: 0, wish: 1, manual: 0 });
  assert.deepEqual(Object.keys(out.weapons).sort(), ['w3', 'w3b']);
  assert.deepEqual(out.weapons.w3, { default: 0, manual: 0, wish: 1 });
  // 沒有 slug 的非 1000 池紀錄直接報錯（不無聲丟資料）、UID 錯誤報錯
  assert.throws(() => exportPaimonMoe([{ gacha_type: '301', item_id: '99999999', time: '2024-01-01 00:00:00', rank_type: '5', id: '1' }], '888918815', items, banners), /沒有 99999999/);
  assert.throws(() => exportPaimonMoe(rows, 'abc', items, banners), /UID 格式不正確/);
});

test('exportPaimonMoe：真實檔案——匯出筆數／計數器與站上紀錄一致（總數不寫死）', () => {
  const parsed = parseImportFile(readWeb('data-genshin.json'), 'data-genshin.json', 'hk4e', { metadata: JSON.parse(readWeb('metadata-hk4e.json')) });
  const items = JSON.parse(readWeb('paimon-items.json'));
  const banners = JSON.parse(readWeb('banners.json'));
  const out = exportPaimonMoe(parsed.records, parsed.uid, items, banners.hk4e);
  // 千星奇遇（1000）排除，其餘全匯出；筆數由紀錄本身推導，同步新增不需改測試
  const exported = parsed.records.filter((r) => String(r.gacha_type) !== '1000');
  assert.equal(out.list.length, exported.length);
  assert.ok(out.list.every((r) => r.gacha_type !== '1000'));
  const poolCount = (...types) => exported.filter((r) => types.includes(String(r.gacha_type))).length;
  const ce = out['wish-counter-character-event'];
  const std = out['wish-counter-standard'];
  assert.equal(ce.total, poolCount('301', '400'));
  assert.equal(std.total, poolCount('200'));
  assert.equal('wish-counter-weapon-event' in out, poolCount('302') > 0);
  if (poolCount('302') > 0) assert.equal(out['wish-counter-weapon-event'].total, poolCount('302'));
  // 現墊：各池時間升序（同秒照站內倒序反轉）後，距上次 5 星／4 星的抽數
  const chrono = (types) => exported
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => types.includes(String(r.gacha_type)))
    .sort((a, b) => (a.r.time < b.r.time ? -1 : a.r.time > b.r.time ? 1 : b.i - a.i))
    .map(({ r }) => r);
  const trailing = (rows, rank) => {
    let n = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (String(rows[i].rank_type) === rank) break;
      n += 1;
    }
    return n;
  };
  assert.equal(ce.legendary, trailing(chrono(['301', '400']), '5'));
  assert.equal(ce.rare, trailing(chrono(['301', '400']), '4'));
  assert.equal(std.legendary, trailing(chrono(['200']), '5'));
  assert.equal(std.rare, trailing(chrono(['200']), '4'));
  // 不歪率與站上 limitedStats 一致（只算小保底）
  const lim = limitedStats(parsed.records, 'hk4e', buildBannerIndex(banners));
  assert.equal(ce.rateoff.legendary.win, lim.char.fiftyWin);
  assert.equal(ce.rateoff.legendary.lose, lim.char.fifty - lim.char.fiftyWin);
  assert.equal(ce.rateoff.legendary.featuredTotal, lim.char.fifty);
  assert.ok(Number.isFinite(ce.rateoff.legendary.avgPityFeatured) && ce.rateoff.legendary.avgPityFeatured > 0);
  // 字典 wish 總數＝匯出筆數，且角色／武器分開與紀錄 item_type 一致
  const wishChars = Object.values(out.characters).reduce((s, c) => s + c.wish, 0);
  const wishWeaps = Object.values(out.weapons).reduce((s, c) => s + c.wish, 0);
  assert.equal(wishChars, exported.filter((r) => r.item_type === 'character' || r.item_type === '角色').length);
  assert.equal(wishWeaps, exported.filter((r) => r.item_type === 'weapon' || r.item_type === '武器').length);
  assert.equal(wishChars + wishWeaps, out.list.length);
  // list 時間倒序、全部是伺服器時間（站內時間＋8 小時：最早一抽 2023-10-01 21:36:37）
  assert.equal(out.list.at(-1).time, '2023-10-01 21:36:37');
  assert.ok(out.list.every((r) => r.lang === 'zh-cn' && r.item_id === '' && r.count === '1'));
});

test('exportPaimonMoeText／paimonMoeFilename：緊湊 JSON、無結尾換行、檔名同備份檔', () => {
  const rows = [{ uid: '1', gacha_type: '301', item_id: '10000003', time: '2026-01-01 00:00:00', name: '測試角', item_type: 'character', rank_type: '5', id: '1' }];
  const items = { 10000003: { slug: 'test_char', name: '测试角' } };
  const text = exportPaimonMoeText(rows, '888918815', items, []);
  assert.ok(!text.includes('\n')); // 緊湊 JSON（無縮排），與範例備份檔一致
  assert.ok(!text.endsWith('\n')); // 無結尾換行
  assert.equal(JSON.parse(text)['wish-counter-character-event'].total, 1);
  assert.equal(paimonMoeFilename(), 'paimon-moe-local-data.json');
});

test('wwArchiveTimeToUtcIso：站內 UTC-8 存檔時間加 8 小時回 UTC ISO', () => {
  assert.equal(wwArchiveTimeToUtcIso('2024-07-22 04:53:57'), '2024-07-22T12:53:57+00:00');
  assert.equal(wwArchiveTimeToUtcIso('2024-07-22 20:00:00'), '2024-07-23T04:00:00+00:00'); // 跨日
  assert.throws(() => wwArchiveTimeToUtcIso('not-a-time'), /時間格式不正確/);
});

test('exportWuWaTracker：現行站 0.0.2 形狀／7 鍵／英文名／null resourceId（合成資料）', () => {
  // 故意倒序傳入（站內是時間倒序），驗證匯出會重排；同秒兩抽驗 group
  const rows = [
    { uid: '700040763', gacha_id: '0', gacha_type: '1', item_id: '21020013', count: '1', time: '2024-07-22 20:00:00', name: '暗夜長劍．暝光', lang: 'zh-tw', item_type: '武器', rank_type: '3', id: '1721683200000100006' },
    { uid: '700040763', gacha_id: '0', gacha_type: '1', item_id: '1203', count: '1', time: '2024-07-22 05:16:26', name: '安可', lang: 'zh-tw', item_type: '共鳴者', rank_type: '5', id: '1721654186000100005' },
    { uid: '700040763', gacha_id: '0', gacha_type: '1', item_id: '21010043', count: '1', time: '2024-07-22 05:11:58', name: '遠行者長刃．洞察', lang: 'zh-tw', item_type: '武器', rank_type: '3', id: '1721653918000100008' },
    { uid: '700040763', gacha_id: '0', gacha_type: '1', item_id: '1102', count: '1', time: '2024-07-22 05:11:58', name: '散華', lang: 'zh-tw', item_type: '共鳴者', rank_type: '4', id: '1721653918000100007' },
    { uid: '700040763', gacha_id: '0', gacha_type: '1', item_id: '21030043', count: '1', time: '2024-07-22 04:54:03', name: '遠行者配槍．洞察', lang: 'zh-tw', item_type: '武器', rank_type: '3', id: '1721652843000100002' },
    { uid: '700040763', gacha_id: '0', gacha_type: '1', item_id: '21050013', count: '1', time: '2024-07-22 04:53:57', name: '暗夜矩陣．暝光', lang: 'zh-tw', item_type: '武器', rank_type: '3', id: '1721652837000100001' },
    { uid: '700040763', gacha_id: '0', gacha_type: '2', item_id: '21030084', count: '1', time: '2024-12-03 03:29:32', name: '悖論噴流', lang: 'zh-tw', item_type: '武器', rank_type: '4', id: '1733203972000200001' },
    { uid: '700040763', gacha_id: '0', gacha_type: '2', item_id: '21030023', count: '1', time: '2025-01-01 22:35:58', name: '源能配槍．測參', lang: 'zh-tw', item_type: '武器', rank_type: '3', id: '17357781580000200025' },
    // 對照表沒有的 item_id：沿用站內名字、resourceId 照寫數字
    { uid: '700040763', gacha_id: '0', gacha_type: '3', item_id: '99999999', count: '1', time: '2025-06-01 00:00:00', name: '測試物品', lang: 'zh-tw', item_type: '武器', rank_type: '3', id: '1748736000000300001' },
    { uid: '700040763', gacha_id: '0', gacha_type: '10', item_id: '1508', count: '1', time: '2026-02-05 12:00:00', name: '千咲', lang: 'zh-tw', item_type: '共鳴者', rank_type: '5', id: '1770000000001000001' },
  ];
  const out = exportWuWaTracker(rows, '700040763');
  // 頂層只有 siteVersion／version／date／playerId／pulls（順序同站方檔）
  assert.deepEqual(Object.keys(out), ['siteVersion', 'version', 'date', 'playerId', 'pulls']);
  assert.equal(out.siteVersion, 'v4.8.34');
  assert.equal(out.version, '0.0.2');
  assert.equal(out.playerId, '700040763');
  assert.match(out.date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(out.pulls.length, 10);
  // 每筆只有站方檔的 7 個欄位（順序同站方檔）
  for (const p of out.pulls) {
    assert.deepEqual(Object.keys(p), ['cardPoolType', 'resourceId', 'qualityLevel', 'name', 'time', 'isSorted', 'group']);
  }
  // 全域 time 降序；名字是英文、時間加 8 小時回 UTC
  assert.deepEqual(out.pulls[0], { cardPoolType: 10, resourceId: 1508, qualityLevel: 5, name: 'Chisa', time: '2026-02-05T20:00:00+00:00', isSorted: true, group: 1 });
  assert.deepEqual(out.pulls[1], { cardPoolType: 3, resourceId: 99999999, qualityLevel: 3, name: '測試物品', time: '2025-06-01T08:00:00+00:00', isSorted: true, group: 1 });
  assert.deepEqual(out.pulls[2], { cardPoolType: 2, resourceId: 21030023, qualityLevel: 3, name: 'Originite: Type III', time: '2025-01-02T06:35:58+00:00', isSorted: true, group: 1 });
  assert.deepEqual(out.pulls[3], { cardPoolType: 2, resourceId: 21030084, qualityLevel: 4, name: 'Relativistic Jet', time: '2024-12-03T11:29:32+00:00', isSorted: true, group: 1 });
  // 時間跨日；安可 resourceId 是 null（站方寫法）
  assert.deepEqual(out.pulls[4], { cardPoolType: 1, resourceId: 21020013, qualityLevel: 3, name: 'Sword of Night', time: '2024-07-23T04:00:00+00:00', isSorted: true, group: 1 });
  assert.deepEqual(out.pulls[5], { cardPoolType: 1, resourceId: null, qualityLevel: 5, name: 'Encore', time: '2024-07-22T13:16:26+00:00', isSorted: true, group: 1 });
  // 同一秒的兩抽：4 星先（id 小）、group 1→2；降序輸出時 group 2 在前
  assert.deepEqual(out.pulls[6], { cardPoolType: 1, resourceId: 21010043, qualityLevel: 3, name: 'Broadblade of Voyager', time: '2024-07-22T13:11:58+00:00', isSorted: true, group: 2 });
  assert.deepEqual(out.pulls[7], { cardPoolType: 1, resourceId: 1102, qualityLevel: 4, name: 'Sanhua', time: '2024-07-22T13:11:58+00:00', isSorted: true, group: 1 });
  assert.deepEqual(out.pulls[8], { cardPoolType: 1, resourceId: 21030043, qualityLevel: 3, name: 'Pistols of Voyager', time: '2024-07-22T12:54:03+00:00', isSorted: true, group: 1 });
  assert.deepEqual(out.pulls[9], { cardPoolType: 1, resourceId: 21050013, qualityLevel: 3, name: 'Rectifier of Night', time: '2024-07-22T12:53:57+00:00', isSorted: true, group: 1 });
  // 對照表／null 規則單元檢查
  assert.equal(wwExportResourceId('1203'), null);
  assert.equal(wwExportResourceId('1603'), null);
  assert.equal(wwExportResourceId('21020015'), null);
  assert.equal(wwExportResourceId('1508'), 1508);
  assert.equal(wwExportName('1508', '千咲'), 'Chisa');
  assert.equal(wwExportName('21020056', '不屈命定之冠'), "Defier's Thorn");
  assert.equal(wwExportName('99999999', '測試物品'), '測試物品');
  // 文字格式：2 空格縮排、無結尾換行；檔名同站方匯出檔
  const text = exportWuWaTrackerText(rows, '700040763');
  assert.ok(text.startsWith('{\n  "siteVersion"'));
  assert.ok(!text.endsWith('\n'));
  assert.equal(JSON.parse(text).pulls.length, 10);
  assert.equal(wuwaTrackerFilename('700040763'), 'wuwatracker-pulls_700040763.json');
  assert.throws(() => exportWuWaTracker(rows, 'abc'), /UID 格式不正確/);
});

test('exportWuWaTracker：站內 data-ww.json 匯出後為現行站 0.0.2 形狀（總數不寫死）', () => {
  const raw = JSON.parse(readWeb('data-ww.json'));
  const parsed = parseImportFile(readWeb('data-ww.json'), 'data-ww.json', 'ww');
  assert.equal(parsed.records.length, raw.ww[0].list.length);
  assert.ok(parsed.records.length >= 1442); // 已驗證歷史下限，之後只增不減
  const out = exportWuWaTracker(parsed.records, parsed.uid);
  // 頂層只有 siteVersion／version／date／playerId／pulls（順序同站方檔）
  assert.deepEqual(Object.keys(out), ['siteVersion', 'version', 'date', 'playerId', 'pulls']);
  assert.equal(out.siteVersion, 'v4.8.34');
  assert.equal(out.version, '0.0.2');
  assert.equal(out.playerId, '700040763');
  assert.match(out.date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(out.pulls.length, parsed.records.length);
  // 池數（平坦 pulls、不分池；無紀錄的池不出現）
  const countByPool = {};
  for (const p of out.pulls) countByPool[p.cardPoolType] = (countByPool[p.cardPoolType] || 0) + 1;
  const wantByPool = {};
  for (const r of parsed.records) wantByPool[r.gacha_type] = (wantByPool[r.gacha_type] || 0) + 1;
  assert.deepEqual(countByPool, wantByPool);
  // 每筆只有 7 鍵；名字全英文（58 個物品對照表全覆蓋）；resourceId 只有 3 個 null
  for (const p of out.pulls) {
    assert.deepEqual(Object.keys(p), ['cardPoolType', 'resourceId', 'qualityLevel', 'name', 'time', 'isSorted', 'group']);
    assert.ok(!/[\u4e00-\u9fff]/.test(p.name), `名字應為英文：${p.name}`);
  }
  const nulls = out.pulls.filter((p) => p.resourceId === null);
  for (const name of ['Camellya', 'Emerald of Genesis', 'Encore']) assert.ok(nulls.some((p) => p.name === name), `null resourceId 應含 ${name}`);
  assert.equal(out.pulls.filter((p) => p.qualityLevel === 5).length, parsed.records.filter((r) => String(r.rank_type) === '5').length);
  // 全域 time 降序，同時間 pool 升序、group 降序
  for (let i = 0; i + 1 < out.pulls.length; i++) {
    const a = out.pulls[i];
    const b = out.pulls[i + 1];
    assert.ok(a.time > b.time || (a.time === b.time && (a.cardPoolType < b.cardPoolType || (a.cardPoolType === b.cardPoolType && a.group > b.group))), `pulls 順序錯：第 ${i} 筆`);
  }
  // 關鍵金：安可（resourceId null、group 4）、千古洑流（null）、千咲（英文名、微信時間）
  const encore = out.pulls.find((p) => p.name === 'Encore');
  assert.equal(encore.resourceId, null);
  assert.equal(encore.time, '2024-07-22T13:16:26+00:00');
  assert.equal(encore.group, 4);
  const emerald = out.pulls.find((p) => p.name === 'Emerald of Genesis');
  assert.equal(emerald.resourceId, null);
  assert.equal(emerald.time, '2024-12-05T15:02:52+00:00');
  const chisa = out.pulls.find((p) => p.name === 'Chisa');
  assert.equal(chisa.resourceId, 1508);
  assert.equal(chisa.time, '2025-11-20T04:00:00+00:00');
  // 文字格式：2 空格縮排、無結尾換行；檔名同站方匯出檔
  const text = exportWuWaTrackerText(parsed.records, parsed.uid);
  assert.ok(text.startsWith('{\n  "siteVersion"'));
  assert.ok(!text.endsWith('\n'));
  assert.equal(JSON.parse(text).pulls.length, parsed.records.length);
});

test('exportWuWaTrackerProfile：與齊 2026-12-07 從現行站匯出的設定檔（v4.8.34）結構一致', () => {
  const out = exportWuWaTrackerProfile('700040763');
  // 頂層只有 id／siteVersion／version／achievements／items／todos／createdAt（順序同齊上傳的檔案）
  assert.deepEqual(Object.keys(out), ['id', 'siteVersion', 'version', 'achievements', 'items', 'todos', 'createdAt']);
  assert.equal(out.id, '700040763');
  assert.equal(out.siteVersion, 'v4.8.34');
  assert.equal(out.version, 2);
  assert.deepEqual(out.achievements, []);
  assert.deepEqual(out.items, []);
  assert.deepEqual(out.todos, []);
  assert.match(out.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  // 文字格式：緊湊 JSON、無結尾換行；檔名同現行站設定檔匯出檔；UID 數字也接受
  const text = exportWuWaTrackerProfileText(700040763);
  assert.ok(!text.includes('\n'));
  assert.ok(!text.endsWith('\n'));
  assert.equal(JSON.parse(text).id, '700040763');
  assert.match(wuwaTrackerProfileFilename('700040763'), /^700040763_\d{4}-\d{2}-\d{2}_wuwatracker-profile_\d{2}_[a-z0-9]{4}\.json$/);
  assert.throws(() => exportWuWaTrackerProfile('abc'), /UID 格式不正確/);
  assert.throws(() => exportWuWaTrackerProfile(''), /UID 格式不正確/);
});

test('exportRngMoe：池型別／卡池 id／墊數／S result／統計與原檔規則一致（合成資料）', () => {
  const banners = buildBannerIndex(JSON.parse(readWeb('banners.json')));
  // 2024-07-04 檔期（獨家 UP 1191；1241 是下一檔期 UP，在本檔期算歪）；站內時間是 UTC-8，台北＝站內＋16h
  const rows = [
    { uid: '1302202179', gacha_type: '2', item_id: '12013', time: '2024-07-04 00:00:00', rank_type: '2', id: '1' },
    { uid: '1302202179', gacha_type: '2', item_id: '12005', time: '2024-07-04 01:00:00', rank_type: '2', id: '2' },
    { uid: '1302202179', gacha_type: '2', item_id: '1061', time: '2024-07-04 02:00:00', rank_type: '3', id: '3' },
    { uid: '1302202179', gacha_type: '2', item_id: '1191', time: '2024-07-04 03:00:00', rank_type: '4', id: '4' },
    { uid: '1302202179', gacha_type: '2', item_id: '12008', time: '2024-07-04 04:00:00', rank_type: '2', id: '5' },
    { uid: '1302202179', gacha_type: '2', item_id: '1241', time: '2024-07-04 05:00:00', rank_type: '4', id: '6' },
    { uid: '1302202179', gacha_type: '2', item_id: '1191', time: '2024-07-04 06:00:00', rank_type: '4', id: '7' },
    // 官方型別 1 與 UIGF 2003 都是常駐；UIGF 3001 是邦布；不歪池兩次復刻分屬兩個桶
    { uid: '1302202179', gacha_type: '1', item_id: '12013', time: '2024-07-04 07:00:00', rank_type: '2', id: '8' },
    { uid: '1302202179', gacha_type: '2003', item_id: '12005', time: '2024-07-04 08:00:00', rank_type: '3', id: '9' },
    { uid: '1302202179', gacha_type: '3001', item_id: '12013', time: '2024-07-04 09:00:00', rank_type: '2', id: '10' },
    { uid: '1302202179', gacha_type: '102', item_id: '12004', time: '2026-01-25 00:00:00', rank_type: '2', id: '11' },
    { uid: '1302202179', gacha_type: '103', item_id: '12012', time: '2026-08-19 00:00:00', rank_type: '2', id: '12' },
  ];
  const out = exportRngMoe(rows, '1302202179', banners);
  // 頂層只有 version／game／data；profile 固定值與原檔一致
  assert.deepEqual(Object.keys(out), ['version', 'game', 'data']);
  assert.equal(out.version, 1);
  assert.equal(out.game, 'zzz');
  assert.deepEqual(Object.keys(out.data), ['actionIdx', 'profileIdx', 'profiles', 'curProfileId']);
  assert.equal(out.data.profileIdx, 2);
  assert.equal(out.data.curProfileId, 1);
  const prof = out.data.profiles['1'];
  assert.deepEqual(Object.keys(prof), ['name', 'id', 'bindUid', 'stores', 'version']);
  assert.equal(prof.name, 'Default');
  assert.equal(prof.bindUid, 1302202179);
  assert.equal(prof.version, 12);
  const s0 = prof.stores['0'];
  assert.deepEqual(Object.keys(s0), ['identityHash', 'gachaBanners', 'gachaTypes', 'items', 'lastManualImportUid', 'share', 'itemAppend', 'flags', 'ambiguousPullCount', 'scheduleFingerprint']);
  assert.deepEqual(s0.share, { name: 'Proxy', profile: 3200000 });
  assert.deepEqual(s0.itemAppend, { 1011: 1, 1031: 1, 1081: 1 });
  assert.deepEqual(s0.flags, { full: true });
  assert.equal(s0.ambiguousPullCount, 0);
  assert.deepEqual(prof.stores['1'], { itemList: [] });
  assert.deepEqual(prof.stores['2'], { version: 2, enabled: {}, arcadeEnabled: {}, poEnabled: {} });
  assert.deepEqual(prof.stores['3'], { version: 1, settings: { player_gender: 'm', inventory_limit: false } });
  // 獨家 7 筆：時間升序、墊數、S result（UP 1／歪 2／大保底 3）、時間加 8 小時回 UTC
  const p2001 = s0.items['2001'];
  assert.equal(p2001.length, 7);
  assert.deepEqual(p2001[0], { uid: '1', id: 12013, timestamp: Date.parse('2024-07-04T08:00:00Z'), rarity: 2, gacha: 2001001, gachaType: 2001, pity: 0, manual: false, no: 1, result: 0 });
  assert.deepEqual(p2001[2], { uid: '3', id: 1061, timestamp: Date.parse('2024-07-04T10:00:00Z'), rarity: 3, gacha: 2001001, gachaType: 2001, pity: 3, manual: false, no: 3, result: 0 });
  assert.deepEqual(p2001[3], { uid: '4', id: 1191, timestamp: Date.parse('2024-07-04T11:00:00Z'), rarity: 4, gacha: 2001001, gachaType: 2001, pity: 4, manual: false, no: 4, result: 1 });
  assert.deepEqual(p2001[5], { uid: '6', id: 1241, timestamp: Date.parse('2024-07-04T13:00:00Z'), rarity: 4, gacha: 2001001, gachaType: 2001, pity: 2, manual: false, no: 6, result: 2 });
  assert.deepEqual(p2001[6], { uid: '7', id: 1191, timestamp: Date.parse('2024-07-04T14:00:00Z'), rarity: 4, gacha: 2001001, gachaType: 2001, pity: 1, manual: false, no: 7, result: 3 });
  assert.deepEqual(s0.gachaTypes['2001'], { id: 2001, lastItemId: '7', count2: 3, count3: 1, count4: 3, avgPityS: 7 / 3, avgPityA: 3, winRate: 0.5, sWinCount: 1, sChallengeCount: 2, pity: { pityS: 0, pityA: 0 }, s_challenge_win_streak: 1, s_challenge_lose_streak: 1 });
  assert.deepEqual(s0.gachaBanners['2001001'], { id: 2001001, gachaType: 2001, count2: 3, count3: 1, count4: 3, avgPityS: 7 / 3, avgPityA: 3, sWinCount: 1, sChallengeCount: 2, winRate: 0.5, s_challenge_win_streak: 1, s_challenge_lose_streak: 1 });
  // 池型別對照：官方 1／UIGF 2003 → 1001；UIGF 3001 → 5001；不歪池兩次復刻分桶
  assert.equal(s0.items['1001'].length, 2);
  assert.equal(s0.items['1001'][0].gacha, 1001001);
  assert.equal(s0.items['5001'][0].gacha, 5001001);
  assert.equal(s0.items['12001'][0].gacha, 2002001);
  assert.equal(s0.items['13001'][0].gacha, 3002004);
  assert.deepEqual(Object.keys(s0.gachaBanners), ['1001001', '2001001', '2002001', '3002004', '5001001']);
  // 卡池 id 對照（檔期順序→序號）：2025-07-16 是 2001027、2026-02-06 是 2001045
  assert.equal(rngMoeBannerId(banners, 2001, '2025-07-16 00:00:00'), 2001027);
  assert.equal(rngMoeBannerId(banners, 3001, '2025-07-16 00:00:00'), 3001027);
  assert.equal(rngMoeBannerId(banners, 2001, '2026-02-06 00:00:00'), 2001045);
  assert.equal(rngMoeBannerId(banners, 1001, '2024-07-04 00:00:00'), 1001001);
  assert.equal(rngMoeBannerId(banners, 5001, '2024-07-04 00:00:00'), 5001001);
  // 文字格式：緊湊 JSON、無結尾換行；檔名同原檔；UID 錯誤報錯
  const text = exportRngMoeText(rows, '1302202179', banners);
  assert.ok(!text.includes('\n'));
  assert.ok(!text.endsWith('\n'));
  assert.equal(JSON.parse(text).data.profiles['1'].bindUid, 1302202179);
  assert.match(rngMoeFilename('1302202179'), /^zzz-rngmoe-backup_\d{4}-\d{1,2}-\d{1,2}_\d{1,2}_[a-z0-9]{4}\.json$/);
  assert.throws(() => exportRngMoe(rows, 'abc', banners), /UID 格式不正確/);
});

test('exportRngMoe：站內 data-zzz.json 匯出後池數／總數／關鍵值與站內一致', () => {
  const parsed = parseImportFile(readWeb('data-zzz.json'), 'data-zzz.json', 'nap');
  assert.ok(parsed.records.length >= 3492); // 已驗證歷史下限，同步後只增不減
  const banners = buildBannerIndex(JSON.parse(readWeb('banners.json')));
  const s0 = exportRngMoe(parsed.records, parsed.uid, banners).data.profiles['1'].stores['0'];
  const total = Object.values(s0.items).reduce((a, l) => a + l.length, 0);
  assert.equal(total, parsed.records.length);
  assert.deepEqual(Object.keys(s0.items), ['1001', '2001', '3001', '5001', '12001', '13001']);
  // 分池筆數由站內紀錄推導（rng.moe 池型別對照：2003→1001、2002→3001、3001→5001、102→12001、103→13001）
  const poolCount = (gt) => parsed.records.filter((r) => String(r.gacha_type) === gt).length;
  assert.equal(s0.items['1001'].length, poolCount('2003'));
  assert.equal(s0.items['2001'].length, poolCount('2001'));
  assert.equal(s0.items['3001'].length, poolCount('2002'));
  assert.equal(s0.items['5001'].length, poolCount('3001'));
  assert.equal(s0.items['12001'].length, poolCount('102'));
  assert.equal(s0.items['13001'].length, poolCount('103'));
  // S 總數與站內一致；不歪率與站內 limitedStats 一致；連勝敗只增不減（歷史下限 3／4）
  const sTotal = Object.values(s0.gachaTypes).reduce((a, g) => a + g.count4, 0);
  assert.equal(sTotal, summarize(parsed.records, 'nap').s);
  const lim = limitedStats(parsed.records, 'nap', banners);
  assert.equal(s0.gachaTypes['2001'].winRate, lim.char.winRate);
  assert.equal(s0.gachaTypes['3001'].winRate, lim.weapon.winRate);
  assert.ok(s0.gachaTypes['2001'].s_challenge_win_streak >= 3);
  assert.ok(s0.gachaTypes['2001'].s_challenge_lose_streak >= 4);
  // 關鍵筆：第一隻獨家 S（1261，2001004，墊 76，贏 50/50）；霰落星殿（音擎 3001009，墊 4）
  assert.deepEqual(s0.items['2001'].find((x) => x.rarity === 4), { uid: '1726628400000103179', id: 1261, timestamp: 1726631288000, rarity: 4, gacha: 2001004, gachaType: 2001, pity: 76, manual: false, no: 76, result: 1 });
  assert.deepEqual(s0.items['3001'].find((x) => x.id === 14109), { uid: '1726628400000119479', id: 14109, timestamp: 1734581550000, rarity: 4, gacha: 3001009, gachaType: 3001, pity: 4, manual: false, no: 4, result: 1 });
  // 不歪池 20 抽全在第二次復刻（2026-08-19 12:20 台北，官方時間修正後）；獨家／音擎 S 都有 result（無 0）
  assert.equal(s0.items['12001'][0].gacha, 2002004);
  assert.equal(s0.items['12001'][19].gacha, 2002004);
  assert.equal(s0.items['13001'][19].gacha, 3002004);
  assert.ok(s0.items['2001'].filter((x) => x.rarity === 4).every((x) => x.result !== 0));
  assert.ok(s0.items['3001'].filter((x) => x.rarity === 4).every((x) => x.result !== 0));
  // A 的 result 一律 0（站內沒有各池 A UP 名單，無法判定，見 README）
  assert.ok(Object.values(s0.items).flat().filter((x) => x.rarity === 3).every((x) => x.result === 0));
});

// 齊的 rng.moe 備份檔在 workspace/user/files 才跑（repo 內沒有，缺檔就跳過、不失敗）。
const RNG_SAMPLE_URL = new URL('../user/files/zzz-rngmoe-backup_2026-12-7_20_0kzi.json', import.meta.url);
test('exportRngMoe：齊的 rng.moe 備份檔還原後再匯出，1592 筆與統計全數一致（A result 除外）', { skip: !existsSync(RNG_SAMPLE_URL) }, () => {
  const sample = JSON.parse(readFileSync(RNG_SAMPLE_URL, 'utf8'));
  const s0 = sample.data.profiles['1'].stores['0'];
  const banners = buildBannerIndex(JSON.parse(readWeb('banners.json')));
  const rngToApi = { 1001: '1', 2001: '2', 3001: '3', 5001: '5', 12001: '102', 13001: '103' };
  const rows = [];
  for (const [t, list] of Object.entries(s0.items)) {
    for (const x of list) {
      const d = new Date(x.timestamp - 8 * 3600 * 1000);
      rows.push({ id: x.uid, item_id: String(x.id), time: d.toISOString().slice(0, 19).replace('T', ' '), rank_type: String(x.rarity), gacha_type: rngToApi[t] });
    }
  }
  const out = exportRngMoe(rows, '1302202179', banners).data.profiles['1'].stores['0'];
  // 欄位／順序與原檔一致（A 的 result 除外：站內沒有各池 A UP 名單，一律寫 0）
  for (const t of Object.keys(s0.items)) {
    assert.equal(out.items[t].length, s0.items[t].length);
    for (let i = 0; i < s0.items[t].length; i++) {
      const e = s0.items[t][i];
      const g = out.items[t][i];
      for (const k of ['uid', 'id', 'timestamp', 'rarity', 'gacha', 'gachaType', 'pity', 'no']) assert.equal(g[k], e[k], `${t} #${i} ${k}`);
      if (e.rarity === 4) assert.equal(g.result, e.result, `${t} #${i} S result`);
      else assert.equal(g.result, 0);
    }
  }
  assert.deepEqual(out.gachaTypes, s0.gachaTypes);
  assert.deepEqual(out.gachaBanners, s0.gachaBanners);
  // 固定欄位與原檔一致
  assert.equal(out.identityHash, s0.identityHash);
  assert.equal(out.scheduleFingerprint, s0.scheduleFingerprint);
  assert.deepEqual(out.share, s0.share);
  assert.deepEqual(out.itemAppend, s0.itemAppend);
});

test('exportCsv 欄位與 HoYo.Gacha 一致', () => {
  const csv = exportCsv([
    { uid: '1000000001', gacha_id: '0', gacha_type: '2001', item_id: '1601', count: '1', time: '2026-12-02 10:00:00', name: 'S', lang: 'zh-tw', item_type: '代理人', rank_type: '5', id: '20' },
  ]);
  assert.ok(csv.startsWith('uid,gacha_id,gacha_type,item_id,count,time,name,lang,item_type,rank_type,id'));
});

test('apiRecordToUigf：rank 原樣（絕區零 S=4 不 +1）、池對照、時間轉 UTC', () => {
  const rec = { uid: '1000000001', gacha_id: '0', item_id: '1601', count: '1', time: '2026-12-02 10:00:00', name: 'S', lang: 'zh-tw', item_type: '代理人', rank_type: '4', id: '99' };
  const out = apiRecordToUigf(rec, GAMES.nap.pools[1]);
  assert.equal(out.gacha_type, '2001');
  assert.equal(out.rank_type, '4');
  assert.equal(out.time, '2026-12-02 02:00:00');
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
  const meta = { 1601: { name: '挽晝', rank: 5, type: '代理人' } }; // 種子表 rank 是 UIGF 星級（S=5）
  const empty = {
    uid: '1000000001', gacha_id: '0', item_id: '1601', count: '1',
    time: '2026-12-02 10:00:00', name: '', lang: 'zh-tw', item_type: '', rank_type: '', id: '50',
  };
  const filled = apiRecordToUigf(empty, pool, meta);
  assert.equal(filled.name, '挽晝');
  assert.equal(filled.rank_type, '4'); // 種子表 UIGF 5 → 站內 API rank 4
  assert.equal(filled.item_type, '代理人');
  // 有值的欄位不被 metadata 蓋掉
  const full = apiRecordToUigf({ ...empty, name: '原本', rank_type: '3', item_type: '音擎', item_id: '1601' }, pool, meta);
  assert.equal(full.name, '原本');
  assert.equal(full.rank_type, '3'); // 官方 rank 原樣，不 +1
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

// ---- 顯示用函式（isS / sPulls / poolLabel / pityInfo / luckTitle）----

test('isSRecord：絕區零認 API rank 4 與 UIGF 5，原／鐵／鳴潮只認 5', () => {
  assert.equal(isSRecord({ rank_type: '4' }, 'nap'), true);
  assert.equal(isSRecord({ rank_type: '5' }, 'nap'), true);
  assert.equal(isSRecord({ rank_type: '3' }, 'nap'), false);
  assert.equal(isSRecord({ rank_type: '5' }, 'hk4e'), true);
  assert.equal(isSRecord({ rank_type: '4' }, 'hk4e'), false);
  // 原神千星奇域（1000 池）的金不算 S（齊定案：不計入 S 總數）
  assert.equal(isSRecord({ rank_type: '5', gacha_type: '1000' }, 'hk4e'), false);
  assert.equal(isSRecord({ rank_type: '5', gacha_type: '301' }, 'hk4e'), true);
  assert.equal(isSRecord({ rank_type: '5' }, 'ww'), true);
  assert.equal(isSRecord({ rank_type: '4' }, 'ww'), false);
  assert.equal(isSRecord({ rank_type: '4' }), false); // 不傳遊戲維持舊行為
});

test('sPulls：墊數按池分別算，舊到新', () => {
  const rows = [
    { id: '1', gacha_type: '2001', rank_type: '3', time: '2026-01-01 00:00:00' },
    { id: '2', gacha_type: '2003', rank_type: '3', time: '2026-01-01 00:00:01' },
    { id: '3', gacha_type: '2001', rank_type: '4', time: '2026-01-01 00:00:02' }, // nap S，墊 2
    { id: '4', gacha_type: '2001', rank_type: '3', time: '2026-01-01 00:00:03' },
    { id: '5', gacha_type: '2003', rank_type: '4', time: '2026-01-01 00:00:04' }, // 另一池的 S，墊 2
    { id: '6', gacha_type: '2001', rank_type: '4', time: '2026-01-01 00:00:05' }, // 墊 2（不是 5）
  ];
  const out = sPulls(rows, 'nap');
  assert.deepEqual(out.map((r) => [r.id, r.pity]), [['3', 2], ['5', 2], ['6', 2]]);
});

test('summarize：傳 gameId 時絕區零 rank 4 算 S；不傳維持舊行為', () => {
  const rows = [
    { id: '1', gacha_type: '2001', rank_type: '4', time: '2026-01-01 00:00:00' },
    { id: '2', gacha_type: '2001', rank_type: '2', time: '2026-01-02 00:00:00' },
  ];
  assert.equal(summarize(rows, 'nap').byPool['2001'].s, 1);
  assert.equal(summarize(rows, 'nap').byPool['2001'].pity, 1);
  assert.equal(summarize(rows).byPool['2001'].s, 0); // 不傳 gameId：只認 5
});

test('poolLabel：不歪池有名字，未知池顯示編號', () => {
  assert.equal(poolLabel('nap', '102'), '角色不歪池');
  assert.equal(poolLabel('nap', '103'), '音擎不歪池');
  assert.equal(poolLabel('nap', '2001'), '獨家');
  assert.equal(poolLabel('nap', '2002'), '音擎');
  assert.equal(poolLabel('nap', '2'), '獨家'); // 舊 API 型別也對照
  assert.equal(poolLabel('nap', '3'), '音擎');
  assert.equal(poolLabel('hk4e', '301'), '角色活動');
  assert.equal(poolLabel('hk4e', '302'), '武器活動');
  assert.equal(poolLabel('hk4e', '1000'), '千星奇遇');
  assert.equal(poolLabel('hkrpg', '11'), '角色活動');
  assert.equal(poolLabel('hkrpg', '12'), '光錐活動');
  assert.equal(poolLabel('hkrpg', '21'), '聯動角色');
  assert.equal(poolLabel('ww', '1'), '限定共鳴者');
  assert.equal(poolLabel('ww', '2'), '限定武器');
  assert.equal(poolLabel('ww', '3'), '常駐共鳴者');
  assert.equal(poolLabel('ww', '4'), '常駐武器'); // 鳴潮兩個常駐池，武器那個加後綴區分
  assert.equal(poolLabel('ww', '7'), '回歸');
  assert.equal(poolLabel('ww', '10'), '聯動角色');
  assert.equal(poolLabel('hk4e', '999'), '池 999');
});

test('pityInfo：保底數；條子三段色分段從每池保底去算（黃＝保底×2/3、紅＝保底×3/4），不寫死', () => {
  assert.deepEqual(pityInfo('nap', '2001'), { hard: 90, soft: 74, warm: 60, hot: 68 });
  assert.deepEqual(pityInfo('nap', '2002'), { hard: 80, soft: 64, warm: 53, hot: 60 });
  assert.deepEqual(pityInfo('hk4e', '301'), { hard: 90, soft: 74, warm: 60, hot: 68 });
  assert.deepEqual(pityInfo('hk4e', '1000'), { hard: 70, soft: 54, warm: 47, hot: 53 });
  assert.deepEqual(pityInfo('hkrpg', '2'), { hard: 50, soft: 34, warm: 33, hot: 38 });
  assert.deepEqual(pityInfo('hk4e', '100'), { hard: 20, soft: 4, warm: 13, hot: 15 });
  assert.deepEqual(pityInfo('ww', '1'), { hard: 80, soft: 64, warm: 53, hot: 60 });
  assert.deepEqual(pityInfo('ww', '5'), { hard: 50, soft: 34, warm: 33, hot: 38 });
  assert.deepEqual(pityInfo('ww', '10'), { hard: 80, soft: 64, warm: 53, hot: 60 });
  assert.equal(pityInfo('hk4e', '999'), null);
});

test('barPct：條長＝墊數／90（滿條＝90 抽），與池保底無關；白字不參與長度', () => {
  assert.equal(BAR_FULL_PULLS, 90);
  assert.equal(barPct(0), 0);
  assert.equal(barPct(45), 50);
  assert.equal(barPct(90), 100);
  assert.equal(barPct(120), 100); // 超過滿條不超出 100%
});

test('mergeTotalCostRows：歪＋大保底合併一條總花費（純顯示，不改統計）', () => {
  const row = (name, pity, cls) => ({ r: { name, pity }, cls });
  // 單 UP：照舊單列
  let out = mergeTotalCostRows([row('甲', 79, 'up')]);
  assert.deepEqual(out.map((x) => [x.r.name, x.total, x.hasOff]), [['甲', 79, false]]);
  // 歪76＋UP78＝154，頭像/名稱用 UP，含歪、明細舊到新
  out = mergeTotalCostRows([row('乙', 76, 'off'), row('甲', 78, 'up')]);
  assert.equal(out.length, 1);
  assert.equal(out[0].r.name, '甲');
  assert.equal(out[0].total, 154);
  assert.equal(out[0].hasOff, true);
  assert.deepEqual(out[0].parts.map((p) => [p.r.name, p.r.pity, p.cls]),
    [['乙', 76, 'off'], ['甲', 78, 'up']]);
  // 雙歪＋UP（原神武器定軌）：全加
  out = mergeTotalCostRows([row('乙', 70, 'off'), row('丙', 60, 'off'), row('甲', 50, 'up')]);
  assert.deepEqual(out.map((x) => [x.r.name, x.total]), [['甲', 180]]);
  // pending 歪在最後：保持單列，不消失也不合併
  out = mergeTotalCostRows([row('甲', 10, 'up'), row('乙', 80, 'off')]);
  assert.deepEqual(out.map((x) => [x.r.name, x.total, x.hasOff]),
    [['甲', 10, false], ['乙', 80, true]]);
  // unknown 中斷累積：它之前的 pending 歪先單列，之後的 UP 不吃前面的歪
  out = mergeTotalCostRows([row('乙', 80, 'off'), row('丁', 30, 'unknown'), row('甲', 20, 'up')]);
  assert.deepEqual(out.map((x) => [x.r.name, x.total]),
    [['乙', 80], ['丁', 30], ['甲', 20]]);
  // null（非限定池判定）同 unknown：單列中斷
  out = mergeTotalCostRows([row('乙', 80, 'off'), row('丁', 30, null)]);
  assert.deepEqual(out.map((x) => [x.r.name, x.total]), [['乙', 80], ['丁', 30]]);
  // 順序：輸出舊到新（viewer 再 reverse 成新到舊），連續 UP 不互吃
  out = mergeTotalCostRows([
    row('甲', 79, 'up'), row('乙', 78, 'off'), row('丙', 16, 'up'), row('丁', 6, 'up'),
  ]);
  assert.deepEqual(out.map((x) => [x.r.name, x.total]),
    [['甲', 79], ['丙', 94], ['丁', 6]]);
  assert.deepEqual(mergeTotalCostRows([]), []);
  // 總花費滿條 180（2×90），超過截 100%
  assert.equal(TOTAL_COST_BAR_FULL_PULLS, 180);
  assert.equal(totalCostBarPct(90), 50);
  assert.equal(totalCostBarPct(180), 100);
  assert.equal(totalCostBarPct(200), 100);
});

test('總花費切換接線：取代全部／UP／歪篩選，狀態存 localStorage', () => {
  const viewer = readWeb('viewer.mjs');
  assert.ok(viewer.includes('data-total-cost'), '總花費切換按鈕須在');
  assert.ok(viewer.includes('總花費'), '切換標籤須為總花費');
  assert.ok(viewer.includes("localStorage.getItem(TOTAL_COST_KEY)"), '狀態須讀 localStorage');
  assert.ok(viewer.includes("'chigacha-total-cost'"), 'localStorage key 須固定');
  assert.ok(viewer.includes('mergeTotalCostRows'), 'viewer 須用合併純函式');
  assert.ok(!viewer.includes('data-cls'), '舊全部／UP／歪篩選須拿掉');
  assert.ok(!viewer.includes('cls-filter'), '舊篩選 class 須拿掉');
  assert.ok(!viewer.includes('filter.cls'), '舊篩選 state 須拿掉');
  const css = readWeb('viewer.css');
  assert.ok(css.includes('.total-toggle button.on'), '切換開狀態樣式須在');
  assert.ok(!css.includes('.cls-filter'), '舊篩選樣式須拿掉');
});

test('luckTitle：每 UP 平均對應的歐氣稱號（期望絕對偏移、浮動分段）', () => {
  // 原鐵絕期望 93.4：≤83.4 小歐皇、≤103.4 平平、≤118.4 小非酋、>118.4 大非酋
  assert.equal(luckTitle(80, 'hk4e'), '小歐皇');
  assert.equal(luckTitle(88.9, 'hk4e'), '歐氣平平');
  assert.equal(luckTitle(103, 'hkrpg'), '歐氣平平');
  assert.equal(luckTitle(104, 'nap'), '小非酋');
  assert.equal(luckTitle(118, 'nap'), '小非酋');
  assert.equal(luckTitle(119, 'nap'), '大非酋');
  // 鳴潮期望 81.2：≤71.2 小歐皇、≤91.2 平平、≤106.2 小非酋、>106.2 大非酋
  assert.equal(luckTitle(71, 'ww'), '小歐皇');
  assert.equal(luckTitle(85, 'ww'), '歐氣平平');
  assert.equal(luckTitle(100, 'ww'), '小非酋');
  assert.equal(luckTitle(115.6, 'ww'), '大非酋');
  assert.equal(luckTitle(null, 'hk4e'), '—');
});

test('toTaipeiTime：檔案時間是 UTC-8，台北時間 = 檔案時間 +16h', () => {
  // 柚葉 2025-07-15 19:28（檔）→ 台北 2025-07-16 11:28（2.1 開服 11:00 後）
  assert.equal(toTaipeiTime('2025-07-15 19:28:28'), '2025-07-16 11:28:28');
  // 愛芮 2026-03-03 20:02（檔）→ 台北 2026-03-04 12:02（卡池 12:00 開後 2 分鐘）
  assert.equal(toTaipeiTime('2026-03-03 20:02:00'), '2026-03-04 12:02:00');
  assert.equal(toTaipeiTime('不是時間'), '不是時間');
});

// ---- UP/歪判定 ----

test('classifyLimitedPull：最新開始的卡池為準，UP 在列就是 UP', () => {
  const index = buildBannerIndex({
    nap: [
      { type: 2001, start: '2025-07-16 06:00:00', end: '2025-08-06 11:59:59', up: ['1411', '1091'] },
      { type: 2001, start: '2025-08-06 12:00:00', end: '2025-09-03 14:59:59', up: ['1111'] },
    ],
  });
  // 柚葉 1411：檔案時間 2025-07-15 19:28 → 台北 07-16 11:28，落在 2.1 卡池 → UP
  assert.equal(classifyLimitedPull(index, 'nap', '2001', '1411', '2025-07-15 19:28:28'), 'up');
  // 同一卡池抽到非 UP → 歪
  assert.equal(classifyLimitedPull(index, 'nap', '2001', '1181', '2025-07-20 10:00:00'), 'off');
  // 卡池開始前（且無更早的卡池）→ 未判定
  assert.equal(classifyLimitedPull(index, 'nap', '2001', '1411', '2025-07-01 10:00:00'), 'unknown');
  // 沒有該遊戲的卡池資料 → 未判定
  assert.equal(classifyLimitedPull(index, 'hk4e', '301', '10000140', '2026-09-23 15:37:11'), 'unknown');
});

test('classifyLimitedPull：絕區不歪池（102／103）出的 S 一律是 UP，不查卡池表', () => {
  // 102 卡池表裡只有 1411／1091，抽到不在表上的 1181 仍是 UP（復刻跟 UP 是同一池，不可能歪）
  const index = buildBannerIndex({
    nap: [
      { type: 102, start: '2026-01-21 12:00:00', end: '2026-02-05 14:59:59', up: ['1401', '1381', '1311'] },
      { type: 103, start: '2026-01-21 12:00:00', end: '2026-02-05 14:59:59', up: ['14140', '14138', '14131'] },
    ],
  });
  assert.equal(classifyLimitedPull(index, 'nap', '102', '1181', '2026-01-25 12:00:00'), 'up');
  assert.equal(classifyLimitedPull(index, 'nap', '103', '14109', '2026-01-25 12:30:00'), 'up');
  // 連卡池資料都沒有也不回 unknown：不歪池不需要卡池表
  assert.equal(classifyLimitedPull({}, 'nap', '102', '1181', '2026-01-25 12:00:00'), 'up');
  // 獨家池仍照卡池表判（對照組）
  assert.equal(classifyLimitedPull(index, 'nap', '2001', '1181', '2026-01-25 12:00:00'), 'unknown');
});

test('classifyLimitedPull：原神 301 紀錄含 400 池的 UP（兩個並行角色池併著看）', () => {
  const index = buildBannerIndex({
    hk4e: [
      { type: 301, start: '2024-06-05 06:00:00', end: '2024-06-25 17:59:00', up: ['10000098'] },
      { type: 400, start: '2024-06-05 06:00:00', end: '2024-06-25 17:59:00', up: ['10000078'] },
      { type: 301, start: '2024-06-25 18:00:00', end: '2024-07-16 14:59:59', up: ['10000102'] },
      { type: 400, start: '2024-06-25 18:00:00', end: '2024-07-16 14:59:59', up: ['10000089'] },
    ],
  });
  // 艾爾海森 10000078：2024-06-25 抽（檔），是 400 池 UP，不是歪
  assert.equal(classifyLimitedPull(index, 'hk4e', '301', '10000078', '2024-06-25 00:12:00'), 'up');
  // 克洛琳德 10000098：同一時段 301 池 UP
  assert.equal(classifyLimitedPull(index, 'hk4e', '301', '10000098', '2024-06-25 00:14:00'), 'up');
  // 芙寧娜 10000089：下半 400 池 UP，不是歪
  assert.equal(classifyLimitedPull(index, 'hk4e', '301', '10000089', '2024-07-13 15:22:38'), 'up');
  // 常駐角仍是歪
  assert.equal(classifyLimitedPull(index, 'hk4e', '301', '10000069', '2024-06-25 01:22:35'), 'off');
  // 真的 400 紀錄仍只對 400 的表
  assert.equal(classifyLimitedPull(index, 'hk4e', '400', '10000078', '2024-06-25 00:12:00'), 'up');
  assert.equal(classifyLimitedPull(index, 'hk4e', '400', '10000098', '2024-06-25 00:14:00'), 'off');
});

// ---- 三份真實檔案 ----

test('真實檔案：總數與各池 S 數、現墊與資料檔一致（不寫死會變的數字）', () => {
  // 總數／S 數／現墊隨同步增加：驗 summarize 與逐筆重算一致，
  // 另保留已驗證的歷史下限（總數與 S 數只增不減，跌破代表資料被誤刪）。
  const check = (file, gameId, uid, minTotal, minS) => {
    const parsed = parseImportFile(readWeb(file), file, gameId);
    assert.equal(parsed.uid, uid);
    const sum = summarize(parsed.records, gameId);
    assert.equal(sum.total, parsed.records.length);
    assert.ok(sum.total >= minTotal, `${file} 總數 ${sum.total} 低於已驗證下限 ${minTotal}`);
    assert.equal(sum.s, parsed.records.filter((r) => isSRecord(r, gameId)).length);
    assert.ok(sum.s >= minS, `${file} S 數 ${sum.s} 低於已驗證下限 ${minS}`);
    // 各池 count／s／pity 逐池重算，且分池加總＝總數
    let poolTotal = 0;
    for (const [gt, p] of Object.entries(sum.byPool)) {
      const rows = parsed.records.filter((r) => String(r.gacha_type) === gt);
      poolTotal += p.count;
      assert.equal(p.count, rows.length, `${file} 池 ${gt} count`);
      assert.equal(p.s, rows.filter((r) => isSRecord(r, gameId)).length, `${file} 池 ${gt} s`);
      let pity = 0;
      for (const r of sortRecordsDesc(rows)) {
        if (isSRecord(r, gameId)) break;
        pity += 1;
      }
      assert.equal(p.pity, pity, `${file} 池 ${gt} pity`);
    }
    assert.equal(poolTotal, sum.total);
    return { parsed, sum };
  };
  check('data-genshin.json', 'hk4e', '888918815', 1896, 29); // 千星奇域 3 金不算 S
  check('data-hsr.json', 'hkrpg', '828342901', 3477, 55);
  const { sum: zzzSum } = check('data-zzz.json', 'nap', '1302202179', 3492, 59);
  assert.deepEqual([zzzSum.byPool['102'].count, zzzSum.byPool['102'].s], [20, 0]); // 不歪池已結束，不再增加
  assert.deepEqual([zzzSum.byPool['103'].count, zzzSum.byPool['103'].s], [20, 0]);
  const { sum: wwSum } = check('data-ww.json', 'ww', '700040763', 1442, 23);
  // 新手／新手自選／回歸 0 抽（summarize 的 byPool 只含有的紀錄的池，0 抽池用 poolStats 看）
  assert.deepEqual(poolStats(wwSum.byPool, '5'), { count: 0, s: 0, pity: 0 });
  assert.deepEqual(poolStats(wwSum.byPool, '6'), { count: 0, s: 0, pity: 0 });
  assert.deepEqual(poolStats(wwSum.byPool, '7'), { count: 0, s: 0, pity: 0 });
});

test('真實檔案：關鍵墊數（崩鐵大黑塔／長夜月／布洛妮婭、絕區雅／嘉音／薇薇安／菲歐妮、鳴潮安可／椿／凌陽／珂萊塔／守岸人／卡提西婭／維里奈／千咲／鑒心／愛彌斯／琳奈／緋雪／卡卡羅／莫寧／不屈命定之冠／永遠的啟明星／浩境粼光／聯動凌陽／露西／千古洑流）', () => {
  const gi = parseImportFile(readWeb('data-genshin.json'), 'data-genshin.json', 'hk4e');
  const giS = sPulls(gi.records, 'hk4e');
  const pityOn = (list, itemId, date) => list.find((r) => r.item_id === itemId && r.time.startsWith(date))?.pity;
  // 原神千星奇域 3 金（艾梅莉埃／娜維婭）不算 S，不出現在 S 清單裡
  assert.equal(pityOn(giS, '10000099', '2025-12-29'), undefined);
  assert.equal(pityOn(giS, '10000091', '2026-01-21'), undefined);
  assert.equal(pityOn(giS, '10000091', '2026-06-14'), undefined);

  const hsr = parseImportFile(readWeb('data-hsr.json'), 'data-hsr.json', 'hkrpg');
  const hsrS = sPulls(hsr.records, 'hkrpg');
  assert.equal(pityOn(hsrS, '1413', '2025-09-24'), 75); // 長夜月
  assert.equal(pityOn(hsrS, '1415', '2025-11-05'), 53); // 昔漣（首次 UP 日 2025-11-05）
  assert.equal(pityOn(hsrS, '1101', '2025-10-20'), 82); // 布洛妮婭（齊確認改到昔漣之前）
  assert.equal(pityOn(hsrS, '1101', '2026-02-26'), 77); // 布洛妮婭（歪，爻光前）
  assert.equal(pityOn(hsrS, '1401', '2025-01-15'), 75); // 大黑塔

  const zzz = parseImportFile(readWeb('data-zzz.json'), 'data-zzz.json', 'nap');
  const zzzS = sPulls(zzz.records, 'nap');
  assert.equal(pityOn(zzzS, '1091', '2024-12-18'), 75); // 雅（時間照新匯出檔還原；與微信一致）
  assert.equal(pityOn(zzzS, '1311', '2025-01-22'), 75); // 耀嘉音（時間照新匯出檔還原；與微信一致）
  assert.equal(pityOn(zzzS, '1331', '2025-04-23'), 75); // 薇薇安（時間照新匯出檔還原；與微信一致）
  assert.equal(pityOn(zzzS, '1641', '2026-10-21'), 43); // 菲歐妮（時間照新匯出檔還原；與微信一致）
  assert.equal(pityOn(zzzS, '1601', '2026-12-02'), 76); // 挽晝（時間照新匯出檔還原；最新獨家 S）
  assert.equal(pityOn(zzzS, '14158', '2026-07-29'), 27); // 空羽復歸之詩（時間照新匯出檔還原；與微信一致）
  assert.equal(pityOn(zzzS, '1141', '2025-12-05'), 75); // 常駐萊卡恩（時間照新匯出檔還原；微信 155 是缺燃獄齒輪時的舊數，80＋75）
  assert.equal(pityOn(zzzS, '1141', '2026-12-02'), 19); // 萊卡恩（獨家歪，時間照新匯出檔還原）
  assert.equal(pityOn(zzzS, '54023', '2026-07-29'), 71); // 艾瑞兒（時間照新匯出檔還原；與微信一致）
  assert.equal(pityOn(zzzS, '1371', '2025-06-06'), 76); // 儀玄（時間照新匯出檔還原；與微信一致）
  assert.equal(pityOn(zzzS, '1391', '2025-06-25'), 42); // 橘福福（時間照新匯出檔還原；與微信一致）
  assert.equal(pityOn(zzzS, '14160', '2026-12-02'), 66); // 蜃炎夢火（時間照新匯出檔還原；最新音擎 S）
  assert.equal(pityOn(zzzS, '54022', '2026-12-02'), 69); // 超極傑克（時間照新匯出檔還原；最新邦布 S）
  assert.equal(pityOn(zzzS, '54024', '2026-12-02'), 68); // 夢遊布（時間照新匯出檔還原）
  assert.equal(pityOn(zzzS, '14110', '2025-07-27'), 80); // 燃獄齒輪（時間照新匯出檔還原）
  assert.equal(pityOn(zzzS, '14109', '2024-12-18'), 4); // 霰落星殿（齊 12/5 確認改到星見雅首次 UP 日，時間不跟新檔走；前面 3 抽 B 12008／12013／12005 也留在同一時間，所以墊數 4）

  // 鳴潮：時間是 UTC-8 存檔（WuWaTracker 原檔 UTC 減 8 小時），日期以存檔時間為準
  const ww = parseImportFile(readWeb('data-ww.json'), 'data-ww.json', 'ww');
  const wwS = sPulls(ww.records, 'ww');
  assert.equal(pityOn(wwS, '1203', '2024-07-22'), 29); // 安可（長離池，歪）
  assert.equal(pityOn(wwS, '1603', '2024-12-02'), 76); // 椿（UP）
  assert.equal(pityOn(wwS, '1104', '2025-01-02'), 70); // 凌陽（卡提西婭池，歪）
  assert.equal(pityOn(wwS, '1107', '2025-01-02'), 71); // 珂萊塔（UP；1107 原被誤寫為卡提西婭）
  assert.equal(pityOn(wwS, '1104', '2025-03-26'), 68); // 凌陽（坎特蕾拉池，歪）
  assert.equal(pityOn(wwS, '1505', '2025-04-16'), 26); // 守岸人（UP）
  assert.equal(pityOn(wwS, '1409', '2025-06-11'), 68); // 卡提西婭（UP）
  assert.equal(pityOn(wwS, '1503', '2025-07-02'), 24); // 維里奈（弗洛洛池，歪）
  assert.equal(pityOn(wwS, '1508', '2025-11-19'), 75); // 千咲（UP）
  assert.equal(pityOn(wwS, '1405', '2026-01-14'), 71); // 鑒心（莫寧池，歪）
  assert.equal(pityOn(wwS, '1210', '2026-02-04'), 70); // 愛彌斯（UP）
  assert.equal(pityOn(wwS, '1405', '2026-02-25'), 12); // 鑒心（珂萊塔復刻池，歪）
  assert.equal(pityOn(wwS, '1509', '2026-04-08'), 70); // 琳奈（UP）
  assert.equal(pityOn(wwS, '1104', '2026-04-09'), 67); // 凌陽（琳奈池，歪）
  assert.equal(pityOn(wwS, '1108', '2026-04-29'), 73); // 緋雪（UP）
  assert.equal(pityOn(wwS, '1301', '2026-04-30'), 73); // 卡卡羅（緋雪池，歪）
  assert.equal(pityOn(wwS, '1209', '2026-05-01'), 70); // 莫寧（UP）
  assert.equal(pityOn(wwS, '21020056', '2025-06-11'), 70); // 不屈命定之冠（卡提西婭專武）
  assert.equal(pityOn(wwS, '21020076', '2026-02-04'), 71); // 永遠的啟明星（愛彌斯專武）
  assert.equal(pityOn(wwS, '21010015', '2026-06-02'), 70); // 浩境粼光（常駐武器；截圖頭像比對）
  assert.equal(pityOn(wwS, '1104', '2026-06-08'), 4); // 凌陽（聯動角色；齊 12/7 更正，原誤記麗貝卡）
  assert.equal(pityOn(wwS, '1511', '2026-06-20'), 72); // 露西（聯動角色）
  assert.equal(pityOn(wwS, '21020015', '2024-12-05'), 18); // 千古洑流（常駐武器）
});

test('真實檔案：限定池不歪率（全部可判定，零未判定；數字不寫死）', () => {
  // UP／歪／50/50 次數隨新出金增加：驗零未判定、內部一致與已驗證歷史下限。
  const index = buildBannerIndex(JSON.parse(readWeb('banners.json')));
  const atLeast = (actual, min, label) => assert.ok(actual >= min, `${label} ${actual} 低於已驗證下限 ${min}`);
  const checkChar = (lim, min) => {
    assert.equal(lim.char.unknown, 0);
    atLeast(lim.char.up, min.up, 'char.up');
    atLeast(lim.char.off, min.off, 'char.off');
    atLeast(lim.char.fiftyWin, min.fiftyWin, 'char.fiftyWin');
    atLeast(lim.char.fifty, min.fifty, 'char.fifty');
    assert.equal(lim.char.winRate, lim.char.fiftyWin / lim.char.fifty);
    atLeast(lim.char.maxUpStreak, min.maxUpStreak, 'char.maxUpStreak');
    atLeast(lim.char.maxOffStreak, min.maxOffStreak, 'char.maxOffStreak');
  };

  const gi = parseImportFile(readWeb('data-genshin.json'), 'data-genshin.json', 'hk4e');
  const giLim = limitedStats(gi.records, 'hk4e', index);
  checkChar(giLim, { up: 16, off: 8, fiftyWin: 8, fifty: 16, maxUpStreak: 4, maxOffStreak: 5 });
  if (giLim.weapon.s === 0) assert.equal(giLim.weapon.upAvg, null); // 沒有武器紀錄，每武器 UP 平均顯示 —

  const hsr = parseImportFile(readWeb('data-hsr.json'), 'data-hsr.json', 'hkrpg');
  const hsrLim = limitedStats(hsr.records, 'hkrpg', index);
  // 只算主池 11／12：聯動池 21／22 不計入
  checkChar(hsrLim, { up: 22, off: 13, fiftyWin: 9, fifty: 22, maxUpStreak: 4, maxOffStreak: 6 });
  assert.equal(hsrLim.weapon.unknown, 0);
  atLeast(hsrLim.weapon.up, 2, 'hsr weapon.up');
  atLeast(hsrLim.weapon.off, 2, 'hsr weapon.off');
  atLeast(hsrLim.weapon.fiftyWin, 1, 'hsr weapon.fiftyWin');
  atLeast(hsrLim.weapon.fifty, 3, 'hsr weapon.fifty');
  // 每武器 UP 平均＝光錐池總抽數／UP 數（定義不變，數字隨紀錄推導）
  assert.equal(hsrLim.weapon.upAvg, summarize(hsr.records, 'hkrpg').byPool['12'].count / hsrLim.weapon.up);

  const zzz = parseImportFile(readWeb('data-zzz.json'), 'data-zzz.json', 'nap');
  const zzzLim = limitedStats(zzz.records, 'nap', index);
  checkChar(zzzLim, { up: 17, off: 10, fiftyWin: 7, fifty: 17, maxUpStreak: 3, maxOffStreak: 4 });
  assert.equal(zzzLim.weapon.unknown, 0);
  atLeast(zzzLim.weapon.up, 8, 'zzz weapon.up');
  atLeast(zzzLim.weapon.fiftyWin, 8, 'zzz weapon.fiftyWin');
  atLeast(zzzLim.weapon.fifty, 8, 'zzz weapon.fifty');
  assert.equal(zzzLim.weapon.upAvg, summarize(zzz.records, 'nap').byPool['2002'].count / zzzLim.weapon.up);

  const ww = parseImportFile(readWeb('data-ww.json'), 'data-ww.json', 'ww');
  const wwLim = limitedStats(ww.records, 'ww', index);
  checkChar(wwLim, { up: 9, off: 8, fiftyWin: 1, fifty: 9, maxUpStreak: 1, maxOffStreak: 5 });
  assert.equal(wwLim.weapon.unknown, 0);
  atLeast(wwLim.weapon.up, 2, 'ww weapon.up');
  assert.deepEqual([wwLim.weapon.fiftyWin, wwLim.weapon.fifty], [0, 0]); // 限定武器 100% 當期、沒有 50/50，不計不歪率
  assert.equal(wwLim.weapon.winRate, null); // 鳴潮武器不歪率那格直接刪掉，100.0% 沒意義
  assert.equal(wwLim.weapon.upAvg, summarize(ww.records, 'ww').byPool['2'].count / wwLim.weapon.up);
});

test('limitedStats：不歪率只算小保底（50/50），大保底必 UP 的不計入', () => {
  const index = buildBannerIndex({ hk4e: [{ type: 301, start: '2024-01-01 00:00:00', up: ['10000001'] }] });
  const mk = (itemId, time, id) => ({ gacha_type: '301', item_id: itemId, time, rank_type: '5', id });
  const recs = [
    mk('10000001', '2024-01-02 00:00:00', '1'), // UP：50/50 勝
    mk('10000002', '2024-01-03 00:00:00', '2'), // 歪：50/50 輸
    mk('10000001', '2024-01-04 00:00:00', '3'), // UP：大保底，不計入
    mk('10000001', '2024-01-05 00:00:00', '4'), // UP：50/50 勝
    mk('10000002', '2024-01-06 00:00:00', '5'), // 歪：50/50 輸
    mk('10000001', '2024-01-07 00:00:00', '6'), // UP：大保底，不計入
  ];
  const lim = limitedStats(recs, 'hk4e', index);
  assert.deepEqual([lim.char.up, lim.char.off, lim.char.unknown], [4, 2, 0]);
  assert.deepEqual([lim.char.fiftyWin, lim.char.fifty], [2, 4]);
  assert.equal(lim.char.winRate, 2 / 4); // 舊算法會算成 4／6＝66.7%
});

test('multiGoldStats：限定池間隔<10抽連出，雙金／三金分開計', () => {
  // 真實檔案：雙金次數只增不減，驗已驗證歷史下限（原神 3、崩鐵 3 含聯動池 1、絕區 1）
  const gi = parseImportFile(readWeb('data-genshin.json'), 'data-genshin.json', 'hk4e');
  assert.ok((multiGoldStats(gi.records, 'hk4e')[2] || 0) >= 3);
  const hsr = parseImportFile(readWeb('data-hsr.json'), 'data-hsr.json', 'hkrpg');
  assert.ok((multiGoldStats(hsr.records, 'hkrpg')[2] || 0) >= 3);
  const zzz = parseImportFile(readWeb('data-zzz.json'), 'data-zzz.json', 'nap');
  assert.ok((multiGoldStats(zzz.records, 'nap')[2] || 0) >= 1);
  // 合成：間隔 3、5 連出三金算一次三金；間隔正好 10 不算
  const mk = (time, id, rank = '5') => ({ gacha_type: '301', item_id: '10000001', time, rank_type: rank, id });
  const recs = [mk('2024-01-01 00:00:00', '1')];
  let t = 2;
  for (let i = 0; i < 2; i++) recs.push(mk(`2024-01-01 00:00:${String(t++).padStart(2, '0')}`, String(t), '3'));
  recs.push(mk('2024-01-01 00:01:00', '10')); // 間隔 3
  for (let i = 0; i < 4; i++) recs.push(mk(`2024-01-01 00:02:${String(t++).padStart(2, '0')}`, String(20 + t), '3'));
  recs.push(mk('2024-01-01 00:03:00', '30')); // 間隔 5 → 三金
  for (let i = 0; i < 9; i++) recs.push(mk(`2024-01-01 00:04:${String(t++).padStart(2, '0')}`, String(40 + t), '3'));
  recs.push(mk('2024-01-01 00:05:00', '60')); // 間隔 10，不算
  assert.deepEqual(multiGoldStats(recs, 'hk4e'), { 3: 1 });
});

test('limitedStats：連歪＝連續輸掉小保底的次數，大保底 UP 不打斷', () => {
  const index = buildBannerIndex({ hk4e: [{ type: 301, start: '2024-01-01 00:00:00', up: ['10000001'] }] });
  const mk = (itemId, time, id) => ({ gacha_type: '301', item_id: itemId, time, rank_type: '5', id });
  const recs = [
    mk('10000002', '2024-01-02 00:00:00', '1'), // 歪：50/50 輸（第 1 次）
    mk('10000001', '2024-01-03 00:00:00', '2'), // UP：大保底，不打斷連歪
    mk('10000002', '2024-01-04 00:00:00', '3'), // 歪：50/50 輸（第 2 次）
    mk('10000001', '2024-01-05 00:00:00', '4'), // UP：大保底，不打斷連歪
    mk('10000002', '2024-01-06 00:00:00', '5'), // 歪：50/50 輸（第 3 次）
    mk('10000001', '2024-01-07 00:00:00', '6'), // UP：大保底
    mk('10000001', '2024-01-08 00:00:00', '7'), // UP：50/50 勝，連歪歸零
  ];
  const lim = limitedStats(recs, 'hk4e', index);
  assert.equal(lim.char.maxOffStreak, 3); // 舊算法算連續歪金，只會是 1
  assert.equal(lim.char.maxUpStreak, 1); // 最後兩隻 UP 是「大保底 UP＋50/50 勝」：大保底 UP 屬於前一組歪，不計入連 UP
});

test('真實檔案：重複匯入不增加（按 id 去重），匯入時 metadata 補名不動 rank', () => {
  const zzz = parseImportFile(readWeb('data-zzz.json'), 'data-zzz.json', 'nap');
  const again = mergeRecords(zzz.records, zzz.records, zzz.uid);
  assert.equal(again.added, 0);
  assert.equal(again.merged.length, zzz.records.length);

  const meta = JSON.parse(readWeb('metadata-nap.json'));
  const withMeta = parseImportFile(readWeb('data-zzz.json'), 'data-zzz.json', 'nap', { metadata: meta });
  const yih = withMeta.records.find((r) => r.item_id === '1371' && r.rank_type === '4');
  assert.equal(yih.name, '儀玄'); // metadata 補名
  assert.equal(yih.rank_type, '4'); // rank 不動（絕區零匯入檔本來就是 API rank）
  assert.equal(withMeta.records.find((r) => r.item_id === '14158').name, '空羽復歸之詩');
});

// ---- 全部池子都要顯示（0 抽的池不能省略）----
test('orderedPools：只含部分池的紀錄也要列出全部池（含 0 抽的）', () => {
  const recs = [
    { gacha_type: '301', time: '2024-01-01 00:00:00', rank_type: '5', id: '1' },
    { gacha_type: '200', time: '2024-01-02 00:00:00', rank_type: '3', id: '2' },
  ];
  // 原神：紀錄只有 301／200，也要列出 302／500／100／1000
  assert.deepEqual(
    orderedPools('hk4e', recs, ['301', '302', '200', '500', '100', '1000']),
    ['301', '302', '200', '500', '100', '1000'],
  );
  // 崩鐵：沒有任何紀錄也要列出全部 6 池（含聯動 21／22）
  assert.deepEqual(
    orderedPools('hkrpg', [], ['11', '12', '1', '2', '21', '22']),
    ['11', '12', '1', '2', '21', '22'],
  );
  // 絕區：沒有任何紀錄也要列出全部 6 池（含不歪池 102／103）
  assert.deepEqual(
    orderedPools('nap', [], ['2001', '2002', '2003', '3001', '102', '103']),
    ['2001', '2002', '2003', '3001', '102', '103'],
  );
});

test('orderedPools：紀錄裡的新池（設定還沒補）不會消失，排在最後', () => {
  const recs = [{ gacha_type: '999', time: '2024-01-01 00:00:00', rank_type: '3', id: '1' }];
  const pools = orderedPools('hk4e', recs, ['301', '302', '200', '500', '100', '1000']);
  assert.equal(pools[pools.length - 1], '999');
  assert.equal(pools.length, 7);
});

test('orderedPools：真實檔案——四款的池子全列出，且每池都有名稱與保底數', () => {
  const manifest = JSON.parse(readWeb('games.json'));
  const orderOf = (id) => manifest.games.find((g) => g.id === id).pools;
  for (const [game, file] of [['hk4e', 'data-genshin.json'], ['hkrpg', 'data-hsr.json'], ['nap', 'data-zzz.json'], ['ww', 'data-ww.json']]) {
    const parsed = parseImportFile(readWeb(file), file, game);
    const pools = orderedPools(game, parsed.records, orderOf(game));
    const inRecords = [...new Set(parsed.records.map((r) => String(r.gacha_type)))];
    for (const p of inRecords) assert.ok(pools.includes(p), `${game} 紀錄裡的池 ${p} 必須列出`);
    for (const p of GAMES[game].pools.map((x) => String(x.uigf))) assert.ok(pools.includes(p), `${game} 標準池 ${p} 必須列出`);
    for (const p of pools) {
      assert.notEqual(poolLabel(game, p), `池 ${p}`, `${game} 池 ${p} 必須有名稱`);
      assert.ok(pityInfo(game, p), `${game} 池 ${p} 必須有保底數`);
    }
  }
  // 目前已知的 0 抽池：原神新手／武器／集錄（崩鐵聯動 21／22 自 2026-12-05 起有紀錄）
  const gi = parseImportFile(readWeb('data-genshin.json'), 'data-genshin.json', 'hk4e');
  const giPools = orderedPools('hk4e', gi.records, orderOf('hk4e'));
  for (const p of ['100', '302', '500']) assert.ok(giPools.includes(p));
  const hsr = parseImportFile(readWeb('data-hsr.json'), 'data-hsr.json', 'hkrpg');
  const hsrPools = orderedPools('hkrpg', hsr.records, orderOf('hkrpg'));
  for (const p of ['21', '22']) assert.ok(hsrPools.includes(p));
  // 鳴潮：新手／新手自選／回歸 0 抽也要列出
  const ww = parseImportFile(readWeb('data-ww.json'), 'data-ww.json', 'ww');
  const wwPools = orderedPools('ww', ww.records, orderOf('ww'));
  assert.deepEqual(wwPools, ['1', '2', '3', '4', '5', '6', '7', '10']);
});

test('poolStats：0 抽的池回 0 值，不回 undefined', () => {
  const byPool = { 301: { count: 10, s: 1, pity: 3 } };
  assert.deepEqual(poolStats(byPool, '302'), { count: 0, s: 0, pity: 0 });
  assert.deepEqual(poolStats(byPool, '301'), { count: 10, s: 1, pity: 3 });
  assert.deepEqual(poolStats({}, '200'), { count: 0, s: 0, pity: 0 });
});

test('summarizeGame：解析 JSON 直接回摘要（首頁／設定頁用）', () => {
  const fake = JSON.stringify({
    info: { uid: '123', export_app: 'x', version: 'v4.0' },
    hk4e: { uid: '123', list: [
      { uid: '123', gacha_type: '301', item_id: '1001', id: '1', time: '2024-01-01 00:00:00', rank_type: '5', count: '1', name: 'A', item_type: '角色', lang: 'zh-tw' },
      { uid: '123', gacha_type: '301', item_id: '2001', id: '2', time: '2024-01-02 00:00:00', rank_type: '3', count: '1', name: 'B', item_type: '角色', lang: 'zh-tw' },
    ] },
  });
  assert.deepEqual(summarizeGame(fake, 'f.json', 'hk4e'), { uid: '123', total: 2, s: 1, avgPity: 2 });
  // 真實檔案：與 parseImportFile＋summarize 交叉一致，總數不寫死（隨同步增加）
  for (const [file, gameId, minTotal, minS] of [
    ['data-genshin.json', 'hk4e', 1896, 29], // 千星奇域 3 金不算 S
    ['data-zzz.json', 'nap', 3492, 59],
    ['data-ww.json', 'ww', 1442, 23],
  ]) {
    const summary = summarizeGame(readWeb(file), file, gameId);
    const parsed = parseImportFile(readWeb(file), file, gameId);
    const sum = summarize(parsed.records, gameId);
    assert.deepEqual([summary.uid, summary.total, summary.s], [parsed.uid, sum.total, sum.s]);
    assert.ok(summary.total >= minTotal && summary.s >= minS);
  }
  assert.equal(summarizeGame(readWeb('data-ww.json'), 'data-ww.json', 'ww').uid, '700040763');
});

// ---- 貼連結讀取補齊（2026-12-06）：原千星奇遇、鐵聯動池、絕 102/103、鳴潮 Convene 連結 ----

test('GAMES 池子：原神千星奇遇 1000、崩鐵聯動池 21/22、絕區 102/103 都在連結抓取池裡', () => {
  const beyond = GAMES.hk4e.pools.find((p) => p.api === 1000);
  assert.equal(beyond.uigf, 1000);
  assert.equal(beyond.endpoint, 'beyond');
  assert.equal(GAMES.hkrpg.pools.find((p) => p.api === 21).endpoint, 'ld');
  assert.equal(GAMES.hkrpg.pools.find((p) => p.api === 22).endpoint, 'ld');
  assert.equal(GAMES.nap.pools.find((p) => p.api === 102).uigf, 102);
  assert.equal(GAMES.nap.pools.find((p) => p.api === 103).uigf, 103);
});

test('buildApiUrl：原神千星奇遇走 getBeyondGachaLog、崩鐵聯動池走 getLdGachaLog（數字呼叫向下相容）', () => {
  const gi = parseGachaUrl(`https://gs.hoyoverse.com/genshin/event/e20190909gacha-v3/index.html?authkey_ver=1&sign_type=2&auth_appid=webview_gacha&lang=zh-tw&region=prod_gf_jp&game_biz=hk4e_global&authkey=${FAKE_KEY}#/info`);
  const beyond = GAMES.hk4e.pools.find((p) => p.api === 1000);
  const url1000 = buildApiUrl(gi, beyond, '0');
  assert.ok(url1000.startsWith('https://public-operation-hk4e-sg.hoyoverse.com/gacha_info/api/getBeyondGachaLog?'));
  assert.equal(new URL(url1000).searchParams.get('gacha_type'), '1000');
  // 一般池仍走 getGachaLog；舊的數字呼叫不壞
  const url301 = buildApiUrl(gi, 301, '0');
  assert.ok(url301.startsWith('https://public-operation-hk4e-sg.hoyoverse.com/gacha_info/api/getGachaLog?'));
  const sr = parseGachaUrl(`https://gs.hoyoverse.com/hkrpg/event/e20230408gacha-v2/index.html?authkey_ver=1&sign_type=2&auth_appid=webview_gacha&lang=zh-tw&region=prod_gf_jp&game_biz=hkrpg_global&authkey=${FAKE_KEY}#/info`);
  const ld21 = GAMES.hkrpg.pools.find((p) => p.api === 21);
  const url21 = buildApiUrl(sr, ld21, '0');
  assert.ok(url21.startsWith('https://public-operation-hkrpg-sg.hoyoverse.com/common/hkrpg_gacha_record/api/getLdGachaLog?'));
  assert.equal(new URL(url21).searchParams.get('gacha_type'), '21');
});

test('fetchAllPools：絕區 102/103 直接帶 gacha_type=102/103（官方本來就有，不用時間拆分）', async () => {
  const seen = new Set();
  const mockFetch = async (url) => {
    const q = new URL(url).searchParams;
    seen.add(Number(q.get('gacha_type')));
    return { retcode: 0, message: 'OK', data: { list: [], page: '1', size: '20' } };
  };
  const p = parseGachaUrl(GS_LINK);
  const rows = await fetchAllPools(mockFetch, p);
  assert.equal(rows.length, 0);
  assert.deepEqual([...seen].sort((a, b) => a - b), [1, 2, 3, 5, 102, 103]);
});

const WW_LINK = 'https://aki-gm-resources-oversea.aki-game.net/aki/gacha/index.html#/record?svr_id=5b0cd3f2a1b2c3d4e5f6a7b8c9d0e1f2&player_id=700040763&record_id=4c4f4d4e4f505152535455565758595a&lang=zh-Hant';

test('parseWwConveneUrl：fragment 優先讀 svr_id／player_id／record_id，國際服走 .net 端點', () => {
  const p = parseWwConveneUrl(WW_LINK);
  assert.equal(p.game, 'ww');
  assert.equal(p.serverId, '5b0cd3f2a1b2c3d4e5f6a7b8c9d0e1f2');
  assert.equal(p.playerId, '700040763');
  assert.equal(p.recordId, '4c4f4d4e4f505152535455565758595a');
  assert.equal(p.endpoint, 'https://gmserver-api.aki-game2.net/gacha/record/query');
  assert.equal(p.cardPoolId, '1'); // 連結沒帶 resources_id／gacha_id
  // 參數在一般 query 也讀得到（退回）；國服走 .com 端點
  const p2 = parseWwConveneUrl('https://aki-gm-resources.aki-game.com/aki/gacha/index.html?svr_id=abc&player_id=700040763&record_id=xyz');
  assert.equal(p2.endpoint, 'https://gmserver-api.aki-game2.com/gacha/record/query');
  assert.equal(p2.cardPoolId, '1');
  // 缺必填參數要明確報錯
  assert.throws(() => parseWwConveneUrl('https://example.com/x'), /svr_id／player_id／record_id/);
  assert.throws(() => parseWwConveneUrl(''), /請先貼上連結/);
});

test('wwApiRecordToUigf：qualityLevel 即星級、種子表正規化名稱／類型、id 留空等編號', () => {
  const meta = { game: 'ww', items: { 1102: { name: '卡提西婭', rank: 5, type: '共鳴者', icon: '' } } };
  const pool = GAMES.ww.pools.find((p) => p.api === 1);
  const row = wwApiRecordToUigf(
    { resourceId: 1102, resourceType: 'Resonator', name: 'Cartethyia', count: 1, qualityLevel: 5, time: '2025-06-12 12:00:01' },
    pool, meta, '700040763',
  );
  assert.equal(row.name, '卡提西婭');
  assert.equal(row.item_type, '共鳴者');
  assert.equal(row.rank_type, '5');
  assert.equal(row.gacha_type, '1');
  assert.equal(row.uid, '700040763');
  assert.equal(row.id, '');
  // 種子表沒有的物品：用 API 回的名字與類型
  const row2 = wwApiRecordToUigf(
    { resourceId: 9999, resourceType: 'Weapon', name: 'Some Sword', count: 1, qualityLevel: 4, time: '2025-06-12 12:00:02' },
    pool, meta, '700040763',
  );
  assert.equal(row2.name, 'Some Sword');
  assert.equal(row2.item_type, '武器');
  assert.equal(row2.rank_type, '4');
});

test('fetchWwPool：code 0 回傳全池、code 429 重試後成功、其他 code 直接報錯', async () => {
  const parsed = parseWwConveneUrl(WW_LINK);
  const pool = GAMES.ww.pools.find((p) => p.api === 1);
  let calls = 0;
  const ok = await fetchWwPool(async (url, payload) => {
    calls += 1;
    assert.equal(url, 'https://gmserver-api.aki-game2.net/gacha/record/query');
    assert.equal(payload.cardPoolType, '1');
    assert.equal(payload.playerId, '700040763');
    assert.equal(payload.languageCode, 'zh-Hant');
    return { code: 0, message: 'success', data: [{ resourceId: 1102, resourceType: 'Resonator', name: 'Cartethyia', count: 1, qualityLevel: 5, time: '2025-06-12 12:00:01' }] };
  }, parsed, pool);
  assert.equal(ok.length, 1);
  assert.equal(calls, 1);
  assert.equal(ok[0].rank_type, '5');
  // 429 重試兩次後成功
  let n = 0;
  const rows2 = await fetchWwPool(async () => {
    n += 1;
    return n < 3 ? { code: 429, message: 'busy', data: null } : { code: 0, message: 'success', data: [] };
  }, parsed, pool);
  assert.equal(n, 3);
  assert.equal(rows2.length, 0);
  // 其他 code 不重試（連結過期）
  await assert.rejects(
    () => fetchWwPool(async () => ({ code: 2, message: 'record expired', data: null }), parsed, pool),
    /code 2/,
  );
});

test('fetchWwPools：只抓 1–7 池（聯動池 10 的 API 型別未驗證、新旅 8/9 站內無池，不抓）', async () => {
  const parsed = parseWwConveneUrl(WW_LINK);
  const seen = [];
  const mock = async (url, payload) => {
    seen.push(Number(payload.cardPoolType));
    return { code: 0, message: 'success', data: [] };
  };
  const rows = await fetchWwPools(mock, parsed);
  assert.equal(rows.length, 0);
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7]);
});

test('assignWwRecordIds：重抓既有紀錄沿用原 id、新抽按池內時間順序編號', () => {
  const ww = parseImportFile(readWeb('data-ww.json'), 'data-ww.json', 'ww');
  // 全部既有紀錄當作剛抓回的：id 必須完全沿用（去重，id multiset 不變）
  const fetched = ww.records.map((r) => ({ ...r, id: '' }));
  const out = assignWwRecordIds(ww.records, fetched);
  assert.equal(out.length, ww.records.length);
  assert.deepEqual(
    out.map((r) => r.id).sort(),
    ww.records.map((r) => r.id).sort(),
  );
  // 新抽：池 1 最後一抽之後再抽一抽，編號應為池內下一號、毫秒取存檔時間
  const pool1 = ww.records.filter((r) => r.gacha_type === '1').sort((a, b) => (a.time < b.time ? -1 : 1));
  const newRec = {
    uid: '700040763', gacha_id: '0', gacha_type: '1', item_id: '1102', count: '1',
    time: '2026-12-06 12:00:00', name: '卡提西婭', lang: 'zh-tw', item_type: '共鳴者', rank_type: '5', id: '',
  };
  const out2 = assignWwRecordIds(ww.records, [newRec]);
  assert.equal(out2.length, 1);
  const ms = Date.parse('2026-12-06T12:00:00Z');
  assert.equal(out2[0].id, `${ms}1${String(pool1.length + 1).padStart(5, '0')}`);
  // 同池、同時間、同 item_id 的兩抽是兩筆（multiset 配對，不會誤併成一筆）
  const dupA = { ...newRec, time: '2026-12-06 12:00:01' };
  const dupB = { ...newRec, time: '2026-12-06 12:00:01' };
  const out3 = assignWwRecordIds(ww.records, [dupA, dupB]);
  assert.equal(out3.length, 2);
  assert.notEqual(out3[0].id, out3[1].id);
});

test('triggerDownload：a 先 append 進 body、再 click、點完 remove，href 是 blob URL、download 是檔名', () => {
  const events = [];
  const anchor = {
    href: '', download: '',
    click() { events.push('click'); },
  };
  const doc = {
    createElement(tag) { events.push(`create:${tag}`); return anchor; },
    body: {
      appendChild(el) { events.push('append'); assert.equal(el, anchor); },
      removeChild(el) { events.push('remove'); assert.equal(el, anchor); },
    },
  };
  const url = triggerDownload(doc, 'test.json', '{"a":1}', 'application/json', { revokeDelayMs: 60000 });
  assert.equal(anchor.download, 'test.json');
  assert.ok(anchor.href.startsWith('blob:'), `href 應為 blob URL，實際：${anchor.href}`);
  assert.equal(url, anchor.href);
  assert.deepEqual(events, ['create:a', 'append', 'click', 'remove']);
});

test('triggerDownload：revoke 在延遲後才呼叫（不立刻 revoke，否則下載會被取消）', async () => {
  const revoked = [];
  const origRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (u) => revoked.push(u);
  try {
    const anchor = { href: '', download: '', click() {} };
    const doc = {
      createElement: () => anchor,
      body: { appendChild() {}, removeChild() {} },
    };
    const url = triggerDownload(doc, 't.json', 'x', 'application/json', { revokeDelayMs: 10 });
    assert.deepEqual(revoked, []); // 還沒到時間，不該 revoke
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(revoked, [url]);
  } finally {
    URL.revokeObjectURL = origRevoke;
  }
});

test('triggerDownload：click 拋錯時 a 仍要從 DOM 移除、錯誤往上拋（呼叫端 say 顯示）', () => {
  const events = [];
  const anchor = {
    href: '', download: '',
    click() { events.push('click'); throw new Error('click 被瀏覽器擋下'); },
  };
  const doc = {
    createElement: () => anchor,
    body: {
      appendChild() { events.push('append'); },
      removeChild() { events.push('remove'); },
    },
  };
  assert.throws(() => triggerDownload(doc, 't.json', 'x', 'application/json', { revokeDelayMs: 60000 }), /click 被瀏覽器擋下/);
  assert.deepEqual(events, ['append', 'click', 'remove']);
});

test('exportStarRailStation：小型合成案例，result／pity 狀態機正確', () => {
  const bi = buildBannerIndex(JSON.parse(readWeb('banners.json')));
  // 2026-05-13 卡池條目（SRS 2120）：up 1505、up4 1110／1206／1210
  const rows = [
    { gacha_type: '11', item_id: '20001', time: '2026-05-13 04:00:00', rank_type: '3', id: '1' },
    { gacha_type: '11', item_id: '1110', time: '2026-05-13 04:01:00', rank_type: '4', id: '2' },
    { gacha_type: '11', item_id: '1505', time: '2026-05-13 04:02:00', rank_type: '5', id: '3' },
    { gacha_type: '11', item_id: '1101', time: '2026-05-13 04:03:00', rank_type: '5', id: '4' },
    { gacha_type: '11', item_id: '1505', time: '2026-05-13 04:04:00', rank_type: '5', id: '5' },
    { gacha_type: '11', item_id: '1206', time: '2026-05-13 04:05:00', rank_type: '4', id: '6' },
    { gacha_type: '11', item_id: '1001', time: '2026-05-13 04:06:00', rank_type: '4', id: '7' },
  ];
  const out = exportStarRailStation(rows, '1000000001', bi);
  const w2 = out.data.stores['1_warp-v2'];
  // 頂層結構：版本 2、profile id 固定 d25d5845、storageActionIdx 為毫秒時間戳
  assert.equal(out.version, 2);
  assert.equal(out.profiles['1'].id, 'd25d5845');
  assert.equal(out.data.stores['1_warp-social'].name, '1000000001');
  assert.ok(typeof out.storageActionIdx === 'number' && out.storageActionIdx > 1700000000000);
  // items 倒序（pullNo 降序）
  const items = w2.items_11;
  assert.equal(items.length, 7);
  assert.equal(items[0].pullNo, 7);
  assert.equal(items[6].pullNo, 1);
  assert.deepEqual(items.map((x) => x.gachaId), [2120, 2120, 2120, 2120, 2120, 2120, 2120]);
  // 逐筆（照 pullNo 升序對）：[pity4, pity5, result, sort]
  const asc = items.slice().reverse();
  assert.deepEqual(asc.map((x) => [x.pity4, x.pity5, x.result, x.sort]), [
    [1, 1, 0, 999999999], // 3 星：無 50/50
    [2, 2, 2, 999999998], // 4 星 UP 1110：贏
    [1, 3, 2, 999999997], // 5 星 UP 1505：贏（pity4 不重算，只記距上次 4 星 1 抽）
    [2, 1, 4, 999999996], // 5 星歪 1101：輸，大保底
    [3, 1, 3, 999999995], // 5 星 UP 1505：大保底必 UP
    [4, 1, 2, 999999994], // 4 星 UP 1206：贏
    [1, 2, 4, 999999993], // 4 星非 UP 1001：輸
  ]);
  // 池級聚合
  const t11 = w2.types['11'];
  assert.equal(t11.pullCount3, 1);
  assert.equal(t11.pullCount4, 3);
  assert.equal(t11.pullCount5, 3);
  assert.equal(t11.avgPity5, 5 / 3);
  assert.equal(t11.avgPity4, 7 / 3);
  assert.equal(t11.avgPity4Char, 7 / 3);
  assert.equal(t11.avgPity4LC, 0);
  assert.equal(t11.pity4, 0); // 最後一抽就是 4 星
  assert.equal(t11.pity5, 2); // 最後一金後 2 抽
  assert.equal(t11.guarantee5, false);
  assert.equal(t11.guarantee4, true); // 最後一隻 4 星歪了
  assert.equal(t11.rateupChallenges, 2);
  assert.equal(t11.rateupWins, 1);
  assert.equal(t11.lastItemId, '7');
  // types 欄位順序與原檔一致
  assert.deepEqual(Object.keys(t11), ['type', 'lastItemId', 'pullCount3', 'pullCount4', 'pullCount5', 'avgPity4Char', 'avgPity4LC', 'avgPity4', 'avgPity5', 'pity4', 'pity5', 'guarantee5', 'guarantee4', 'rateupChallenges', 'rateupWins', 'advanceInfo']);
  // 單筆欄位順序與原檔一致
  assert.deepEqual(Object.keys(items[0]), ['uid', 'itemId', 'timestamp', 'gachaType', 'gachaId', 'rarity', 'manual', 'pity4', 'pity5', 'pullNo', 'result', 'anchorItemId', 'sort']);
  assert.equal(items[0].manual, false);
  assert.equal(items[0].anchorItemId, '0');
});

test('exportStarRailStation：聯動池 4 星一律 result 2、常駐／新手池 5 星 result 0', () => {
  const bi = buildBannerIndex(JSON.parse(readWeb('banners.json')));
  const rows = [
    { gacha_type: '21', item_id: '1106', time: '2026-07-11 12:00:00', rank_type: '4', id: '1' }, // 聯動角色池 4 星
    { gacha_type: '21', item_id: '1001', time: '2026-07-11 12:01:00', rank_type: '4', id: '2' }, // 聯動角色池 4 星（非 UP 亦無 50/50）
    { gacha_type: '1', item_id: '1204', time: '2026-07-11 12:02:00', rank_type: '5', id: '3' }, // 常駐池 5 星
    { gacha_type: '2', item_id: '1204', time: '2026-07-11 12:03:00', rank_type: '5', id: '4' }, // 新手池 5 星
  ];
  const out = exportStarRailStation(rows, '1000000001', bi);
  const w2 = out.data.stores['1_warp-v2'];
  assert.equal(w2.items_21[0].result, 2);
  assert.equal(w2.items_21[1].result, 2);
  assert.equal(w2.items_1[0].result, 0);
  assert.equal(w2.items_2[0].result, 0);
  assert.equal(w2.types['21'].guarantee4, false);
  assert.equal(w2.types['1'].guarantee5, false);
});

test('exportStarRailStation：真實檔案分池與聚合與站上一致（總數不寫死）', () => {
  const parsed = parseImportFile(readWeb('data-hsr.json'), 'data-hsr.json', 'hkrpg');
  assert.ok(parsed.records.length >= 3477); // 已驗證歷史下限，貼連結同步後只增不減
  const bi = buildBannerIndex(JSON.parse(readWeb('banners.json')));
  const out = exportStarRailStation(parsed.records, parsed.uid, bi);
  const w2 = out.data.stores['1_warp-v2'];
  const total = Object.keys(w2).filter((k) => k.startsWith('items_')).reduce((a, k) => a + w2[k].length, 0);
  assert.equal(total, parsed.records.length);
  // 分池筆數／5 星數由站內紀錄推導
  const sum = summarize(parsed.records, 'hkrpg');
  for (const gt of ['1', '2', '11', '12', '21', '22']) {
    assert.equal(w2[`items_${gt}`].length, sum.byPool[gt].count, `池 ${gt} 筆數`);
    assert.equal(w2.types[gt].pullCount5, sum.byPool[gt].s, `池 ${gt} 5 星數`);
  }
  // 池 11／12 不歪率與站上 limitedStats 一致；聯動池只增不減（歷史下限）
  const lim = limitedStats(parsed.records, 'hkrpg', bi);
  assert.equal(w2.types['11'].rateupChallenges, lim.char.fifty);
  assert.equal(w2.types['11'].rateupWins, lim.char.fiftyWin);
  assert.equal(w2.types['12'].rateupChallenges, lim.weapon.fifty);
  assert.equal(w2.types['12'].rateupWins, lim.weapon.fiftyWin);
  assert.ok(w2.types['21'].rateupChallenges >= 2 && w2.types['21'].rateupWins >= 1);
  assert.ok(w2.types['22'].rateupChallenges >= 1 && w2.types['22'].rateupWins >= 1);
  // 池 11 現墊與站上一致；大保底旗標是布林（末態隨新抽改變，不寫死）
  assert.equal(w2.types['11'].pity5, sum.byPool['11'].pity);
  assert.equal(typeof w2.types['11'].guarantee4, 'boolean');
  assert.equal(typeof w2.types['11'].guarantee5, 'boolean');
  // 卡池數只增不減（歷史下限 48）；並行卡池 2015／2016 是過去檔期，數量與原 .dat 完全一致
  assert.ok(Object.keys(w2.banners).length >= 48);
  const count = (g) => (w2.banners[g]?.pullCount3 || 0) + (w2.banners[g]?.pullCount4 || 0) + (w2.banners[g]?.pullCount5 || 0);
  assert.equal(count(2015), 23);
  assert.equal(count(2016), 40);
  // 已知大保底 5 星：昔漣 1502、1310、1303 皆為 result 3（與原 .dat 逐筆比對 42/42 全對）
  const find5 = (itemId) => Object.keys(w2).filter((k) => k.startsWith('items_')).flatMap((k) => w2[k]).find((x) => x.rarity === 5 && x.itemId === itemId);
  assert.equal(find5(1502).result, 3);
  assert.equal(find5(1303).result, 3);
  assert.equal(find5(1310).result, 3);
  // items 倒序：pullNo 由池總數遞減到 1
  assert.equal(w2.items_11[0].pullNo, w2.items_11.length);
  assert.equal(w2.items_11.at(-1).pullNo, 1);
  assert.equal(w2.items_1[0].pullNo, w2.items_1.length);
});

test('exportStarRailStationText：檔頭 srs＋可解回，與物件一致；檔名格式同原檔', () => {
  const parsed = parseImportFile(readWeb('data-hsr.json'), 'data-hsr.json', 'hkrpg');
  const bi = buildBannerIndex(JSON.parse(readWeb('banners.json')));
  const obj = exportStarRailStation(parsed.records, parsed.uid, bi);
  const text = 'srs' + compressToUTF16(JSON.stringify(obj));
  assert.ok(text.startsWith('srs'));
  assert.deepEqual(JSON.parse(decompressFromUTF16(text.slice(3))), obj);
  // exportStarRailStationText 走同一條路（storageActionIdx 可能差 1ms，只比結構與總數）
  const text2 = exportStarRailStationText(parsed.records, parsed.uid, bi);
  assert.ok(text2.startsWith('srs'));
  const back = JSON.parse(decompressFromUTF16(text2.slice(3)));
  assert.equal(back.version, 2);
  assert.equal(back.data.stores['1_warp-v2'].types['11'].pullCount5, obj.data.stores['1_warp-v2'].types['11'].pullCount5);
  const total = Object.keys(back.data.stores['1_warp-v2']).filter((k) => k.startsWith('items_')).reduce((a, k) => a + back.data.stores['1_warp-v2'][k].length, 0);
  assert.equal(total, parsed.records.length);
  // 檔名：starrailstation-backup_{年}-{月}-{日}_{時}_{4 碼}.dat（月日不補零）
  const name = starRailStationFilename('828342901');
  assert.match(name, /^starrailstation-backup_\d{4}-\d{1,2}-\d{1,2}_\d{1,2}_[a-z0-9]{4}\.dat$/);
});

test('exportStarRailStation：UID／卡池表／池型別錯誤要報錯', () => {
  const bi = buildBannerIndex(JSON.parse(readWeb('banners.json')));
  const rows = [{ gacha_type: '11', item_id: '1001', time: '2026-05-13 04:00:00', rank_type: '5', id: '1' }];
  assert.throws(() => exportStarRailStation(rows, 'abc', bi), /UID 格式不正確/);
  assert.throws(() => exportStarRailStation(rows, '828342901', null), /需要卡池表/);
  assert.throws(() => exportStarRailStation([{ ...rows[0], gacha_type: '99' }], '828342901', bi), /不支援的池型別/);
});

test('exportSyncData：原／鐵／絕同 HoyoBuddy wrapper，鳴潮同 data-ww wrapper', () => {
  const rows = [{ uid: '1302202179', gacha_type: '2001', item_id: '12013', time: '2026-12-02 05:41:09', rank_type: '2', id: '42' }];
  const nap = exportSyncData(rows, '1302202179', 'nap');
  assert.equal(nap.nap[0].list[0].gacha_type, '2'); // 絕區寫官方型別
  const ww = exportSyncData(
    [{ uid: '700040763', gacha_type: '1', item_id: '21030043', time: '2026-11-28 01:08:34', name: '遠行者配槍．洞察', item_type: '武器', rank_type: '3', id: '7' }],
    '700040763', 'ww');
  assert.equal(ww.ww[0].list[0].name, '遠行者配槍．洞察');
  assert.equal(ww.info.export_app, 'ChiGacha');
});

test('pushSync：帶金鑰 POST 到 /sync/<game>，失敗拋 Worker 訊息', async () => {
  let seen = null;
  const okFetch = async (url, opts) => {
    seen = { url, opts };
    return { ok: true, status: 200, json: async () => ({ ok: true, added: 8, total: 3490, committed: true }) };
  };
  const rows = [{ uid: '1302202179', gacha_type: '2001', item_id: '1', time: '2026-12-02 05:41:09', rank_type: '2', id: '42' }];
  const r = await pushSync(okFetch, { syncUrl: 'https://sync.example/', key: 'k', gameId: 'nap', uid: '1302202179', records: rows });
  assert.equal(r.total, 3490);
  assert.equal(seen.url, 'https://sync.example/sync/nap');
  assert.equal(seen.opts.headers.Authorization, 'Bearer k');
  assert.equal(JSON.parse(seen.opts.body).data.nap[0].list.length, 1);
  const badFetch = async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: '同步金鑰不正確' }) });
  await assert.rejects(
    pushSync(badFetch, { syncUrl: 'https://sync.example', key: 'x', gameId: 'nap', uid: '1', records: rows }),
    /同步金鑰不正確/);
  await assert.rejects(
    pushSync(okFetch, { syncUrl: 'https://sync.example', key: '', gameId: 'nap', uid: '1', records: rows }),
    /還沒填同步金鑰/);
});

// ---- 守門：AI 文案註記縮句＋chi-system v2 釘版（2026-12-18）----
// import／settings 操作註記每處只留一句（句號最多一個），必要內容（CORS、
// 金鑰存放、authkey／record_id 只留記憶體、過期與格式限制）不准縮掉。
test('守門：共用 import/export/settings 註記每處一句、必要內容保留；舊網址轉址', () => {
  // 分析／匯入／匯出／設定四遊戲共用一頁（齊 2026-12-29 定案），
  // 各遊戲專屬文案在共用殼裡照 game 切換，必要內容不准在合併時弄丟。
  const imp = readWeb('import.html');
  const exp = readWeb('export.html');
  const set = readWeb('settings.html');
  for (const [name, html] of [['import', imp], ['export', exp], ['settings', set]]) {
    const notes = [...html.matchAll(/<p class="note"[^>]*>([\s\S]*?)<\/p>/g)]
      .map((m) => m[1].replace(/<[^>]+>/g, ''));
    assert.ok(notes.length >= 1, `${name} 應有操作註記`);
    for (const note of notes) {
      assert.ok((note.match(/。/g) || []).length <= 1, `${name} 註記超過一句：${note}`);
    }
  }
  assert.ok(imp.includes('CORS'), 'import 須保留 CORS 說明');
  assert.ok(imp.includes('authkey 只留記憶體'), 'import 須保留 authkey 只留記憶體');
  assert.ok(imp.includes('record_id 只留記憶體'), 'import 須保留鳴潮 record_id 只留記憶體');
  assert.ok(imp.includes('自動同步'), 'import 須保留自動同步說明');
  assert.ok(set.includes('CORS'), 'settings 須保留 CORS 說明');
  assert.ok(set.includes('GitHub token 只存 Worker'), 'settings 須保留 token 存放說明');
  assert.ok(set.includes('清除後回到預設資料'), 'settings 須保留清除後果');
  for (const keep of ['10–20 分鐘', '6 個月', 'WuWaTracker', 'playerId']) {
    assert.ok(imp.includes(keep) || exp.includes(keep), `共用頁須保留 ${keep}`);
  }
  assert.ok(exp.includes('千星奇遇（1000 池）不會匯出'));
  // 舊各遊戲匯入／設定網址轉址到共用頁帶 game 參數，書籤與殼內嵌連結不能 404
  for (const g of ['hk4e', 'hkrpg', 'nap', 'ww']) {
    assert.ok(readWeb(`${g}-import.html`).includes(`./import.html?game=${g}`), `${g}-import 須轉址共用匯入頁`);
    assert.ok(readWeb(`${g}-settings.html`).includes(`./settings.html?game=${g}`), `${g}-settings 須轉址共用設定頁`);
  }
});

test('守門：chi-system v2.2 釘版 7d7b85f、tool+data 密度、金統計、深色主色跟站色', () => {
  const rel = JSON.parse(readWeb('release.json'));
  assert.equal(rel.chiSystemVersion, '2.2.0');
  assert.equal(rel.chiSystemCommit, '7d7b85fa5e504d237d1d1494e3cac1387b2246f6');
  const css = readWeb('viewer.css');
  assert.ok(css.includes('釘版 v2.2.0（commit 7d7b85f）'));
  // v2.2.0 動效守門：motion token、數字滾動樣式、回彈、reduced-motion 全關、motion.js 載入
  assert.ok(css.includes('--chi-motion-ease-spring: cubic-bezier(0.34, 1.4, 0.64, 1);'), 'motion token 須在');
  assert.ok(css.includes('.chi-number__strip'), '數字滾動樣式須在');
  assert.ok(css.includes('button:active:not(:disabled) { transform: scale(.97); }'), '按鈕回彈須在');
  assert.ok(readWeb('chi-system/motion.js').includes('ChiNumber'), 'vendored motion.js 須在');
  for (const page of ['index.html', 'hk4e.html', 'analysis.html']) {
    assert.ok(readWeb(page).includes('./chi-system/motion.js?v=1.1.12'), `${page} 須載 motion.js`);
  }
  assert.ok(!css.includes('clip-path'), '按鈕小圓角 6px，不留切角 clip-path（齊 2026-12-27 定案 E）');
  assert.ok(css.includes('--chi-color-canvas: #F6F8FA;'), '淺色 canvas 須為 v2 值');
  assert.ok(css.includes('--chi-color-canvas: #141C24;'), '深色 canvas 須為 v2 值');
  assert.ok(css.includes('--chi-color-gold: #E8C476;'), '深色金須為 v2 值');
  assert.ok(css.includes('--chi-button-primary-background: #6B9BFF;'), '深色主色須跟 chi 藍站色走');
  assert.ok(css.includes('.big3 .num { font-size: 28px; color: var(--chi-color-gold);'), '關鍵統計數字須用金色');
  for (const page of ['index.html', 'hk4e.html', 'hkrpg.html', 'nap.html', 'ww.html']) {
    assert.ok(readWeb(page).includes('data-chi-brand="chi" data-chi-density="data"'), `${page} 須為 data 密度`);
  }
  for (const page of ['analysis.html', 'import.html', 'export.html', 'settings.html']) {
    assert.ok(readWeb(page).includes('data-chi-brand="chi" data-chi-density="tool"'),
      `${page} 須為 tool 密度`);
  }
  // 深淺跟隨契約不動：主題 key 與 data-chi-theme 仍在（Android／Windows 殼靠它同步）
  assert.ok(readWeb('index.html').includes("localStorage.getItem('chi-theme-mode')"));
});

test('改版衍生統計：dashboard／最近出金／分布／月抽數／歐非（假資料）', () => {
  // 原神 301：UP(10抽) → 歪(80抽) → 墊 5 抽；常駐 200 出一金 30 抽
  const rec = (id, gt, rank, time, item = '1', name = '') =>
    ({ id: String(id), gacha_type: gt, rank_type: rank, time, item_id: item, name });
  const rows = [];
  let id = 0;
  const push = (gt, n, rankLast, day, item, name) => {
    for (let i = 0; i < n; i++) {
      id += 1;
      // 時間隨 id 單調遞增（每抽 +1 分鐘），排序才與抽序一致
      const t = new Date(Date.UTC(2026, 0, day) + id * 60000).toISOString().slice(0, 19).replace('T', ' ');
      rows.push(rec(id, gt, i === n - 1 ? rankLast : '3', t, item, name));
    }
  };
  push('301', 10, '5', 1, '100', '甲');   // UP
  push('301', 80, '5', 2, '999', '乙');   // 歪
  push('301', 5, '3', 3, '1');            // 現墊 5
  push('200', 30, '5', 4, '200', '丙');   // 常駐金（時間最新）
  const banners = { hk4e: [{ type: 301, start: '2025-01-01 00:00:00', up: ['100'] }] };
  const idx = buildBannerIndex(banners);
  assert.equal(guaranteeState(rows, 'hk4e', idx, '301'), true, '上一金歪 → 大保底');
  assert.equal(guaranteeState(rows, 'hk4e', null, '301'), null, '沒卡池表判定不了');
  const dash = dashboardSummary(rows, 'hk4e', idx);
  assert.equal(dash.char.pity, 5);
  assert.equal(dash.char.hard, 90);
  assert.equal(dash.char.guaranteed, true);
  assert.equal(dash.weapon.pity, 0);
  assert.equal(dash.recent.name, '丙');
  assert.equal(dash.recent.pity, 30);
  const recent = recentSList(rows, 'hk4e', idx, 10);
  assert.deepEqual(recent.map((r) => [r.name, r.pity, r.cls]),
    [['丙', 30, null], ['乙', 80, 'off'], ['甲', 10, 'up']]);
  const dist = pityDistribution(rows, 'hk4e');
  assert.equal(dist.total, 3);
  assert.equal(dist.bins[0].count, 1, '1–10 桶');
  assert.equal(dist.bins[2].count, 1, '21–30 桶');
  assert.equal(dist.bins[7].count, 1, '71–80 桶');
  assert.equal(dist.avg, 40);
  const monthly = monthlyPulls(rows);
  assert.equal(monthly.length, 1);
  assert.equal(monthly[0].count, rows.length);
  const ex = extremeS(rows, 'hk4e', idx);
  assert.equal(ex.luckiest.name, '甲');
  assert.equal(ex.unluckiest.name, '乙');
  assert.equal(PULL_CURRENCY.hk4e.per, 160);
  assert.equal(PULL_CURRENCY.ww.name, '星聲');
});

test('改版衍生統計：真實四遊戲 dashboard 與 summarize 交叉一致', () => {
  const banners = JSON.parse(readWeb('banners.json'));
  const idx = buildBannerIndex(banners);
  for (const [file, game, charPool] of [
    ['data-genshin.json', 'hk4e', '301'], ['data-hsr.json', 'hkrpg', '11'],
    ['data-zzz.json', 'nap', '2001'], ['data-ww.json', 'ww', '1'],
  ]) {
    const parsed = parseImportFile(readWeb(file), file, game);
    const sum = summarize(parsed.records, game);
    const dash = dashboardSummary(parsed.records, game, idx);
    assert.equal(dash.char.pool, charPool, `${game} 角色主池`);
    assert.equal(dash.char.pity, poolStats(sum.byPool, charPool).pity, `${game} 現墊與 summarize 一致`);
    assert.ok(dash.recent && dash.recent.pity >= 1, `${game} 最近出金存在`);
    const dist = pityDistribution(parsed.records, game);
    assert.equal(dist.total, sum.s, `${game} 分布總數＝S 總數`);
    assert.equal(dist.bins.reduce((a, b) => a + b.count, 0), sum.s);
    const monthly = monthlyPulls(parsed.records);
    assert.equal(monthly.reduce((a, m) => a + m.count, 0), sum.total, `${game} 月抽數合計＝總抽數`);
  }
});

test('主題覆寫契約：殼有效亮度優先於 matchMedia，手動淺／深不受覆寫影響', () => {
  assert.equal(THEME_SYSTEM_EFFECTIVE_KEY, 'chi-theme-system-effective');
  // WebView 情境：matchMedia 恆 dark，殼說系統淺色 → 淺色（2026-12-31 齊實測 bug）
  assert.equal(effectiveTheme('system', { override: 'light', prefersDark: true }), 'light');
  assert.equal(effectiveTheme('system', { override: 'dark', prefersDark: false }), 'dark');
  // 一般瀏覽器沒有覆寫值：照 matchMedia
  assert.equal(effectiveTheme('system', { override: null, prefersDark: true }), 'dark');
  assert.equal(effectiveTheme('system', { override: null, prefersDark: false }), 'light');
  assert.equal(effectiveTheme('system', {}), 'light');
  // 覆寫值不合法視同沒有
  assert.equal(effectiveTheme('system', { override: 'bogus', prefersDark: true }), 'dark');
  // 手動模式不被覆寫值左右
  assert.equal(effectiveTheme('light', { override: 'dark', prefersDark: true }), 'light');
  assert.equal(effectiveTheme('dark', { override: 'light', prefersDark: false }), 'dark');
  // 各頁 head 同步腳本與 theme.mjs 都要吃覆寫值（注入與 initTheme 誰先誰後都一致）
  for (const page of ['index.html', 'hk4e.html', 'hkrpg.html', 'nap.html', 'ww.html',
    'analysis.html', 'import.html', 'export.html', 'settings.html']) {
    assert.ok(readWeb(page).includes("localStorage.getItem('chi-theme-system-effective')"),
      `${page} head 須讀殼覆寫值`);
  }
  assert.ok(readWeb('theme.mjs').includes('THEME_SYSTEM_EFFECTIVE_KEY'));
});

test('autoSync 無金鑰明講未同步；確認彈窗不用原生 window.confirm', () => {
  const imp = readWeb('import.mjs');
  assert.ok(imp.includes('未同步：還沒填同步金鑰'), 'autoSync 無金鑰須明講未同步');
  assert.ok(!imp.includes("if (!syncKey()) return '';"), 'autoSync 不能再靜默跳過');
  // 手動按同步按鈕的既有警告保留
  assert.ok(imp.includes('還沒填同步金鑰：請先到設定頁填，填完讀取／匯入會自動同步。'));
  for (const f of ['import.mjs', 'settings.mjs']) {
    assert.ok(!readWeb(f).includes('window.confirm('), `${f} 不用原生 confirm`);
    assert.ok(readWeb(f).includes('confirmDialog'), `${f} 用自製確認彈窗`);
  }
  const confirm = readWeb('confirm.mjs');
  assert.ok(confirm.includes("role', 'alertdialog'") || confirm.includes('alertdialog'));
  assert.ok(readWeb('viewer.css').includes('.confirm-backdrop'), '彈窗樣式須在 viewer.css');
});

test('v1.1.11 優化：parseImportFile 接受已解析物件，與文字輸入結果一致', () => {
  const text = readWeb('data-genshin.json');
  const fromText = parseImportFile(text, 'data-genshin.json', 'hk4e');
  const fromObj = parseImportFile(JSON.parse(text), 'data-genshin.json', 'hk4e');
  assert.equal(fromObj.uid, fromText.uid);
  assert.equal(fromObj.records.length, fromText.records.length);
  assert.deepEqual(fromObj.records[0], fromText.records[0]);
  assert.deepEqual(fromObj.records.at(-1), fromText.records.at(-1));
  // 站內載入不再 stringify 往返
  assert.ok(!readWeb('common.mjs').includes('JSON.stringify(data)'), 'loadGameBundle 不再 stringify 資料檔');
});

test('v1.1.11 優化：小檔 preload、motion.js defer', () => {
  // 只 preload 小檔 games/summary；大檔 data/meta/banners 量測顯示會跟 CSS/JS
  // 搶頻寬反而拖慢冷載入，不 preload（v1.1.11 量測結論）
  for (const page of ['index.html', 'hk4e.html', 'hkrpg.html', 'nap.html', 'ww.html',
    'analysis.html', 'import.html', 'export.html', 'settings.html']) {
    const html = readWeb(page);
    assert.ok(html.includes('rel="preload" as="fetch" fetchpriority="low" href="./games.json"'), `${page} preload games`);
    assert.ok(html.includes('rel="preload" as="fetch" fetchpriority="low" href="./summary.json"'), `${page} preload summary`);
    assert.ok(!/rel="preload"[^>]*href="\.\/(?:banners|data-|metadata-)/.test(html), `${page} 不 preload 大檔`);
  }
  // motion.js defer 不擋解析（版號在 bump 後一併檢查存在即可）
  for (const page of ['index.html', 'hk4e.html', 'analysis.html']) {
    assert.ok(/<script defer src="\.\/chi-system\/motion\.js\?v=/.test(readWeb(page)), `${page} motion defer`);
  }
  // 首頁最壞還差幾抽（大小保底已知才顯示）
  const index = readWeb('index.html');
  assert.ok(index.includes('最壞還差'), '首頁卡須有最壞還差');
  assert.ok(index.includes('c.guaranteed ? c.hard - c.pity : (c.hard - c.pity) + c.hard'), '最壞算法：大保底距保底、小保底再加一滿保底');
});

test('v1.1.12 匯入預覽 diff：新增/重複/各池/時間範圍/新增 S 墊數（合併後脈絡）', () => {
  const rec = (id, pool, rank, time, name = '三星', item = '1') => ({
    id, uid: '800000001', gacha_type: pool, rank_type: rank, time, name,
    item_id: item, count: '1', gacha_id: '0', lang: 'zh-tw', item_type: '角色',
  });
  const existing = [
    rec('1', '301', '5', '2026-12-01 00:00:00', '舊S', '10'),
    rec('2', '301', '3', '2026-12-01 00:01:00'),
    rec('3', '301', '3', '2026-12-01 00:02:00'),
    rec('9', '302', '3', '2026-12-01 00:03:00'),
  ];
  const incoming = [
    rec('3', '301', '3', '2026-12-01 00:02:00'), // 重複
    rec('4', '301', '3', '2026-12-02 00:00:00'),
    rec('5', '301', '4', '2026-12-02 00:01:00', '四星'),
    rec('6', '301', '5', '2026-12-02 00:02:00', '', '999'), // 名稱靠 metadata 補
    rec('7', '302', '5', '2026-12-02 00:03:00', '武器S', '20'),
    rec('8', '302', '3', '2026-12-02 00:04:00'),
  ];
  const metadata = { items: { 999: { name: '補名S' } } };
  const d = importDiff(existing, incoming, {
    gameId: 'hk4e', expectedUid: '800000001', metadata, incomplete: [{}, {}],
  });
  assert.equal(d.added, 5);
  assert.equal(d.skipped, 1);
  assert.equal(d.beforeTotal, 4);
  assert.equal(d.afterTotal, 9);
  assert.equal(d.addedRecords.length, 5);
  assert.deepEqual(d.byPool, [
    { pool: '301', label: '角色活動', count: 3 },
    { pool: '302', label: '武器活動', count: 2 },
  ]);
  // 台北時間 = 檔案時間 +16h
  assert.deepEqual(d.timeRange, { from: '2026-12-02 16:00', to: '2026-12-02 16:04' });
  assert.equal(d.incompleteCount, 2);
  // 301 新 S 墊數含既有墊的 2 抽：2+3=5；302 新 S：既有 1+1=2
  assert.deepEqual(d.newS.map((r) => [r.name, r.label, r.pity, r.time]), [
    ['補名S', '角色活動', 5, '2026-12-02 16:02'],
    ['武器S', '武器活動', 2, '2026-12-02 16:03'],
  ]);
  // mergeRecords 向後相容＋addedRecords
  const m = mergeRecords(existing, incoming, '800000001');
  assert.deepEqual(m.addedRecords.map((r) => r.id), ['4', '5', '6', '7', '8']);
});

test('v1.1.12 匯入預覽 diff：added=0 與 UID 不一致', () => {
  const rec = (id, uid) => ({
    id, uid, gacha_type: '301', rank_type: '3', time: '2026-12-01 00:00:00',
    name: '三星', item_id: '1', count: '1', gacha_id: '0', lang: 'zh-tw', item_type: '角色',
  });
  const existing = [rec('1', '800000001')];
  const d = importDiff(existing, [rec('1', '800000001')], { gameId: 'hk4e', expectedUid: '800000001' });
  assert.equal(d.added, 0);
  assert.equal(d.skipped, 1);
  assert.equal(d.timeRange, null);
  assert.deepEqual(d.newS, []);
  assert.throws(
    () => importDiff(existing, [rec('2', '900000002')], { gameId: 'hk4e', expectedUid: '800000001' }),
    /UID 不一致/,
  );
});

test('v1.1.12 匯入預覽接線：三入口先預覽才 saveLocal，取消不存不同步', () => {
  const imp = readWeb('import.mjs');
  // 三個入口（檔案/HoYo 連結/鳴潮連結）都走 previewAndImport
  assert.equal((imp.match(/await previewAndImport\(/g) || []).length, 3, '三入口統一預覽');
  // saveLocal 只出現在 previewAndImport 內（確認後），入口不再直接存
  assert.equal((imp.match(/saveLocal\(GAME/g) || []).length, 1, 'saveLocal 只有確認後一處');
  assert.ok(imp.indexOf('confirmDialog') < imp.indexOf('saveLocal(GAME'), '先跳預覽才存本地');
  assert.ok(imp.includes("say('已取消，紀錄未變')"), '取消明講紀錄未變');
  assert.ok(imp.includes('沒有新紀錄（跳過重複'), 'added=0 不跳窗直接講');
  assert.ok(imp.includes('confirmLabel: `匯入 ${diff.added} 抽`'), '確認鈕寫新增抽數');
  assert.ok(imp.includes('diffBodyHtml(diff)'), '預覽內文由 diff 組裝');
  // confirm.mjs 富內容模式：標題＋可捲動內文，取消預設焦點不變
  const confirm = readWeb('confirm.mjs');
  assert.ok(confirm.includes('bodyHtml') && confirm.includes('confirm-rich'), 'confirm 支援富內容');
  assert.ok(confirm.includes('cancelBtn.focus()'), '取消預設焦點防誤按');
  const css = readWeb('viewer.css');
  assert.ok(css.includes('.confirm-body') && css.includes('overflow-y: auto'), '預覽內文可捲動');
  assert.ok(css.includes('max-height: calc(100dvh - 40px)'), '彈窗手機不溢出');
});
