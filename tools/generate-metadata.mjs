// ⚠️ 已退役（2026-12-15）：banners.json 與 metadata-*.json 改由 VPS 每日
// merge-only 自動更新（只新增、不覆寫手補）。重跑本產生器會洗掉 up4、
// 鳴潮卡池與歷來手補條目，不要再跑；要補資料改手動編輯 JSON 或等自動更新。
// 產生 web/metadata-*.json 與 web/banners.json（名稱取自上游 HoYo.Gacha 的
// GachaMetadata.json，圖檔 URL 取自 HoyoBuddy 原始碼指出的官方來源）。
//
//   名稱：上游 GachaMetadata.json（lgou2w/hoyo-gacha，MIT OR Apache-2.0）
//         Categories[].Entries [[item_id, rank]] 與 I18n['zh-tw'].Entries 平行對照。
//         rank 依遊戲正規化為 UIGF 星級（絕區零原生 rank 4=S 需 +1）。
//   圖檔：
//     原神角色 head_icon：HoYoLAB simulator config
//       https://sg-public-api.hoyolab.com/event/simulatoros/config?lang=zh-tw
//     原神武器 icon：同一 API 的 all_weapon。
//     崩鐵角色：nanoka 規律 https://static.nanoka.cc/assets/hsr/avatariconteam/{id}.webp
//       （HoyoBuddy constants.py 的 HSR_ASSETS_URL）。
//     崩鐵光錐 item_url：HoYoLAB rpgcalc equipment/list。
//     絕區零代理人：https://act-webstatic.hoyoverse.com/game_record/zzzv2/role_square_avatar/role_square_avatar_{id}.png
//       （starward ZZZGachaInfo 的 icon 規律）。
//     絕區零音擎／邦布：https://act-webstatic.hoyoverse.com/darkmatter/nap/prod_gf_cn/item_icon_ub3eje/{hash}.png
//       （同上，hash 取自該表）。
//   以下三個 3.4 新物品不在當時的上游 metadata／API 快照裡，名稱以官方 3.4 更新公告驗證：
//     1601 挽晝、14160 蜃炎夢火、54024 夢遊布。14160 與 54024 的圖檔 hash 尚未公布，
//     產生時 icon 留 null，頁面以首字色塊顯示（不亂抓圖）。
//
// 用法：node web/tools/generate-metadata.mjs
// 讀取：hoyo-gacha-upstream/tauri/src/assets/GachaMetadata.json（三份紀錄檔只用來列出
//       實際出現的 S 物品 id，供檢查覆蓋率，不影響輸出內容）。

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// 防呆：已退役，重跑會洗掉手補資料。真的要跑需明確設環境變數。
if (process.env.CHIGACHA_ALLOW_RETIRED_GENERATOR !== '1') {
  console.error('tools/generate-metadata.mjs 已退役（2026-12-15），不要重跑；metadata 由 VPS 每日 merge-only 自動更新。');
  process.exit(1);
}

const ROOT = dirname(fileURLToPath(import.meta.url)); // web/tools
const WEB = join(ROOT, '..');
const UPSTREAM = join(ROOT, '..', '..', 'hoyo-gacha-upstream', 'tauri', 'src', 'assets', 'GachaMetadata.json');

const GI_HEAD = 'https://act-webstatic.hoyoverse.com/hk4e/e20200928calculate/item_icon/';
const HSR_LC = 'https://act-webstatic.hoyoverse.com/darkmatter/hkrpg/prod_gf_cn/item_icon_ubd4re/';
const NAP_ITEM = 'https://act-webstatic.hoyoverse.com/darkmatter/nap/prod_gf_cn/item_icon_ub3eje/';
const NAP_AGENT = (id) => `https://act-webstatic.hoyoverse.com/game_record/zzzv2/role_square_avatar/role_square_avatar_${id}.png`;
const HSR_CHAR = (id) => `https://static.nanoka.cc/assets/hsr/avatariconteam/${id}.webp`;

// 原神角色 head_icon（simulator config，2026-12-05 讀取）
const GI_CHAR_ICON = {
  10000003: '699e3449/eabf3af20320ed8dc3fed73ab11148cc',
  10000042: '67c7f6c8/89d47da9c1ed3ade59b3c9f7fd00f1e8',
  10000069: '67c7f6c8/2747d92218297b5094d4b8fe6d5f6475',
  10000073: '67c7f6c8/823e31bf43f378bd66c394985a323da8',
  10000078: '67c7f6c8/a7eb0a9a0805bdecfaccfd450ca61102',
  10000079: '67c7f6c8/e7beb9e36337d7f64139ee0c97d1a93a',
  10000087: '67c7f6c8/b30987d539b299dc89004d72274f5e89',
  10000089: '67c7f6c8/0a024f0f2e06e99d67f112cd12eef4af',
  10000098: '67c7f6c8/67796a8312172b6b2a82d3097452d141',
  10000109: '67c7f6c8/1cebf43ac944ad3ff2a0581bebe309d8',
  10000112: '681a947b/6c4f7f722b0226a1171ec265485de61c',
  10000114: '6851f37b/b3007bcbb99dd9b47af558ecc1bb65ff',
  10000116: '6889608b/f1723762f28902659f73902bbbda1fd6', // 伊涅芙（2026-12-05 修正：舊值 6aea6776/a024f934… 是 10000136 米提亞的圖）
  10000125: '6966dc8c/3e648c232fb84bea351096c3f2129489',
  10000133: '6a44588e/417922ce01627959571b3355b9f462ac',
  10000140: '6ab31686/750126424226dddd1dbe8a75db5cbad1',
};
// 原神武器 icon（simulator config all_weapon，2026-12-05 讀取）
const GI_WEAPON_ICON = {
  11502: '67c7f6c8/ecb922197e45697d9edde75af4b8df93', // 天空之刃
  13502: '67c7f6c8/32df7904999ca5913e0501847a6f57b0', // 天空之脊
  14501: '67c7f6c8/d3f398d9ee417e931b1e273242dd8008', // 天空之卷
};
// 崩鐵光錐 item_url hash（rpgcalc equipment/list，2026-12-05 讀取）
const HSR_LC_ICON = {
  23000: '173fa58d218584653820ff77caccf21b',
  23002: '9546212cfd8cdb69dd2ccc2f8c98ff93',
  23005: 'b8c3ce0b876e7acfa8e1f812a7f53240',
  23012: '449ccaee22afa2ddcf378af8a7b0b044',
  23024: 'd8174bc61c339e3283d6d313144cc2cf',
  23040: '1bfe56d6738d0394a91558c3af44d80e',
};
// 崩鐵光錐 enka 小圖（HoyoBuddy 取光錐圖的方式：enka.network
// SpriteOutput/LightConeFigures，方頭像取同站 SpriteOutput/LightConeIcons；
// rpgcalc 需登入拿不到 hash 時用這套，2026-12-06 實測 200）
const HSR_LC_ICON_ENKA = {
  23045: 'https://enka.network/ui/hsr/SpriteOutput/LightConeIcons/23045.png', // 沒有回報的加冕（Saber 專武）
};
// 絕區零音擎／邦布 icon hash（starward ZZZGachaInfo，2026-12-05 讀取）
const NAP_ITEM_ICON = {
  14102: 'c231825683b1f99f168bbcc831aed9d4',
  14104: 'f58ef8dd6b34f8ef0f4a131e81344ee4',
  14109: 'ed5594caf8ef7208107ccca1fd1d7c6f',
  14110: '18aea68562725e562d359fbf26248ccb',
  14114: 'c3d5cc6f3880e889319371c3688de536',
  14132: 'da9fb27b45242665a327e2e159630cad',
  14137: 'a57e36f1c2e2346e1dd82b11ed7f8840',
  14143: '8c30ac4357b3f6ff01ad5ed5890f2bfd',
  14158: '7da8b08b39a597aa5a626998203e2abf',
  54004: '088e5b2bbdf578c92b680fcc76629989',
  54005: '812e3559fbafebde88b7dcb9f7c22b70',
  54010: 'a5c607e534a83bc4d37d0103557d9871',
  54011: '886e35843aedad1019f055c97d256adb',
  54012: '2926ead4ce882338a65272803a42a77e',
  54015: '7fbe6ef8dd39d596a047634f591fc67e',
  54016: 'd32a6d2005154792df89f424d101e186',
  54018: 'aa045ae0b435bff828fd6e6a5fe3d3a4',
  54019: 'ccd4490be97d1e0fff35e968c29e0a37',
  54020: '1dd96a6090f9779d9a00d35c29e28250',
  54021: 'e0c54e785334fed145e2f6e44d1085dd',
  54022: 'b5d08a618b1bf08053b0a56cff3de143',
  54023: '4eefe4be7e1ca6f0f6b968f8811df999',
};
// 官方 3.4 更新公告／先前查證已驗證、上游 metadata 尚無的名稱
// （nap 的 rank 寫 API rank，hk4e 寫 UIGF 星級；產生時 nap 會 +1 正規化）
const MANUAL_NAMES = {
  hk4e: {
    10000140: { name: '沃雅妮莎', rank: 5, type: 'character' }, // 7.1 版 2026-09-23 上線
  },
  hkrpg: {
    // 4.5–4.7 新角，上游 metadata（2026-07-27 快照）尚無；身份以登場日期＋版本首發對照驗證：
    //   1503 真珠：4.6 上半首日 2026-09-28 抽到，4.6 唯一新角（hsr-build／巴哈／GameRant 一致）
    //   1511 星神★阿哈：4.7 上半首日 2026-11-11 抽到，4.7 唯一新角（同上三方一致）
    //   1512 知更鳥•晴歌：4.5 上半 2026-08-31 抽到，4.5 上半新角（下半新角砂金•戲浪 09-12 才上線）
    1503: { name: '真珠', rank: 5, type: 'character' },
    1511: { name: '星神★阿哈', rank: 5, type: 'character' },
    1512: { name: '知更鳥•晴歌', rank: 5, type: 'character' },
  },
  nap: {
    1601: { name: '挽晝', rank: 4, type: 'agent' },
    1641: { name: '菲歐妮', rank: 4, type: 'agent' },
    14160: { name: '蜃炎夢火', rank: 4, type: 'wengine' },
    54024: { name: '夢遊布', rank: 4, type: 'bangboo' },
    12016: { name: '「月相」-弦', rank: 2, type: 'wengine' }, // 3.2 新增 B 級音擎（鋒御），2026-12-13 齊抽到才發現缺名，官方 3.2 更新公告驗證
  },
};

const TYPE_BY_CATEGORY = {
  '角色': 'character', '武器': 'weapon', '光錐': 'lightcone',
  '代理人': 'agent', '音擎': 'wengine', '邦布': 'bangboo',
};

// 上游 metadata 只到 2026-07-27，限定池資料在 2026-08 後缺失；以下手動補充齊有抽到的
// 幾個卡池（只含已驗證的 UP 項，未列出的復刻 UP 不影響齊的紀錄判定，見各條來源）：
//   hk4e 301 2026-09-23：7.1 版當日上線，沃雅妮莎為當期 UP（先前以 GachaBase / AZA.GG 查證）。
//   nap 2001 2026-10-21：3.3 上半 菲歐妮＋維琳娜（復刻），11-11 11:59 結束
//     （fpsgen 3.3 報導、HN 玩新聞 3.3 前瞻整理、xarcai 兌換碼頁三方一致）。
//   nap 2001/2002 2026-12-02：3.4 當日上線，全新角色挽晝、全新音擎蜃炎夢火
//     （Steam 3.4「長日終盡」更新公告：更新開始 2026/12/02 06:00）。
//   hkrpg 11 2026-08-26：4.5 上半 知更鳥•晴歌（NEW）＋風堇（復刻），09-12 11:59 結束
//     （巴哈 4.7 整理文、HN 玩新聞、sygyy 三方一致；齊 08-28 抽到雲璃為歪，08-31 抽到知更鳥•晴歌為 UP）。
//   hkrpg 11 2026-09-28：4.6 上半 真珠（NEW）＋緋英（復刻），10-21 11:59 結束
//     （巴哈 4.7 整理文、hsr-build、GameRant 三方一致；齊 09-28 抽到瓦爾特為歪、真珠為 UP）。
//   hkrpg 11 2026-11-11：4.7 上半 星神★阿哈（NEW）＋銀狼LV.999／火花／爻光（復刻），12-02 11:59 結束
//     （巴哈 4.7 整理文、TapTap 4.7 日曆、GameRant、gamemarket 四方一致；齊 11-11 抽到阿哈為 UP）。
//   未補 4.5 下半／4.6 下半卡池（齊該時段無限定池抽卡，不影響判定；日後補中間紀錄時再補）。
// 標 manual: true，頁面與測試可區分手動補充與上游資料。
const MANUAL_BANNERS = {
  hk4e: [
    { type: 301, start: '2026-09-23 06:00:00', end: '2026-10-14 05:59:59', up: ['10000140'], manual: true, up4: ['10000039', '10000076', '10000036'] },
  ],
  hkrpg: [
    { type: 11, start: '2026-08-26 06:00:00', end: '2026-09-12 11:59:59', up: ['1512', '1409'], manual: true },
    { type: 11, start: '2026-09-28 06:00:00', end: '2026-10-21 11:59:59', up: ['1503', '1505'], manual: true },
    { type: 11, start: '2026-11-11 06:00:00', end: '2026-12-02 11:59:59', up: ['1511', '1506', '1501', '1502'], manual: true },
  ],
  nap: [
    { type: 2001, start: '2026-10-21 06:00:00', end: '2026-11-11 11:59:59', up: ['1641', '1561'], manual: true },
    { type: 2001, start: '2026-12-02 06:00:00', end: '2026-12-23 11:59:59', up: ['1601'], manual: true },
    { type: 2002, start: '2026-12-02 06:00:00', end: '2026-12-23 11:59:59', up: ['14160'], manual: true },
  ],
};

const meta = JSON.parse(readFileSync(UPSTREAM, 'utf8'));
const BUSINESSES = { 0: 'hk4e', 1: 'hkrpg', 2: 'nap' };

// nap 官方 API 池型 → UIGF 池型（Banners 用 API 型別，紀錄用 UIGF 型別）
const NAP_API_TO_UIGF = { 1: 2003, 2: 2001, 3: 2002, 5: 3001 };
const toIso = (s) => String(s).replace('T', ' ').replace(/\+08:00$/, '');

const out = {};
const banners = {};

for (const [bizKey, gameId] of Object.entries(BUSINESSES)) {
  const biz = meta[bizKey];
  const items = {};
  for (const cat of biz.Categories ?? []) {
    const catName = cat.I18n?.['zh-tw']?.Category ?? cat.Category;
    const type = TYPE_BY_CATEGORY[catName] ?? catName;
    const names = cat.I18n?.['zh-tw']?.Entries ?? [];
    (cat.Entries ?? []).forEach(([id, rank], i) => {
      const name = names[i] ?? null;
      // 絕區零原生 rank 4=S、3=A、2=B；正規化為 UIGF 星級 5/4/3
      const uigfRank = gameId === 'nap' ? rank + 1 : rank;
      items[String(id)] = { name, rank: uigfRank, type, icon: null };
    });
  }
  // 手動補名（上游尚無的新物品）；nap 的 rank 是 API rank，需 +1 正規化
  for (const [id, e] of Object.entries(MANUAL_NAMES[gameId] ?? {})) {
    items[id] = { name: e.name, rank: gameId === 'nap' ? e.rank + 1 : e.rank, type: e.type, icon: null };
  }
  // 圖檔
  for (const [id, item] of Object.entries(items)) {
    const n = Number(id);
    if (gameId === 'hk4e') {
      if (item.type === 'character' && GI_CHAR_ICON[n]) item.icon = GI_HEAD + GI_CHAR_ICON[n] + '.png';
      if (item.type === 'weapon' && GI_WEAPON_ICON[n]) item.icon = GI_HEAD + GI_WEAPON_ICON[n] + '.png';
    } else if (gameId === 'hkrpg') {
      if (item.type === 'character') item.icon = HSR_CHAR(n);
      if (item.type === 'lightcone' && HSR_LC_ICON[n]) item.icon = HSR_LC + HSR_LC_ICON[n] + '.png';
      if (item.type === 'lightcone' && HSR_LC_ICON_ENKA[n]) item.icon = HSR_LC_ICON_ENKA[n];
    } else if (gameId === 'nap') {
      if (item.type === 'agent') item.icon = NAP_AGENT(n);
      if ((item.type === 'wengine' || item.type === 'bangboo') && NAP_ITEM_ICON[n]) {
        item.icon = NAP_ITEM + NAP_ITEM_ICON[n] + '.png';
      }
    }
  }
  out[gameId] = { game: gameId, items };
  // 卡池 UP 資料（只留有 UP 金的限定池；上游資料結束後的手動補充附在後面）
  banners[gameId] = (biz.Banners ?? [])
    .filter((b) => Array.isArray(b.UpGolden) && b.UpGolden.length > 0)
    .map((b) => ({
      type: gameId === 'nap' ? (NAP_API_TO_UIGF[b.GachaType] ?? b.GachaType) : b.GachaType,
      start: toIso(b.StartTime),
      end: toIso(b.EndTime),
      up: b.UpGolden.map(String),
    }))
    .concat(MANUAL_BANNERS[gameId] ?? []);
}

for (const [gameId, data] of Object.entries(out)) {
  writeFileSync(join(WEB, `metadata-${gameId}.json`), JSON.stringify(data, null, 1) + '\n');
  console.log(`metadata-${gameId}.json：${Object.keys(data.items).length} 項，`
    + `有圖 ${Object.values(data.items).filter((i) => i.icon).length} 項，`
    + `缺名 ${Object.values(data.items).filter((i) => !i.name).length} 項`);
}
writeFileSync(join(WEB, 'banners.json'), JSON.stringify(banners, null, 1) + '\n');
for (const [g, list] of Object.entries(banners)) console.log(`banners ${g}：${list.length} 個限定池`);

// 覆蓋率檢查：三份紀錄檔裡的 S 物品是否都有名稱與圖
const FILES = {
  hk4e: '/home/hatch/workspace/user/files/888918815_hoyo_buddy_gacha_log_export_uigf_v4_0_0_w5rg.json',
  hkrpg: '/home/hatch/workspace/zzz-gacha-hsr-completed-20261205.json',
  nap: '/home/hatch/workspace/zzz-gacha-2405-completed-20261205.json',
};
const IS_S = { hk4e: (r) => r.rank_type === '5', hkrpg: (r) => r.rank_type === '5', nap: (r) => r.rank_type === '4' || r.rank_type === '5' };
for (const [gameId, path] of Object.entries(FILES)) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const list = data[gameId][0].list;
  const sIds = [...new Set(list.filter(IS_S[gameId]).map((r) => r.item_id))];
  const noName = sIds.filter((id) => !out[gameId].items[id]?.name);
  const noIcon = sIds.filter((id) => !out[gameId].items[id]?.icon);
  console.log(`${gameId}：S 物品 ${sIds.length} 種，缺名 [${noName.join(',') || '無'}]，無圖 [${noIcon.join(',') || '無'}]`);
}
