'use strict';

const { DEFAULT_CONFIG } = require('../excel/sheetMaps');
const { isGrey } = require('./greyStock');
const { siparisAdet } = require('./formulas');

/**
 * 3 aylık sipariş ihtiyacı:
 * ihtiyac = sum(SI forecast next 3 months) - depo - yoldaki
 * satışa göre ihtiyaç: avg monthly SO * 3 - depo (karşılaştırma)
 * karşılama: gelen / giden
 */
function buildSiparis(catalog, bayiForecasts, lansmanPlans, stokRows, cfg = {}) {
  const horizon = cfg.siparisHorizonMonths ?? DEFAULT_CONFIG.siparisHorizonMonths;
  const startMonth = cfg.siparisStartMonth || 1; // hangi aydan sipariş çalışıldığı
  const bayiler = Object.keys(bayiForecasts || {});

  const stokMap = new Map();
  for (const s of stokRows || []) {
    const key = s.referans || s.barkod;
    stokMap.set(key, s);
  }

  const lansmanByRef = new Map();
  for (const l of lansmanPlans || []) {
    const key = l.product.referans1 || l.product.barkod1;
    lansmanByRef.set(key, l);
  }

  return catalog.map((product) => {
    const key = product.referans1 || product.barkod1;
    const grey = isGrey(product);
    const stokBase = stokMap.get(key) || stokMap.get(product.barkod1) || {
      depoStok: product.depoStok || 0,
      yoldaki: product.yoldaki || 0,
      testerStok: product.testerStok || 0
    };
    const lans = lansmanByRef.get(key);
    // Lansman %20 depoda kalır → sipariş hesabında stoka eklenir
    const stok = {
      ...stokBase,
      depoStok: (stokBase.depoStok || 0) + (lans && lans.depoKalan ? lans.depoKalan : 0)
    };

    const months = {};
    for (let m = 1; m <= 12; m++) {
      let siFc = 0;
      let soFc = 0;
      for (const bayi of bayiler) {
        const row = (bayiForecasts[bayi] || []).find(
          (x) => (x.product.referans1 || x.product.barkod1) === key
        );
        if (!row) continue;
        siFc += row.months[m].siForecast || 0;
        soFc += row.months[m].soForecast || 0;
      }
      if (lans) {
        for (const bayi of bayiler) {
          siFc += (lans.byBayiMonth[bayi] && lans.byBayiMonth[bayi][m]) || 0;
        }
      }
      months[m] = { siForecast: siFc, soForecast: soFc };
    }

    // sipariş ayı blokları: her ay için ileri 3 ay
    const orders = {};
    for (let orderMonth = 1; orderMonth <= 12; orderMonth++) {
      let needFc = 0;
      let needSo = 0;
      for (let h = 0; h < horizon; h++) {
        let m = orderMonth + h;
        if (m > 12) break;
        needFc += months[m].siForecast;
        needSo += months[m].soForecast;
      }
      const depo = stok.depoStok || 0;
      const yoldaki = stok.yoldaki || 0;
      // Gri: sipariş 0 — şablon / operasyon
      const siparisFc = siparisAdet(needFc, depo, yoldaki, grey);
      const siparisSo = siparisAdet(needSo, depo, yoldaki, grey);
      const giden = needFc;
      const gelen = depo + yoldaki + siparisFc;
      const karsilama = giden > 0 ? (gelen / giden) * 100 : 0;

      orders[orderMonth] = {
        needForecast: needFc,
        needSales: needSo,
        depo,
        yoldaki,
        siparisAdet: siparisFc,
        siparisSalesBased: siparisSo,
        gelen,
        giden,
        karsilamaPct: Number.isFinite(karsilama) ? karsilama : 0,
        safetyAdet: Math.round(siparisFc * 0.1)
      };
    }

    return {
      product,
      stok,
      months,
      orders,
      primary: orders[startMonth]
    };
  });
}

module.exports = { buildSiparis };
