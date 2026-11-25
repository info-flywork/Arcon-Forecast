'use strict';

const fs = require('fs');
const path = require('path');
const { DEFAULT_CONFIG } = require('../excel/sheetMaps');

const ABC_TTL_MONTHS = 6;

function paretoDir() {
  return path.join(__dirname, '..', '..', 'data', 'pareto');
}

function paretoPath(brand) {
  const safe = String(brand || 'MARKA')
    .toUpperCase()
    .replace(/[^\w\-ğüşıöçĞÜŞİÖÇ]+/gi, '_');
  return path.join(paretoDir(), `${safe}.json`);
}

function monthsBetween(fromYear, fromMonth, toYear, toMonth) {
  return (Number(toYear) - Number(fromYear)) * 12 + (Number(toMonth) - Number(fromMonth));
}

function addMonths(year, month, delta) {
  const idx = Number(year) * 12 + (Number(month) - 1) + Number(delta);
  return {
    year: Math.floor(idx / 12),
    month: (idx % 12) + 1
  };
}

function ymLabel(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function loadAbcSnapshot(brand) {
  const file = paretoPath(brand);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_e) {
    return null;
  }
}

function saveAbcSnapshot(brand, snapshot) {
  const dir = paretoDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(paretoPath(brand), JSON.stringify(snapshot, null, 2), 'utf8');
}

function productKey(p) {
  return String(p.referans1 || p.barkod1 || '').trim();
}

/**
 * Ciroya göre Pareto ABC.
 * A: kümülatif <= %80, B: <= %95, C: kalan
 */
function assignAbc(products, salesRows = [], cfg = {}) {
  const aTh = cfg.abcAThreshold ?? DEFAULT_CONFIG.abcAThreshold;
  const bTh = cfg.abcBThreshold ?? DEFAULT_CONFIG.abcBThreshold;

  const ciroByKey = new Map();
  for (const s of salesRows) {
    const keys = [s.referans, s.barkod].filter(Boolean);
    for (const k of keys) {
      ciroByKey.set(k, (ciroByKey.get(k) || 0) + (s.ciro || 0));
    }
  }

  const scored = products.map((p) => {
    const ciro =
      ciroByKey.get(p.referans1) ||
      ciroByKey.get(p.barkod1) ||
      ciroByKey.get(p.referans2) ||
      ciroByKey.get(p.barkod2) ||
      p.ciro ||
      0;
    return { product: p, ciro };
  });

  scored.sort((a, b) => b.ciro - a.ciro);
  const total = scored.reduce((sum, x) => sum + x.ciro, 0);

  if (total <= 0) {
    for (const p of products) p.abc = p.abc || 'C';
    return products;
  }

  let cumulative = 0;
  for (const item of scored) {
    cumulative += item.ciro;
    const share = cumulative / total;
    let abc = 'C';
    if (share <= aTh) abc = 'A';
    else if (share <= bTh) abc = 'B';
    item.product.abc = abc;
    item.product.paretoCiro = item.ciro;
    item.product.paretoCumShare = share;
  }

  return products;
}

function applyCachedAbc(products, abcByRef) {
  const map = abcByRef || {};
  for (const p of products) {
    const key = productKey(p);
    const alt = String(p.barkod1 || '').trim();
    if (key && map[key]) p.abc = map[key];
    else if (alt && map[alt]) p.abc = map[alt];
    else p.abc = p.abc || 'C'; // yeni SKU: sonraki tam yenilemeye kadar C
  }
  return products;
}

function buildAbcMap(products) {
  const abcByRef = {};
  for (const p of products) {
    const key = productKey(p);
    if (key) abcByRef[key] = p.abc || 'C';
  }
  return abcByRef;
}

/**
 * 6 ayda bir ABC yeniler; aksi halde marka snapshot'ından okur.
 * @returns {{ meta: object }}
 */
function resolveAbc(products, salesRows, cfg = {}) {
  const brand = cfg.brand || DEFAULT_CONFIG.brand;
  const asOfMonth = Number(cfg.asOfMonth || DEFAULT_CONFIG.asOfMonth);
  // Çalışma takvimi: baz yıl + asOfMonth (ör. Kasım 2026)
  const asOfYear = Number(cfg.baseYear || DEFAULT_CONFIG.baseYear);
  const force = !!(cfg.forceAbcRefresh || cfg.abcForceRefresh);
  const ttl = Number(cfg.abcTtlMonths != null ? cfg.abcTtlMonths : ABC_TTL_MONTHS);

  const snap = loadAbcSnapshot(brand);
  let age = Infinity;
  if (snap && snap.year && snap.month) {
    age = monthsBetween(snap.year, snap.month, asOfYear, asOfMonth);
  }

  const stillValid = !force && snap && snap.abcByRef && age >= 0 && age < ttl;
  if (stillValid) {
    applyCachedAbc(products, snap.abcByRef);
    const next = addMonths(snap.year, snap.month, ttl);
    return {
      meta: {
        source: 'cached',
        brand,
        computedAt: ymLabel(snap.year, snap.month),
        asOf: ymLabel(asOfYear, asOfMonth),
        ageMonths: age,
        ttlMonths: ttl,
        nextDue: ymLabel(next.year, next.month),
        skuCount: Object.keys(snap.abcByRef).length
      }
    };
  }

  assignAbc(products, salesRows, cfg);
  const abcByRef = buildAbcMap(products);
  const snapshot = {
    brand: String(brand).toUpperCase(),
    year: asOfYear,
    month: asOfMonth,
    computedAt: ymLabel(asOfYear, asOfMonth),
    savedAt: new Date().toISOString(),
    ttlMonths: ttl,
    abcByRef
  };
  saveAbcSnapshot(brand, snapshot);
  const next = addMonths(asOfYear, asOfMonth, ttl);
  return {
    meta: {
      source: force ? 'forced' : (snap ? 'recomputed' : 'initial'),
      brand,
      computedAt: snapshot.computedAt,
      asOf: ymLabel(asOfYear, asOfMonth),
      ageMonths: 0,
      ttlMonths: ttl,
      nextDue: ymLabel(next.year, next.month),
      skuCount: Object.keys(abcByRef).length
    }
  };
}

module.exports = {
  assignAbc,
  resolveAbc,
  loadAbcSnapshot,
  saveAbcSnapshot,
  applyCachedAbc,
  ABC_TTL_MONTHS
};
