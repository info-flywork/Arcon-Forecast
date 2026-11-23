'use strict';

const { DEFAULT_CONFIG } = require('../excel/sheetMaps');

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

module.exports = { assignAbc };
