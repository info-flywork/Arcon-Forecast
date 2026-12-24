'use strict';

const {
  DEFAULT_CONFIG,
  resolveYtdEndMonth,
  resolveBayiler
} = require('../excel/sheetMaps');
const { resolveAbc } = require('./abcPareto');
const { computeIndexes } = require('./indexCalc');
const { buildPriceCalendar, applyLansmanPrices, applyLansmanMins } = require('./pricing');
const { buildBayiForecasts } = require('./bayiForecast');
const { buildLansmanPlan } = require('./lansman');
const { buildSiparis, buildSiparisSalesHistory, siparisExtra } = require('./siparis');
const { buildTotal, buildOzet } = require('./ozetTotal');
const { prepareCatalogWithStock } = require('./greyStock');
const { applySipOzetLansman } = require('./lansmanSource');
const { deriveCatalogPrices } = require('./derivePrices');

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

  // Lansman ürünleri / tarihleri / adetleri SİP. ÖZET'ten (yoksa lansman dosyasından)
  const lansmanSource = applySipOzetLansman(catalog, inputs, { addMissing: true });
  inputs.lansman = lansmanSource.lansmanRows;

  // Katalog fiyatı yoksa / yer tutucuysa 2026 PSF/WHS satışlardan türetilir
  const priceDerivation = deriveCatalogPrices(
    catalog,
    { so2026: inputs.so2026 || [], si2026: inputs.si2026 || [] },
    cfg
  );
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

  applyLansmanPrices(catalog, inputs.lansmanPrices);
  applyLansmanMins(catalog, inputs.lansmanMins);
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
    cfg,
    { pricesByRef, siOverrides: inputs.lansmanSiOverrides || {}, ratioOverrides: inputs.lansmanRatioOverrides || {}, bayiRatioOverrides: inputs.lansmanBayiRatioOverrides || {}, bayiKapali: inputs.lansmanBayiKapali || {}, bayiAcik: inputs.lansmanBayiAcik || {} }
  );

  const siparis = buildSiparis(
    catalog,
    bayiForecasts,
    lansmanPlans,
    inputs.stok || [],
    cfg,
    siparisExtra(inputs)
  );

  // SİPARİŞ sağ bölgesi: ürün bazında aylık SO/SI geçmişi (2025/2026, tüm bayiler)
  const salesHistory = buildSiparisSalesHistory(
    catalog,
    inputs.indexData || [],
    inputs.indexDataSi || [],
    cfg
  );
  const siparisHistory = {};
  for (const [k, v] of salesHistory) siparisHistory[k] = v;
  for (const item of siparis) {
    const key = item.product.referans1 || item.product.barkod1;
    item.salesHistory = siparisHistory[key] || null;
  }

  const total = buildTotal(bayiForecasts, lansmanPlans, pricesByRef);
  const ozet = buildOzet(bayiForecasts, lansmanPlans, pricesByRef);

  return {
    siparisHistory,
    config: cfg,
    catalog,
    stockCheck,
    lansmanSource: lansmanSource.stats,
    priceDerivation,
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
