'use strict';

const { fillActualCiroFromAdet } = require('./bayiForecast');

const { buildLansmanPlan, replenishByMonth } = require('./lansman');
const { applySipOzetLansman } = require('./lansmanSource');
const { resolveAbc, computePeriodAbc } = require('./abcPareto');
const { buildSiparis, buildSiparisSalesHistory } = require('./siparis');
const { buildPriceCalendar } = require('./pricing');
const { buildTotal, buildOzet } = require('./ozetTotal');
const { keyMatch } = require('./indexCalc');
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

function priceFor(pricesByRef, key, month, product) {
  const row = pricesByRef && pricesByRef[key];
  const psf = (row && row.psf && row.psf[month]) || (product && product.psf2026) || 0;
  const whs = (row && row.whs && row.whs[month]) || (product && product.whs2026) || 0;
  return { psf, whs };
}

/**
 * Fiyat değişen ürünlerin forecast cirolarını mevcut adetlerden yeniden hesaplar
 * (adetlere / manuel forecast girişlerine dokunmaz).
 */
function repriceRows(result, refs, cfg = {}) {
  const soToDiscount =
    cfg.soToDiscount != null ? cfg.soToDiscount : TEMPLATE_CONSTANTS.soToDiscount;
  const siToDiscount =
    cfg.siToDiscount != null ? cfg.siToDiscount : TEMPLATE_CONSTANTS.siToDiscount;
  for (const bayi of Object.keys(result.bayiForecasts || {})) {
    for (const row of result.bayiForecasts[bayi]) {
      const key = productKey(row.product);
      if (!refs.has(key) && !refs.has(String(row.product.barkod1 || '').trim())) continue;
      for (let m = 1; m <= 12; m++) {
        const mon = row.months[m];
        if (!mon) continue;
        const { psf, whs } = priceFor(result.pricesByRef, key, m, row.product);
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
      bayiRatioOverrides: (inputs && inputs.lansmanBayiRatioOverrides) || {}
    }
  );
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
    { ydKarsilama: (inputs && inputs.ydKarsilama) || {}, exworkByRef: (inputs && inputs.exworkByRef) || {} }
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
  // SİPARİŞ: ABC (Ocak–Haziran) / (Temmuz–Aralık) — base yıl satış cirosundan
  if (inputs && (inputs.so2026 || inputs.si2026)) {
    const cfgAbc = { ...cfg, bayiler: cfg.bayiler || Object.keys(result.bayiForecasts || {}) };
    const sales = { so2026: inputs.so2026 || [], si2026: inputs.si2026 || [] };
    result.abcPeriods = {
      h1: computePeriodAbc(result.catalog, sales, cfgAbc, 1, 6),
      h2: computePeriodAbc(result.catalog, sales, cfgAbc, 7, 12)
    };
  }
  result.total = buildTotal(result.bayiForecasts, result.lansmanPlans, result.pricesByRef);
  result.ozet = buildOzet(result.bayiForecasts, result.lansmanPlans, result.pricesByRef);
}

/**
 * Forecast Index değişince satırın SO/SI unit + T/O forecast’lerini yeniden hesaplar.
 */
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
      const opts = { diger: isDigerSiOnly(bayi, cfg) };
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
    // Fiyat değişti → her satırın cirolarını (ve index varsa adetlerini) yeniden hesapla
    for (const bayi of Object.keys(result.bayiForecasts || {})) {
      const opts = { diger: isDigerSiOnly(bayi, cfg) };
      for (const row of result.bayiForecasts[bayi]) {
        const idx = row.indexOverride != null ? Number(row.indexOverride) : 0;
        recalculateRowFromIndex(row, idx, newPrices, cfg, opts);
      }
    }
    // Lansman T/O ay fiyatıyla hesaplanır → zam değişince yeniden kur
    result.lansmanPlans = rebuildLansmanPlans(result, inputs);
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
  const info = resolveAbc(result.catalog, { so2026: inputs.so2026 || [], si2026: inputs.si2026 || [] }, cfg);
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

/**
 * YD Karşılama dosyası: yurt dışının o ayın siparişine karşılık gönderebileceği adet.
 * Satırlar ürüne eşlenir; o ayın eski YD verisi tamamen yenisiyle değişir.
 * Dosyada birim fiyat varsa EXWORK olarak saklanır (EURO = adet × EXWORK).
 * @returns {{month:number, matched:number, unmatched:string[], months:number[], prices:number}}
 */
function applyYdKarsilama(job, { rows, month }) {
  const result = job.result;
  const inputs = job.inputs || (job.inputs = {});
  const byKey = new Map();
  for (const p of result.catalog || []) {
    const key = p.referans1 || p.barkod1;
    if (!key) continue;
    for (const k of [p.referans1, p.barkod1, p.referans2, p.barkod2]) {
      const kk = String(k || '').trim();
      if (kk && !byKey.has(kk)) byKey.set(kk, key);
    }
  }
  const perMonth = {};
  const unmatched = [];
  let prices = 0;
  inputs.exworkByRef = inputs.exworkByRef || {};
  for (const r of rows) {
    const key = byKey.get(r.referans) || byKey.get(r.barkod);
    if (!key) { unmatched.push(r.referans || r.barkod); continue; }
    const m = r.ay || month;
    if (!(m >= 1 && m <= 12)) continue;
    perMonth[m] = perMonth[m] || {};
    perMonth[m][key] = (perMonth[m][key] || 0) + (Number(r.adet) || 0);
    if (Number(r.fiyat) > 0) { inputs.exworkByRef[key] = Number(r.fiyat); prices++; }
  }
  inputs.ydKarsilama = inputs.ydKarsilama || {};
  let matched = 0;
  for (const [m, map] of Object.entries(perMonth)) {
    inputs.ydKarsilama[m] = map;
    matched += Object.keys(map).length;
  }
  inputs.ydUploads = inputs.ydUploads || {};
  for (const m of Object.keys(perMonth)) {
    inputs.ydUploads[m] = { at: new Date().toISOString(), urun: Object.keys(perMonth[m]).length };
  }
  result.ydUploads = inputs.ydUploads;
  rebuildDerived(result, inputs);
  return { month, matched, unmatched, months: Object.keys(perMonth).map(Number), prices };
}

module.exports = { applyEdits, applySellOutUpload, refreshLansmanPricing, applyYdKarsilama };
