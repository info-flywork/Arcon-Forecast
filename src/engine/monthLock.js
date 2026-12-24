'use strict';

/**
 * Ay kilidi — karar 2026-12-23:
 *  - Sell-out / sell-in'i yüklenen aylar kapanır; forecast'leri artık değişmez.
 *  - Satırda tek Forecast Index vardır; değişince bütün açık aylar ondan hesaplanır (aya özel index yok).
 */

/** Kapanmış son ay (0 = henüz kapanan ay yok). */
function closedThrough(result) {
  const cfg = (result && result.config) || {};
  if (cfg.closedMonth != null) return Number(cfg.closedMonth) || 0;
  // Bu alan eklenmeden önce kaydedilmiş çalışmalar: gerçekleşeni olan son ay.
  // (asOfMonth kullanılamaz: yıllık üretimde de 12'dir.)
  let last = 0;
  for (const rows of Object.values((result && result.bayiForecasts) || {})) {
    for (const row of rows || []) {
      for (let m = 12; m > last; m--) {
        const x = row.months && row.months[m];
        if (x && (x.soActualFy || x.siActualFy)) { last = m; break; }
      }
    }
  }
  return last;
}

/**
 * Lansman → RPT: lansman ayı kapanınca (ör. lansman Mayıs, çalışma ayı Haziran) ürün artık sürekli üründür.
 * @returns {Map<string, { rpt: boolean, rptAy: number|null }>} rptAy: RPT'nin başladığı ay (Aralık lansmanında null)
 */
function rptDurumu(result) {
  const closed = closedThrough(result);
  const out = new Map();
  for (const l of (result && result.lansmanPlans) || []) {
    const key = String((l.product && (l.product.referans1 || l.product.barkod1)) || '').trim();
    if (!key || !l.month) continue;
    out.set(key, { rpt: closed >= l.month, rptAy: l.month < 12 ? l.month + 1 : null });
  }
  return out;
}

module.exports = { closedThrough, rptDurumu };
