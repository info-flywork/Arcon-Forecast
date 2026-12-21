'use strict';

/**
 * Katalogda gerçek 2026 PSF/WHS yoksa fiyatı 2026 satışlarından türetir.
 *
 * - WHS: SI net birim fiyat (NET TUTAR ÷ NET MİKTAR). Bayi iskontoları farklı olduğundan
 *   her bayinin ortancası alınır, en yüksek bayi fiyatı (≈ liste) kullanılır.
 * - PSF: SO adet ağırlıklı ortalama birim fiyat (Σ Ciro KDV hariç ÷ Σ Adet). Satır bazında
 *   fiyat kampanyalar yüzünden oynak; ağırlıklı ortalama gerçekleşen ciroyla tutarlı kalır.
 * - Pencere: son satış ayından geriye `windowMonths` ay (varsayılan 2: Eylül zammı sonrası
 *   Eylül–Ekim). Pencerede satış yoksa ürünün son satış ayı kullanılır.
 * - Motor forecast cirosunda fiyattan ayrıca indirim düşüyor (SO %8, SI %3). Satış fiyatı
 *   zaten net olduğundan fiyat (1 − indirim)'e bölünür; böylece forecast cirosu
 *   adet × gerçekleşen net fiyat olur.
 *
 * Katalog fiyatı yalnızca boşsa ya da yer tutucuysa (ürünlerin yarısından çoğu aynı
 * fiyatı taşıyorsa) değiştirilir.
 */

function median(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function keyOf(v) {
  return String(v == null ? '' : v).trim();
}

/** Ürünlerin yarısından fazlası aynı değeri taşıyorsa o değer yer tutucudur. */
function placeholderValue(catalog, field) {
  const counts = new Map();
  let n = 0;
  for (const p of catalog) {
    const v = Number(p[field]) || 0;
    if (!v) continue;
    n++;
    const k = v.toFixed(4);
    const e = counts.get(k) || { value: v, n: 0 };
    e.n++;
    counts.set(k, e);
  }
  if (n < 10) return null;
  let best = null;
  let bestN = 0;
  for (const e of counts.values()) if (e.n > bestN) { best = e.value; bestN = e.n; }
  return bestN / catalog.length > 0.5 ? best : null;
}

/** satır → katalog anahtarı (referans, yoksa barkod üzerinden). */
function buildResolver(catalog) {
  const byRef = new Map();
  const byBar = new Map();
  for (const p of catalog) {
    const key = keyOf(p.referans1 || p.barkod1);
    for (const r of [p.referans1, p.referans2]) if (keyOf(r)) byRef.set(keyOf(r), key);
    for (const b of [p.barkod1, p.barkod2]) if (keyOf(b)) byBar.set(keyOf(b), key);
  }
  return (row) => byRef.get(keyOf(row.referans)) || byBar.get(keyOf(row.barkod)) || null;
}

/**
 * key → { month → [{ bayi, price }] } (yalnızca baz yıl, adet > 0, ciro > 0)
 */
function collectUnitPrices(rows, resolve, baseYear) {
  const out = new Map();
  for (const r of rows || []) {
    if (baseYear && r.yil && Number(r.yil) !== Number(baseYear)) continue;
    const adet = Number(r.adet) || 0;
    const ciro = Number(r.ciro) || 0;
    if (adet <= 0 || ciro <= 0 || !r.aySira) continue;
    const key = resolve(r);
    if (!key) continue;
    if (!out.has(key)) out.set(key, new Map());
    const byMonth = out.get(key);
    const m = Number(r.aySira);
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push({ bayi: r.bayi || '', price: ciro / adet, adet, ciro });
  }
  return out;
}

function lastMonthOf(map) {
  let last = 0;
  for (const byMonth of map.values()) for (const m of byMonth.keys()) if (m > last) last = m;
  return last;
}

/** Pencere içindeki (yoksa ürünün son ayındaki) satırlar. */
function windowRows(byMonth, fromMonth) {
  const inWin = [];
  for (const [m, list] of byMonth) if (m >= fromMonth) inWin.push(...list);
  if (inWin.length) return { rows: inWin, fallback: false };
  const last = Math.max(...byMonth.keys());
  return { rows: byMonth.get(last), fallback: true };
}

/**
 * Ana bayilerin ortanca fiyatlarının en yükseği. DİĞER birçok küçük bayinin karışımı
 * (uç fiyatlar içerir); yalnızca ana bayide satış yoksa kullanılır.
 */
function weightedPrice(rows) {
  let a = 0;
  let c = 0;
  for (const x of rows) { a += x.adet; c += x.ciro; }
  return a > 0 ? c / a : 0;
}

function whsFrom(rows) {
  const byBayi = new Map();
  for (const x of rows) {
    if (!byBayi.has(x.bayi)) byBayi.set(x.bayi, []);
    byBayi.get(x.bayi).push(x.price);
  }
  let best = 0;
  for (const [bayi, list] of byBayi) if (bayi !== 'DİĞER') best = Math.max(best, median(list));
  if (!best && byBayi.has('DİĞER')) best = median(byBayi.get('DİĞER'));
  return best;
}

/**
 * Bayi bazında fiyat: her bayinin kendi satırları, pencere içinde (yoksa o bayinin son
 * satış ayı). `pick` satır listesinden net birim fiyatı üretir.
 * @returns {{ [bayi: string]: number }}
 */
function perBayi(byMonth, fromMonth, pick) {
  const rowsByBayi = new Map();
  for (const [m, list] of byMonth) {
    for (const x of list) {
      if (!x.bayi) continue;
      if (!rowsByBayi.has(x.bayi)) rowsByBayi.set(x.bayi, new Map());
      const bm = rowsByBayi.get(x.bayi);
      if (!bm.has(m)) bm.set(m, []);
      bm.get(m).push(x);
    }
  }
  const out = {};
  for (const [bayi, bm] of rowsByBayi) {
    const v = pick(windowRows(bm, fromMonth).rows);
    if (v > 0) out[bayi] = v;
  }
  return out;
}

const round2 = (x) => Math.round(x * 100) / 100;

/**
 * @param {Array} catalog — yerinde güncellenir (psf2026 / whs2026, priceSource, bayiPrices)
 *   bayiPrices: { [bayi]: { psf?, whs? } } — satıştan türetilen fiyatlarda bayinin kendi
 *   gerçekleşen fiyatı (forecast cirosu her bayide kendi fiyatıyla hesaplanır). Katalogda
 *   gerçek fiyat varsa bayi fiyatı üretilmez; liste fiyatı kullanılır.
 * @param {{ so2026: Array, si2026: Array }} sales
 * @param {{ baseYear?: number, soToDiscount?: number, siToDiscount?: number, windowMonths?: number }} cfg
 */
function deriveCatalogPrices(catalog, sales = {}, cfg = {}) {
  const stats = {
    psfPlaceholder: null,
    whsPlaceholder: null,
    psfDerived: 0,
    whsDerived: 0,
    psfFallback: 0,
    whsFallback: 0,
    psfMissing: [],
    whsMissing: [],
    soWindowFrom: null,
    siWindowFrom: null
  };
  if (!catalog || !catalog.length) return stats;

  const psfPh = placeholderValue(catalog, 'psf2026');
  const whsPh = placeholderValue(catalog, 'whs2026');
  stats.psfPlaceholder = psfPh;
  stats.whsPlaceholder = whsPh;
  const needs = (v, ph) => !(Number(v) > 0) || (ph != null && Math.abs(Number(v) - ph) < 1e-3);

  const resolve = buildResolver(catalog);
  const baseYear = cfg.baseYear || null;
  const win = Math.max(1, Number(cfg.windowMonths) || 2);
  const soDisc = Number(cfg.soToDiscount) || 0;
  const siDisc = Number(cfg.siToDiscount) || 0;

  const so = collectUnitPrices(sales.so2026, resolve, baseYear);
  const si = collectUnitPrices(sales.si2026, resolve, baseYear);
  const soFrom = Math.max(1, lastMonthOf(so) - win + 1);
  const siFrom = Math.max(1, lastMonthOf(si) - win + 1);
  stats.soWindowFrom = so.size ? soFrom : null;
  stats.siWindowFrom = si.size ? siFrom : null;

  for (const p of catalog) {
    const key = keyOf(p.referans1 || p.barkod1);
    p.priceSource = p.priceSource || {};
    const bayiPrices = {};
    const setBayi = (prices, field, disc) => {
      for (const [bayi, net] of Object.entries(prices)) {
        if (!bayiPrices[bayi]) bayiPrices[bayi] = {};
        bayiPrices[bayi][field] = round2(net / (1 - disc));
      }
    };

    if (needs(p.psf2026, psfPh)) {
      const byMonth = so.get(key);
      if (byMonth && byMonth.size) {
        const { rows, fallback } = windowRows(byMonth, soFrom);
        // Adet ağırlıklı ortalama (Σciro ÷ Σadet): kampanyalı satışlar da gerçekleşen fiyata yansır
        const net = weightedPrice(rows);
        p.psf2026 = round2(net / (1 - soDisc));
        setBayi(perBayi(byMonth, soFrom, weightedPrice), 'psf', soDisc);
        p.priceSource.psf = fallback ? 'SO-son-ay' : 'SO';
        stats.psfDerived++;
        if (fallback) stats.psfFallback++;
      } else {
        p.psf2026 = 0;
        p.priceSource.psf = 'yok';
        stats.psfMissing.push(key);
      }
    } else {
      p.priceSource.psf = 'katalog';
    }

    if (needs(p.whs2026, whsPh)) {
      const byMonth = si.get(key);
      if (byMonth && byMonth.size) {
        const { rows, fallback } = windowRows(byMonth, siFrom);
        const net = whsFrom(rows);
        p.whs2026 = round2(net / (1 - siDisc));
        setBayi(perBayi(byMonth, siFrom, (rows) => median(rows.map((x) => x.price))), 'whs', siDisc);
        p.priceSource.whs = fallback ? 'SI-son-ay' : 'SI';
        stats.whsDerived++;
        if (fallback) stats.whsFallback++;
      } else {
        p.whs2026 = 0;
        p.priceSource.whs = 'yok';
        stats.whsMissing.push(key);
      }
    } else {
      p.priceSource.whs = 'katalog';
    }
    if (Object.keys(bayiPrices).length) p.bayiPrices = bayiPrices;
    else delete p.bayiPrices;
  }
  return stats;
}

module.exports = { deriveCatalogPrices, placeholderValue, median };
