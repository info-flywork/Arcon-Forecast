'use strict';

const { AYLAR } = require('../excel/sheetMaps');

/** Lansman T/O: LANSMAN sheet'indeki tutar (adet × WHS × (1 − SI iskontosu)); şablonda ÖZET de bunu okur */
function lansmanTutar(l, priceRow, bayi, m) {
  const to = l.byBayiMonthTo && l.byBayiMonthTo[bayi] && l.byBayiMonthTo[bayi][m];
  if (to != null) return Number(to) || 0;
  const p = (priceRow && priceRow.whs && priceRow.whs[m]) || l.product.whs2026 || 0;
  return (l.byBayiMonth[bayi][m] || 0) * p;
}

function buildTotal(bayiForecasts, lansmanPlans, pricesByRef) {
  const bayiler = Object.keys(bayiForecasts || {});
  if (!bayiler.length) return [];

  const byKey = new Map();

  for (const bayi of bayiler) {
    for (const row of bayiForecasts[bayi]) {
      const key = row.product.referans1 || row.product.barkod1;
      if (!byKey.has(key)) {
        byKey.set(key, {
          product: row.product,
          months: {},
          index: row.index,
          indexYtd: row.indexYtd != null ? row.indexYtd : row.index,
          indexOverride: row.indexOverride != null ? row.indexOverride : null,
          ytd: {
            soActual: 0,
            soForecast: 0,
            soActualCiro: 0,
            soForecastCiro: 0,
            siActual: 0,
            siForecast: 0,
            siActualCiro: 0,
            siForecastCiro: 0
          }
        });
        for (let m = 1; m <= 12; m++) {
          byKey.get(key).months[m] = {
            soActual: 0,
            soForecast: 0,
            soActualFy: 0,
            soActualFyCiro: 0,
            soActualCiro: 0,
            soForecastCiro: 0,
            siActual: 0,
            siForecast: 0,
            siActualFy: 0,
            siActualFyCiro: 0,
            siActualCiro: 0,
            siForecastCiro: 0,
            lansmanUnit: 0,
            lansmanCiro: 0
          };
        }
      }
      const agg = byKey.get(key);
      // TOTAL Forecast Index: bayiler aynı override’ı paylaşırsa göster
      if (row.indexOverride != null && row.indexOverride !== '') {
        if (agg.indexOverride == null) agg.indexOverride = row.indexOverride;
        else if (Number(agg.indexOverride) !== Number(row.indexOverride)) {
          // farklı bayilerde farklı index → TOTAL’da ortak yok; son yazılanı tut
          agg.indexOverride = row.indexOverride;
        }
      }
      if (row.index != null) agg.index = row.index;
      // Index giren: bayiler arasında en son giren
      if (row.indexAt && (!agg.indexAt || row.indexAt > agg.indexAt)) {
        agg.indexAt = row.indexAt;
        agg.indexBy = row.indexBy || '';
      }
      for (let m = 1; m <= 12; m++) {
        const src = row.months[m] || {};
        agg.months[m].soActual += src.soActual || 0;
        agg.months[m].soForecast += src.soForecast || 0;
        agg.months[m].soActualFy += src.soActualFy || 0;
        agg.months[m].soActualFyCiro += src.soActualFyCiro || 0;
        agg.months[m].soForecastCiro += src.soForecastCiro || 0;
        agg.months[m].soActualCiro += src.soActualCiro || 0;
        agg.months[m].siActual += src.siActual || 0;
        agg.months[m].siForecast += src.siForecast || 0;
        agg.months[m].siActualFy += src.siActualFy || 0;
        agg.months[m].siActualFyCiro += src.siActualFyCiro || 0;
        agg.months[m].siForecastCiro += src.siForecastCiro || 0;
        agg.months[m].siActualCiro += src.siActualCiro || 0;
      }
      if (row.ytd) {
        agg.ytd.soActual += row.ytd.soActual || 0;
        agg.ytd.soForecast += row.ytd.soForecast || 0;
        agg.ytd.soActualCiro += row.ytd.soActualCiro || 0;
        agg.ytd.soForecastCiro += row.ytd.soForecastCiro || 0;
        agg.ytd.siActual += row.ytd.siActual || 0;
        agg.ytd.siForecast += row.ytd.siForecast || 0;
        agg.ytd.siActualCiro += row.ytd.siActualCiro || 0;
        agg.ytd.siForecastCiro += row.ytd.siForecastCiro || 0;
      }
    }
  }

  for (const l of lansmanPlans || []) {
    const key = l.product.referans1 || l.product.barkod1;
    const agg = byKey.get(key);
    if (!agg) continue;
    const priceRow = pricesByRef && pricesByRef[key];
    for (const bayi of Object.keys(l.byBayiMonth || {})) {
      for (let m = 1; m <= 12; m++) {
        const u = l.byBayiMonth[bayi][m] || 0;
        agg.months[m].lansmanUnit += u;
        agg.months[m].lansmanCiro += lansmanTutar(l, priceRow, bayi, m);
      }
    }
  }

  return Array.from(byKey.values());
}

const AKS_SIRA = ['CİLT', 'CİLT - GÜNEŞ', 'MAKYAJ', 'MAKYAJ - AKSESUAR', 'PARFÜM', 'SAÇ BAKIMI'];
const AKS_YOK = 'AKS GİRİLMEMİŞ';

function aksOf(product) {
  return String((product && product.aks) || '').trim().toLocaleUpperCase('tr-TR') || AKS_YOK;
}

/**
 * ÖZET + AKS kırılımı: genel tablo ve her AKS için aynı yapıda ayrı tablo.
 * aks: [{ aks, unit, to }] — toplamları genel tabloya eşittir.
 */
function buildOzet(bayiForecasts, lansmanPlans, pricesByRef) {
  const ozet = buildOzetTable(bayiForecasts, lansmanPlans, pricesByRef);
  const names = new Set();
  for (const rows of Object.values(bayiForecasts || {})) for (const r of rows) names.add(aksOf(r.product));
  for (const l of lansmanPlans || []) names.add(aksOf(l.product));
  const sira = (n) => (n === AKS_YOK ? 999 : (AKS_SIRA.indexOf(n) + 1 || 500));
  ozet.aks = [...names]
    .sort((a, b) => sira(a) - sira(b) || a.localeCompare(b, 'tr'))
    .map((aks) => {
      const part = {};
      for (const [bayi, rows] of Object.entries(bayiForecasts || {})) part[bayi] = rows.filter((r) => aksOf(r.product) === aks);
      const plans = (lansmanPlans || []).filter((l) => aksOf(l.product) === aks);
      return { aks, ...buildOzetTable(part, plans, pricesByRef) };
    });
  return ozet;
}

/** Forecast yılı gerçekleşeni + AKS kırılımı (hedef kıyası için) */
function buildActuals(bayiForecasts) {
  const names = new Set();
  for (const rows of Object.values(bayiForecasts || {})) for (const r of rows) names.add(aksOf(r.product));
  const out = buildActualsTable(bayiForecasts);
  out.aks = [...names].map((aks) => {
    const part = {};
    for (const [bayi, rows] of Object.entries(bayiForecasts || {})) part[bayi] = rows.filter((r) => aksOf(r.product) === aks);
    return { aks, ...buildActualsTable(part) };
  });
  return out;
}

/** Gerçekleşen: bayi × ay */
function buildActualsTable(bayiForecasts) {
  const bayiler = Object.keys(bayiForecasts || {});
  const out = { unit: {}, to: {} };
  for (const name of [...bayiler, 'TOTAL']) {
    for (const k of ['unit', 'to']) {
      out[k][name] = { sellIn: {}, sellOut: {} };
      for (let m = 1; m <= 12; m++) { out[k][name].sellIn[m] = 0; out[k][name].sellOut[m] = 0; }
    }
  }
  for (const bayi of bayiler) {
    for (const row of bayiForecasts[bayi]) {
      for (let m = 1; m <= 12; m++) {
        const mon = row.months[m] || {};
        for (const name of [bayi, 'TOTAL']) {
          out.unit[name].sellOut[m] += mon.soActualFy || 0;
          out.unit[name].sellIn[m] += mon.siActualFy || 0;
          out.to[name].sellOut[m] += mon.soActualFyCiro || 0;
          out.to[name].sellIn[m] += mon.siActualFyCiro || 0;
        }
      }
    }
  }
  return out;
}

/** bayi × ay SELL-IN / LANSMAN / SELL-OUT (adet + ciro) */
function buildOzetTable(bayiForecasts, lansmanPlans, pricesByRef) {
  const bayiler = Object.keys(bayiForecasts || {});
  const ozet = { unit: {}, to: {} };

  for (const bayi of bayiler) {
    ozet.unit[bayi] = { sellIn: {}, lansman: {}, sellOut: {} };
    ozet.to[bayi] = { sellIn: {}, lansman: {}, sellOut: {} };
    for (let m = 1; m <= 12; m++) {
      ozet.unit[bayi].sellIn[m] = 0;
      ozet.unit[bayi].lansman[m] = 0;
      ozet.unit[bayi].sellOut[m] = 0;
      ozet.to[bayi].sellIn[m] = 0;
      ozet.to[bayi].lansman[m] = 0;
      ozet.to[bayi].sellOut[m] = 0;
    }

    for (const row of bayiForecasts[bayi]) {
      for (let m = 1; m <= 12; m++) {
        ozet.unit[bayi].sellIn[m] += row.months[m].siForecast;
        ozet.unit[bayi].sellOut[m] += row.months[m].soForecast;
        ozet.to[bayi].sellIn[m] += row.months[m].siForecastCiro;
        ozet.to[bayi].sellOut[m] += row.months[m].soForecastCiro;
      }
    }
  }

  for (const l of lansmanPlans || []) {
    const key = l.product.referans1 || l.product.barkod1;
    const priceRow = pricesByRef && pricesByRef[key];
    for (const bayi of Object.keys(l.byBayiMonth || {})) {
      if (!ozet.unit[bayi]) continue;
      for (let m = 1; m <= 12; m++) {
        const u = l.byBayiMonth[bayi][m] || 0;
        ozet.unit[bayi].lansman[m] += u;
        ozet.to[bayi].lansman[m] += lansmanTutar(l, priceRow, bayi, m);
      }
    }
  }

  // TOTAL satırları
  ozet.unit.TOTAL = { sellIn: {}, lansman: {}, sellOut: {} };
  ozet.to.TOTAL = { sellIn: {}, lansman: {}, sellOut: {} };
  for (let m = 1; m <= 12; m++) {
    ozet.unit.TOTAL.sellIn[m] = 0;
    ozet.unit.TOTAL.lansman[m] = 0;
    ozet.unit.TOTAL.sellOut[m] = 0;
    ozet.to.TOTAL.sellIn[m] = 0;
    ozet.to.TOTAL.lansman[m] = 0;
    ozet.to.TOTAL.sellOut[m] = 0;
    for (const bayi of bayiler) {
      ozet.unit.TOTAL.sellIn[m] += ozet.unit[bayi].sellIn[m];
      ozet.unit.TOTAL.lansman[m] += ozet.unit[bayi].lansman[m];
      ozet.unit.TOTAL.sellOut[m] += ozet.unit[bayi].sellOut[m];
      ozet.to.TOTAL.sellIn[m] += ozet.to[bayi].sellIn[m];
      ozet.to.TOTAL.lansman[m] += ozet.to[bayi].lansman[m];
      ozet.to.TOTAL.sellOut[m] += ozet.to[bayi].sellOut[m];
    }
  }

  return ozet;
}

module.exports = { buildTotal, buildOzet, buildActuals, AYLAR };
