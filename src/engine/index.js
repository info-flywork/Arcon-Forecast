'use strict';

const {
  DEFAULT_CONFIG,
  resolveYtdEndMonth,
  resolveBayiler
} = require('../excel/sheetMaps');
const { assignAbc } = require('./abcPareto');
const { computeIndexes } = require('./indexCalc');
const { buildPriceCalendar } = require('./pricing');
const { buildBayiForecasts } = require('./bayiForecast');
const { buildLansmanPlan } = require('./lansman');
const { buildSiparis } = require('./siparis');
const { buildTotal, buildOzet } = require('./ozetTotal');

/**
 * Tüm forecast motorunu çalıştırır.
 * @param {object} inputs parseAllInputs çıktısı
 * @param {object} [config]
 */
function runForecastEngine(inputs, config = {}) {
  const cfg = {
    ...DEFAULT_CONFIG,
    ...config
  };

  cfg.ytdEndMonth = resolveYtdEndMonth(cfg);
  cfg.bayiler = resolveBayiler(cfg);
  cfg.lansmanRatio = cfg.lansmanRatio != null ? cfg.lansmanRatio : 0.8;
  cfg.siparisHorizonMonths = 3; // sabit kural

  const catalog = (inputs.catalog || []).map((p) => ({ ...p }));
  assignAbc(catalog, [...(inputs.so2026 || []), ...(inputs.si2026 || [])], cfg);

  const indexes = computeIndexes(
    catalog,
    inputs.indexData || [],
    inputs.indexDataSi || [],
    cfg
  );

  const pricesByRef = buildPriceCalendar(catalog, cfg);

  const bayiForecasts = buildBayiForecasts(
    catalog,
    indexes,
    inputs.so2026 || [],
    inputs.si2026 || [],
    pricesByRef,
    cfg
  );

  const lansmanPlans = buildLansmanPlan(
    catalog,
    inputs.lansman || [],
    inputs.noktalar || [],
    cfg
  );

  const siparis = buildSiparis(
    catalog,
    bayiForecasts,
    lansmanPlans,
    inputs.stok || [],
    cfg
  );

  const total = buildTotal(bayiForecasts, lansmanPlans, pricesByRef);
  const ozet = buildOzet(bayiForecasts, lansmanPlans, pricesByRef);

  return {
    config: cfg,
    catalog,
    indexes,
    pricesByRef,
    bayiForecasts,
    lansmanPlans,
    siparis,
    total,
    ozet,
    raw: {
      indexData: inputs.indexData || [],
      indexDataSi: inputs.indexDataSi || [],
      so2026: inputs.so2026 || [],
      si2026: inputs.si2026 || [],
      sipOzet: inputs.sipOzet || []
    }
  };
}

module.exports = { runForecastEngine };
