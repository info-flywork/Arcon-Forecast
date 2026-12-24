'use strict';

const { fillActualCiroFromAdet } = require('./bayiForecast');

const { buildLansmanPlan, replenishByMonth, bayiAllowed } = require('./lansman');
const { applySipOzetLansman } = require('./lansmanSource');
const { resolveAbc } = require('./abcPareto');
const { buildSiparis, buildSiparisSalesHistory, siparisExtra } = require('./siparis');
const { getSiparisTemplateMeta } = require('../excel/siparisTemplateMeta');
const { buildPriceCalendar, priceAt } = require('./pricing');
const { buildTotal, buildOzet } = require('./ozetTotal');
const { keyMatch } = require('./indexCalc');
const { closedThrough } = require('./monthLock');
const {
  soUnitForecast,
  siUnitForecast,
  soToForecast,
  siToForecast,
  indexRatio,
  isDigerSiOnly,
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

/** Bayi fiyatı varsa o (satıştan türetilmiş), yoksa liste takvimi. */
function priceFor(pricesByRef, key, month, product, bayi) {
  return priceAt(pricesByRef, key, month, product, bayi);
}

/**
 * Fiyat değişen ürünlerin forecast cirolarını mevcut adetlerden yeniden hesaplar
 * (adetlere / manuel forecast girişlerine ve kapanmış aylara dokunmaz).
 * @param {Set<string>|null} refs — null → tüm ürünler
 */
function repriceRows(result, refs, cfg = {}) {
  const closed = closedThrough(result);
  const soToDiscount =
    cfg.soToDiscount != null ? cfg.soToDiscount : TEMPLATE_CONSTANTS.soToDiscount;
  const siToDiscount =
    cfg.siToDiscount != null ? cfg.siToDiscount : TEMPLATE_CONSTANTS.siToDiscount;
  for (const bayi of Object.keys(result.bayiForecasts || {})) {
    for (const row of result.bayiForecasts[bayi]) {
      const key = productKey(row.product);
      if (refs && !refs.has(key) && !refs.has(String(row.product.barkod1 || '').trim())) continue;
      for (let m = closed + 1; m <= 12; m++) {
        const mon = row.months[m];
        if (!mon) continue;
        const { psf, whs } = priceFor(result.pricesByRef, key, m, row.product, row.bayi || bayi);
        mon.soForecastCiro = soToForecast(mon.soForecast || 0, psf, soToDiscount);
        mon.siForecastCiro = siToForecast(mon.siForecast || 0, whs, siToDiscount);
      }
    }
  }
}

/** Lansman planını güncel fiyat takvimi ve manuel bayi/ay SI düzeltmeleriyle kurar. */
function rebuildLansmanPlans(result, inputs) {
  return buildLansmanPlan(
    result.catalog,
    (inputs && inputs.lansman) || [],
    (inputs && inputs.noktalar) || [],
    result.config || {},
    {
      pricesByRef: result.pricesByRef || {},
      siOverrides: (inputs && inputs.lansmanSiOverrides) || {},
      ratioOverrides: (inputs && inputs.lansmanRatioOverrides) || {},
      bayiRatioOverrides: (inputs && inputs.lansmanBayiRatioOverrides) || {},
      bayiKapali: (inputs && inputs.lansmanBayiKapali) || {},
      bayiAcik: (inputs && inputs.lansmanBayiAcik) || {}
    }
  );
}

/**
 * Ürün × bayi seçimi (BAYİLER kolonu / LANSMAN tikleri): inputs.lansmanBayiKapali → satır işareti.
 * Durumu değişen satırların açık ayları yeniden hesaplanır; kapanmış aylar değişmez.
 */
function applyBayiKapali(result, inputs, recalc) {
  const map = (inputs && inputs.lansmanBayiKapali) || {};
  const closed = closedThrough(result);
  for (const [bayi, rows] of Object.entries(result.bayiForecasts || {})) {
    for (const row of rows) {
      const kapali = !!(map[productKey(row.product)] || {})[bayi];
      if (!!row.bayiKapali === kapali) continue;
      if (kapali) row.bayiKapali = true;
      else delete row.bayiKapali;
      if (!recalc) continue;
      recalculateRowFromIndex(row, result.pricesByRef || {}, result.config || {}, {
        diger: isDigerSiOnly(bayi, result.config || {}), bayi, closed
      });
    }
  }
}

function refreshYtd(result) {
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
}

function rebuildDerived(result, inputs) {
  const cfg = result.config;
  fillActualCiroFromAdet(result.bayiForecasts, cfg || {});
  result.siparis = buildSiparis(
    result.catalog,
    result.bayiForecasts,
    result.lansmanPlans,
    (inputs && inputs.stok) || [],
    cfg,
    siparisExtra(inputs)
  );
  // SİPARİŞ sağ bölge (2025/2026 SO/SI) — düzenlemelerden sonra kaybolmasın
  if (!result.siparisHistory && inputs && (inputs.indexData || inputs.indexDataSi)) {
    const hist = buildSiparisSalesHistory(result.catalog, inputs.indexData || [], inputs.indexDataSi || [], cfg);
    result.siparisHistory = {};
    for (const [k, v] of hist) result.siparisHistory[k] = v;
  }
  for (const item of result.siparis) {
    const key = item.product.referans1 || item.product.barkod1;
    item.salesHistory = (result.siparisHistory && result.siparisHistory[key]) || null;
  }
  result.total = buildTotal(result.bayiForecasts, result.lansmanPlans, result.pricesByRef);
  result.ozet = buildOzet(result.bayiForecasts, result.lansmanPlans, result.pricesByRef);
}

/**
 * Index değişince satırın SO/SI unit + T/O forecast’lerini yeniden hesaplar.
 * Bütün açık aylar satırın Forecast Index’iyle hesaplanır; kapanmış aylar (≤ opts.closed) değişmez.
 * @param {object} opts — { diger, bayi, closed }
 */
function recalculateRowFromIndex(row, pricesByRef, cfg = {}, opts = {}) {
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

  // Ürün bu bayiye kapalıysa (BAYİLER kolonu) index saklanır ama forecast 0 olur
  const index = row.bayiKapali ? 0 : Number(row.indexOverride) || 0;
  for (let m = (Number(opts.closed) || 0) + 1; m <= 12; m++) {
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
    const { psf, whs } = priceFor(pricesByRef, key, m, product, row.bayi || opts.bayi);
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
 * indexes: { bayi, ref, index } satırın tek Forecast Index’i
 * @param {{ actuals?: array, forecasts?: array, lansman?: array, indexes?: array }} edits
 */
function applyEdits(job, edits = {}) {
  const result = job.result;
  const inputs = job.inputs || {};
  const pricesByRef = result.pricesByRef || {};
  const cfg = result.config || {};
  const closed = closedThrough(result);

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
    const { psf, whs } = priceFor(pricesByRef, key, month, row.product, row.bayi || f.bayi);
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
    if (ix.month != null) continue; // aya özel index kaldırıldı (eski açık sekmeden gelebilir)
    const raw = ix.index;
    const bayiName = String(ix.bayi || '').trim().toUpperCase();
    // TOTAL → tüm bayilere aynı Forecast Index (Excel TOTAL P gibi)
    const targets = bayiName === 'TOTAL'
      ? Object.keys(result.bayiForecasts || {})
      : [ix.bayi];
    for (const bayi of targets) {
      const row = findBayiRow(result.bayiForecasts, bayi, ix.ref);
      if (!row) continue;
      const opts = { diger: isDigerSiOnly(bayi, cfg), bayi, closed };
      const cleared = raw == null || raw === '';
      const indexVal = cleared ? null : Number(raw);
      if (!cleared && !Number.isFinite(indexVal)) continue;
      // Index silinirse açık aylar 0 olur
      if (indexVal !== (row.indexOverride == null || row.indexOverride === '' ? null : Number(row.indexOverride))) {
        row.indexBy = String(ix.by || '').trim().slice(0, 60);
        row.indexAt = new Date().toISOString();
      }
      row.indexOverride = indexVal;
      row.index = indexVal;
      recalculateRowFromIndex(row, pricesByRef, cfg, opts);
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
    // Elle girilen tarih SİP. ÖZET'teki OCD'nin önüne geçer (ürün gecikirse)
    const ov = { ...(inputs.lansmanTarihOverrides || {}) };
    for (const [ref, tarih] of byRef.entries()) {
      if (tarih) ov[ref] = tarih;
      else delete ov[ref];
    }
    inputs.lansmanTarihOverrides = ov;
    job.inputs = inputs;

    result.lansmanPlans = rebuildLansmanPlans(result, inputs);
  }

  // Lansman ilk fiyatı (manuel): fiyat belli olmadığı için kullanıcı girer;
  // sonraki aylar aynı fiyat, zam ayında zam oranıyla çarpılır.
  const lansmanPriceEdits = edits.lansmanPrices || [];
  const repriceRefs = new Set();
  if (lansmanPriceEdits.length) {
    const map = { ...(inputs.lansmanPrices || {}) };
    for (const e of lansmanPriceEdits) {
      const ref = String(e.ref || '').trim();
      if (!ref) continue;
      const psf = Number(String(e.psf == null ? '' : e.psf).replace(',', '.'));
      const whs = Number(String(e.whs == null ? '' : e.whs).replace(',', '.'));
      const entry = {
        psf: Number.isFinite(psf) && psf > 0 ? psf : 0,
        whs: Number.isFinite(whs) && whs > 0 ? whs : 0
      };
      if (!entry.psf && !entry.whs) delete map[ref];
      else map[ref] = entry;
      const product = (result.catalog || []).find(
        (p) => productKey(p) === ref || String(p.barkod1 || '').trim() === ref
      );
      if (product) {
        product.lansmanPsf = entry.psf;
        product.lansmanWhs = entry.whs;
        repriceRefs.add(productKey(product));
      }
    }
    inputs.lansmanPrices = map;
    job.inputs = inputs;
  }
  // Minimum dağıtılacak adet / mağaza (manuel, yurt dışı ekibinin isteği)
  const lansmanMinEdits = edits.lansmanMins || [];
  if (lansmanMinEdits.length) {
    const map = { ...(inputs.lansmanMins || {}) };
    for (const e of lansmanMinEdits) {
      const ref = String(e.ref || '').trim();
      if (!ref) continue;
      const v = Number(String(e.min == null ? '' : e.min).replace(',', '.'));
      const val = Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
      if (val) map[ref] = val;
      else delete map[ref];
      const product = (result.catalog || []).find(
        (p) => productKey(p) === ref || String(p.barkod1 || '').trim() === ref
      );
      if (product) product.lansmanMinAdet = val;
    }
    inputs.lansmanMins = map;
    job.inputs = inputs;
    result.lansmanPlans = rebuildLansmanPlans(result, inputs);
  }

  // Ürün × bayi seçimi: { ref, bayi, on } — kapatılan bayiye forecast ve lansman dağıtımı yapılmaz
  const lansmanBayiEdits = edits.lansmanBayiler || [];
  if (lansmanBayiEdits.length) {
    const map = JSON.parse(JSON.stringify(inputs.lansmanBayiKapali || {}));
    const acik = JSON.parse(JSON.stringify(inputs.lansmanBayiAcik || {}));
    const urun = new Map((result.catalog || []).map((p) => [productKey(p), p]));
    for (const e of lansmanBayiEdits) {
      const ref = String(e.ref || '').trim();
      const bayi = normalizeBayiName(e.bayi, Object.keys(result.bayiForecasts || {}));
      if (!ref || !bayi) continue;
      map[ref] = map[ref] || {};
      if (e.on) delete map[ref][bayi];
      else map[ref][bayi] = true;
      if (!Object.keys(map[ref]).length) delete map[ref];
      // Katalogdaki BAYİ DURUM bu bayiyi kapatıyorsa elle açılmış olduğu saklanır
      acik[ref] = acik[ref] || {};
      if (e.on && urun.has(ref) && !bayiAllowed(urun.get(ref), bayi)) acik[ref][bayi] = true;
      else delete acik[ref][bayi];
      if (!Object.keys(acik[ref]).length) delete acik[ref];
    }
    inputs.lansmanBayiKapali = map;
    inputs.lansmanBayiAcik = acik;
    job.inputs = inputs;
    applyBayiKapali(result, inputs, true);
    result.lansmanPlans = rebuildLansmanPlans(result, inputs);
  }

  // SİPARİŞ: elle girilen adet { ref, month, field: 'sip'|'tester'|'safety'|'tSafety', adet }
  // Sipariş boşaltılırsa formüle döner; diğerlerinin formülü yoktur, boş = 0
  const siparisEdits = edits.siparis || [];
  if (siparisEdits.length) {
    const maps = {
      sip: JSON.parse(JSON.stringify(inputs.siparisManual || {})),
      tester: JSON.parse(JSON.stringify(inputs.testerSiparis || {})),
      safety: JSON.parse(JSON.stringify(inputs.safetySiparis || {})),
      tSafety: JSON.parse(JSON.stringify(inputs.safetyTester || {}))
    };
    const refs = new Set((result.catalog || []).map((p) => productKey(p)));
    for (const e of siparisEdits) {
      const ref = String(e.ref || '').trim();
      const month = Number(e.month);
      const map = maps[e.field];
      if (!map || !refs.has(ref) || !(month >= 1 && month <= 12)) continue;
      const raw = e.adet == null ? '' : String(e.adet).trim();
      if (raw === '') {
        if (map[month]) delete map[month][ref];
        continue;
      }
      const v = Number(raw);
      if (!Number.isFinite(v) || v < 0) continue;
      map[month] = map[month] || {};
      map[month][ref] = Math.round(v);
    }
    inputs.siparisManual = maps.sip;
    inputs.testerSiparis = maps.tester;
    inputs.safetySiparis = maps.safety;
    inputs.safetyTester = maps.tSafety;
    job.inputs = inputs;
  }

  // Lansman sonrası aylık SI: bayi × ay manuel düzeltme (boş → otomatik tahmine döner)
  const lansmanSiEdits = edits.lansmanSi || [];
  const replenishEdit = edits.lansmanReplenishRatio;
  const ratioEdits = edits.lansmanRatios || [];
  if (ratioEdits.length) {
    // Ürüne (TOTAL) ya da bayiye özel aylık oran (%); boş → varsayılana / TOTAL'e döner
    // { ref, reset: true } → ürünün bütün özel oranları silinir
    const ro = JSON.parse(JSON.stringify(inputs.lansmanRatioOverrides || {}));
    const bro = JSON.parse(JSON.stringify(inputs.lansmanBayiRatioOverrides || {}));
    for (const e of ratioEdits) {
      const ref = String(e.ref || '').trim();
      if (!ref) continue;
      if (e.reset) { delete ro[ref]; delete bro[ref]; continue; }
      const month = Number(e.month);
      if (!(month >= 1 && month <= 12)) continue;
      const raw = e.pct == null ? '' : String(e.pct).trim().replace(',', '.');
      const v = Number(raw);
      const bayi = String(e.bayi || '').trim().toLocaleUpperCase('tr-TR');
      if (bayi && bayi !== 'TOTAL') {
        if (!bro[ref]) bro[ref] = {};
        if (!bro[ref][bayi]) bro[ref][bayi] = {};
        if (raw === '') delete bro[ref][bayi][month];
        else if (Number.isFinite(v) && v >= 0) bro[ref][bayi][month] = v / 100;
        if (!Object.keys(bro[ref][bayi]).length) delete bro[ref][bayi];
        if (!Object.keys(bro[ref]).length) delete bro[ref];
      } else {
        if (!ro[ref]) ro[ref] = {};
        if (raw === '') delete ro[ref][month];
        else if (Number.isFinite(v) && v >= 0) ro[ref][month] = v / 100;
        if (!Object.keys(ro[ref]).length) delete ro[ref];
      }
    }
    inputs.lansmanRatioOverrides = ro;
    inputs.lansmanBayiRatioOverrides = bro;
  }
  if (lansmanSiEdits.length || replenishEdit != null || ratioEdits.length) {
    const ov = JSON.parse(JSON.stringify(inputs.lansmanSiOverrides || {}));
    for (const e of lansmanSiEdits) {
      const ref = String(e.ref || '').trim();
      const bayi = String(e.bayi || '').trim().toLocaleUpperCase('tr-TR');
      const month = Number(e.month);
      if (!ref || !bayi || !(month >= 1 && month <= 12)) continue;
      const raw = e.adet == null ? '' : String(e.adet).trim();
      if (!ov[ref]) ov[ref] = {};
      if (!ov[ref][bayi]) ov[ref][bayi] = {};
      if (raw === '') {
        delete ov[ref][bayi][month];
        if (!Object.keys(ov[ref][bayi]).length) delete ov[ref][bayi];
        if (!Object.keys(ov[ref]).length) delete ov[ref];
      } else {
        const v = Number(raw.replace(',', '.'));
        ov[ref][bayi][month] = Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
      }
    }
    inputs.lansmanSiOverrides = ov;
    if (replenishEdit != null && replenishEdit !== '') {
      // Tek sayı (tüm aylar) ya da { ay: oran } — ay bazlı oran mevcut aylara yazılır
      const cur = replenishByMonth(cfg.lansmanReplenishRatio ?? 0.1);
      if (typeof replenishEdit === 'object') {
        for (const [mk, rv] of Object.entries(replenishEdit)) {
          const m = Number(mk);
          const r = Number(String(rv).replace(',', '.'));
          if (m >= 1 && m <= 12 && Number.isFinite(r) && r >= 0) cur[m] = r;
        }
      } else {
        const r = Number(String(replenishEdit).replace(',', '.'));
        if (Number.isFinite(r) && r >= 0) for (let m = 1; m <= 12; m++) cur[m] = r;
      }
      cfg.lansmanReplenishRatio = cur;
    }
    job.inputs = inputs;
    result.config = cfg;
    result.lansmanPlans = rebuildLansmanPlans(result, inputs);
  }

  // Lansman tarihi değişince manuel fiyatın başladığı ay da değişir
  for (const e of lansmanEdits) {
    const ref = String(e.ref || '').trim();
    if (ref) repriceRefs.add(ref);
  }
  if (repriceRefs.size) {
    result.pricesByRef = buildPriceCalendar(result.catalog, cfg);
    repriceRows(result, repriceRefs, cfg);
    result.lansmanPlans = rebuildLansmanPlans(result, inputs);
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
    // Fiyat değişti → açık ayların forecast cirolarını yeniden hesapla (adetler fiyata bağlı değil)
    repriceRows(result, null, cfg);
    // Lansman T/O ay fiyatıyla hesaplanır → zam değişince yeniden kur
    result.lansmanPlans = rebuildLansmanPlans(result, inputs);
  }

  refreshYtd(result);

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

  const closedBefore = closedThrough(result);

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
  // Yüklenen ay kapanır (eski bir ayı yeniden yüklemek sonrakileri açmaz)
  if (targetYear === Number(forecastYear)) result.config.closedMonth = Math.max(closedBefore, month);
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

/**
 * Diskten yüklenen (eski hesapla kaydedilmiş) canlı çalışmada fiyat takvimini
 * güncel kurallarla yeniden kurar; yalnızca lansman ürünlerinin cirolarını günceller.
 */
function refreshLansmanPricing(job) {
  const result = job && job.result;
  if (!result || job.readOnly || !Array.isArray(result.catalog) || !result.bayiForecasts) return false;
  const cfg = result.config || {};
  const refs = new Set();
  // Lansman dağıtımı güncel kurallarla (SİP. ÖZET kaynağı, yıl kontrolü, manuel WHS) yeniden kurulur
  const inputs = job.inputs || {};
  if (!inputs.sipOzet && result.raw && result.raw.sipOzet) inputs.sipOzet = result.raw.sipOzet;
  if (!inputs.so2026 && result.raw) inputs.so2026 = result.raw.so2026;
  if (!inputs.si2026 && result.raw) inputs.si2026 = result.raw.si2026;
  // Kayıtlı çalışmada yeni ürün eklenmez (bayi satırları yok); sadece tarih / adet / durum
  const src = applySipOzetLansman(result.catalog, inputs, { addMissing: false });
  inputs.lansman = src.lansmanRows;
  job.inputs = inputs;
  result.lansmanSource = src.stats;
  applyBayiKapali(result, inputs, true);
  result.pricesByRef = buildPriceCalendar(result.catalog, cfg);
  for (const [key, row] of Object.entries(result.pricesByRef)) {
    if (row.lansman || row.manualLansman) refs.add(key);
  }
  result.lansmanPlans = rebuildLansmanPlans(result, inputs);
  if (refs.size) repriceRows(result, refs, cfg);
  refreshAbcBasis(result, inputs);
  rebuildDerived(result, inputs);
  return true;
}

/** Eski (ADET bazlı) ABC'li çalışmalar: Pareto'yu CİRO bazlı yeniden hesaplar (sadece etiket). */
function refreshAbcBasis(result, inputs) {
  if (result.abc && result.abc.basis === 'so-ciro') return;
  const cfg = { ...(result.config || {}) };
  if (!cfg.bayiler) cfg.bayiler = Object.keys(result.bayiForecasts || {});
  cfg.abcKaydetme = true; // eski çalışmayı açmak markanın güncel Pareto kaydını ezmesin
  applyAbcInfo(result, resolveAbc(result.catalog, { so2026: inputs.so2026 || [], si2026: inputs.si2026 || [] }, cfg));
}

/** Son 12 ayın SO satırları: kapanan aylar forecast yılı gerçekleşeninden, kalanı baz yıldan. */
function lastYearSales(result, inputs) {
  const cfg = result.config || {};
  const closed = closedThrough(result);
  // Baz yıl satırlarında ciro yoksa iki yıl da aynı fiyattan (adet × 2026 PSF) değerlenir
  const ciroVar = (inputs.so2026 || []).some((r) => Number(r.ciro) > 0);
  const fresh = [];
  const freshMonths = new Set();
  for (const [bayi, rows] of Object.entries(result.bayiForecasts || {})) {
    for (const row of rows) {
      for (let m = 1; m <= closed; m++) {
        const mon = row.months[m] || {};
        if (!(mon.soActualFy > 0)) continue;
        freshMonths.add(m);
        fresh.push({
          bayi, referans: row.product.referans1, barkod: row.product.barkod1,
          adet: mon.soActualFy, ciro: ciroVar ? mon.soActualFyCiro || 0 : 0, aySira: m, yil: cfg.forecastYear
        });
      }
    }
  }
  const base = (inputs.so2026 || []).filter((r) => !freshMonths.has(Number(r.aySira)));
  return { rows: base.concat(fresh), lastMonth: freshMonths.size ? Math.max(...freshMonths) : 0 };
}

/**
 * Anlık Pareto (buton): ABC'yi o an son 12 ayın SO cirosundan yeniden hesaplar.
 * 6 aylık otomatik yenileme aynen sürer.
 * @returns {{ changed: number, total: number, lastMonth: number }}
 */
function refreshParetoNow(job) {
  const result = job.result;
  const inputs = job.inputs || {};
  const base = result.config || {};
  const cfg = { ...base, forceAbcRefresh: true, bayiler: base.bayiler || Object.keys(result.bayiForecasts || {}) };
  const { rows, lastMonth } = lastYearSales(result, inputs);
  if (!rows.length) throw new Error('Pareto için satış (SO) verisi yok');
  if (lastMonth) { cfg.baseYear = base.forecastYear; cfg.asOfMonth = lastMonth; } else cfg.asOfMonth = 12;
  const before = new Map((result.catalog || []).map((p) => [productKey(p), p.abc]));
  applyAbcInfo(result, resolveAbc(result.catalog, { so2026: rows }, cfg));
  result.abc.savedAt = new Date().toISOString();
  rebuildDerived(result, inputs);
  const changed = (result.catalog || []).filter((p) => before.get(productKey(p)) !== p.abc).length;
  return { changed, total: before.size, lastMonth };
}

/** Hesaplanan ABC sınıflarını bayi satırlarına yazar */
function applyAbcInfo(result, info) {
  const overall = info.overall || {};
  for (const bayi of Object.keys(result.bayiForecasts || {})) {
    const map = (info.byBayi && info.byBayi[bayi]) || {};
    for (const row of result.bayiForecasts[bayi] || []) {
      const p = row.product || {};
      const key = p.referans1 || p.barkod1;
      if (key && overall[key]) p.abc = overall[key];
      row.abc = (key && map[key]) || p.abc || 'C';
    }
  }
  result.abc = info.meta;
}

/** Kod karşılaştırması: boşluk, tire, nokta, büyük/küçük harf ve baştaki sıfır farkı sayılmaz */
function kodAnahtari(v) {
  return String(v == null ? '' : v).replace(/\.0+$/, '').toLocaleUpperCase('en-US').replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
}

/**
 * Yüklenen dosya satırını ürüne eşler: önce barkod, olmazsa referans, olmazsa dosyadaki diğer kodlar (uniq kod).
 * Barkod ile referans ayrı ürünleri gösteriyorsa eşlenmez.
 * @returns {(r: {barkod?:string, referans?:string, kodlar?:string[]}) => {key:string|null, tester:boolean, neden?:string}}
 */
function urunBulucu(catalog) {
  const map = new Map();
  const ekle = (kodlar, key, tester) => {
    for (const k of kodlar) {
      const kk = kodAnahtari(k);
      if (kk && !map.has(kk)) map.set(kk, { key, tester });
    }
  };
  const urunler = (catalog || []).filter((p) => productKey(p));
  for (const p of urunler) ekle([p.referans1, p.barkod1, p.referans2, p.barkod2], productKey(p), false);
  for (const p of urunler) {
    const t = getSiparisTemplateMeta(productKey(p)) || {};
    ekle([t.testerRef1, t.testerBarkod1, t.testerRef2, t.testerBarkod2, t.testerRef3, t.testerBarkod3], productKey(p), true);
  }
  return (r) => {
    const barkod = map.get(kodAnahtari(r.barkod));
    const ref = map.get(kodAnahtari(r.referans));
    if (barkod && ref && (barkod.key !== ref.key || barkod.tester !== ref.tester)) {
      return { key: null, tester: false, neden: 'Barkod ve referans farklı ürünleri gösteriyor' };
    }
    let x = barkod || ref;
    if (!x) {
      const diger = (r.kodlar || []).map((k) => map.get(kodAnahtari(k))).filter(Boolean);
      if (diger.length && diger.every((d) => d.key === diger[0].key && d.tester === diger[0].tester)) x = diger[0];
    }
    return x ? { ...x } : { key: null, tester: false, neden: 'Eşleşme bulunamadı' };
  };
}

/**
 * Stok dosyası: depo / yoldaki / tester stoğunu yeniler, dosyada varsa PSF ve WHS'yi Ocak başlangıç fiyatı yapar.
 * Stok listesinde yalnızca stoğu olan ürünler bulunur; dosyada olmayan ürünün depo stoğu 0 olur.
 * Dosyada yoldaki / tester bilgisi hiç yoksa eski değerler korunur. Kapanmış ayların forecast'i değişmez.
 */
function applyStokUpload(job, { rows }) {
  const result = job.result;
  const inputs = job.inputs || (job.inputs = {});
  const cfg = result.config || {};
  const bul = urunBulucu(result.catalog);
  const eski = new Map();
  const eskiBul = (p) => (inputs.stok || []).find((x) => x.referans === p.referans1 || (p.barkod1 && x.barkod === p.barkod1)) || {};
  for (const p of result.catalog || []) eski.set(productKey(p), eskiBul(p));
  const yeni = new Map();
  const fiyat = new Map();
  const unmatched = [];
  let digerSektor = 0;
  let testerVar = false;
  const yoldakiVar = rows.some((r) => r.yoldaki != null);
  for (const r of rows) {
    const x = bul(r);
    const testerSatir = x.tester || /TESTER/i.test(r.sektor || '');
    if (!x.key) {
      // Stand, promosyon, kabin malzemesi sistemde ürün olarak izlenmez
      if (r.sektor && !/SELEKT|TESTER/i.test(r.sektor)) digerSektor++;
      else unmatched.push({ barkod: r.barkod, referans: r.referans, urun: r.urunAdi || '', adet: r.depoStok || 0, neden: x.neden });
      continue;
    }
    const s = yeni.get(x.key) || { depoStok: 0, yoldaki: 0, testerStok: 0, urun: false };
    if (testerSatir) {
      s.testerStok += (r.depoStok || 0) + (r.testerStok || 0);
      testerVar = true;
    } else {
      s.urun = true;
      s.depoStok += r.depoStok || 0;
      s.yoldaki += r.yoldaki || 0;
      if (r.testerStok != null) { s.testerStok += r.testerStok; testerVar = true; }
      if (r.psf > 0 || r.whs > 0) fiyat.set(x.key, { psf: r.psf, whs: r.whs });
    }
    yeni.set(x.key, s);
  }
  const matched = [...yeni.values()].filter((s) => s.urun).length;
  const stats = {
    matched, testerMatched: [...yeni.values()].filter((s) => s.testerStok > 0).length,
    absent: 0, unmatched, digerSektor, fiyatYazilan: 0, yoldakiVar
  };
  // Hiç ürün eşleşmediyse dosya yanlıştır: mevcut stok sıfırlanmaz
  if (!matched) return stats;

  inputs.stok = (result.catalog || []).map((p) => {
    const key = productKey(p);
    const s = yeni.get(key);
    const e = eski.get(key) || {};
    if (!(s && s.urun)) stats.absent++;
    const out = {
      referans: p.referans1 || '', barkod: p.barkod1 || '',
      depoStok: s ? s.depoStok : 0,
      yoldaki: yoldakiVar ? (s ? s.yoldaki : 0) : Number(e.yoldaki) || 0,
      testerStok: testerVar ? (s ? s.testerStok : 0) : Number(e.testerStok) || 0
    };
    p.depoStok = out.depoStok;
    p.yoldaki = out.yoldaki;
    p.testerStok = out.testerStok;
    p.stokToplam = out.depoStok + out.yoldaki + out.testerStok;
    p.hasStockRow = !!s;
    return out;
  });

  if (fiyat.size) {
    for (const p of result.catalog || []) {
      const f = fiyat.get(productKey(p));
      if (!f) continue;
      p.priceSource = p.priceSource || {};
      for (const [alan, kolon] of [['psf', 'psf2026'], ['whs', 'whs2026']]) {
        if (!(f[alan] > 0)) continue;
        p[kolon] = f[alan];
        p.priceSource[alan] = 'stok-dosyasi';
        // Liste fiyatı geldi: satıştan türetilmiş bayi fiyatı artık kullanılmaz
        for (const bp of Object.values(p.bayiPrices || {})) delete bp[alan];
      }
      stats.fiyatYazilan++;
    }
    result.pricesByRef = buildPriceCalendar(result.catalog, cfg);
    repriceRows(result, null, cfg);
    result.lansmanPlans = rebuildLansmanPlans(result, inputs);
    refreshYtd(result);
  }
  const once = inputs.stokUpload || {};
  inputs.stokUpload = {
    at: new Date().toISOString(), urun: matched, tester: stats.testerMatched, absent: stats.absent, unmatched,
    fiyatAt: stats.fiyatYazilan ? new Date().toISOString() : once.fiyatAt || null
  };
  result.stokUpload = inputs.stokUpload;
  rebuildDerived(result, inputs);
  return stats;
}

/**
 * YD Karşılama dosyası: yurt dışının o ayın siparişine karşılık gönderebileceği adet.
 * Satırlar ürüne eşlenir; o ayın eski YD verisi tamamen yenisiyle değişir.
 * Dosyada birim fiyat varsa EXWORK olarak saklanır (EURO = adet × EXWORK).
 * @returns {{month:number, matched:number, testerMatched:number, unmatched:Array<{ay,barkod,referans,adet}>, months:number[], prices:number}}
 */
function applyYdKarsilama(job, { rows, month }) {
  const result = job.result;
  const inputs = job.inputs || (job.inputs = {});
  const bul = urunBulucu(result.catalog);
  const perMonth = {};
  const perMonthTester = {};
  const missing = new Map(); // eşleşmeyen satır → toplam adet
  let prices = 0;
  inputs.exworkByRef = inputs.exworkByRef || {};
  for (const r of rows) {
    const m = r.ay || month;
    const x = bul(r);
    if (!x.key) {
      if (!r.referans) r.referans = (r.kodlar || []).find((k) => k !== r.barkod) || '';
      const id = `${m}|${r.barkod}|${r.referans}`;
      const cur = missing.get(id) || { ay: m, barkod: r.barkod, referans: r.referans, urun: r.urun || '', adet: 0, neden: x.neden };
      cur.adet += Number(r.adet) || 0;
      missing.set(id, cur);
      continue;
    }
    if (!(m >= 1 && m <= 12)) continue;
    const hedef = x.tester ? perMonthTester : perMonth;
    hedef[m] = hedef[m] || {};
    hedef[m][x.key] = (hedef[m][x.key] || 0) + (Number(r.adet) || 0);
    if (!x.tester && Number(r.fiyat) > 0) { inputs.exworkByRef[x.key] = Number(r.fiyat); prices++; }
  }
  inputs.ydKarsilama = inputs.ydKarsilama || {};
  let matched = 0;
  for (const [m, map] of Object.entries(perMonth)) {
    inputs.ydKarsilama[m] = map;
    matched += Object.keys(map).length;
  }
  inputs.ydTester = inputs.ydTester || {};
  let testerMatched = 0;
  for (const [m, map] of Object.entries(perMonthTester)) {
    inputs.ydTester[m] = map;
    testerMatched += Object.keys(map).length;
  }
  const unmatched = [...missing.values()];
  const months = [...new Set([...Object.keys(perMonth), ...Object.keys(perMonthTester)])].map(Number);
  inputs.ydUploads = inputs.ydUploads || {};
  for (const m of months) {
    inputs.ydUploads[m] = {
      at: new Date().toISOString(),
      urun: Object.keys(perMonth[m] || {}).length,
      tester: Object.keys(perMonthTester[m] || {}).length,
      // Uyarı listesi: aynı ay yeniden yüklenene kadar ekranda kalır
      unmatched: unmatched.filter((u) => u.ay === m || !months.includes(u.ay))
    };
  }
  result.ydUploads = inputs.ydUploads;
  rebuildDerived(result, inputs);
  return { month, matched, testerMatched, unmatched, months, prices };
}

module.exports = { applyEdits, applyStokUpload, refreshParetoNow, applySellOutUpload, refreshLansmanPricing, applyYdKarsilama };
