'use strict';

const { BAYILER, DEFAULT_CONFIG } = require('../excel/sheetMaps');
const { lansmanSplit, lansmanTo, TEMPLATE_CONSTANTS } = require('./formulas');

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
 */
function buildLansmanPlan(catalog, lansmanRows, noktalar, cfg = {}) {
  const ratio = cfg.lansmanRatio ?? DEFAULT_CONFIG.lansmanRatio;
  const rafMinDefault = cfg.rafMinPerNokta ?? DEFAULT_CONFIG.rafMinPerNokta;
  const bayiler = cfg.bayiler || BAYILER.filter((b) => b !== 'BOYNER');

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
    const month = parseMonthFromDate(tarih) || 1;
    // Şablon: P = O*$P$8 (0.8) → dağıtılan / depo
    const split = lansmanSplit(adet, ratio);
    const distributeTotal = split.distributeTotal;
    const depoKalan = split.depoKalan;
    const rafMin = (l && l.rafMin) || rafMinDefault;
    const siDisc =
      cfg.siToDiscount != null ? cfg.siToDiscount : TEMPLATE_CONSTANTS.siToDiscount;

    const eligible = bayiler.filter((b) => bayiAllowed(product, b));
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

    if (weightSum > 0 && distributeTotal > 0) {
      let allocated = 0;
      const entries = eligible.map((b) => ({
        bayi: b,
        raw: (weights[b] / weightSum) * distributeTotal
      }));
      // largest remainder
      entries.forEach((e) => {
        e.base = Math.floor(e.raw);
        e.frac = e.raw - e.base;
        allocated += e.base;
      });
      entries.sort((a, b) => b.frac - a.frac);
      let rem = distributeTotal - allocated;
      for (const e of entries) {
        if (rem <= 0) break;
        e.base += 1;
        rem -= 1;
      }
      for (const e of entries) {
        byBayi[e.bayi] = e.base;
        byBayiMonth[e.bayi][month] = e.base;
      }
    } else if (distributeTotal > 0 && eligible.length) {
      // eşit böl
      const each = Math.floor(distributeTotal / eligible.length);
      let rem = distributeTotal - each * eligible.length;
      for (const b of eligible) {
        const v = each + (rem > 0 ? 1 : 0);
        if (rem > 0) rem -= 1;
        byBayi[b] = v;
        byBayiMonth[b][month] = v;
      }
    }

    // override
    if (l && l.overrides) {
      for (const [b, v] of Object.entries(l.overrides)) {
        const bu = String(b).toUpperCase();
        byBayi[bu] = Number(v) || 0;
        for (let m = 1; m <= 12; m++) byBayiMonth[bu][m] = 0;
        byBayiMonth[bu][month] = byBayi[bu];
      }
    }

    // T/O: Unit * WHS * (1-I$3) — şablon BA…BJ
    const whs = product.whs2026 || 0;
    for (const b of bayiler) {
      for (let m = 1; m <= 12; m++) {
        byBayiMonthTo[b][m] = lansmanTo(byBayiMonth[b][m], whs, siDisc);
      }
    }

    plans.push({
      product,
      lansmanTarihi: tarih,
      lansmanAdet: adet,
      ratio,
      distributeTotal,
      depoKalan,
      month,
      byBayi,
      byBayiMonth,
      byBayiMonthTo
    });
  }

  return plans;
}

module.exports = { buildLansmanPlan, parseMonthFromDate, bayiAllowed };
