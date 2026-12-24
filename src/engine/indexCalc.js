'use strict';

const { ANA_BAYILER, DEFAULT_CONFIG } = require('../excel/sheetMaps');
const { indexYtd, isDigerName, isDigerSiOnly } = require('./formulas');

function keyMatch(row, product) {
  const codes = [product.barkod1, product.barkod2, product.referans1, product.referans2].filter(Boolean);
  return codes.includes(row.barkod) || codes.includes(row.referans);
}

function sumYtd(rows, bayi, product, year, ytdEndMonth) {
  let sum = 0;
  for (const r of rows) {
    if (r.yil !== year) continue;
    if (r.aySira < 1 || r.aySira > ytdEndMonth) continue;
    if (String(r.bayi).toUpperCase() !== String(bayi).toUpperCase()) continue;
    if (!keyMatch(r, product)) continue;
    sum += r.adet || 0;
  }
  return sum;
}

/**
 * Kolon O — şablon INDEX DATA SUMIFS oranı:
 * (2026 YTD / 2025 YTD) * 100
 * Ana bayiler: INDEX DATA (SO), DİĞER: INDEX DATA SI
 */
function computeIndexes(catalog, indexData, indexDataSi, cfg = {}) {
  const priorYear = cfg.priorYear ?? DEFAULT_CONFIG.priorYear;
  const baseYear = cfg.baseYear ?? DEFAULT_CONFIG.baseYear;
  const ytdEnd = cfg.ytdEndMonth ?? DEFAULT_CONFIG.ytdEndMonth;
  const bayiler = cfg.bayiler || ['BEYMEN', 'BOYNER', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER'];

  const result = {};

  for (const bayi of bayiler) {
    // DİĞER: SI-only olmayan markalarda (varsayılan: hepsi) ana bayi gibi INDEX DATA (SO)
    const soBased = ANA_BAYILER.includes(bayi) || (isDigerName(bayi) && !isDigerSiOnly(bayi, cfg));
    const source = soBased ? indexData : indexDataSi;
    const map = new Map();
    for (const product of catalog) {
      const y26 = sumYtd(source, bayi, product, baseYear, ytdEnd);
      const y25 = sumYtd(source, bayi, product, priorYear, ytdEnd);
      const index = indexYtd(y26, y25);
      const key = product.referans1 || product.barkod1;
      map.set(key, {
        index: Number.isFinite(index) ? index : 0,
        y26,
        y25,
        referans: product.referans1,
        barkod: product.barkod1
      });
    }
    result[bayi] = map;
  }

  return result;
}

module.exports = { computeIndexes, sumYtd, keyMatch };
