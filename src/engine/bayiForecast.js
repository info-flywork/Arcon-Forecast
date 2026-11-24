'use strict';

const { AYLAR, DEFAULT_CONFIG } = require('../excel/sheetMaps');
const { keyMatch } = require('./indexCalc');

function aggregateMonthly(salesRows, bayi, product, year) {
  const byMonth = {};
  for (let m = 1; m <= 12; m++) byMonth[m] = { adet: 0, ciro: 0 };
  for (const r of salesRows) {
    if (r.yil && r.yil !== year) continue;
    if (String(r.bayi).toUpperCase() !== String(bayi).toUpperCase()) continue;
    if (!keyMatch(r, product)) continue;
    const m = r.aySira;
    if (!m || m < 1 || m > 12) continue;
    byMonth[m].adet += r.adet || 0;
    byMonth[m].ciro += r.ciro || 0;
  }
  return byMonth;
}

function isAktif(product) {
  return String(product.durum || '').toUpperCase() === 'AKTİF';
}

/**
 * Bayi bazlı SO/SI 2026 actual + 2027 forecast
 */
function buildBayiForecasts(catalog, indexes, so2026, si2026, pricesByRef, cfg = {}) {
  const year = cfg.baseYear ?? DEFAULT_CONFIG.baseYear;
  const bayiler = cfg.bayiler || ['BEYMEN', 'BOYNER', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER'];
  const out = {};

  for (const bayi of bayiler) {
    const indexMap = indexes[bayi] || new Map();
    out[bayi] = catalog.map((product) => {
      const key = product.referans1 || product.barkod1;
      const idxInfo = indexMap.get(key) || { index: 100 };
      const index = product.indexOverride != null ? product.indexOverride : idxInfo.index;
      const so = aggregateMonthly(so2026, bayi, product, year);
      const si = aggregateMonthly(si2026, bayi, product, year);
      const months = {};

      for (const ay of AYLAR) {
        const m = ay.no;
        const soAct = so[m].adet;
        const siAct = si[m].adet;
        const soFc = isAktif(product) ? Math.round((soAct * index) / 100) : 0;
        const siFc = isAktif(product) ? Math.round((siAct * index) / 100) : 0;
        const price = (pricesByRef && (pricesByRef[key] || {})[m]) || product.psf2026 || 0;
        const whs = (pricesByRef && (pricesByRef[key] || {}).whs && pricesByRef[key].whs[m]) || product.whs2026 || 0;

        months[m] = {
          soActual: soAct,
          soForecast: soFc,
          soActualFy: 0,
          soActualCiro: so[m].ciro,
          soForecastCiro: soFc * price,
          siActual: siAct,
          siForecast: siFc,
          siActualFy: 0,
          siActualCiro: si[m].ciro,
          siForecastCiro: siFc * whs
        };
      }

      // YTD (1..ytdEnd)
      const ytdEnd = cfg.ytdEndMonth ?? DEFAULT_CONFIG.ytdEndMonth;
      let soYtd26 = 0;
      let soYtd27 = 0;
      let siYtd26 = 0;
      let siYtd27 = 0;
      for (let m = 1; m <= ytdEnd; m++) {
        soYtd26 += months[m].soActual;
        soYtd27 += months[m].soForecast;
        siYtd26 += months[m].siActual;
        siYtd27 += months[m].siForecast;
      }

      return {
        product,
        index,
        indexYtd: idxInfo.index,
        months,
        ytd: {
          soActual: soYtd26,
          soForecast: soYtd27,
          siActual: siYtd26,
          siForecast: siYtd27
        }
      };
    });
  }

  return out;
}

module.exports = { buildBayiForecasts, aggregateMonthly };
