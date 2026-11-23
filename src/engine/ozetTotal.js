'use strict';

const { AYLAR } = require('../excel/sheetMaps');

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
          index: row.index
        });
        for (let m = 1; m <= 12; m++) {
          byKey.get(key).months[m] = {
            soActual: 0,
            soForecast: 0,
            soForecastCiro: 0,
            siActual: 0,
            siForecast: 0,
            siForecastCiro: 0,
            lansmanUnit: 0,
            lansmanCiro: 0
          };
        }
      }
      const agg = byKey.get(key);
      for (let m = 1; m <= 12; m++) {
        const src = row.months[m];
        agg.months[m].soActual += src.soActual;
        agg.months[m].soForecast += src.soForecast;
        agg.months[m].soForecastCiro += src.soForecastCiro;
        agg.months[m].siActual += src.siActual;
        agg.months[m].siForecast += src.siForecast;
        agg.months[m].siForecastCiro += src.siForecastCiro;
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
        const p = (priceRow && priceRow.whs && priceRow.whs[m]) || l.product.whs2026 || 0;
        agg.months[m].lansmanCiro += u * p;
      }
    }
  }

  return Array.from(byKey.values());
}

/**
 * ÖZET: bayi × ay SELL-IN / LANSMAN / SELL-OUT (adet + ciro)
 */
function buildOzet(bayiForecasts, lansmanPlans, pricesByRef) {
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
        const p = (priceRow && priceRow.whs && priceRow.whs[m]) || l.product.whs2026 || 0;
        ozet.to[bayi].lansman[m] += u * p;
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

module.exports = { buildTotal, buildOzet, AYLAR };
