// ChiGacha 遊戲基本資料：名稱、端點、池子定義、預設 Worker 網址。
// 從 core.mjs 拆出來，讓首頁／側欄／設定頁不用為了遊戲名稱載入整個 core（124KB）；
// core.mjs 會 re-export，舊 import 路徑與三端共用 API 不變。

// 齊自己的 Cloudflare Worker（預設值，設定頁可覆寫 Proxy；同步金鑰只存本地）
export const DEFAULT_PROXY_URL = 'https://chigacha-proxy.tsai97216.workers.dev';
export const DEFAULT_SYNC_URL = 'https://chigacha-sync.tsai97216.workers.dev';

export const GAMES = {
  hk4e: {
    id: 'hk4e',
    name: '原神',
    bizCn: 'hk4e_cn',
    bizGlobal: 'hk4e_global',
    endpointOfficial: 'https://public-operation-hk4e.mihoyo.com/gacha_info/api/getGachaLog',
    endpointOversea: 'https://public-operation-hk4e-sg.hoyoverse.com/gacha_info/api/getGachaLog',
    // 千星奇遇（Miliastra Wonderland）走另一端點 getBeyondGachaLog（genshin.py 實作），同主機。
    endpointBeyondOfficial: 'https://public-operation-hk4e.mihoyo.com/gacha_info/api/getBeyondGachaLog',
    endpointBeyondOversea: 'https://public-operation-hk4e-sg.hoyoverse.com/gacha_info/api/getBeyondGachaLog',
    pools: [
      { api: 100, uigf: 100, name: '新手', en: 'Beginner' },
      { api: 200, uigf: 200, name: '常駐', en: 'Permanent' },
      { api: 301, uigf: 301, name: '角色活動', en: 'Character Event' },
      { api: 302, uigf: 302, name: '武器活動', en: 'Weapon Event' },
      { api: 500, uigf: 500, name: '集錄', en: 'Chronicled' },
      // 千星奇遇的 MW EVENT（2000）與服裝池（20011/20012/20021/20022）站內沒有池設定，暫不抓。
      { api: 1000, uigf: 1000, name: '千星奇遇', en: 'Miliastra Wonderland', endpoint: 'beyond' },
    ],
  },
  hkrpg: {
    id: 'hkrpg',
    name: '崩壞：星穹鐵道',
    bizCn: 'hkrpg_cn',
    bizGlobal: 'hkrpg_global',
    endpointOfficial: 'https://public-operation-hkrpg.mihoyo.com/common/hkrpg_gacha_record/api/getGachaLog',
    endpointOversea: 'https://public-operation-hkrpg-sg.hoyoverse.com/common/hkrpg_gacha_record/api/getGachaLog',
    endpointLdOfficial: 'https://public-operation-hkrpg.mihoyo.com/common/hkrpg_gacha_record/api/getLdGachaLog',
    endpointLdOversea: 'https://public-operation-hkrpg-sg.hoyoverse.com/common/hkrpg_gacha_record/api/getLdGachaLog',
    pools: [
      { api: 1, uigf: 1, name: '常駐', en: 'Permanent' },
      { api: 2, uigf: 2, name: '新手', en: 'Beginner' },
      { api: 11, uigf: 11, name: '角色活動', en: 'Character Event' },
      { api: 12, uigf: 12, name: '光錐活動', en: 'Light Cone Event' },
      // 聯動池（Fate，genshin.py StarRailBannerType FATE_CHARACTER=21 / FATE_WEAPON=22）走 getLdGachaLog。
      { api: 21, uigf: 21, name: '聯動角色', en: 'Collab Character', endpoint: 'ld' },
      { api: 22, uigf: 22, name: '聯動光錐', en: 'Collab Light Cone', endpoint: 'ld' },
    ],
  },
  nap: {
    id: 'nap',
    name: '絕區零',
    bizCn: 'nap_cn',
    bizGlobal: 'nap_global',
    endpointOfficial: 'https://public-operation-nap.mihoyo.com/common/gacha_record/api/getGachaLog',
    endpointOversea: 'https://public-operation-nap-sg.hoyoverse.com/common/gacha_record/api/getGachaLog',
    // 官方 API gacha_type → UIGF v4 gacha_type（以齊的 675 抽實檔驗證）。
    // 102／103 是官方 API 本來就有的型別（genshin.py ZZZBannerType：
    // EXCLUSIVE_RESCREENING=102 角色不歪池、REVERBERATION=103 音擎不歪池），
    // 不是時間拆分——請求時直接帶 gacha_type=102/103（real_gacha_type 同值）。
    pools: [
      { api: 1, uigf: 2003, name: '常駐', en: 'Stable Channel' },
      { api: 2, uigf: 2001, name: '獨家', en: 'Exclusive Channel' },
      { api: 3, uigf: 2002, name: '音擎', en: 'W-Engine Channel' },
      { api: 5, uigf: 3001, name: '邦布', en: 'Bangboo Channel' },
      { api: 102, uigf: 102, name: '角色不歪池', en: 'Exclusive Rescreening' },
      { api: 103, uigf: 103, name: '音擎不歪池', en: 'W-Engine Reverberation' },
    ],
  },
  ww: {
    id: 'ww',
    name: '鳴潮',
    // Kuro 喚取紀錄 API（非 HoYo 遊戲，沒有 game_biz／authkey）：
    // 遊戲內喚取紀錄頁的 Convene 連結帶 svr_id／player_id／record_id，
    // POST https://gmserver-api.aki-game2.net/gacha/record/query（國際服；國服 .com），
    // 一池一次回傳全部紀錄（官方只留 6 個月），連結約 10–20 分鐘過期。
    // 做法對照 Solaris Record（Kirara02/solaris-record）convene_api.dart／convene_url.dart。
    endpoint: 'https://gmserver-api.aki-game2.net/gacha/record/query',
    endpointCn: 'https://gmserver-api.aki-game2.com/gacha/record/query',
    // 保底 80（新手池 50），限定共鳴者 50/50、限定武器 100% 當期；保底同類池繼承。
    pools: [
      { api: 1, uigf: 1, name: '限定共鳴者', en: 'Featured Resonator' },
      { api: 2, uigf: 2, name: '限定武器', en: 'Featured Weapon' },
      { api: 3, uigf: 3, name: '常駐共鳴者', en: 'Permanent Resonator' },
      { api: 4, uigf: 4, name: '常駐武器', en: 'Permanent Weapon' },
      { api: 5, uigf: 5, name: '新手', en: 'Novice Convene' },
      { api: 6, uigf: 6, name: '新手自選', en: "Beginner's Choice Convene" },
      { api: 7, uigf: 7, name: '回歸', en: 'Giveback Event Convene' },
    ],
  },
};

