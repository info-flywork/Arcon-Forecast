'use strict';

const GREY_DURUM = new Set([
  'GRİ',
  'GRI',
  'PASİF',
  'PASIF',
  'INACTIVE',
  'DISCONTINUED',
  'DELİST',
  'DELIST',
  'DEAKTİFIST',
  'DEAKTIFIST',
  'DEAKTİF',
  'DEAKTIF'
]);

function normalizeDurum(val) {
  return String(val || '')
    .trim()
    .toLocaleUpperCase('tr-TR');
}

function isGrey(product) {
  const d = normalizeDurum(product && product.durum);
  if (!d || d === 'AKTİF' || d === 'AKTIF' || d === 'L') return false;
  if (GREY_DURUM.has(d)) return true;
  // Latin-fold DELIST / PASIF etc.
  const fold = d.replace(/İ/g, 'I').replace(/I/g, 'I');
  return GREY_DURUM.has(fold) || fold === 'DELIST' || fold === 'PASIF' || fold === 'GRI';
}

function isAktifLike(product) {
  const d = normalizeDurum(product && product.durum);
  return !d || d === 'AKTİF' || d === 'AKTIF' || d === 'L' || !isGrey(product);
}

function productKeys(product) {
  return [product.referans1, product.barkod1, product.referans2, product.barkod2]
    .map((x) => String(x || '').trim())
    .filter(Boolean);
}

function buildStockMap(stokRows) {
  const map = new Map();
  for (const s of stokRows || []) {
    const keys = [s.referans, s.barkod].map((x) => String(x || '').trim()).filter(Boolean);
    for (const k of keys) {
      const prev = map.get(k) || { depoStok: 0, yoldaki: 0, testerStok: 0, referans: s.referans, barkod: s.barkod };
      prev.depoStok += Number(s.depoStok) || 0;
      prev.yoldaki += Number(s.yoldaki) || 0;
      prev.testerStok += Number(s.testerStok) || 0;
      map.set(k, prev);
    }
  }
  return map;
}

function lookupStock(stockMap, product) {
  for (const k of productKeys(product)) {
    if (stockMap.has(k)) return stockMap.get(k);
  }
  return null;
}

function stockTotal(stock) {
  if (!stock) return 0;
  return (Number(stock.depoStok) || 0) + (Number(stock.yoldaki) || 0) + (Number(stock.testerStok) || 0);
}

/**
 * Katalog ürünlerine stok alanlarını yazar.
 */
function attachStock(catalog, stokRows) {
  const stockMap = buildStockMap(stokRows);
  for (const p of catalog || []) {
    const s = lookupStock(stockMap, p);
    p.depoStok = s ? s.depoStok : 0;
    p.yoldaki = s ? s.yoldaki : 0;
    p.testerStok = s ? s.testerStok : 0;
    p.stokToplam = stockTotal(s);
    p.isGrey = isGrey(p);
    p.hasStockRow = !!s;
  }
  return catalog;
}

function shouldKeepProduct(p) {
  if (!p) return false;
  // Gri/DELİST şablonda her zaman kalır (en altta); stok 0 olsa da satır durur.
  // Forecast/sipariş zaten 0; stoksuz uyarı stockCheck.greyZero ile verilir.
  return true;
}

/**
 * Stoksuz gri ürünleri çıkarır.
 * @returns {{ catalog: array, greyKept: number, greyDropped: number, droppedRefs: string[] }}
 */
function filterCatalogForOutput(catalog) {
  const kept = [];
  const droppedRefs = [];
  let greyKept = 0;
  let greyDropped = 0;
  for (const p of catalog || []) {
    if (shouldKeepProduct(p)) {
      kept.push(p);
      if (isGrey(p)) greyKept += 1;
    } else {
      greyDropped += 1;
      droppedRefs.push(p.referans1 || p.barkod1 || '');
    }
  }
  return { catalog: kept, greyKept, greyDropped, droppedRefs: droppedRefs.filter(Boolean) };
}

/**
 * Katalog ↔ depo stok çapraz kontrolü (üretimi bloklamaz).
 */
function checkCatalogStock(catalogBeforeFilter, stokRows, filterMeta = {}) {
  const stockMap = buildStockMap(stokRows);
  const catalogKeys = new Set();
  const missingStock = [];
  const greyZero = [];
  const aktifNoStock = [];

  for (const p of catalogBeforeFilter || []) {
    for (const k of productKeys(p)) catalogKeys.add(k);
    const ref = p.referans1 || p.barkod1 || '';
    if (!p.hasStockRow) {
      missingStock.push(ref);
    }
    if (isGrey(p) && (p.stokToplam || 0) <= 0) {
      greyZero.push(ref);
    }
    if (isAktifLike(p) && !isGrey(p) && (p.stokToplam || 0) <= 0) {
      aktifNoStock.push(ref);
    }
  }

  const orphanStock = [];
  const seenOrphan = new Set();
  for (const s of stokRows || []) {
    const keys = [s.referans, s.barkod].map((x) => String(x || '').trim()).filter(Boolean);
    const inCatalog = keys.some((k) => catalogKeys.has(k));
    if (!inCatalog) {
      const id = s.referans || s.barkod || '';
      if (id && !seenOrphan.has(id)) {
        seenOrphan.add(id);
        orphanStock.push(id);
      }
    }
  }

  const sample = (arr, n = 20) => arr.filter(Boolean).slice(0, n);

  return {
    missingStock: missingStock.length,
    orphanStock: orphanStock.length,
    greyZero: greyZero.length,
    aktifNoStock: aktifNoStock.length,
    greyKept: filterMeta.greyKept || 0,
    greyDropped: filterMeta.greyDropped || 0,
    samples: {
      missingStock: sample(missingStock),
      orphanStock: sample(orphanStock),
      greyZero: sample(greyZero),
      aktifNoStock: sample(aktifNoStock),
      greyDropped: sample(filterMeta.droppedRefs || [])
    }
  };
}

/**
 * attach + filter + check tek çağrı.
 */
function prepareCatalogWithStock(catalog, stokRows) {
  const attached = attachStock((catalog || []).map((p) => ({ ...p })), stokRows);
  const before = attached.map((p) => ({ ...p }));
  const filtered = filterCatalogForOutput(attached);
  const stockCheck = checkCatalogStock(before, stokRows, filtered);
  return {
    catalog: filtered.catalog,
    stockCheck
  };
}

function sortAktifThenGrey(rows) {
  return [...(rows || [])].sort((a, b) => {
    const ga = isGrey(a.product || a) ? 1 : 0;
    const gb = isGrey(b.product || b) ? 1 : 0;
    return ga - gb;
  });
}

module.exports = {
  GREY_DURUM,
  isGrey,
  isAktifLike,
  attachStock,
  shouldKeepProduct,
  filterCatalogForOutput,
  checkCatalogStock,
  prepareCatalogWithStock,
  sortAktifThenGrey,
  stockTotal
};
