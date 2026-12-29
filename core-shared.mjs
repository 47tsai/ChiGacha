// ChiGacha core-shared — core 拆分（v1.1.7）後的共用小工具：id 比較與紀錄排序。
// 統計／紀錄／抓取／匯出模組共用，避免各複製一份。行為與原 core.mjs 完全一致。

export function compareIdDesc(a, b) {
  try {
    const d = BigInt(b) - BigInt(a);
    return d > 0n ? 1 : d < 0n ? -1 : 0;
  } catch {
    return a < b ? 1 : a > b ? -1 : 0; // 非純數字 id 時退回字串比較
  }
}

export function sortRecordsDesc(records) {
  return [...records].sort((a, b) => {
    if (a.time !== b.time) return a.time < b.time ? 1 : -1;
    return compareIdDesc(a.id, b.id);
  });
}
