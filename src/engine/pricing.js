'use strict';

const { AYLAR, DEFAULT_CONFIG } = require('../excel/sheetMaps');

/**
 * 2026 baz fiyat + 2 zam ile 12 aylık PSF/WHS zinciri.
 * Zam ayında: ROUND(önceki_ay * factor); diğer aylar taşıma.
 */
function buildPriceCalendar(catalog, cfg = {}) {
  const zam1 = cfg.zam1 || DEFAULT_CONFIG.zam1;
  const zam2 = cfg.zam2 || DEFAULT_CONFIG.zam2;
  const byRef = {};

  for (const p of catalog) {
    const key = p.referans1 || p.barkod1;
    const psf = {};
    const whs = {};

    for (const ay of AYLAR) {
      const m = ay.no;
      if (m === 1) {
        psf[1] = p.psf2026 || 0;
        whs[1] = p.whs2026 || 0;
        continue;
      }

      let nextPsf = psf[m - 1] || 0;
      let nextWhs = whs[m - 1] || 0;
      if (m === zam1.month) {
        nextPsf = Math.round(nextPsf * (zam1.factor || 1.03));
        nextWhs = Math.round(nextWhs * (zam1.factor || 1.03));
      } else if (m === zam2.month) {
        nextPsf = Math.round(nextPsf * (zam2.factor || 1.03));
        nextWhs = Math.round(nextWhs * (zam2.factor || 1.03));
      }
      psf[m] = nextPsf;
      whs[m] = nextWhs;
    }

    byRef[key] = { psf, whs, psf2026: p.psf2026 || 0, whs2026: p.whs2026 || 0 };
  }

  return byRef;
}

module.exports = { buildPriceCalendar };
