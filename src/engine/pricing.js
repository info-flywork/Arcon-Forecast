'use strict';

const { DEFAULT_CONFIG } = require('../excel/sheetMaps');
const { priceChain, srpTsfPsf, TEMPLATE_CONSTANTS } = require('./formulas');

const TR_AY = {
  OCAK: 1, ŞUBAT: 2, SUBAT: 2, MART: 3, NİSAN: 4, NISAN: 4,
  MAYIS: 5, HAZİRAN: 6, HAZIRAN: 6, TEMMUZ: 7, AĞUSTOS: 8, AGUSTOS: 8,
  EYLÜL: 9, EYLUL: 9, EKİM: 10, EKIM: 10, KASIM: 11, ARALIK: 12
};

function num(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

function isLansmanProduct(p) {
  const durum = String(p.durum || '').trim().toLocaleUpperCase('tr-TR');
  return durum === 'L' || durum === 'LANSMAN' || !!String(p.lansmanTarihi || '').trim();
}

/**
 * Lansman fiyatlaması bu ürüne uygulanır mı? Durum L ise her zaman;
 * yalnızca tarihi olan ürün (ör. AKTİF, 2026 lansmanı) ise tarih forecast yılı içinde ise.
 * @returns {{ applies: boolean, start: number|null }}
 */
function lansmanPricing(p, forecastYear) {
  const durum = String(p.durum || '').trim().toLocaleUpperCase('tr-TR');
  const isL = durum === 'L' || durum === 'LANSMAN';
  const hasTarih = !!String(p.lansmanTarihi || '').trim();
  if (!isL && !hasTarih) return { applies: false, start: null };
  const start = lansmanStartMonth(p.lansmanTarihi, forecastYear);
  // Tarihli ama L olmayan ürün: başka yılın lansmanı → normal fiyat
  if (!isL) {
    const { year } = lansmanYearMonth(p.lansmanTarihi);
    if (year && year !== Number(forecastYear)) return { applies: false, start: null };
  }
  return { applies: true, start };
}

/**
 * Lansman tarihinin forecast yılındaki ayı.
 * Önceki yıl → 1 (yılbaşından itibaren rafta), sonraki yıl → null (bu yıl fiyat yok).
 */
/**
 * Lansman tarihini { year, month } olarak okur (yıl yoksa null).
 * Biçimler: 2027-05-01 · 01.05.2027 · "Mayıs 27" · "Mayıs" · Date · Excel seri no.
 */
function lansmanYearMonth(tarih) {
  if (tarih == null || tarih === '') return { year: null, month: null };
  let year = null;
  let month = null;
  if (tarih instanceof Date) {
    year = tarih.getFullYear();
    month = tarih.getMonth() + 1;
  } else {
    const s = String(tarih).trim();
    let m = s.match(/^(\d{4})-(\d{1,2})/);
    if (m) {
      year = Number(m[1]);
      month = Number(m[2]);
    } else if ((m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})/))) {
      month = Number(m[2]);
      year = Number(m[3].length === 2 ? '20' + m[3] : m[3]);
    } else {
      const named = s.toLocaleUpperCase('tr-TR').match(
        /^(OCAK|ŞUBAT|SUBAT|MART|NİSAN|NISAN|MAYIS|HAZİRAN|HAZIRAN|TEMMUZ|AĞUSTOS|AGUSTOS|EYLÜL|EYLUL|EKİM|EKIM|KASIM|ARALIK)\D*(\d{2,4})?/
      );
      if (named) {
        month = TR_AY[named[1]] || null;
        if (named[2]) year = Number(named[2].length === 2 ? '20' + named[2] : named[2]);
      } else if (Number.isFinite(Number(s)) && Number(s) > 40000) {
        const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000);
        year = d.getUTCFullYear();
        month = d.getUTCMonth() + 1;
      }
    }
  }
  if (!month || month < 1 || month > 12) return { year: null, month: null };
  return { year: year || null, month };
}

/** Forecast yılı içindeki lansman ayı; tarih o yıl değilse null. */
function lansmanMonthInYear(tarih, forecastYear) {
  const { year, month } = lansmanYearMonth(tarih);
  if (!month) return null;
  if (year && Number(forecastYear) && year !== Number(forecastYear)) return null;
  return month;
}

function lansmanStartMonth(tarih, forecastYear) {
  if (tarih == null || tarih === '') return 1;
  const { year, month } = lansmanYearMonth(tarih);
  if (!month) return 1;
  const fy = Number(forecastYear);
  if (year && fy) {
    if (year < fy) return 1;
    if (year > fy) return null;
  }
  return month;
}

/**
 * Manuel ilk fiyattan zinciri kurar: lansman ayından önce 0, lansman ayı = giriş,
 * sonraki aylar önceki ay × zam (sadece zam aylarında).
 */
function lansmanChain(start, base, zam1, zam2) {
  const out = {};
  for (let m = 1; m <= 12; m++) {
    if (!start || m < start || !base) {
      out[m] = 0;
      continue;
    }
    if (m === start) {
      out[m] = num(base);
      continue;
    }
    let v = out[m - 1];
    if (zam1 && m === Number(zam1.month)) v = Math.round(v * num(zam1.factor || 1.03));
    else if (zam2 && m === Number(zam2.month)) v = Math.round(v * num(zam2.factor || 1.03));
    out[m] = v;
  }
  return out;
}

/**
 * 2026 baz + 2 zam → 12 aylık PSF/WHS (şablon SRP,WHS ROUND(önceki*factor)).
 * Lansman ürünlerinde fiyat belli olmadığından ilk fiyat manuel girilir
 * (product.lansmanPsf / lansmanWhs); lansman ayından itibaren zamla ilerler.
 */
function buildPriceCalendar(catalog, cfg = {}) {
  const zam1 = cfg.zam1 || DEFAULT_CONFIG.zam1;
  const zam2 = cfg.zam2 || DEFAULT_CONFIG.zam2;
  const kdv = cfg.psfKdvFactor != null ? cfg.psfKdvFactor : TEMPLATE_CONSTANTS.psfKdvFactor;
  const tsfDiv = cfg.tsfDivisor != null ? cfg.tsfDivisor : TEMPLATE_CONSTANTS.tsfDivisor;
  const fy = cfg.forecastYear || DEFAULT_CONFIG.forecastYear;
  const byRef = {};

  for (const p of catalog) {
    const key = p.referans1 || p.barkod1;
    let psf;
    let whs;
    let lansmanStart = null;
    const lp = lansmanPricing(p, fy);
    const manual = lp.applies && (num(p.lansmanPsf) > 0 || num(p.lansmanWhs) > 0);
    if (lp.applies) {
      // Lansman ayından önce fiyat yok; lansman ayı = manuel ilk fiyat
      // (girilmediyse 2026 baz), sonrası zam zinciri.
      lansmanStart = lp.start;
      psf = lansmanChain(lansmanStart, num(p.lansmanPsf) || p.psf2026 || 0, zam1, zam2);
      whs = lansmanChain(lansmanStart, num(p.lansmanWhs) || p.whs2026 || 0, zam1, zam2);
    } else {
      psf = priceChain(p.psf2026 || 0, zam1, zam2);
      whs = priceChain(p.whs2026 || 0, zam1, zam2);
    }
    // Bayi fiyatı (satıştan türetilmiş): aynı zam zinciri, bayinin kendi 2026 fiyatından.
    // Lansman ürünlerinde fiyat manuel → bayi katmanı yok.
    let byBayi = null;
    if (!lp.applies && p.bayiPrices) {
      byBayi = {};
      for (const [bayi, bp] of Object.entries(p.bayiPrices)) {
        byBayi[bayi] = {
          psf: num(bp.psf) > 0 ? priceChain(num(bp.psf), zam1, zam2) : null,
          whs: num(bp.whs) > 0 ? priceChain(num(bp.whs), zam1, zam2) : null
        };
      }
    }
    const lastPsf = psf[12] || psf[1] || p.psf2026 || 0;
    const tsfBlock = srpTsfPsf(lastPsf, kdv, tsfDiv);

    byRef[key] = {
      psf,
      whs,
      psf2026: p.psf2026 || 0,
      whs2026: p.whs2026 || 0,
      manualLansman: manual,
      lansman: lp.applies,
      lansmanStart,
      tsf: tsfBlock.tsf,
      psfKdvSiz: tsfBlock.psfKdvSiz,
      psfKdvDahil: tsfBlock.psf,
      byBayi
    };
  }

  return byRef;
}

/**
 * Bir ürünün bayi ve aydaki PSF/WHS fiyatı: bayi fiyatı varsa o, yoksa liste takvimi,
 * o da yoksa 2026 baz fiyat.
 */
function priceAt(pricesByRef, key, month, product, bayi) {
  const row = pricesByRef && pricesByRef[key];
  const b = row && row.byBayi && bayi ? row.byBayi[String(bayi).toLocaleUpperCase('tr-TR')] || row.byBayi[bayi] : null;
  const psf = (b && b.psf && b.psf[month]) || (row && row.psf && row.psf[month]) || (product && product.psf2026) || 0;
  const whs = (b && b.whs && b.whs[month]) || (row && row.whs && row.whs[month]) || (product && product.whs2026) || 0;
  return { psf, whs };
}

/**
 * Kayıtlı manuel lansman fiyatlarını (ref → {psf, whs}) kataloğa yazar.
 */
function applyLansmanPrices(catalog, priceMap) {
  if (!priceMap) return;
  for (const p of catalog || []) {
    const key = String(p.referans1 || p.barkod1 || '').trim();
    const e = priceMap[key] || priceMap[String(p.barkod1 || '').trim()];
    if (!e) continue;
    p.lansmanPsf = num(e.psf) || 0;
    p.lansmanWhs = num(e.whs) || 0;
  }
}

/**
 * Kayıtlı manuel "minimum dağıtılacak adet / mağaza" değerlerini (ref → adet) kataloğa yazar.
 */
function applyLansmanMins(catalog, minMap) {
  if (!minMap) return;
  for (const p of catalog || []) {
    const key = String(p.referans1 || p.barkod1 || '').trim();
    const v = minMap[key] != null ? minMap[key] : minMap[String(p.barkod1 || '').trim()];
    if (v == null) continue;
    p.lansmanMinAdet = num(v) || 0;
  }
}

module.exports = {
  buildPriceCalendar,
  priceAt,
  applyLansmanMins,
  applyLansmanPrices,
  lansmanStartMonth,
  lansmanYearMonth,
  lansmanMonthInYear,
  lansmanPricing,
  isLansmanProduct
};
