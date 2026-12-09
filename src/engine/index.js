'use strict';

const {
  DEFAULT_CONFIG,
  resolveYtdEndMonth,
  resolveBayiler
} = require('../excel/sheetMaps');
const { resolveAbc } = require('./abcPareto');
const { computeIndexes } = require('./indexCalc');
const { buildPriceCalendar } = require('./pricing');
const { buildBayiForecasts } = require('./bayiForecast');
const { buildLansmanPlan } = require('./lansman');
const { buildSiparis, buildSiparisSalesHistory } = require('./siparis');
const { buildTotal, buildOzet } = require('./ozetTotal');
const { prepareCatalogWithStock } = require('./greyStock');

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

  const prepared = prepareCatalogWithStock(inputs.catalog || [], inputs.stok || []);
  const catalog = prepared.catalog;
  const stockCheck = prepared.stockCheck;
  const abcInfo = resolveAbc(
    catalog,
    { so2026: inputs.so2026 || [], si2026: inputs.si2026 || [] },
    cfg
  );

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

  // Bayi-bazlı ABC (adet bazlı): her satıra kendi bayisinin ABC'sini yaz.
  for (const bayi of Object.keys(bayiForecasts)) {
    const map = (abcInfo.byBayi && abcInfo.byBayi[bayi]) || {};
    for (const row of bayiForecasts[bayi]) {
      const key = row.product.referans1 || row.product.barkod1;
      row.abc = (key && map[key]) || row.product.abc || 'C';
    }
  }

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

  // SİPARİŞ sağ bölgesi: ürün bazında aylık SO/SI geçmişi (2025/2026, tüm bayiler)
  const salesHistory = buildSiparisSalesHistory(
    catalog,
    inputs.indexData || [],
    inputs.indexDataSi || [],
    cfg
  );
  for (const item of siparis) {
    const key = item.product.referans1 || item.product.barkod1;
    item.salesHistory = salesHistory.get(key) || null;
  }

  const total = buildTotal(bayiForecasts, lansmanPlans, pricesByRef);
  const ozet = buildOzet(bayiForecasts, lansmanPlans, pricesByRef);

  return {
    config: cfg,
    catalog,
    stockCheck,
    abc: abcInfo.meta,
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
