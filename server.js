'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { parseAllInputs } = require('./src/parsers/inputs');
const { runForecastEngine } = require('./src/engine');
const { buildActuals } = require('./src/engine/ozetTotal');
const { closedThrough } = require('./src/engine/monthLock');
const { applyEdits, refreshParetoNow, applySellOutUpload, refreshLansmanPricing, applyYdKarsilama, applyStokUpload } = require('./src/engine/applyEdits');
const { mapYdKarsilama, mapStok, mapMagazalar } = require('./src/parsers/inputs');
const { writeForecastWorkbook } = require('./src/excel/writeWorkbook');
const { shapeForecast, shapeSheet, shapeFormul, ozetOf } = require('./src/api/shape');
const { loadTable, mapSales } = require('./src/parsers/inputs');
const { createJobStore } = require('./src/store/jobStore');
const { createWorkspaceStore, BRANDS } = require('./src/store/workspaceStore');
const { workbookSheetToHtml, resolveDownloadPath } = require('./src/excel/sheetToHtml');
const { primeSiparisTemplateMeta } = require('./src/excel/siparisTemplateMeta');
const { isDigerSiOnly } = require('./src/engine/formulas');

const app = express();
const PORT = 3090;

const jobs = createJobStore({
  ttlMs: 400 * 24 * 60 * 60 * 1000, // ~13 ay
  onLoad: refreshLansmanPricing // eski kayıtta lansman fiyatlarını güncel kurala getir
});
const workspaces = createWorkspaceStore();
const bootJobs = jobs.loadAll();

function pruneJobs() {
  jobs.prune();
}

/** Varsayılan Bayi-Mağaza-Marka dosyası (çalışmada mağaza listesi yoksa kullanılır) */
const MAGAZA_DOSYASI = path.join(__dirname, 'samples', 'bayi-magaza-marka.xlsx');
let varsayilanMagaza = null;
async function magazalarOf(job) {
  const own = job.inputs && job.inputs.magazalar;
  if (own && own.length) return own;
  if (!varsayilanMagaza) varsayilanMagaza = fs.existsSync(MAGAZA_DOSYASI) ? await loadTable(MAGAZA_DOSYASI) : [];
  return mapMagazalar(varsayilanMagaza, { brand: (job.result.config && job.result.config.brand) || '' });
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function savePermanentJob(jobId, job, meta) {
  return jobs.set(jobId, {
    result: job.result,
    inputs: job.inputs || {},
    createdAt: job.createdAt || Date.now(),
    lastDownloadUrl: job.lastDownloadUrl || null,
    permanent: true,
    readOnly: !!job.readOnly,
    meta: meta || job.meta || null
  });
}

function sealMonthSnapshot(ws, month, liveJob) {
  const snapshotId = crypto.randomUUID();
  const snap = {
    result: cloneJson(liveJob.result),
    inputs: liveJob.inputs || {},
    createdAt: Date.now(),
    lastDownloadUrl: liveJob.lastDownloadUrl || null,
    permanent: true,
    readOnly: true,
    meta: {
      kind: 'month-snapshot',
      brand: ws.brand,
      forecastYear: ws.forecastYear,
      month: Number(month),
      sourceJobId: ws.liveJobId
    }
  };
  jobs.set(snapshotId, snap);
  workspaces.upsertMonth(ws.brand, ws.forecastYear, month, {
    status: 'done',
    sealedAt: Date.now(),
    snapshotJobId: snapshotId,
    hasSellout: true
  });
  const fresh = workspaces.get(ws.brand, ws.forecastYear);
  fresh.openMonth = Number(month);
  workspaces.set(fresh);
  return snapshotId;
}

/** Yıllık forecast'in salt okunur yedeği (bütçe) */
function saveBudget(ws, result, inputs, sourceJobId, sourceMonth) {
  const budgetJobId = crypto.randomUUID();
  savePermanentJob(budgetJobId, {
    result,
    inputs,
    lastDownloadUrl: `/api/jobs/${budgetJobId}/excel`,
    readOnly: true
  }, { kind: 'budget', brand: ws.brand, forecastYear: ws.forecastYear, sourceJobId });
  return workspaces.set({ ...ws, budget: { jobId: budgetJobId, lockedAt: Date.now(), sourceMonth } });
}

/** Forecast girilmiş mi (index yoksa bütün aylar 0'dır, yedeklenecek bir şey yoktur) */
function hasForecast(result) {
  const t = result.ozet && result.ozet.unit && result.ozet.unit.TOTAL;
  if (!t) return false;
  for (let m = 1; m <= 12; m++) if (t.sellOut[m] || t.sellIn[m]) return true;
  return false;
}

/** Baz yıl verisinin son dolu ayı (Index etiketi: "Oca–Eki 2026 vs 2025"). */
function lastActualMonth(result) {
  let last = 0;
  for (const rows of Object.values(result.bayiForecasts || {})) {
    for (const r of rows) {
      const ms = r.months || {};
      for (let m = 12; m > last; m--) {
        const x = ms[m];
        if (x && ((x.soActual || 0) > 0 || (x.siActual || 0) > 0)) { last = m; break; }
      }
    }
    if (last === 12) break;
  }
  return last || null;
}

/** Gerçekleşeni yüklenmiş aylar: { so: {BAYİ: [aylar]}, si: {…} } — yüklenmemiş bayi sapma sayılmaz */
function loadedActuals(result) {
  const out = { so: {}, si: {} };
  for (const [bayi, rows] of Object.entries(result.bayiForecasts || {})) {
    for (const [k, f] of [['so', 'soActualFy'], ['si', 'siActualFy']]) {
      out[k][bayi] = [];
      for (let m = 1; m <= 12; m++) if (rows.some((x) => x.months[m] && x.months[m][f])) out[k][bayi].push(m);
    }
  }
  return out;
}

function summaryFromResult(result, brand, bayiler, workMonths) {
  const cfg = result.config || {};
  const sc = result.stockCheck || {};
  return {
    brand,
    donem: `${cfg.baseYear}/${cfg.forecastYear}`,
    selectedBayiler: bayiler,
    workMonths,
    asOfMonth: cfg.asOfMonth,
    closedMonth: closedThrough(result), // bu aya kadar forecast kilitli
    loadedActuals: loadedActuals(result),
    ytdEndMonth: cfg.ytdEndMonth,
    ytdDataEndMonth: Math.min(cfg.ytdEndMonth || 12, lastActualMonth(result) || 12),
    zam1Month: Number((cfg.zam1 && cfg.zam1.month) || 2),
    zam2Month: Number((cfg.zam2 && cfg.zam2.month) || 7),
    zam1Factor: Number((cfg.zam1 && cfg.zam1.factor) || 1.03),
    zam2Factor: Number((cfg.zam2 && cfg.zam2.factor) || 1.03),
    bayiler: Object.keys(result.bayiForecasts),
    // DİĞER SI-only mi? (varsayılan hayır: DİĞER her markada SO alır; istisna cfg.digerSiOnlyBrands)
    digerSiOnly: isDigerSiOnly('DİĞER', cfg),
    catalog: result.catalog.length,
    lansmanSku: result.lansmanPlans.length,
    totalOcakSellInUnit: result.ozet.unit.TOTAL.sellIn[1],
    totalOcakSellOutUnit: result.ozet.unit.TOTAL.sellOut[1],
    stockCheck: {
      missingStock: sc.missingStock || 0,
      orphanStock: sc.orphanStock || 0,
      greyZero: sc.greyZero || 0,
      aktifNoStock: sc.aktifNoStock || 0,
      greyKept: sc.greyKept || 0,
      greyDropped: sc.greyDropped || 0,
      samples: sc.samples || {}
    },
    abc: result.abc || null
  };
}

const uploadDir = path.join(__dirname, 'uploads');
const outputDir = path.join(__dirname, 'output');
fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(outputDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^\w.\-ğüşıöçĞÜŞİÖÇ ]+/gi, '_');
    cb(null, `${Date.now()}-${safe}`);
  }
});
const upload = multer({ storage });

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

const FIELD_MAP = [
  { field: 'catalog', key: 'catalog' },
  { field: 'indexData', key: 'indexData' },
  { field: 'indexDataSi', key: 'indexDataSi' },
  { field: 'so2026', key: 'so2026' },
  { field: 'si2026', key: 'si2026' },
  { field: 'noktalar', key: 'noktalar' },
  { field: 'lansman', key: 'lansman' },
  { field: 'stok', key: 'stok' },
  { field: 'sipOzet', key: 'sipOzet' }
];

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, name: 'Arcon Forecast Engine' });
});

app.get('/api/brands', (_req, res) => {
  res.json({ ok: true, brands: BRANDS });
});

app.get('/api/workspaces', (req, res) => {
  try {
    const year = req.query.year != null && req.query.year !== ''
      ? Number(req.query.year)
      : null;
    const years = workspaces.listYears();
    const list = workspaces.list(year);
    const brands = BRANDS.map((brand) => {
      const ws = year
        ? workspaces.get(brand, year)
        : list.find((w) => w.brand === brand) || null;
      return {
        brand,
        hasWorkspace: !!ws,
        workspace: ws ? workspaces.publicMeta(ws) : null
      };
    });
    res.json({
      ok: true,
      year: year || null,
      years: years.length ? years : (year ? [year] : [new Date().getFullYear() + 1]),
      brands,
      workspaces: list
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

app.get('/api/workspaces/:brand/:year', (req, res) => {
  try {
    const brand = decodeURIComponent(req.params.brand || '').toUpperCase();
    const year = Number(req.params.year);
    const ws = workspaces.get(brand, year);
    if (!ws) {
      return res.status(404).json({
        ok: false,
        error: `${brand} ${year} forecast çalışması henüz yok. Yeni dönem hesaplayın.`,
        brand,
        forecastYear: year
      });
    }
    res.json({ ok: true, workspace: workspaces.publicMeta(ws) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

/**
 * Yıllık forecast'i salt okunur BÜTÇE olarak saklar (bir kez).
 * Kapanmış ay varsa ilk kapanan ayın kopyası (aylık güncellemelerden önceki hâl), yoksa canlı çalışma alınır.
 */
app.post('/api/workspaces/:brand/:year/budget', (req, res) => {
  try {
    const brand = String(req.params.brand || '').toUpperCase();
    const ws = workspaces.get(brand, Number(req.params.year));
    if (!ws) return res.status(404).json({ ok: false, error: 'Forecast çalışması bulunamadı' });
    if (ws.budget) return res.status(409).json({ ok: false, error: 'Yıllık forecast zaten saklanmış; değiştirilemez.' });
    const first = Object.values(ws.months || {})
      .filter((m) => m && m.snapshotJobId)
      .sort((a, b) => Number(a.month) - Number(b.month))[0];
    const sourceJobId = first ? first.snapshotJobId : ws.liveJobId;
    const source = jobs.get(sourceJobId);
    if (!source) return res.status(404).json({ ok: false, error: 'Saklanacak forecast bulunamadı' });
    if (!hasForecast(source.result)) return res.status(400).json({ ok: false, error: 'Henüz forecast yok. Önce Forecast Index değerlerini girin.' });
    const saved = saveBudget(ws, cloneJson(source.result), source.inputs, sourceJobId, first ? Number(first.month) : null);
    res.json({ ok: true, workspace: workspaces.publicMeta(saved) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

/** Ay görünümü: geçmiş ay → snapshot, açık ay → live */
app.get('/api/workspaces/:brand/:year/month/:month', (req, res) => {
  try {
    const brand = decodeURIComponent(req.params.brand || '').toUpperCase();
    const year = Number(req.params.year);
    const month = Number(req.params.month);
    if (!(month >= 1 && month <= 12)) {
      return res.status(400).json({ ok: false, error: 'Ay 1–12 olmalı' });
    }
    const ws = workspaces.get(brand, year);
    if (!ws) {
      return res.status(404).json({ ok: false, error: 'Workspace yok', brand, forecastYear: year });
    }
    const entry = (ws.months && ws.months[String(month)]) || null;
    if (entry && entry.snapshotJobId && jobs.get(entry.snapshotJobId)) {
      return res.json({
        ok: true,
        mode: 'snapshot',
        readOnly: true,
        month,
        jobId: entry.snapshotJobId,
        workspace: workspaces.publicMeta(ws)
      });
    }
    if (!ws.liveJobId || !jobs.get(ws.liveJobId)) {
      return res.status(404).json({ ok: false, error: 'Canlı job bulunamadı' });
    }
    return res.json({
      ok: true,
      mode: 'live',
      readOnly: false,
      month,
      jobId: ws.liveJobId,
      workspace: workspaces.publicMeta(ws)
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

app.post(
  '/api/generate',
  upload.fields(FIELD_MAP.map((f) => ({ name: f.field, maxCount: 1 }))),
  async (req, res) => {
    try {
      const files = {};
      for (const { field, key } of FIELD_MAP) {
        if (req.files && req.files[field] && req.files[field][0]) {
          files[key] = req.files[field][0].path;
        }
      }

      // samples fallback
      const samples = path.join(__dirname, 'samples');
      const defaults = {
        catalog: 'catalog.csv',
        indexData: 'index-data.csv',
        indexDataSi: 'index-data-si.csv',
        so2026: 'so-2026.csv',
        si2026: 'si-2026.csv',
        noktalar: fs.existsSync(path.join(samples, 'bayi-magaza-marka.xlsx'))
          ? 'bayi-magaza-marka.xlsx'
          : 'noktalar.csv',
        lansman: 'lansman.csv',
        stok: 'stok.csv',
        sipOzet: 'sip-ozet.csv'
      };
      for (const [k, fname] of Object.entries(defaults)) {
        if (!files[k]) {
          const p = path.join(samples, fname);
          if (fs.existsSync(p)) files[k] = p;
        }
      }

      const brand = (req.body.brand || 'SISLEY').toUpperCase();
      const bayiRaw = req.body.bayi;
      const selectedBayiler = (Array.isArray(bayiRaw) ? bayiRaw : (bayiRaw != null && bayiRaw !== '' ? [bayiRaw] : []))
        .map((b) => String(b).toUpperCase())
        .filter(Boolean);
      const zam1Month = Number(req.body.zam1Month || 2);
      const zam2Month = Number(req.body.zam2Month || 7);
      const zam1Factor = Number(req.body.zam1Factor || 1.03);
      const zam2Factor = Number(req.body.zam2Factor || 1.03);
      const lansmanRatio = 0.8; // sabit %80 bayi / %20 depo
      const donemParts = String(req.body.donem || '2026/2027').split('/');
      const baseYear = Number(donemParts[0]) || 2026;
      const forecastYear = Number(donemParts[1]) || (baseYear + 1);
      const priorYear = baseYear - 1;

      // Bu ekran yıllık üretim: Index YTD tam yıl (Oca–Ara baz yıl), sipariş Ocak’tan
      const workMonths = [];
      const asOfMonth = 12;
      const siparisStartMonth = 1;

      const inputs = await parseAllInputs({ ...files, brand });

      // Ekranda seçilen bayiler; Bayi-Mağaza-Marka dosyası varsa markanın olmadığı bayi elenir
      // (ör. SISLEY'de BOYNER yok).
      const BAYI_SIRA = ['BEYMEN', 'BOYNER', 'COMMUNITE', 'SEVİL', 'SEPHORA'];
      const bayiler = inputs.noktaBayiler
        ? [...BAYI_SIRA.filter((b) => inputs.noktaBayiler.includes(b)), 'DİĞER']
          .filter((b) => !selectedBayiler.length || selectedBayiler.includes(b))
        : selectedBayiler.length
          ? selectedBayiler
          : ['BEYMEN', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER'];
      if (!bayiler.length) {
        return res.status(400).json({ ok: false, error: `Seçilen bayilerde ${brand} markası yok. En az bir uygun bayi seçin.` });
      }
      const includeBoyner = bayiler.includes('BOYNER');
      if (!inputs.catalog.length) {
        return res.status(400).json({
          ok: false,
          error: 'Katalogda ürün bulunamadı. Marka dosyası/katalogu olarak ürün listesi yükleyin (TOTAL şablon sheet’i değil; DURUM, ÜRÜN, BARKOD, REFERANS kolonları). INDEX DATA da yardımcı olur.'
        });
      }
      const result = runForecastEngine(inputs, {
        brand,
        baseYear,
        forecastYear,
        priorYear,
        asOfMonth,
        ytdEndMonth: 12, // yıllık: baz yıl Oca–Ara index
        workMonths,
        includeBoyner,
        bayiler,
        zam1: { month: zam1Month, factor: zam1Factor },
        zam2: { month: zam2Month, factor: zam2Factor },
        siparisStartMonth,
        lansmanRatio,
        forceAbcRefresh: false
      });
      // Bu ekranda yüklenen stok dosyası: tester stoğu, farklı yazılmış barkodlar ve varsa PSF / WHS de alınır
      if (req.files && req.files.stok && req.files.stok[0]) {
        applyStokUpload({ result, inputs }, { rows: inputs.stok || [] });
      }

      const outName = `forecast-${brand}-${Date.now()}.xlsx`;
      const outPath = path.join(outputDir, outName);
      await writeForecastWorkbook(result, outPath, { magazalar: await magazalarOf({ result, inputs }) });

      pruneJobs();
      const existing = workspaces.get(brand, forecastYear);
      const jobId = (existing && existing.liveJobId) || crypto.randomUUID();
      const baselineJobId = crypto.randomUUID();

      savePermanentJob(jobId, {
        result,
        inputs,
        createdAt: Date.now(),
        lastDownloadUrl: `/api/download/${outName}`
      }, {
        kind: 'live',
        brand,
        forecastYear
      });

      // Yıllık baz kopyası (kasım üretimi) — geçmişe bakış için
      savePermanentJob(baselineJobId, {
        result: cloneJson(result),
        inputs,
        createdAt: Date.now(),
        lastDownloadUrl: `/api/download/${outName}`,
        readOnly: true
      }, {
        kind: 'baseline',
        brand,
        forecastYear,
        sourceJobId: jobId
      });

      // Yıllık yeniden üretim: aylık snapshot’lar sıfırlanır; sheet’ler formdaki bayi seçimine göre
      const ws = workspaces.set({
        brand,
        baseYear,
        forecastYear,
        donem: `${baseYear}/${forecastYear}`,
        liveJobId: jobId,
        baselineJobId,
        budget: (existing && existing.budget) || null, // saklanan bütçe yeniden üretimde kaybolmaz
        openMonth: null,
        months: {},
        bayiler,
        createdAt: (existing && existing.createdAt) || Date.now()
      });

      res.json({
        ok: true,
        jobId,
        workspace: workspaces.publicMeta(ws),
        downloadUrl: `/api/download/${outName}`,
        summary: summaryFromResult(result, brand, bayiler, workMonths),
        data: shapeForecast(result, { mode: 'preview' })
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  }
);

async function respondJobWorkbook(res, jobId, job, extra = {}, opts = {}) {
  const brand = (job.result.config && job.result.config.brand) || 'MARKA';
  let downloadUrl;
  if (opts.deferWorkbook) {
    // Excel üretimi ~25 sn sürer; hızlı düzenlemelerde atla, indirirken üret
    downloadUrl = `/api/jobs/${encodeURIComponent(jobId)}/excel`;
  } else {
    const outName = `forecast-${brand}-${Date.now()}.xlsx`;
    const outPath = path.join(outputDir, outName);
    await writeForecastWorkbook(job.result, outPath, { magazalar: await magazalarOf(job) });
    downloadUrl = `/api/download/${outName}`;
  }
  const prev = jobs.get(jobId) || job;
  savePermanentJob(jobId, {
    result: job.result,
    inputs: job.inputs,
    createdAt: prev.createdAt || Date.now(),
    lastDownloadUrl: downloadUrl,
    readOnly: !!prev.readOnly,
    meta: prev.meta || null
  }, prev.meta);

  const bayiler = job.result.config.bayiler || Object.keys(job.result.bayiForecasts);
  const workMonths = job.result.config.workMonths || [];
  const ws = workspaces.findByLiveJobId(jobId);

  res.json({
    ok: true,
    jobId,
    downloadUrl,
    readOnly: !!prev.readOnly,
    workspace: ws ? workspaces.publicMeta(ws) : null,
    summary: summaryFromResult(job.result, brand, bayiler, workMonths),
    data: shapeForecast(job.result, { mode: 'preview' }),
    ...extra
  });
}

function jobResponsePayload(jobId, job) {
  const brand = (job.result.config && job.result.config.brand) || 'MARKA';
  const bayiler = job.result.config.bayiler || Object.keys(job.result.bayiForecasts);
  const workMonths = job.result.config.workMonths || [];
  const ws = workspaces.findByLiveJobId(jobId);
  const meta = job.meta || {};
  return {
    ok: true,
    jobId,
    downloadUrl: job.lastDownloadUrl || null,
    readOnly: !!job.readOnly,
    month: meta.month != null ? Number(meta.month) : null,
    kind: meta.kind || (job.readOnly ? 'snapshot' : 'live'),
    workspace: ws ? workspaces.publicMeta(ws) : null,
    summary: summaryFromResult(job.result, brand, bayiler, workMonths),
    data: shapeForecast(job.result, { mode: 'preview' })
  };
}

app.get('/api/jobs/:id', (req, res) => {
  try {
    pruneJobs();
    const job = jobs.get(req.params.id);
    if (!job) {
      return res.status(404).json({ ok: false, error: 'Oturum bulunamadı. Lütfen Excel’i yeniden üretin.' });
    }
    res.json(jobResponsePayload(req.params.id, job));
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

app.get('/api/jobs/:id/sheet/:sheet', async (req, res) => {
  try {
    pruneJobs();
    const job = jobs.get(req.params.id);
    if (!job) {
      return res.status(404).json({ ok: false, error: 'Oturum bulunamadı. Lütfen Excel’i yeniden üretin.' });
    }
    const payload = shapeSheet(job.result, decodeURIComponent(req.params.sheet), { magazalar: await magazalarOf(job), noktalar: job.inputs && job.inputs.noktalar });
    res.json({ ok: true, jobId: req.params.id, ...payload });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

/** Formül çubuğu: seçilen ürünün hesabında kullanılan sayılar (salt okunur) */
app.get('/api/jobs/:id/formul', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: 'Oturum bulunamadı.' });
  try {
    res.json({ ok: true, formul: shapeFormul(job.result, job.inputs, req.query.ref) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

/** Şablon Excel sheet’ini stil koruyarak HTML önizleme */
app.get('/api/jobs/:id/sheet-html/:sheet', async (req, res) => {
  try {
    pruneJobs();
    const job = jobs.get(req.params.id);
    if (!job) {
      return res.status(404).json({ ok: false, error: 'Oturum bulunamadı. Lütfen Excel’i yeniden üretin.' });
    }
    const sheetName = decodeURIComponent(req.params.sheet);
    let filePath = resolveDownloadPath(job.lastDownloadUrl, outputDir);
    // fallback: en son üretilmiş marka dosyası
    if (!filePath) {
      const brand = (job.result.config && job.result.config.brand) || 'SISLEY';
      const files = fs.readdirSync(outputDir)
        .filter((f) => f.startsWith(`forecast-${brand}-`) && f.endsWith('.xlsx'))
        .map((f) => ({ f, t: fs.statSync(path.join(outputDir, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      if (files[0]) filePath = path.join(outputDir, files[0].f);
    }
    if (!filePath) {
      return res.status(404).json({ ok: false, error: 'Excel dosyası yok — yeniden üretin.' });
    }
    const payload = await workbookSheetToHtml(filePath, sheetName);
    res.json({ ok: true, jobId: req.params.id, sheet: sheetName, html: payload.html });
  } catch (err) {
    console.error(err);
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post('/api/jobs/:id/apply', async (req, res) => {
  try {
    pruneJobs();
    const job = jobs.get(req.params.id);
    if (!job) {
      return res.status(404).json({ ok: false, error: 'Oturum bulunamadı. Lütfen Excel’i yeniden üretin.' });
    }
    if (job.readOnly) {
      return res.status(403).json({
        ok: false,
        error: 'Geçmiş ay dondurulmuş. Revize için açık/canlı çalışmayı kullanın.'
      });
    }

    const edits = {
      actuals: Array.isArray(req.body.actuals) ? req.body.actuals : [],
      forecasts: Array.isArray(req.body.forecasts) ? req.body.forecasts : [],
      lansman: Array.isArray(req.body.lansman) ? req.body.lansman : [],
      indexes: Array.isArray(req.body.indexes) ? req.body.indexes : [],
      lansmanPrices: Array.isArray(req.body.lansmanPrices) ? req.body.lansmanPrices : [],
      lansmanMins: Array.isArray(req.body.lansmanMins) ? req.body.lansmanMins : [],
      lansmanBayiler: Array.isArray(req.body.lansmanBayiler) ? req.body.lansmanBayiler : [],
      siparis: Array.isArray(req.body.siparis) ? req.body.siparis : [],
      lansmanSi: Array.isArray(req.body.lansmanSi) ? req.body.lansmanSi : [],
      lansmanRatios: Array.isArray(req.body.lansmanRatios) ? req.body.lansmanRatios : [],
      lansmanReplenishRatio: req.body.lansmanReplenishRatio != null ? req.body.lansmanReplenishRatio : null
    };

    // Zam revizesi (marka bazında ay/oran sonradan değişebilir)
    if (req.body.zam && typeof req.body.zam === 'object') {
      edits.zam = req.body.zam;
    } else if (
      req.body.zam1Month != null || req.body.zam1Factor != null ||
      req.body.zam2Month != null || req.body.zam2Factor != null
    ) {
      edits.zam = {
        zam1: { month: req.body.zam1Month, factor: req.body.zam1Factor },
        zam2: { month: req.body.zam2Month, factor: req.body.zam2Factor }
      };
    }

    // Geçmiş aylara (asOfMonth ve öncesi) forecast dokunulmaz
    const asOf = Number(job.result.config && job.result.config.asOfMonth) || 0;
    if (asOf > 0 && Array.isArray(edits.forecasts)) {
      edits.forecasts = edits.forecasts.filter((e) => Number(e.month) > asOf);
    }
    if (asOf > 0 && Array.isArray(edits.actuals)) {
      edits.actuals = edits.actuals.filter((e) => Number(e.month) > asOf);
    }

    applyEdits(job, edits);
    // Anlık kaydedilen düzenlemelerde Excel (~30 sn) indirme anında üretilir;
    // sadece düzenleme modundaki toplu actual/forecast kaydı hemen üretir.
    const deferWorkbook = !edits.actuals.length && !edits.forecasts.length;
    await respondJobWorkbook(res, req.params.id, job, {}, { deferWorkbook });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

app.post(
  '/api/jobs/:id/sellout',
  upload.fields([
    { name: 'sellout', maxCount: 1 },
    { name: 'so', maxCount: 1 }
  ]),
  async (req, res) => {
    try {
      pruneJobs();
      const job = jobs.get(req.params.id);
      if (!job) {
        return res.status(404).json({ ok: false, error: 'Oturum bulunamadı. Lütfen Excel’i yeniden üretin.' });
      }

      const file =
        (req.files && req.files.sellout && req.files.sellout[0]) ||
        (req.files && req.files.so && req.files.so[0]);
      if (!file) {
        return res.status(400).json({ ok: false, error: 'SELL OUT dosyası yükleyin (.csv / .xlsx)' });
      }

      const month = Number(req.body.month || job.result.config.asOfMonth || 11);
      const year = req.body.year != null && req.body.year !== ''
        ? Number(req.body.year)
        : job.result.config.forecastYear;
      const kind = String(req.body.kind || 'SO').toUpperCase() === 'SI' ? 'SI' : 'SO';

      const raw = await loadTable(file.path);
      const salesRows = mapSales(raw, kind);
      if (!salesRows.length) {
        return res.status(400).json({
          ok: false,
          error: 'Dosyada satış satırı okunamadı. Bayi, referans/barkod, adet, ay kolonlarını kontrol edin.'
        });
      }

      if (job.readOnly) {
        return res.status(403).json({
          ok: false,
          error: 'Geçmiş ay dondurulmuş. Sell-out için canlı çalışmayı açın.'
        });
      }

      const cfg = job.result.config || {};
      let ws = workspaces.findByLiveJobId(req.params.id)
        || (cfg.brand && cfg.forecastYear ? workspaces.get(cfg.brand, cfg.forecastYear) : null);
      // İlk satış yüklenmeden önce yıllık forecast kendiliğinden yedeklenir (daha önce saklanmadıysa)
      const yedek = ws && !ws.budget && ws.liveJobId === req.params.id && !closedThrough(job.result)
        && Number(year) === Number(ws.forecastYear) && hasForecast(job.result)
        ? cloneJson(job.result) : null;

      const { stats } = applySellOutUpload(job, { salesRows, month, year, kind });
      if (yedek) ws = saveBudget(ws, yedek, cloneJson(job.inputs || {}), req.params.id, null);

      let snapshotJobId = null;
      if (ws && Number(year) === Number(ws.forecastYear)) {
        // Canlı job’u kaydet, sonra ayı dondur
        savePermanentJob(req.params.id, job, {
          kind: 'live',
          brand: ws.brand,
          forecastYear: ws.forecastYear
        });
        snapshotJobId = sealMonthSnapshot(ws, month, jobs.get(req.params.id));
      }

      await respondJobWorkbook(res, req.params.id, job, {
        sellout: stats,
        snapshotJobId,
        sealedMonth: snapshotJobId ? Number(month) : null
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  }
);

// Anlık Pareto: ABC sınıflarını son 12 ayın satış cirosundan o an yeniden hesaplar
app.post('/api/jobs/:id/pareto', async (req, res) => {
  try {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ ok: false, error: 'Oturum bulunamadı. Lütfen Excel’i yeniden üretin.' });
    if (job.readOnly) return res.status(403).json({ ok: false, error: 'Geçmiş ay dondurulmuş. Canlı çalışmayı açın.' });
    const pareto = refreshParetoNow(job);
    await respondJobWorkbook(res, req.params.id, job, { pareto }, { deferWorkbook: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

// Yıllık hedef (saklanan bütçe) ↔ güncel forecast ↔ gerçekleşen
app.get('/api/jobs/:id/target', (req, res) => {
  try {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ ok: false, error: 'Oturum bulunamadı.' });
    const cfg = job.result.config || {};
    const ws = workspaces.get(cfg.brand, cfg.forecastYear);
    const budget = ws && ws.budget && jobs.get(ws.budget.jobId);
    if (!budget) return res.json({ ok: true, target: null });
    const table = (r) => {
      const o = ozetOf(r);
      return { unit: o.unit, to: o.to, aks: o.aks };
    };
    res.json({
      ok: true,
      target: {
        lockedAt: ws.budget.lockedAt,
        closedMonth: closedThrough(job.result),
        budget: table(budget.result),
        current: table(job.result),
        actual: buildActuals(job.result.bayiForecasts)
      }
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

// SİPARİŞ — YD Karşılama dosyası: yurt dışının siparişe karşılık gönderebileceği adet
app.post('/api/jobs/:id/yd', upload.fields([{ name: 'yd', maxCount: 1 }]), async (req, res) => {
  try {
    pruneJobs();
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ ok: false, error: 'Oturum bulunamadı. Lütfen Excel’i yeniden üretin.' });
    if (job.readOnly) return res.status(403).json({ ok: false, error: 'Geçmiş ay dondurulmuş. Canlı çalışmayı açın.' });
    const file = req.files && req.files.yd && req.files.yd[0];
    if (!file) return res.status(400).json({ ok: false, error: 'YD Karşılama dosyası yükleyin (.xlsx / .csv)' });
    const month = Number(req.body.month);
    const rows = mapYdKarsilama(await loadTable(file.path));
    if (!rows.length) {
      return res.status(400).json({
        ok: false,
        error: 'Dosyada satır okunamadı. Referans (ya da barkod) ve karşılanan adet kolonlarını kontrol edin.'
      });
    }
    if (!(month >= 1 && month <= 12) && !rows.some((r) => r.ay)) {
      return res.status(400).json({ ok: false, error: 'Sipariş ayını seçin.' });
    }
    const yd = applyYdKarsilama(job, { rows, month });
    if (!yd.matched && !yd.testerMatched) {
      return res.status(400).json({ ok: false, error: 'Eşleşme bulunamadı: dosyadaki hiçbir ürün sistemde yok.', yd });
    }
    await respondJobWorkbook(res, req.params.id, job, { yd }, { deferWorkbook: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

/** Yükleme ucu: canlı çalışmayı ve dosyayı denetler, handler'a verir */
function dosyaUcu(yol, alan, dosyaAdi, handler) {
  app.post(yol, upload.fields([{ name: alan, maxCount: 1 }]), async (req, res) => {
    try {
      pruneJobs();
      const job = jobs.get(req.params.id);
      if (!job) return res.status(404).json({ ok: false, error: 'Oturum bulunamadı. Lütfen Excel’i yeniden üretin.' });
      if (job.readOnly) return res.status(403).json({ ok: false, error: 'Geçmiş ay dondurulmuş. Canlı çalışmayı açın.' });
      const file = req.files && req.files[alan] && req.files[alan][0];
      if (!file) return res.status(400).json({ ok: false, error: `${dosyaAdi} dosyasını seçin (.xlsx / .csv)` });
      const extra = handler(req, job, await loadTable(file.path));
      if (extra.hata) return res.status(400).json({ ok: false, error: extra.hata, stok: extra.stok });
      await respondJobWorkbook(res, req.params.id, job, extra, { deferWorkbook: true });
    } catch (err) {
      console.error(err);
      res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  });
}

// SİPARİŞ — stok dosyası: depo / yoldaki / tester stoğu, varsa Ocak başlangıç fiyatları
dosyaUcu('/api/jobs/:id/stok', 'stok', 'Stok', (req, job, table) => {
  const brand = (job.result.config && job.result.config.brand) || '';
  const rows = mapStok(table, { brand });
  if (!rows.length) return { hata: `Dosyada ${brand} için stok satırı okunamadı. Barkod (ya da stok kodu) ve stok adedi kolonlarını kontrol edin.` };
  const stok = applyStokUpload(job, { rows });
  return stok.matched ? { stok } : { hata: 'Eşleşme bulunamadı: dosyadaki hiçbir ürün sistemde yok. Stoklar değiştirilmedi.', stok };
});

// MAĞAZA DAĞITIM — mağaza listesi (isteğe bağlı AĞIRLIK kolonu)
dosyaUcu('/api/jobs/:id/magaza', 'magaza', 'Mağaza', (_req, job, table) => {
  const brand = (job.result.config && job.result.config.brand) || '';
  const list = mapMagazalar(table, { brand });
  if (!list.length) return { hata: `Dosyada ${brand} mağazası bulunamadı. Bayi kodu, mağaza kodu ve marka adı kolonlarını kontrol edin.` };
  job.inputs = job.inputs || {};
  job.inputs.magazalar = list;
  return { magazaSayisi: list.length, agirlikli: list.filter((m) => m.agirlik > 0).length };
});

// Güncel çalışmanın Excel'ini o an üretip indirir (ertelenmiş üretim)
app.get('/api/jobs/:id/excel', async (req, res) => {
  try {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).send('Oturum bulunamadı');
    const brand = (job.result.config && job.result.config.brand) || 'MARKA';
    const outName = `forecast-${brand}-${Date.now()}.xlsx`;
    const outPath = path.join(outputDir, outName);
    await writeForecastWorkbook(job.result, outPath, { magazalar: await magazalarOf(job) });
    if (!job.readOnly) jobs.touch(req.params.id, { lastDownloadUrl: `/api/download/${outName}` });
    res.download(outPath, outName);
  } catch (err) {
    console.error(err);
    res.status(500).send(err.message || String(err));
  }
});

app.get('/api/download/:name', (req, res) => {
  const name = path.basename(req.params.name);
  const filePath = path.join(outputDir, name);
  if (!fs.existsSync(filePath)) return res.status(404).send('Dosya yok');
  res.download(filePath, name);
});

primeSiparisTemplateMeta();

// Yalnız bu makineden erişilir; dışarıya nginx (https + şifre) açar
app.listen(PORT, '127.0.0.1', () => {
  console.log(`Arcon Forecast Engine http://localhost:${PORT}`);
  console.log(`Job store: ${bootJobs.loaded} yüklendi, ${bootJobs.removed} süresi dolmuş temizlendi (TTL 14 gün)`);
});
