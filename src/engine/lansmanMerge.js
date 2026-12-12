'use strict';

/**
 * LANSMAN sheet'inde girilen (oranlardan gelen) bayi × ay SI adetlerini
 * bayi / TOTAL satırlarının SI Forecast + SI T/O Forecast alanlarına ekler.
 * Kaynak veri (bayiForecasts) değişmez: SİPARİŞ / ÖZET lansmanı ayrıca topladığı
 * için çift sayım olmasın diye sadece gösterim ve Excel çıktısı için kopya üretir.
 *
 * @param {Array} rows    bayi satırları (veya TOTAL satırları)
 * @param {Array} plans   result.lansmanPlans
 * @param {string|null} bayi  bayi adı; null → tüm bayilerin toplamı (TOTAL)
 * @param {number} ytdEnd YTD son ayı
 */
function mergeLansmanIntoRows(rows, plans, bayi, ytdEnd = 12) {
  const byKey = new Map();
  for (const l of plans || []) {
    const p = l.product || {};
    const key = String(p.referans1 || p.barkod1 || '').trim();
    if (!key) continue;
    const unit = {};
    const to = {};
    const bayiler = bayi ? [bayi] : Object.keys(l.byBayiMonth || {});
    let any = false;
    for (let m = 1; m <= 12; m++) {
      unit[m] = 0;
      to[m] = 0;
      for (const b of bayiler) {
        unit[m] += Number(l.byBayiMonth && l.byBayiMonth[b] && l.byBayiMonth[b][m]) || 0;
        to[m] += Number(l.byBayiMonthTo && l.byBayiMonthTo[b] && l.byBayiMonthTo[b][m]) || 0;
      }
      if (unit[m]) any = true;
    }
    if (any) byKey.set(key, { unit, to });
  }
  if (!byKey.size) return rows;

  return (rows || []).map((row) => {
    const p = row.product || {};
    const key = String(p.referans1 || p.barkod1 || '').trim();
    const add = byKey.get(key);
    if (!add) return row;
    const months = {};
    let siF = 0;
    let siFc = 0;
    for (let m = 1; m <= 12; m++) {
      const src = (row.months && row.months[m]) || {};
      const mon = {
        ...src,
        siForecast: (Number(src.siForecast) || 0) + add.unit[m],
        siForecastCiro: (Number(src.siForecastCiro) || 0) + add.to[m],
        lansmanSi: add.unit[m]
      };
      months[m] = mon;
      if (m <= ytdEnd) {
        siF += mon.siForecast;
        siFc += mon.siForecastCiro;
      }
    }
    return {
      ...row,
      months,
      lansmanMerged: true,
      ytd: { ...(row.ytd || {}), siForecast: siF, siForecastCiro: siFc }
    };
  });
}

module.exports = { mergeLansmanIntoRows };
