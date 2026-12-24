'use strict';

const { DEFAULT_CONFIG } = require('../excel/sheetMaps');
const { isGrey } = require('./greyStock');
const { keyMatch } = require('./indexCalc');
const { siparisAdet } = require('./formulas');

/**
 * SİPARİŞ sheet sağ bölgesi — ürün bazında aylık SO/SI (yıl bazlı), tüm bayiler toplamı.
 * SO kaynağı: INDEX DATA; SI kaynağı: INDEX DATA SI.
 * @returns {Map<string, {so:{[yil]:number[]}, si:{[yil]:number[]}}>}
 */
function buildSiparisSalesHistory(catalog, indexData = [], indexDataSi = [], cfg = {}) {
  const priorYear = cfg.priorYear ?? DEFAULT_CONFIG.priorYear;
  const baseYear = cfg.baseYear ?? DEFAULT_CONFIG.baseYear;
  const years = [priorYear, baseYear];

  const emptyByYear = () => {
    const o = {};
    for (const y of years) o[y] = new Array(13).fill(0); // 1..12 kullanılır
    return o;
  };

  // Yıla göre ön filtre (performans)
  const soRows = indexData.filter((r) => years.includes(r.yil));
  const siRows = indexDataSi.filter((r) => years.includes(r.yil));

  const out = new Map();
  for (const product of catalog) {
    const key = product.referans1 || product.barkod1;
    const so = emptyByYear();
    const si = emptyByYear();
    for (const r of soRows) {
      if (!keyMatch(r, product)) continue;
      const m = r.aySira;
      if (so[r.yil] && m >= 1 && m <= 12) so[r.yil][m] += r.adet || 0;
    }
    for (const r of siRows) {
      if (!keyMatch(r, product)) continue;
      const m = r.aySira;
      if (si[r.yil] && m >= 1 && m <= 12) si[r.yil][m] += r.adet || 0;
    }
    out.set(key, { so, si, priorYear, baseYear });
  }
  return out;
}

/**
 * 3 aylık sipariş ihtiyacı:
 * ihtiyac = sum(SI forecast next 3 months) - depo - yoldaki
 * satışa göre ihtiyaç: avg monthly SO * 3 - depo (karşılaştırma)
 * karşılama: gelen / giden
 */
function buildSiparis(catalog, bayiForecasts, lansmanPlans, stokRows, cfg = {}, extra = {}) {
  // YD Karşılama: yurt dışının siparişe karşılık gönderdiği adet {ay: {ref: adet}} (dosyadan)
  const yd = extra.ydKarsilama || {};
  // Birim fiyat (EXWORK): YD dosyasından gelen fiyat > katalog exwork
  const exworkByRef = extra.exworkByRef || {};
  // Elle girilen adetler {ay: {ref: adet}}: sipariş formülün önüne geçer, testerin formülü yoktur
  const manual = extra.siparisManual || {};
  const tester = extra.testerSiparis || {};
  const ydTester = extra.ydTester || {};
  // Safety adetleri elle yazılır (formülü yoktur)
  const safety = extra.safetySiparis || {};
  const safetyTester = extra.safetyTester || {};
  const pick = (map, m, key) => (map[m] && map[m][key] != null ? Number(map[m][key]) : null);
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
    const exwork = Number(exworkByRef[key]) || Number(product.exwork) || 0;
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
      const siparisFormul = siparisAdet(needFc, depo, yoldaki, grey);
      const elle = grey ? null : pick(manual, orderMonth, key);
      const siparisFc = elle != null ? elle : siparisFormul;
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
        siparisFormul,
        siparisElle: elle != null,
        testerSiparis: grey ? 0 : pick(tester, orderMonth, key) || 0,
        siparisSalesBased: siparisSo,
        gelen,
        giden,
        karsilamaPct: Number.isFinite(karsilama) ? karsilama : 0,
        safetyAdet: grey ? 0 : pick(safety, orderMonth, key) || 0,
        safetyTesterAdet: grey ? 0 : pick(safetyTester, orderMonth, key) || 0,
        ydAdet: pick(yd, orderMonth, key),
        ydTesterAdet: pick(ydTester, orderMonth, key)
      };
    }

    return {
      product,
      exwork,
      stok,
      months,
      orders,
      primary: orders[startMonth]
    };
  });
}

/** buildSiparis'in elle girilen / dosyadan gelen verileri (job.inputs içinden) */
function siparisExtra(inputs) {
  const i = inputs || {};
  return {
    ydKarsilama: i.ydKarsilama || {},
    ydTester: i.ydTester || {},
    exworkByRef: i.exworkByRef || {},
    siparisManual: i.siparisManual || {},
    testerSiparis: i.testerSiparis || {},
    safetySiparis: i.safetySiparis || {},
    safetyTester: i.safetyTester || {}
  };
}

module.exports = { buildSiparis, buildSiparisSalesHistory, siparisExtra };
