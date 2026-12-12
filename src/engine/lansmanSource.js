'use strict';

const { lansmanYearMonth } = require('./pricing');

/**
 * Lansman ürünleri SİP. ÖZET'ten (sipariş özeti) gelir: marka her yıl Kasım'da
 * gelecek yılın yeni ürünlerini bu tabloyla paylaşır.
 *
 *  - Lansman ürünü: Sektör1 = SALEABLE (SELEKTİF TEKLİ) satırlar
 *    (tester / sample / stand / promosyon lansman ürünü değildir).
 *  - Lansman tarihi: OCD (On Counter Date — ürünün rafta olacağı tarih).
 *  - Lansman adedi: sipariş adedi (aynı referansın satırları toplanır) → %80'i dağıtılır.
 *  - Elle değiştirilen tarih (ürün gecikirse) her zaman önceliklidir.
 *  - Katalogda olup 2026'da satışı olan, durumu L olmayan ürün normal marka
 *    siparişidir → lansman sayılmaz.
 */

function up(s) {
  return String(s || '').trim().toLocaleUpperCase('tr-TR');
}

function isHeaderRow(r) {
  const ref = String(r.referans || '').trim().toLocaleLowerCase('tr-TR');
  return ref === 'referans' || ref === 'referans-1';
}

function isSaleable(r) {
  const s1 = up(r.sektor1);
  if (s1) return s1 === 'SALEABLE';
  return up(r.sektor).indexOf('SELEKT') >= 0;
}

function isoDate(v) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(v || '').trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const ym = lansmanYearMonth(s);
  if (ym.month && ym.year) return `${ym.year}-${String(ym.month).padStart(2, '0')}-01`;
  return s;
}

function salesRefSet(inputs) {
  const set = new Set();
  for (const rows of [inputs.so2026 || [], inputs.si2026 || []]) {
    for (const r of rows) {
      if (r.referans) set.add(up(r.referans));
      if (r.barkod) set.add(up(r.barkod));
    }
  }
  return set;
}

/** SİP. ÖZET'ten referans bazında lansman siparişleri. */
function sipOzetLansmanOrders(sipOzet) {
  const byRef = new Map();
  for (const r of sipOzet || []) {
    if (isHeaderRow(r) || !isSaleable(r)) continue;
    const ref = String(r.referans || '').trim();
    if (!ref) continue;
    const ocd = isoDate(r.ocd || r.faturaAy);
    const prev = byRef.get(ref);
    if (!prev) {
      byRef.set(ref, {
        referans: ref,
        barkod: String(r.barkod || '').trim(),
        urun: r.urunAdi || '',
        ocd,
        adet: Number(r.adet) || 0
      });
    } else {
      prev.adet += Number(r.adet) || 0;
      // Birden fazla sevkiyat → ilk OCD lansman tarihidir
      if (ocd && (!prev.ocd || ocd < prev.ocd)) prev.ocd = ocd;
    }
  }
  return [...byRef.values()];
}

function findProduct(catalog, ref, barkod) {
  const R = up(ref);
  const B = up(barkod);
  return (catalog || []).find((p) =>
    up(p.referans1) === R || (p.referans2 && up(p.referans2) === R) ||
    (B && (up(p.barkod1) === B || up(p.barkod2) === B))
  ) || null;
}

/**
 * Kataloğu ve lansman satırlarını SİP. ÖZET'e göre günceller.
 * @param {Array} catalog — yerinde güncellenir (durum L, lansman tarihi; istenirse yeni ürün)
 * @param {object} inputs — sipOzet, lansman, so2026, si2026, lansmanTarihOverrides
 * @param {{ addMissing?: boolean }} opts — katalogda olmayan ürünü ekle (yalnızca ilk üretimde)
 * @returns {{ lansmanRows: Array, stats: object }}
 */
function applySipOzetLansman(catalog, inputs = {}, opts = {}) {
  const orders = sipOzetLansmanOrders(inputs.sipOzet);
  const baseRows = (inputs.lansman || []).map((r) => ({ ...r }));
  const stats = { source: orders.length ? 'sipOzet' : 'lansmanFile', orders: orders.length, added: 0, skippedRegular: 0 };
  if (!orders.length) return { lansmanRows: baseRows, stats };

  const overrides = inputs.lansmanTarihOverrides || {};
  const withSales = salesRefSet(inputs);
  const rowByRef = new Map();
  for (const row of baseRows) {
    const k = up(row.referans || row.barkod);
    if (k) rowByRef.set(k, row);
  }

  for (const o of orders) {
    let product = findProduct(catalog, o.referans, o.barkod);
    if (product && up(product.durum) !== 'L' && up(product.durum) !== 'LANSMAN' &&
        (withSales.has(up(o.referans)) || (o.barkod && withSales.has(up(o.barkod))))) {
      stats.skippedRegular += 1; // satışı olan mevcut ürün → normal marka siparişi
      continue;
    }
    if (!product) {
      if (opts.addMissing === false) continue;
      product = {
        referans1: o.referans,
        barkod1: o.barkod,
        urun: o.urun,
        durum: 'L',
        commLine: 'LANSMAN',
        psf2026: 0,
        whs2026: 0,
        abc: 'C'
      };
      catalog.push(product);
      stats.added += 1;
    }
    const key = String(product.referans1 || product.barkod1 || '').trim();
    const tarih = overrides[key] || overrides[o.referans] || o.ocd;
    product.durum = 'L';
    product.lansmanTarihi = tarih;

    const rk = up(key);
    let row = rowByRef.get(rk) || rowByRef.get(up(o.referans));
    if (!row) {
      row = { referans: key, barkod: product.barkod1 || '', urun: product.urun || o.urun, rafMin: 0, overrides: {} };
      baseRows.push(row);
      rowByRef.set(rk, row);
    }
    row.lansmanTarihi = tarih;
    row.ilkGirisAdet = o.adet; // sipariş adedi = lansman adedi
    row.kaynak = 'SİP. ÖZET';
  }
  return { lansmanRows: baseRows, stats };
}

module.exports = { applySipOzetLansman, sipOzetLansmanOrders };
