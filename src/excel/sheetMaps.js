'use strict';

/** Varsayılan bayi seti — BOYNER markaya göre opsiyonel (Sisley/LP'te yok) */
const BAYILER_BASE = ['BEYMEN', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER'];
const BAYILER = [...BAYILER_BASE, 'BOYNER'];
/** SO index kullanan ana bayiler (DİĞER hariç) */
const ANA_BAYILER = ['BEYMEN', 'BOYNER', 'COMMUNITE', 'SEVİL', 'SEPHORA'];

const AYLAR = [
  { no: 1, tr: 'Ocak', en: 'January' },
  { no: 2, tr: 'Şubat', en: 'February' },
  { no: 3, tr: 'Mart', en: 'March' },
  { no: 4, tr: 'Nisan', en: 'April' },
  { no: 5, tr: 'Mayıs', en: 'May' },
  { no: 6, tr: 'Haziran', en: 'June' },
  { no: 7, tr: 'Temmuz', en: 'July' },
  { no: 8, tr: 'Ağustos', en: 'August' },
  { no: 9, tr: 'Eylül', en: 'September' },
  { no: 10, tr: 'Ekim', en: 'October' },
  { no: 11, tr: 'Kasım', en: 'November' },
  { no: 12, tr: 'Aralık', en: 'December' }
];

/** Ürün satırları şablonda 11'den başlar */
const PRODUCT_START_ROW = 11;

/** Katalog / ürün meta kolonları (1-based) */
const PRODUCT_COLS = {
  durum: 1, // A
  lansmanTarihi: 2, // B
  aks: 3, // C
  commLine: 4, // D
  productHierarchy: 5, // E
  urun: 6, // F
  cinsiyet: 7, // G
  barkod1: 8, // H
  referans1: 9, // I
  barkod2: 10, // J
  referans2: 11, // K
  bayiDurum: 12, // L
  abc: 13, // M
  indexYtd: 15, // O  2026 vs 2025
  index: 16 // P  planlama indexi (manuel override)
};

/**
 * Her ay bloğu 5 kolon: Actual2026, Forecast2027, Index, Actual2027, Index2
 * SO UNIT aylık başlangıç kolonu (V=22) — Ocak
 */
function monthBlockStart(baseCol, monthIndex0) {
  return baseCol + monthIndex0 * 5;
}

const SECTIONS = {
  soUnit: { ytdStart: 17, monthStart: 22, label: 'SELL OUT UNIT' }, // Q / V
  soTo: { ytdStart: 83, monthStart: 88, label: 'SELL OUT T/O' }, // CE / CJ
  siUnit: { ytdStart: 149, monthStart: 154, label: 'SELL IN UNIT' }, // ES / EX
  siTo: { ytdStart: 215, monthStart: 220, label: 'SELL IN T/O' } // HG / HL
};

/** LANSMAN: P=0.8, O=Lansman Adet; bayi unit blokları 12 ay */
const LANSMAN = {
  lansmanAdetCol: 15, // O
  ratioCol: 16, // P = 0.8
  totalUnitStart: 17, // Q Ocak
  totalToStart: 29, // AC
  bayiUnitStarts: {
    BEYMEN: 41, // AO
    COMMUNITE: 65, // BM
    SEVİL: 89, // CK
    SEPHORA: 113, // DI
    DİĞER: 137, // EG
    BOYNER: null // şablonda yoksa TOTAL/COMMUNITE sonrası eklenebilir
  },
  bayiToOffset: 12 // unit bloğundan 12 kolon sonra T/O
};

/**
 * SİPARİŞ aylık bloklar (şablon tüm bloklarda "Ocak" yazar — yeniden etiketle).
 * Her blok: SI Adet Forecast → … → Tester Sipariş EURO (21 kolon).
 * Sonrası: Depo Stok+eylül … 2025/2026 FY + Gelen/Giden/%
 */
const SIPARIS = {
  monthBlockStarts: [25, 46, 67, 88, 109, 130, 151, 172, 193, 214, 235, 256],
  monthBlockWidth: 21,
  /** blok içi: 0=SI Adet Forecast, 18=Tester Sipariş EURO (AP/AQ YD) */
  summaryStart: 278, // JR Depo Stok+eylül
  lastCol: 429 // PM
};

/** SRP,WHS: O=2026 PSF, P..AA aylık PSF; AC=2026 WHS, AD..AO aylık WHS; AW–AY TSF/PSF */
const PRICING = {
  psf2026: 15,
  psfMonthStart: 16, // P = Ocak 2027
  whs2026: 29,
  whsMonthStart: 30,
  tsf: 49, // AW
  psfKdvSiz: 50, // AX  PSF (kdv siz)
  psf: 51, // AY  PSF (KDV dahil)
  psfKdvFactorCell: 'AX5', // 1.2
  tsfDivisor: 1.4, // TSF = PSF(kdv siz) / 1.4
  zam1Cell: 'Q5',
  zam2Cell: 'V5',
  defaultZam1Month: 2,
  defaultZam2Month: 7,
  defaultZamFactor: 1.03
};

const DEFAULT_CONFIG = {
  brand: 'SISLEY',
  /**
   * İstisna: DİĞER bayisinden de SO verisi alınan markalar (tr-TR, büyük harf).
   * Boş → DİĞER her markada SI-only. Örn: ['SISLEY'] dersek Sisley'de DİĞER
   * normal bayi gibi SO alır.
   */
  digerSoBrands: ['SISLEY'],
  forecastYear: 2027,
  baseYear: 2026,
  priorYear: 2025,
  /** Kasım'da çalışıyorsak Ekim YTD (asOfMonth-1). İlerledikçe artar. */
  asOfMonth: 11,
  ytdEndMonth: 10,
  includeBoyner: false,
  lansmanRatio: 0.8, // %80 dağıt, %20 depoda
  /** Lansman+2. aydan itibaren aylık SI tahmini = bayinin lansman dağıtımı × oran.
   *  Oran ürün bazında girilir (LANSMAN → Oranlar); girilmeyen ay için varsayılan bu. */
  lansmanReplenishRatio: 0.1,
  rafMinPerNokta: 4,
  /** Zam marka Excel'inden gelir; varsayılan tahmin */
  zam1: { month: 2, factor: 1.03 },
  zam2: { month: 7, factor: 1.03 },
  /** Sisley şablon sabitleri: CK$4, I$3, EY$4, AX5 */
  soToDiscount: 0.08,
  siToDiscount: 0.03,
  soToSiFactor: 1,
  psfKdvFactor: 1.2,
  tsfDivisor: 1.4,
  /** Sipariş ufku her zaman sabit 3 ay */
  siparisHorizonMonths: 3,
  /** ABC Pareto eşikleri sabit */
  abcAThreshold: 0.8,
  abcBThreshold: 0.95,
  /** Pareto yenileme periyodu (ay) */
  abcTtlMonths: 6,
  forceAbcRefresh: false
};

/** Index YTD son ayı. Açık ytdEndMonth varsa onu kullan; yoksa asOfMonth-1. */
function resolveYtdEndMonth(cfg = {}) {
  if (cfg.ytdEndMonth != null && Number.isFinite(Number(cfg.ytdEndMonth))) {
    return Math.min(12, Math.max(1, Number(cfg.ytdEndMonth)));
  }
  const asOf = Number(cfg.asOfMonth != null ? cfg.asOfMonth : DEFAULT_CONFIG.asOfMonth);
  if (!Number.isFinite(asOf) || asOf <= 1) return 1;
  return Math.min(12, Math.max(1, asOf - 1));
}

/** Marka bayi listesi — BOYNER yalnızca includeBoyner veya açık bayiler ile */
function resolveBayiler(cfg = {}) {
  if (Array.isArray(cfg.bayiler) && cfg.bayiler.length) {
    return cfg.bayiler.map((b) => String(b).toUpperCase());
  }
  const list = [...BAYILER_BASE];
  if (cfg.includeBoyner) list.splice(1, 0, 'BOYNER'); // BEYMEN sonrası
  return list;
}

module.exports = {
  BAYILER,
  BAYILER_BASE,
  ANA_BAYILER,
  AYLAR,
  PRODUCT_START_ROW,
  PRODUCT_COLS,
  SECTIONS,
  LANSMAN,
  SIPARIS,
  PRICING,
  DEFAULT_CONFIG,
  monthBlockStart,
  resolveYtdEndMonth,
  resolveBayiler
};
