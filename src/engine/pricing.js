'use strict';

const { DEFAULT_CONFIG } = require('../excel/sheetMaps');
const { priceChain, srpTsfPsf, TEMPLATE_CONSTANTS } = require('./formulas');

/**
 * 2026 baz + 2 zam → 12 aylık PSF/WHS (şablon SRP,WHS ROUND(önceki*factor)).
 */
function buildPriceCalendar(catalog, cfg = {}) {
  const zam1 = cfg.zam1 || DEFAULT_CONFIG.zam1;
  const zam2 = cfg.zam2 || DEFAULT_CONFIG.zam2;
  const kdv = cfg.psfKdvFactor != null ? cfg.psfKdvFactor : TEMPLATE_CONSTANTS.psfKdvFactor;
  const tsfDiv = cfg.tsfDivisor != null ? cfg.tsfDivisor : TEMPLATE_CONSTANTS.tsfDivisor;
  const byRef = {};

  for (const p of catalog) {
    const key = p.referans1 || p.barkod1;
    const psf = priceChain(p.psf2026 || 0, zam1, zam2);
    const whs = priceChain(p.whs2026 || 0, zam1, zam2);
    const lastPsf = psf[12] || psf[1] || p.psf2026 || 0;
    const tsfBlock = srpTsfPsf(lastPsf, kdv, tsfDiv);

    byRef[key] = {
      psf,
      whs,
      psf2026: p.psf2026 || 0,
      whs2026: p.whs2026 || 0,
      tsf: tsfBlock.tsf,
      psfKdvSiz: tsfBlock.psfKdvSiz,
      psfKdvDahil: tsfBlock.psf
    };
  }

  return byRef;
}

module.exports = { buildPriceCalendar };
