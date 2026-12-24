'use strict';

/**
 * Sisley_27 şablon formüllerinin JS karşılığı.
 * Kaynak: samples/Sisley_27_ornek_taslak.xlsx (BEYMEN / TOTAL / SRP / LANSMAN / SİPARİŞ / SİP.ÖZET / ÖZET)
 *
 * Excel hücrelerine formül string’i yazılmaz (önizleme + openpyxl); sonuç değerleri bu fonksiyonlarla üretilir.
 */

function num(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

function normalizeDurum(val) {
  return String(val || '')
    .trim()
    .toLocaleUpperCase('tr-TR');
}

/** IFERROR(a/b*100,"-") */
function indexRatio(numerator, denominator) {
  const d = num(denominator);
  if (d === 0) return '-';
  const v = (num(numerator) / d) * 100;
  return Number.isFinite(v) ? v : '-';
}

/**
 * Index YTD (kolon O) — şablon:
 * (INDEX DATA 2026 YTD / INDEX DATA 2025 YTD) * 100
 * Ana bayi: INDEX DATA (SO); DİĞER: INDEX DATA SI
 */
function indexYtd(y26, y25) {
  const a = num(y26);
  const b = num(y25);
  if (b > 0) return (a / b) * 100;
  if (a > 0) return 100;
  return 0;
}

/**
 * SO UNIT Forecast (W, AB, …) — şablon:
 * ROUND(IFERROR(IF($A="AKTİF", Actual*$P/100, 0), 0), 0)
 */
function soUnitForecast(durum, actual, index) {
  const d = normalizeDurum(durum);
  if (d !== 'AKTİF' && d !== 'AKTIF') return 0;
  return Math.round((num(actual) * num(index)) / 100);
}

/**
 * SI UNIT Forecast (EY, …) — şablon:
 * ROUND(IFERROR(IF($A="L", 0, SO_Forecast * EY$4), 0), 0)
 * Varsayılan EY$4 = 1 → SI forecast = SO forecast (L hariç)
 */
function siUnitForecast(durum, soForecast, soToSiFactor = 1) {
  if (normalizeDurum(durum) === 'L') return 0;
  return Math.round(num(soForecast) * num(soToSiFactor));
}

/**
 * SO T/O Forecast (CK, …) — şablon:
 * SO_Unit_Fc * VLOOKUP(PSF) * (1 - CK$4)
 * CK$4 varsayılan 0.08 (API)
 */
function soToForecast(soUnitFc, psf, discount = 0.08) {
  return num(soUnitFc) * num(psf) * (1 - num(discount));
}

/**
 * SI T/O Forecast (HM, …) — şablon:
 * VLOOKUP(WHS) * SI_Unit_Fc * (1 - $I$3)
 * I$3 varsayılan 0.03
 */
function siToForecast(siUnitFc, whs, discount = 0.03) {
  return num(whs) * num(siUnitFc) * (1 - num(discount));
}

/**
 * SRP zam zinciri — şablon:
 * Ocak = 2026 baz; zam ayında ROUND(önceki * factor); diğer aylar taşıma (R=Q, S=R…)
 */
function priceChain(base2026, zam1, zam2) {
  const out = {};
  for (let m = 1; m <= 12; m++) {
    if (m === 1) {
      out[1] = num(base2026);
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
 * SRP TSF / PSF — şablon:
 * AW = AY / 1.2 / 1.4
 * AX = AY / $AX$5   (AX5=1.2 → kdv’siz)
 * AY = PSF KDV dahil
 */
function srpTsfPsf(psfKdvDahil, kdvFactor = 1.2, tsfDivisor = 1.4) {
  const ay = num(psfKdvDahil);
  const ax = kdvFactor ? ay / num(kdvFactor) : ay;
  const aw = ax / num(tsfDivisor || 1.4);
  return {
    tsf: +aw.toFixed(2),
    psfKdvSiz: +ax.toFixed(2),
    psf: +ay.toFixed(2)
  };
}

/**
 * LANSMAN T/O — şablon:
 * Unit * VLOOKUP(WHS) * (1 - $BA$3)
 * BA$3 bayi sheet I3 (0.03) ile bağlı
 */
function lansmanTo(unit, whs, discount = 0.03) {
  return num(unit) * num(whs) * (1 - num(discount));
}

/**
 * LANSMAN dağıtım — şablon P8=0.8:
 * distribute = ROUND(adet * 0.8); depo = adet - distribute
 */
function lansmanSplit(adet, ratio = 0.8) {
  const total = num(adet);
  const distributeTotal = Math.round(total * num(ratio));
  return {
    distributeTotal,
    depoKalan: Math.max(0, total - distributeTotal)
  };
}

/**
 * SİPARİŞ EURO — şablon: Adet * Exwork (J=I*H, AC*$N, …)
 */
function siparisEuro(adet, exwork) {
  return num(adet) * num(exwork);
}

/**
 * SİPARİŞ ihtiyaç — 3 aylık SI forecast − depo − yoldaki (gri → 0)
 */
function siparisAdet(needFc, depo, yoldaki, grey) {
  if (grey) return 0;
  return Math.max(0, Math.round(num(needFc) - num(depo) - num(yoldaki)));
}

/**
 * SİP. ÖZET sağ toplam — şablon: X = O+R+U, Y = P+S+V
 */
function sipOzetToplam(lansman, marka, safety) {
  return num(lansman) + num(marka) + num(safety);
}

/**
 * TOTAL sheet — şablon: BEYMEN+COMMUNITE+SEVİL+SEPHORA+DİĞER
 */
function sumBayiler(values) {
  return (values || []).reduce((s, v) => s + num(v), 0);
}

/** DİĞER bayi adı mı? (tr-TR büyük harf, boşluk toleranslı) */
function isDigerName(bayi) {
  const u = String(bayi || '').toLocaleUpperCase('tr-TR').trim();
  return u === 'DİĞER' || u === 'DIGER' || u === 'OTHER';
}

/**
 * DİĞER bayisi (5 ana bayi dışındaki tüm bayiler) varsayılan olarak her markada
 * normal bayi gibi SO alır: SO actual → SO forecast, SI = SO türevi,
 * "vs 2025" SO INDEX DATA'dan. (Karar 2026-12-22: DİĞER bayilerden SO verisi geliyor.)
 * İstisna: cfg.digerSiOnlyBrands listesindeki markalarda DİĞER SI-only kalır
 * (SI forecast = SI actual × index). Varsayılan liste boş.
 * Eski job'lardaki digerSoBrands alanı artık dikkate alınmaz.
 */
function digerTakesSo(cfg = {}) {
  const brand = String(cfg.brand || '').toLocaleUpperCase('tr-TR').trim();
  const src = Array.isArray(cfg.digerSiOnlyBrands)
    ? cfg.digerSiOnlyBrands
    : require('../excel/sheetMaps').DEFAULT_CONFIG.digerSiOnlyBrands || [];
  const list = src.map((b) => String(b || '').toLocaleUpperCase('tr-TR').trim());
  return !(brand && list.includes(brand));
}

/** Verilen bayi + cfg için DİĞER özel davranışı uygulanmalı mı? */
function isDigerSiOnly(bayi, cfg = {}) {
  return isDigerName(bayi) && !digerTakesSo(cfg);
}

/** Varsayılan şablon sabitleri (BEYMEN I3, CK4, EY4) */
const TEMPLATE_CONSTANTS = {
  soToDiscount: 0.08, // CK$4 API
  siToDiscount: 0.03, // I$3
  soToSiFactor: 1, // EY$4
  lansmanRatio: 0.8, // P8
  psfKdvFactor: 1.2, // AX5
  tsfDivisor: 1.4
};

module.exports = {
  num,
  normalizeDurum,
  indexRatio,
  indexYtd,
  soUnitForecast,
  siUnitForecast,
  soToForecast,
  siToForecast,
  priceChain,
  srpTsfPsf,
  lansmanTo,
  lansmanSplit,
  siparisEuro,
  siparisAdet,
  sipOzetToplam,
  sumBayiler,
  isDigerName,
  digerTakesSo,
  isDigerSiOnly,
  TEMPLATE_CONSTANTS
};
