'use strict';

const fs = require('fs');
const path = require('path');
const { DEFAULT_CONFIG } = require('../excel/sheetMaps');

const ABC_TTL_MONTHS = 6;

function paretoDir() {
  // Test (smoke) gerçek marka kaydını ezmesin diye klasör ortam değişkeniyle değiştirilebilir
  if (process.env.ARCON_PARETO_DIR) return process.env.ARCON_PARETO_DIR;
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
 * Pareto CİRO bazlı: ürün anahtarı → 2026 birim fiyatı (PSF, yoksa WHS).
 */
function buildPriceMap(products = []) {
  const map = new Map();
  for (const p of products) {
    const price = Number(p.psf2026) > 0 ? Number(p.psf2026) : (Number(p.whs2026) > 0 ? Number(p.whs2026) : 0);
    if (!price) continue;
    for (const k of [p.referans1, p.barkod1, p.referans2, p.barkod2]) {
      if (k && !map.has(String(k).trim())) map.set(String(k).trim(), price);
    }
  }
  return map;
}

/**
 * Satış satırlarından bayiye göre değer haritası.
 * priceMap verilirse CİRO: satırın ciro alanı doluysa o, değilse adet × 2026 fiyat.
 * priceMap yoksa ADET. Değer satırın referans ve barkod anahtarlarına yazılır
 * (okuma tek anahtardan yapıldığı için mükerrer sayım olmaz).
 * @param {Array} salesRows
 * @param {string|null} bayi null → tüm bayiler (overall)
 * @param {Map|null} priceMap
 */
function adetByKey(salesRows = [], bayi = null, priceMap = null) {
  const map = new Map();
  const wantBayi = bayi == null ? null : String(bayi).toUpperCase();
  for (const s of salesRows) {
    if (wantBayi != null && String(s.bayi).toUpperCase() !== wantBayi) continue;
    const keys = [s.referans, s.barkod].filter(Boolean);
    let v = s.adet || 0;
    if (priceMap) {
      if (Number(s.ciro) > 0) v = Number(s.ciro);
      else {
        const price = priceMap.get(String(s.referans || '').trim()) || priceMap.get(String(s.barkod || '').trim()) || 0;
        v = (s.adet || 0) * price;
      }
    }
    for (const k of keys) map.set(k, (map.get(k) || 0) + v);
  }
  return map;
}

function lookupAdet(adetMap, p) {
  return (
    adetMap.get(p.referans1) ||
    adetMap.get(p.barkod1) ||
    adetMap.get(p.referans2) ||
    adetMap.get(p.barkod2) ||
    0
  );
}

/**
 * Pareto ABC sıralaması (verilen değere göre: ciro ya da adet).
 * A: kümülatif <= %80, B: <= %95, C: kalan.
 * @returns {{ abcMap: Object, total: number }} abcMap: productKey → 'A'|'B'|'C'
 */
function rankAdet(products, adetMap, cfg = {}) {
  const aTh = cfg.abcAThreshold ?? DEFAULT_CONFIG.abcAThreshold;
  const bTh = cfg.abcBThreshold ?? DEFAULT_CONFIG.abcBThreshold;

  const scored = products.map((p) => ({ product: p, adet: lookupAdet(adetMap, p) }));
  scored.sort((a, b) => b.adet - a.adet);
  const total = scored.reduce((sum, x) => sum + x.adet, 0);

  const abcMap = {};
  if (total <= 0) {
    for (const p of products) {
      const key = productKey(p);
      if (key) abcMap[key] = 'C';
    }
    return { abcMap, total: 0 };
  }

  let cumulative = 0;
  for (const item of scored) {
    cumulative += item.adet;
    const share = cumulative / total;
    let abc = 'C';
    if (share <= aTh) abc = 'A';
    else if (share <= bTh) abc = 'B';
    const key = productKey(item.product);
    if (key) abcMap[key] = abc;
  }
  return { abcMap, total };
}

/**
 * Geriye dönük uyum / smoke-test: tek satış havuzundan ADET bazlı ABC atar.
 * product.abc set eder.
 */
function assignAbc(products, salesRows = [], cfg = {}) {
  const { abcMap } = rankAdet(products, adetByKey(salesRows, null), cfg);
  for (const p of products) {
    const key = productKey(p);
    p.abc = (key && abcMap[key]) || p.abc || 'C';
  }
  return products;
}

/**
 * Pareto kaynağı: yalnızca SELL-OUT (SO) cirosu. SI kullanılmaz.
 * SO verisi olmayan bayi (ör. DİĞER) kendi ABC'si yerine genel SO ABC'sini alır.
 */
function bayiSoMap(bayi, so2026, priceMap = null) {
  const soMap = adetByKey(so2026, bayi, priceMap);
  let soTotal = 0;
  for (const v of soMap.values()) soTotal += v;
  return soTotal > 0 ? soMap : null;
}

function buildPerBayiAbc(products, bayiler, so2026, si2026, cfg) {
  const byBayi = {};
  // Pareto SO CİRO bazlı (sell-out adedi × 2026 PSF)
  const priceMap = buildPriceMap(products);
  const noSo = [];
  for (const bayi of bayiler) {
    const map = bayiSoMap(bayi, so2026, priceMap);
    if (map) byBayi[bayi] = rankAdet(products, map, cfg).abcMap;
    else noSo.push(bayi);
  }
  // Overall: bütün bayilerin SO cirosu toplamı
  const overallAdet = new Map();
  for (const bayi of bayiler) {
    const map = bayiSoMap(bayi, so2026, priceMap);
    if (!map) continue;
    for (const p of products) {
      const key = productKey(p);
      if (!key) continue;
      overallAdet.set(key, (overallAdet.get(key) || 0) + lookupAdet(map, p));
    }
  }
  // overallAdet zaten productKey ile anahtarlı → doğrudan sıralanabilir
  const overallScored = products.map((p) => ({ product: p, adet: overallAdet.get(productKey(p)) || 0 }));
  overallScored.sort((a, b) => b.adet - a.adet);
  const total = overallScored.reduce((s, x) => s + x.adet, 0);
  const aTh = cfg.abcAThreshold ?? DEFAULT_CONFIG.abcAThreshold;
  const bTh = cfg.abcBThreshold ?? DEFAULT_CONFIG.abcBThreshold;
  const overall = {};
  if (total <= 0) {
    for (const p of products) {
      const key = productKey(p);
      if (key) overall[key] = 'C';
    }
  } else {
    let cum = 0;
    for (const item of overallScored) {
      cum += item.adet;
      const share = cum / total;
      let abc = 'C';
      if (share <= aTh) abc = 'A';
      else if (share <= bTh) abc = 'B';
      const key = productKey(item.product);
      if (key) overall[key] = abc;
    }
  }
  for (const bayi of noSo) byBayi[bayi] = { ...overall };
  return { byBayi, overall };
}

/**
 * Snapshot'tan (cache) bayi-bazlı + overall ABC uygular.
 * product.abc = overall (TOTAL/geri uyum); dönüş byBayi haritaları.
 */
function applyCachedAbc(products, snap) {
  const byBayi = (snap && snap.abcByBayi) || {};
  const overall = (snap && snap.abcOverall) || {};
  for (const p of products) {
    const key = productKey(p);
    p.abc = (key && overall[key]) || p.abc || 'C';
  }
  return { byBayi, overall };
}

/**
 * 6 ayda bir ABC yeniler; aksi halde marka snapshot'ından okur.
 * ABC bayi-bazlı ve SO CİRO bazlı (sell-out adedi × 2026 PSF; satırda ciro varsa o). SI kullanılmaz.
 * @param {Array} catalog
 * @param {{so2026:Array, si2026:Array}} sales
 * @returns {{ byBayi: object, overall: object, meta: object }}
 */
function resolveAbc(catalog, sales = {}, cfg = {}) {
  const so2026 = sales.so2026 || [];
  const si2026 = sales.si2026 || [];
  const bayiler = cfg.bayiler || ['BEYMEN', 'BOYNER', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER'];
  const brand = cfg.brand || DEFAULT_CONFIG.brand;
  const asOfMonth = Number(cfg.asOfMonth || DEFAULT_CONFIG.asOfMonth);
  const asOfYear = Number(cfg.baseYear || DEFAULT_CONFIG.baseYear);
  const force = !!(cfg.forceAbcRefresh || cfg.abcForceRefresh);
  const ttl = Number(cfg.abcTtlMonths != null ? cfg.abcTtlMonths : ABC_TTL_MONTHS);

  const snap = loadAbcSnapshot(brand);
  let age = Infinity;
  if (snap && snap.year && snap.month) {
    age = monthsBetween(snap.year, snap.month, asOfYear, asOfMonth);
  }

  // Cache sadece yeni (bayi-bazlı) snapshot formatında geçerli
  // Eski ADET bazlı snapshot geçersiz → ciroya göre yeniden hesaplanır
  const cacheUsable = snap && snap.abcByBayi && snap.basis === 'so-ciro' && age >= 0 && age < ttl;
  const stillValid = !force && cacheUsable;
  if (stillValid) {
    const applied = applyCachedAbc(catalog, snap);
    const next = addMonths(snap.year, snap.month, ttl);
    const skuCount = Object.keys(snap.abcOverall || {}).length;
    return {
      byBayi: applied.byBayi,
      overall: applied.overall,
      meta: {
        source: 'cached',
        basis: 'so-ciro',
        scope: 'bayi',
        brand,
        computedAt: ymLabel(snap.year, snap.month),
        asOf: ymLabel(asOfYear, asOfMonth),
        ageMonths: age,
        ttlMonths: ttl,
        nextDue: ymLabel(next.year, next.month),
        skuCount
      }
    };
  }

  const { byBayi, overall } = buildPerBayiAbc(catalog, bayiler, so2026, si2026, cfg);
  // product.abc = overall (TOTAL / geri uyum)
  for (const p of catalog) {
    const key = productKey(p);
    p.abc = (key && overall[key]) || 'C';
  }
  const snapshot = {
    brand: String(brand).toUpperCase(),
    basis: 'so-ciro',
    scope: 'bayi',
    year: asOfYear,
    month: asOfMonth,
    computedAt: ymLabel(asOfYear, asOfMonth),
    savedAt: new Date().toISOString(),
    ttlMonths: ttl,
    abcByBayi: byBayi,
    abcOverall: overall
  };
  saveAbcSnapshot(brand, snapshot);
  const next = addMonths(asOfYear, asOfMonth, ttl);
  return {
    byBayi,
    overall,
    meta: {
      source: force ? 'forced' : (snap ? 'recomputed' : 'initial'),
      basis: 'so-ciro',
      scope: 'bayi',
      brand,
      computedAt: snapshot.computedAt,
      asOf: ymLabel(asOfYear, asOfMonth),
      ageMonths: 0,
      ttlMonths: ttl,
      nextDue: ymLabel(next.year, next.month),
      skuCount: Object.keys(overall).length
    }
  };
}

/**
 * Dönemsel ABC (genel, ciro bazlı): base yılın verilen ay aralığındaki satışlarından.
 * Snapshot'a yazmaz; SİPARİŞ ekranındaki ABC (Ocak–Haziran) / (Temmuz–Aralık) kolonları.
 */
function computePeriodAbc(catalog, sales = {}, cfg = {}, fromMonth = 1, toMonth = 6) {
  const year = Number(cfg.baseYear || DEFAULT_CONFIG.baseYear);
  const inRange = (r) => Number(r.yil) === year && Number(r.aySira) >= fromMonth && Number(r.aySira) <= toMonth;
  const so = (sales.so2026 || []).filter(inRange);
  const si = (sales.si2026 || []).filter(inRange);
  if (!so.length && !si.length) return {};
  const bayiler = cfg.bayiler || ['BEYMEN', 'SEPHORA', 'SEVİL', 'COMMUNITE', 'DİĞER'];
  return buildPerBayiAbc(catalog, bayiler, so, si, cfg).overall;
}

module.exports = {
  computePeriodAbc,
  assignAbc,
  rankAdet,
  resolveAbc,
  loadAbcSnapshot,
  saveAbcSnapshot,
  applyCachedAbc,
  ABC_TTL_MONTHS
};
