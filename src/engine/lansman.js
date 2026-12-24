'use strict';

const { BAYILER, DEFAULT_CONFIG } = require('../excel/sheetMaps');
const { lansmanSplit, lansmanTo, TEMPLATE_CONSTANTS } = require('./formulas');
const { lansmanMonthInYear } = require('./pricing');

const TR_AY = {
  OCAK: 1, ŞUBAT: 2, SUBAT: 2, MART: 3, NİSAN: 4, NISAN: 4,
  MAYIS: 5, HAZİRAN: 6, HAZIRAN: 6, TEMMUZ: 7, AĞUSTOS: 8, AGUSTOS: 8,
  EYLÜL: 9, EYLUL: 9, EKİM: 10, EKIM: 10, KASIM: 11, ARALIK: 12
};

function parseMonthFromDate(val) {
  if (!val) return null;
  if (val instanceof Date) return val.getMonth() + 1;
  const s = String(val).trim();
  const m = s.match(/(\d{4})-(\d{2})-(\d{2})/) || s.match(/(\d{2})[./](\d{2})[./](\d{4})/);
  if (m) {
    if (m[1].length === 4) return Number(m[2]);
    return Number(m[2]); // DD.MM.YYYY
  }
  // "Mayıs 27" / "Şubat '27" / "Mayıs"
  const named = s.toLocaleUpperCase('tr-TR').match(
    /^(OCAK|ŞUBAT|SUBAT|MART|NİSAN|NISAN|MAYIS|HAZİRAN|HAZIRAN|TEMMUZ|AĞUSTOS|AGUSTOS|EYLÜL|EYLUL|EKİM|EKIM|KASIM|ARALIK)/
  );
  if (named) return TR_AY[named[1]] || null;
  // Excel serial-ish
  const n = Number(s);
  if (Number.isFinite(n) && n > 40000) {
    const epoch = new Date(Date.UTC(1899, 11, 30));
    const d = new Date(epoch.getTime() + n * 86400000);
    return d.getUTCMonth() + 1;
  }
  return null;
}

function bayiAllowed(product, bayi) {
  const raw = String(product.bayiDurum || '').trim();
  if (!raw) return true;
  // tarih / tek harf / sayı → filtre yok
  if (/^\d{4}-\d{2}/.test(raw) || /^\d+$/.test(raw) || raw.length <= 2) return true;
  const parts = raw.split(/[,;/|]/).map((x) => x.trim().toUpperCase()).filter((x) => x.length >= 3);
  if (!parts.length) return true;
  const known = ['BEYMEN', 'BOYNER', 'COMMUNITE', 'SEVİL', 'SEVIL', 'SEPHORA', 'DİĞER', 'DIGER'];
  const matched = parts.filter((p) => known.some((k) => k === p || k.startsWith(p) || p.startsWith(k)));
  if (!matched.length) return true;
  return matched.some((p) => bayi === p || bayi.startsWith(p) || p.startsWith(bayi));
}

/**
 * Lansman adedinin %80'ini bayi/nokta bazlı dağıt; kalan %20 depoda kalır.
 * Lansman ayından sonraki ay boş (bayinin elinde ürün var); +2. aydan Aralık'a kadar
 * her ay otomatik tahmin = bayinin lansman dağıtımı × lansmanReplenishRatio.
 * Her bayi/ay hücresi manuel düzenlenebilir (extra.siOverrides).
 * @param {{ pricesByRef?: object, siOverrides?: object }} [extra]
 */
/** Oran tek sayı (tüm aylar) ya da { 1..12: oran } olabilir → her zaman { 1..12 } */
function replenishByMonth(v) {
  const out = {};
  const isObj = v && typeof v === 'object';
  for (let m = 1; m <= 12; m++) {
    const r = Number(isObj ? (v[m] != null ? v[m] : v[String(m)]) : v);
    out[m] = Number.isFinite(r) && r >= 0 ? r : 0.1;
  }
  return out;
}

/** Bayi → mağaza (nokta) sayısı; lansman adedi bu ağırlıkla bölünür */
function noktaSayilari(noktalar) {
  const noktaByBayi = {};
  for (const n of noktalar || []) {
    noktaByBayi[n.bayi] = (noktaByBayi[n.bayi] || 0) + (n.noktaSayisi || 1);
  }
  // Eğer satır bazlı tek kayıt nokta sayısı ise
  for (const n of noktalar || []) {
    if (n.noktaSayisi > 1 && !noktalar.some((x) => x.bayi === n.bayi && x !== n)) {
      noktaByBayi[n.bayi] = n.noktaSayisi;
    }
  }
  return noktaByBayi;
}

function buildLansmanPlan(catalog, lansmanRows, noktalar, cfg = {}, extra = {}) {
  const ratio = cfg.lansmanRatio ?? DEFAULT_CONFIG.lansmanRatio;
  const replenish = replenishByMonth(cfg.lansmanReplenishRatio ?? DEFAULT_CONFIG.lansmanReplenishRatio ?? 0.1);
  // Lansman sonrası bayi adetleri yalnızca oranlardan gelir (elle adet girişi kaldırıldı)
  const siOverrides = {};
  const ratioOverrides = extra.ratioOverrides || {};
  const bayiRatioOverrides = extra.bayiRatioOverrides || {};
  const bayiKapali = extra.bayiKapali || {}; // tiki kaldırılan bayiler {ref: {BAYI: true}}
  const bayiAcik = extra.bayiAcik || {}; // katalogda kapalıyken elle açılan bayiler {ref: {BAYI: true}}
  const pricesByRef = extra.pricesByRef || {};
  const rafMinDefault = cfg.rafMinPerNokta ?? DEFAULT_CONFIG.rafMinPerNokta;
  const bayiler = cfg.bayiler || BAYILER.filter((b) => b !== 'BOYNER');

  const noktaByBayi = noktaSayilari(noktalar);

  const lansmanByKey = new Map();
  for (const l of lansmanRows || []) {
    const key = l.referans || l.barkod;
    if (key) lansmanByKey.set(key, l);
  }

  const plans = [];

  for (const product of catalog) {
    const key = product.referans1 || product.barkod1;
    const l = lansmanByKey.get(key) || lansmanByKey.get(product.barkod1);
    const isL =
      String(product.durum || '')
        .trim()
        .toLocaleUpperCase('tr-TR') === 'L';
    // Katalog L (yeşil) veya lansman dosyası / tarih → plana al
    let adet = l ? l.ilkGirisAdet : 0;
    // Adet sabit değil (marka/ürün); giriş yoksa L için örnek varsayılan 90
    if (!adet && isL) adet = 90;
    if (!adet && !isL && !product.lansmanTarihi && !(l && l.lansmanTarihi)) continue;

    const tarih = (l && l.lansmanTarihi) || product.lansmanTarihi;
    // Yıl dikkate alınır: lansman forecast yılında değilse (ertelendi / geçen yıl çıktı)
    // bu yıl lansman dağıtımı yok.
    const fy = cfg.forecastYear || DEFAULT_CONFIG.forecastYear;
    let month = 1;
    if (tarih) {
      month = lansmanMonthInYear(tarih, fy);
      if (!month) continue;
    }
    // Aylık oranlar (lansman adedinin %'si): ürüne özel girilmişse o, yoksa varsayılan
    //   lansman ayı → %80 (şirket kuralı), +1. ay → %0 (bayide ürün var), sonrası → genel oran
    const prodRatio = ratioOverrides[key] || ratioOverrides[product.barkod1] || {};
    const ratioByMonth = {};
    const ratioManual = {};
    for (let m = 1; m <= 12; m++) {
      if (m < month) { ratioByMonth[m] = null; continue; }
      // Lansman ayı her zaman otomatik: %80 bayi noktasına göre (elle değiştirilmez)
      if (m === month) { ratioByMonth[m] = ratio; continue; }
      const ov = prodRatio[m] != null ? prodRatio[m] : prodRatio[String(m)];
      if (ov != null && Number.isFinite(Number(ov))) {
        ratioByMonth[m] = Number(ov);
        ratioManual[m] = true;
      } else if (m === month + 1) ratioByMonth[m] = 0;
      else ratioByMonth[m] = replenish[m];
    }
    // Şablon: P = O*$P$8 (0.8) → dağıtılan / depo
    // Tiki kaldırılan bayiye dağıtım yapılmaz; adet kalan bayilere bölünür
    const kapali = bayiKapali[key] || {};
    const acik = bayiAcik[key] || {};
    const allowedBayiler = bayiler;
    const eligible = bayiler.filter((b) => (bayiAllowed(product, b) || acik[b]) && !kapali[b]);
    const split = lansmanSplit(adet, ratioByMonth[month]);
    // Hiç bayi seçili değilse dağıtım yok, adedin tamamı depoda kalır
    const distributeTotal = eligible.length ? split.distributeTotal : 0;
    const depoKalan = eligible.length ? split.depoKalan : adet;
    const rafMin = (l && l.rafMin) || rafMinDefault;
    const siDisc =
      cfg.siToDiscount != null ? cfg.siToDiscount : TEMPLATE_CONSTANTS.siToDiscount;

    const weights = {};
    let weightSum = 0;
    for (const b of eligible) {
      const nokta = noktaByBayi[b] || 0;
      const w = nokta > 0 ? nokta * rafMin : 0;
      weights[b] = w;
      weightSum += w;
    }

    const byBayi = {};
    const byBayiMonth = {};
    const byBayiMonthTo = {};
    for (const b of bayiler) {
      byBayi[b] = 0;
      byBayiMonth[b] = {};
      byBayiMonthTo[b] = {};
      for (let m = 1; m <= 12; m++) {
        byBayiMonth[b][m] = 0;
        byBayiMonthTo[b][m] = 0;
      }
    }

    // Toplam adedi bayilere nokta × raf ağırlığıyla dağıt (largest remainder; ağırlık yoksa eşit)
    function allocate(total) {
      const out = {};
      if (!(total > 0) || !eligible.length) return out;
      if (weightSum > 0) {
        let allocated = 0;
        const entries = eligible.map((b) => ({ bayi: b, raw: (weights[b] / weightSum) * total }));
        entries.forEach((e) => {
          e.base = Math.floor(e.raw);
          e.frac = e.raw - e.base;
          allocated += e.base;
        });
        entries.sort((x, y) => y.frac - x.frac);
        let rem = total - allocated;
        for (const e of entries) {
          if (rem <= 0) break;
          e.base += 1;
          rem -= 1;
        }
        for (const e of entries) out[e.bayi] = e.base;
      } else {
        const each = Math.floor(total / eligible.length);
        let rem = total - each * eligible.length;
        for (const b of eligible) {
          out[b] = each + (rem > 0 ? 1 : 0);
          if (rem > 0) rem -= 1;
        }
      }
      return out;
    }

    const launchAlloc = allocate(distributeTotal);
    for (const b of Object.keys(launchAlloc)) {
      byBayi[b] = launchAlloc[b];
      byBayiMonth[b][month] = launchAlloc[b];
    }

    // override
    if (l && l.overrides) {
      for (const [b, v] of Object.entries(l.overrides)) {
        const bu = String(b).toUpperCase();
        if (kapali[bu]) continue;
        byBayi[bu] = Number(v) || 0;
        for (let m = 1; m <= 12; m++) byBayiMonth[bu][m] = 0;
        byBayiMonth[bu][month] = byBayi[bu];
      }
    }

    // Lansman sonrası aylar: toplam = lansman adedi × o ayın oranı, bayilere aynı ağırlıkla.
    // Bayiye özel oran girilmişse o bayi: lansman adedi × bayinin nokta payı × bayi oranı
    const bayiOv = bayiRatioOverrides[key] || bayiRatioOverrides[product.barkod1] || {};
    const share = {};
    for (const b of eligible) share[b] = weightSum > 0 ? weights[b] / weightSum : 1 / eligible.length;
    const ratioByBayi = {};
    const ratioBayiManual = {};
    for (const b of bayiler) { ratioByBayi[b] = {}; ratioBayiManual[b] = {}; }
    for (let m = month + 1; m <= 12; m++) {
      const alloc = allocate(Math.round(adet * (ratioByMonth[m] || 0)));
      for (const b of bayiler) {
        const ob = bayiOv[b] || {};
        const bv = ob[m] != null ? ob[m] : ob[String(m)];
        const elig = eligible.indexOf(b) >= 0;
        if (elig && bv != null && Number.isFinite(Number(bv))) {
          ratioByBayi[b][m] = Number(bv);
          ratioBayiManual[b][m] = true;
          byBayiMonth[b][m] = Math.max(0, Math.round(adet * (share[b] || 0) * Number(bv)));
        } else {
          ratioByBayi[b][m] = elig ? ratioByMonth[m] : null;
          byBayiMonth[b][m] = alloc[b] || 0;
        }
      }
    }
    // Manuel düzeltmeler (bayi × ay) her şeyin önüne geçer
    const byBayiMonthManual = {};
    const ov = siOverrides[key] || siOverrides[product.barkod1] || {};
    for (const [b, months] of Object.entries(ov)) {
      const bu = String(b).toLocaleUpperCase('tr-TR');
      if (!byBayiMonth[bu]) continue;
      byBayiMonthManual[bu] = {};
      for (const [mk, v] of Object.entries(months || {})) {
        const m = Number(mk);
        if (!(m >= 1 && m <= 12)) continue;
        byBayiMonth[bu][m] = Math.max(0, Math.round(Number(v) || 0));
        byBayiMonthManual[bu][m] = true;
      }
    }

    // T/O: Unit * WHS(ay) * (1-I$3) — ay fiyatı (zamlı), yoksa manuel ilk WHS / 2026 WHS
    const whsFallback = Number(product.lansmanWhs) || product.whs2026 || 0;
    const priceRow = pricesByRef[key];
    for (const b of bayiler) {
      for (let m = 1; m <= 12; m++) {
        const whs = (priceRow && priceRow.whs && priceRow.whs[m]) || whsFallback;
        byBayiMonthTo[b][m] = lansmanTo(byBayiMonth[b][m], whs, siDisc);
      }
    }

    plans.push({
      product,
      lansmanTarihi: tarih,
      lansmanAdet: adet,
      ratio, // lansman ayı: her zaman %80, bayi noktasına göre
      distributeTotal,
      depoKalan,
      // Yurt dışı ekibinin istediği mağaza başına minimum adet (manuel)
      minAdet: Number(product.lansmanMinAdet) || 0,
      month,
      byBayi,
      byBayiMonth,
      byBayiMonthTo,
      byBayiMonthManual,
      replenishRatio: replenish,
      ratioByMonth,
      ratioManual,
      ratioByBayi,
      ratioBayiManual,
      eligible,
      allowedBayiler
    });
  }

  return plans;
}

module.exports = { buildLansmanPlan, noktaSayilari, replenishByMonth, parseMonthFromDate, bayiAllowed };
