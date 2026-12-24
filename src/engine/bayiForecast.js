'use strict';

const { AYLAR, DEFAULT_CONFIG } = require('../excel/sheetMaps');
const { keyMatch } = require('./indexCalc');
const { priceAt } = require('./pricing');
const {
  soUnitForecast,
  siUnitForecast,
  soToForecast,
  siToForecast,
  indexRatio,
  isDigerSiOnly,
  TEMPLATE_CONSTANTS
} = require('./formulas');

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

/**
 * Bayi bazlı SO/SI — Sisley şablon formülleri:
 *   W  = ROUND(IF(A="AKTİF", V*P/100, 0), 0)
 *   EY = ROUND(IF(A="L", 0, W*EY$4), 0)
 *   CK = W * PSF * (1-CK$4)
 *   HM = WHS * EY * (1-I$3)
 */
function buildBayiForecasts(catalog, indexes, so2026, si2026, pricesByRef, cfg = {}) {
  const year = cfg.baseYear ?? DEFAULT_CONFIG.baseYear;
  const bayiler = cfg.bayiler || ['BEYMEN', 'BOYNER', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER'];
  const soToDiscount = cfg.soToDiscount != null ? cfg.soToDiscount : TEMPLATE_CONSTANTS.soToDiscount;
  const siToDiscount = cfg.siToDiscount != null ? cfg.siToDiscount : TEMPLATE_CONSTANTS.siToDiscount;
  const soToSiFactor = cfg.soToSiFactor != null ? cfg.soToSiFactor : TEMPLATE_CONSTANTS.soToSiFactor;
  const out = {};

  // DİĞER varsayılan SO alır; SI-only istisnası markaya göre (cfg.digerSiOnlyBrands).
  for (const bayi of bayiler) {
    const diger = isDigerSiOnly(bayi, cfg);
    const indexMap = indexes[bayi] || new Map();
    out[bayi] = catalog.map((product) => {
      const key = product.referans1 || product.barkod1;
      const idxInfo = indexMap.get(key) || { index: 100 };
      // Forecast Index manuel: override yoksa forecast üretme (0)
      const hasManualIndex = product.indexOverride != null && product.indexOverride !== '';
      const index = hasManualIndex ? Number(product.indexOverride) : null;
      const so = aggregateMonthly(so2026, bayi, product, year);
      const si = aggregateMonthly(si2026, bayi, product, year);
      const months = {};

      for (const ay of AYLAR) {
        const m = ay.no;
        const soAct = so[m].adet;
        const siAct = si[m].adet;
        const hasIndex = index != null && Number.isFinite(index);
        let soFc;
        let siFc;
        if (diger) {
          // DİĞER: SO yok (onlardan SO verisi alınmıyor).
          // SI forecast doğrudan SI actual × index (INDEX DATA SI bazlı).
          soFc = 0;
          siFc = hasIndex ? soUnitForecast(product.durum, siAct, index) : 0;
        } else {
          // Şablon W — Index girilmeden forecast yok
          soFc = hasIndex ? soUnitForecast(product.durum, soAct, index) : 0;
          // Şablon EY = W * EY$4 (L → 0)
          siFc = soFc ? siUnitForecast(product.durum, soFc, soToSiFactor) : 0;
        }

        const { psf, whs } = priceAt(pricesByRef, key, m, product, bayi);

        const soFcCiro = soToForecast(soFc, psf, soToDiscount);
        const siFcCiro = siToForecast(siFc, whs, siToDiscount);

        months[m] = {
          soActual: soAct,
          soForecast: soFc,
          soActualFy: 0,
          soActualCiro: so[m].ciro,
          soForecastCiro: soFcCiro,
          soIndex: indexRatio(soFc, soAct),
          soIndexFy: indexRatio(0, soFc),
          siActual: siAct,
          siForecast: siFc,
          siActualFy: 0,
          siActualCiro: si[m].ciro,
          siForecastCiro: siFcCiro,
          siIndex: indexRatio(siFc, siAct),
          siIndexFy: indexRatio(0, siFc)
        };
      }

      const ytdEnd = cfg.ytdEndMonth ?? DEFAULT_CONFIG.ytdEndMonth;
      let soYtd26 = 0;
      let soYtd27 = 0;
      let siYtd26 = 0;
      let siYtd27 = 0;
      let soYtd26Ciro = 0;
      let soYtd27Ciro = 0;
      let siYtd26Ciro = 0;
      let siYtd27Ciro = 0;
      for (let m = 1; m <= ytdEnd; m++) {
        soYtd26 += months[m].soActual;
        soYtd27 += months[m].soForecast;
        siYtd26 += months[m].siActual;
        siYtd27 += months[m].siForecast;
        soYtd26Ciro += months[m].soActualCiro;
        soYtd27Ciro += months[m].soForecastCiro;
        siYtd26Ciro += months[m].siActualCiro;
        siYtd27Ciro += months[m].siForecastCiro;
      }

      return {
        product,
        bayi,
        index: hasManualIndex ? index : null,
        indexYtd: idxInfo.index,
        indexOverride: hasManualIndex ? index : null,
        months,
        ytd: {
          soActual: soYtd26,
          soForecast: soYtd27,
          soActualCiro: soYtd26Ciro,
          soForecastCiro: soYtd27Ciro,
          soIndex: indexRatio(soYtd27, soYtd26),
          siActual: siYtd26,
          siForecast: siYtd27,
          siActualCiro: siYtd26Ciro,
          siForecastCiro: siYtd27Ciro,
          siIndex: indexRatio(siYtd27, siYtd26)
        }
      };
    });
  }

  fillActualCiroFromAdet(out, { ...cfg, ytdEndMonth: cfg.ytdEndMonth ?? DEFAULT_CONFIG.ytdEndMonth });
  return out;
}

/**
 * T/O Actual: satış dosyasında ciro yoksa (ör. SO INDEX DATA'dan geldiyse)
 * gerçekleşen adet × 2026 fiyatı × (1 − indirim) ile hesaplanır.
 *   SO: adet × PSF 2026 × (1 − SO indirim)   SI: adet × WHS 2026 × (1 − SI indirim)
 * Dosyada gerçek ciro varsa o kullanılır. İdempotent (…Calc bayrağı).
 */
function fillActualCiroFromAdet(bayiForecasts, cfg = {}) {
  const soDisc = cfg.soToDiscount != null ? cfg.soToDiscount : TEMPLATE_CONSTANTS.soToDiscount;
  const siDisc = cfg.siToDiscount != null ? cfg.siToDiscount : TEMPLATE_CONSTANTS.siToDiscount;
  const ytdEnd = cfg.ytdEndMonth ?? DEFAULT_CONFIG.ytdEndMonth;
  for (const rows of Object.values(bayiForecasts || {})) {
    for (const row of rows || []) {
      const p = row.product || {};
      const bp = (p.bayiPrices && row.bayi && p.bayiPrices[row.bayi]) || {};
      const psf = Number(bp.psf) || Number(p.psf2026) || 0;
      const whs = Number(bp.whs) || Number(p.whs2026) || 0;
      let soY = 0;
      let siY = 0;
      for (let m = 1; m <= 12; m++) {
        const x = row.months && row.months[m];
        if (!x) continue;
        if (x.soActualCiroCalc || !(x.soActualCiro > 0)) {
          x.soActualCiro = (Number(x.soActual) || 0) * psf * (1 - soDisc);
          x.soActualCiroCalc = true;
        }
        if (x.siActualCiroCalc || !(x.siActualCiro > 0)) {
          x.siActualCiro = (Number(x.siActual) || 0) * whs * (1 - siDisc);
          x.siActualCiroCalc = true;
        }
        if (m <= ytdEnd) { soY += x.soActualCiro; siY += x.siActualCiro; }
      }
      if (row.ytd) { row.ytd.soActualCiro = soY; row.ytd.siActualCiro = siY; }
    }
  }
}

module.exports = { buildBayiForecasts, aggregateMonthly, fillActualCiroFromAdet };
