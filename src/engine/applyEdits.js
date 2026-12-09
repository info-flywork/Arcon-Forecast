'use strict';

const { buildLansmanPlan } = require('./lansman');
const { buildSiparis } = require('./siparis');
const { buildPriceCalendar } = require('./pricing');
const { buildTotal, buildOzet } = require('./ozetTotal');
const { keyMatch } = require('./indexCalc');
const {
  soUnitForecast,
  siUnitForecast,
  soToForecast,
  siToForecast,
  indexRatio,
  TEMPLATE_CONSTANTS
} = require('./formulas');

function round(x) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function productKey(product) {
  return String(product.referans1 || product.barkod1 || '').trim();
}

function findBayiRow(bayiForecasts, bayi, ref) {
  const rows = bayiForecasts[bayi] || [];
  const key = String(ref || '').trim();
  return rows.find((r) => productKey(r.product) === key || String(r.product.barkod1 || '').trim() === key);
}

function findBayiRowBySales(bayiForecasts, bayi, sale) {
  const rows = bayiForecasts[bayi] || [];
  return rows.find((r) => keyMatch(sale, r.product)) || null;
}

function normalizeBayiName(name, bayiler) {
  const u = String(name || '').toUpperCase().trim();
  if (!u) return null;
  if (bayiler.includes(u)) return u;
  // SEVIL → SEVİL
  const soft = bayiler.find((b) => b.replace(/İ/g, 'I').replace(/I/g, 'I') === u.replace(/İ/g, 'I'));
  if (soft) return soft;
  if (u.includes('DIGER') || u.includes('DİĞER') || u.includes('OTHER')) {
    const d = bayiler.find((b) => b === 'DİĞER' || b === 'DIGER');
    if (d) return d;
  }
  return null;
}

function priceFor(pricesByRef, key, month, product) {
  const row = pricesByRef && pricesByRef[key];
  const psf = (row && row.psf && row.psf[month]) || (product && product.psf2026) || 0;
  const whs = (row && row.whs && row.whs[month]) || (product && product.whs2026) || 0;
  return { psf, whs };
}

function rebuildDerived(result, inputs) {
  const cfg = result.config;
  result.siparis = buildSiparis(
    result.catalog,
    result.bayiForecasts,
    result.lansmanPlans,
    (inputs && inputs.stok) || [],
    cfg
  );
  result.total = buildTotal(result.bayiForecasts, result.lansmanPlans, result.pricesByRef);
  result.ozet = buildOzet(result.bayiForecasts, result.lansmanPlans, result.pricesByRef);
}

/**
 * Forecast Index değişince satırın SO/SI unit + T/O forecast’lerini yeniden hesaplar.
 */
function isDigerName(bayi) {
  const u = String(bayi || '').toLocaleUpperCase('tr');
  return u === 'DİĞER' || u === 'DIGER' || u === 'OTHER';
}

function recalculateRowFromIndex(row, index, pricesByRef, cfg = {}, opts = {}) {
  const product = row.product || {};
  const key = productKey(product);
  const diger = !!opts.diger;
  const soToDiscount =
    cfg.soToDiscount != null ? cfg.soToDiscount : TEMPLATE_CONSTANTS.soToDiscount;
  const siToDiscount =
    cfg.siToDiscount != null ? cfg.siToDiscount : TEMPLATE_CONSTANTS.siToDiscount;
  const soToSiFactor =
    cfg.soToSiFactor != null ? cfg.soToSiFactor : TEMPLATE_CONSTANTS.soToSiFactor;
  const ytdEnd = Number(cfg.ytdEndMonth != null ? cfg.ytdEndMonth : 10);

  row.index = index;
  for (let m = 1; m <= 12; m++) {
    if (!row.months[m]) continue;
    const mon = row.months[m];
    const soAct = mon.soActual || 0;
    let soFc;
    let siFc;
    if (diger) {
      // DİĞER: SO yok → SI forecast doğrudan SI actual × index
      soFc = 0;
      siFc = soUnitForecast(product.durum, mon.siActual || 0, index);
    } else {
      soFc = soUnitForecast(product.durum, soAct, index);
      siFc = siUnitForecast(product.durum, soFc, soToSiFactor);
    }
    const { psf, whs } = priceFor(pricesByRef, key, m, product);
    mon.soForecast = soFc;
    mon.siForecast = siFc;
    mon.soForecastCiro = soToForecast(soFc, psf, soToDiscount);
    mon.siForecastCiro = siToForecast(siFc, whs, siToDiscount);
    mon.soIndex = indexRatio(soFc, soAct);
    mon.soIndexFy = indexRatio(0, soFc);
    mon.siIndex = indexRatio(siFc, mon.siActual || 0);
    mon.siIndexFy = indexRatio(0, siFc);
  }

  if (!row.ytd) row.ytd = {};
  let soYtd27 = 0;
  let siYtd27 = 0;
  let soYtdCiro = 0;
  let siYtdCiro = 0;
  for (let m = 1; m <= ytdEnd; m++) {
    if (!row.months[m]) continue;
    soYtd27 += row.months[m].soForecast || 0;
    siYtd27 += row.months[m].siForecast || 0;
    soYtdCiro += row.months[m].soForecastCiro || 0;
    siYtdCiro += row.months[m].siForecastCiro || 0;
  }
  row.ytd.soForecast = soYtd27;
  row.ytd.siForecast = siYtd27;
  row.ytd.soForecastCiro = soYtdCiro;
  row.ytd.siForecastCiro = siYtdCiro;
  row.ytd.soIndex = indexRatio(soYtd27, row.ytd.soActual || 0);
  row.ytd.siIndex = indexRatio(siYtd27, row.ytd.siActual || 0);
}

/**
 * Üretim sonrası düzenlemeleri motora uygular.
 * @param {{ result: object, inputs: object }} job
 * @param {{ actuals?: array, forecasts?: array, lansman?: array, indexes?: array }} edits
 */
function applyEdits(job, edits = {}) {
  const result = job.result;
  const inputs = job.inputs || {};
  const pricesByRef = result.pricesByRef || {};
  const cfg = result.config || {};

  for (const a of edits.actuals || []) {
    const month = Number(a.month);
    if (!month || month < 1 || month > 12) continue;
    const row = findBayiRow(result.bayiForecasts, a.bayi, a.ref);
    if (!row || !row.months[month]) continue;
    if (a.soA != null && a.soA !== '') row.months[month].soActualFy = round(a.soA);
    if (a.siA != null && a.siA !== '') row.months[month].siActualFy = round(a.siA);
  }

  for (const f of edits.forecasts || []) {
    const month = Number(f.month);
    if (!month || month < 1 || month > 12) continue;
    const row = findBayiRow(result.bayiForecasts, f.bayi, f.ref);
    if (!row || !row.months[month]) continue;
    const key = productKey(row.product);
    const { psf, whs } = priceFor(pricesByRef, key, month, row.product);
    if (f.soF != null && f.soF !== '') {
      row.months[month].soForecast = round(f.soF);
      row.months[month].soForecastCiro = row.months[month].soForecast * psf;
    }
    if (f.siF != null && f.siF !== '') {
      row.months[month].siForecast = round(f.siF);
      row.months[month].siForecastCiro = row.months[month].siForecast * whs;
    }
  }

  for (const ix of edits.indexes || []) {
    const raw = ix.index;
    const bayiName = String(ix.bayi || '').trim().toUpperCase();
    // TOTAL → tüm bayilere aynı Forecast Index (Excel TOTAL P gibi)
    const targets = bayiName === 'TOTAL'
      ? Object.keys(result.bayiForecasts || {})
      : [ix.bayi];
    for (const bayi of targets) {
      const row = findBayiRow(result.bayiForecasts, bayi, ix.ref);
      if (!row) continue;
      const opts = { diger: isDigerName(bayi) };
      if (raw == null || raw === '') {
        // Index silindi → Forecast Index boş, forecast 0
        row.indexOverride = null;
        row.index = null;
        recalculateRowFromIndex(row, 0, pricesByRef, cfg, opts);
        continue;
      }
      const indexVal = Number(raw);
      if (!Number.isFinite(indexVal)) continue;
      row.indexOverride = indexVal;
      recalculateRowFromIndex(row, indexVal, pricesByRef, cfg, opts);
    }
  }

  const lansmanEdits = edits.lansman || [];
  if (lansmanEdits.length) {
    const byRef = new Map();
    for (const e of lansmanEdits) {
      const ref = String(e.ref || '').trim();
      if (!ref) continue;
      byRef.set(ref, e.tarih != null ? String(e.tarih).trim() : '');
    }

    for (const product of result.catalog || []) {
      const key = productKey(product);
      if (!byRef.has(key) && !byRef.has(String(product.barkod1 || '').trim())) continue;
      const tarih = byRef.has(key) ? byRef.get(key) : byRef.get(String(product.barkod1 || '').trim());
      product.lansmanTarihi = tarih;
    }

    const lansmanRows = (inputs.lansman || []).map((row) => ({ ...row }));
    for (const row of lansmanRows) {
      const key = String(row.referans || row.barkod || '').trim();
      if (byRef.has(key)) row.lansmanTarihi = byRef.get(key);
    }
    inputs.lansman = lansmanRows;
    job.inputs = inputs;

    result.lansmanPlans = buildLansmanPlan(
      result.catalog,
      inputs.lansman || [],
      inputs.noktalar || [],
      result.config
    );
  }

  // Zam değişimi → fiyat takvimini yeniden kur, tüm forecast cirolarını güncelle.
  // (Marka bazında zam ay/oranı sonradan revize edilebilir — tahmin.)
  if (edits.zam && typeof edits.zam === 'object') {
    const z = edits.zam;
    const curZ1 = cfg.zam1 || { month: 2, factor: 1.03 };
    const curZ2 = cfg.zam2 || { month: 7, factor: 1.03 };
    if (z.zam1) {
      cfg.zam1 = {
        month: Number(z.zam1.month != null ? z.zam1.month : curZ1.month),
        factor: Number(z.zam1.factor != null ? z.zam1.factor : curZ1.factor)
      };
    }
    if (z.zam2) {
      cfg.zam2 = {
        month: Number(z.zam2.month != null ? z.zam2.month : curZ2.month),
        factor: Number(z.zam2.factor != null ? z.zam2.factor : curZ2.factor)
      };
    }
    result.config = cfg;
    const newPrices = buildPriceCalendar(result.catalog, cfg);
    result.pricesByRef = newPrices;
    // Fiyat değişti → her satırın cirolarını (ve index varsa adetlerini) yeniden hesapla
    for (const bayi of Object.keys(result.bayiForecasts || {})) {
      const opts = { diger: isDigerName(bayi) };
      for (const row of result.bayiForecasts[bayi]) {
        const idx = row.indexOverride != null ? Number(row.indexOverride) : 0;
        recalculateRowFromIndex(row, idx, newPrices, cfg, opts);
      }
    }
  }

  // YTD forecast totals may drift after forecast overrides — refresh ytd soForecast/siForecast
  const ytdEnd = result.config.ytdEndMonth || 10;
  for (const bayi of Object.keys(result.bayiForecasts || {})) {
    for (const row of result.bayiForecasts[bayi]) {
      let soYtd27 = 0;
      let siYtd27 = 0;
      let soYtdCiro = 0;
      let siYtdCiro = 0;
      for (let m = 1; m <= ytdEnd; m++) {
        soYtd27 += row.months[m].soForecast || 0;
        siYtd27 += row.months[m].siForecast || 0;
        soYtdCiro += row.months[m].soForecastCiro || 0;
        siYtdCiro += row.months[m].siForecastCiro || 0;
      }
      row.ytd.soForecast = soYtd27;
      row.ytd.siForecast = siYtd27;
      row.ytd.soForecastCiro = soYtdCiro;
      row.ytd.siForecastCiro = siYtdCiro;
    }
  }

  rebuildDerived(result, inputs);
  return result;
}

/**
 * Aylık SELL-OUT (veya SI) dosyasını forecast yılı gerçekleşen kolonuna yazar.
 * @param {{ result: object, inputs: object }} job
 * @param {{ salesRows: array, month: number, year?: number, kind?: 'SO'|'SI' }} opts
 */
function applySellOutUpload(job, opts = {}) {
  const result = job.result;
  const month = Number(opts.month);
  if (!month || month < 1 || month > 12) {
    throw new Error('Geçerli bir ay seçin (1–12)');
  }
  const kind = String(opts.kind || 'SO').toUpperCase() === 'SI' ? 'SI' : 'SO';
  const forecastYear = result.config.forecastYear;
  const targetYear = opts.year != null ? Number(opts.year) : forecastYear;
  const salesRows = opts.salesRows || [];
  const bayiler = Object.keys(result.bayiForecasts || {});

  // Önce hedef yıl+ay; yoksa sadece ay (örnek 2026 dosyası → 2027 ayına yazmak için)
  let filtered = salesRows.filter((r) => Number(r.aySira) === month && Number(r.yil) === targetYear);
  let yearMode = 'exact';
  if (!filtered.length) {
    filtered = salesRows.filter((r) => Number(r.aySira) === month);
    yearMode = 'month-only';
  }
  if (!filtered.length) {
    // Dosyanın tamamı tek aya ait sayılıyor (ay kolonu yok/yanlış)
    filtered = salesRows.slice();
    yearMode = 'all-file';
  }

  // bayi|ref → adet toplamı
  const totals = new Map();
  let skippedBayi = 0;
  for (const r of filtered) {
    const bayi = normalizeBayiName(r.bayi, bayiler);
    if (!bayi) {
      skippedBayi += 1;
      continue;
    }
    const ref = String(r.referans || r.barkod || '').trim();
    if (!ref) continue;
    const key = bayi + '|' + ref;
    const prev = totals.get(key) || { bayi, sale: r, adet: 0, ciro: 0 };
    prev.adet += Number(r.adet) || 0;
    prev.ciro += Number(r.ciro) || 0;
    prev.sale = r;
    totals.set(key, prev);
  }

  // Ay için önce sıfırla (aynı aya yeniden yüklemede temiz başlangıç)
  for (const bayi of bayiler) {
    for (const row of result.bayiForecasts[bayi] || []) {
      if (!row.months[month]) continue;
      if (kind === 'SO') {
        row.months[month].soActualFy = 0;
        row.months[month].soActualFyCiro = 0;
      } else {
        row.months[month].siActualFy = 0;
        row.months[month].siActualFyCiro = 0;
      }
    }
  }

  let matched = 0;
  let unmatched = 0;
  for (const { bayi, sale, adet, ciro } of totals.values()) {
    const row = findBayiRowBySales(result.bayiForecasts, bayi, sale);
    if (!row || !row.months[month]) {
      unmatched += 1;
      continue;
    }
    if (kind === 'SO') {
      row.months[month].soActualFy = (row.months[month].soActualFy || 0) + round(adet);
      row.months[month].soActualFyCiro = (row.months[month].soActualFyCiro || 0) + round(ciro);
    } else {
      row.months[month].siActualFy = (row.months[month].siActualFy || 0) + round(adet);
      row.months[month].siActualFyCiro = (row.months[month].siActualFyCiro || 0) + round(ciro);
    }
    matched += 1;
  }

  // Çalışma ayını yüklenen aya çek (sonraki 3 ay ufku buna göre)
  result.config.asOfMonth = month;
  if (!Array.isArray(result.config.workMonths)) result.config.workMonths = [];
  const ym = `${forecastYear}-${String(month).padStart(2, '0')}`;
  if (!result.config.workMonths.includes(ym)) {
    result.config.workMonths = [...result.config.workMonths, ym].sort();
  }

  rebuildDerived(result, job.inputs || {});

  return {
    result,
    stats: {
      kind,
      month,
      targetYear,
      yearMode,
      fileRows: salesRows.length,
      usedRows: filtered.length,
      matchedSkuBayi: matched,
      unmatchedSkuBayi: unmatched,
      skippedBayiRows: skippedBayi
    }
  };
}

module.exports = { applyEdits, applySellOutUpload };
