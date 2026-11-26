'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { parseAllInputs } = require('./src/parsers/inputs');
const { runForecastEngine } = require('./src/engine');
const { applyEdits, applySellOutUpload } = require('./src/engine/applyEdits');
const { writeForecastWorkbook } = require('./src/excel/writeWorkbook');
const { shapeForecast, shapeSheet } = require('./src/api/shape');
const { loadTable, mapSales } = require('./src/parsers/inputs');
const { createJobStore } = require('./src/store/jobStore');
const { createWorkspaceStore, BRANDS } = require('./src/store/workspaceStore');
const { workbookSheetToHtml, resolveDownloadPath } = require('./src/excel/sheetToHtml');

const app = express();
const PORT = process.env.PORT || 3847;

const jobs = createJobStore({ ttlMs: 400 * 24 * 60 * 60 * 1000 }); // ~13 ay
const workspaces = createWorkspaceStore();
const bootJobs = jobs.loadAll();

function pruneJobs() {
  jobs.prune();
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

function summaryFromResult(result, brand, bayiler, workMonths) {
  const cfg = result.config || {};
  const sc = result.stockCheck || {};
  return {
    brand,
    donem: `${cfg.baseYear}/${cfg.forecastYear}`,
    selectedBayiler: bayiler,
    workMonths,
    asOfMonth: cfg.asOfMonth,
    ytdEndMonth: cfg.ytdEndMonth,
    bayiler: Object.keys(result.bayiForecasts),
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
        noktalar: 'noktalar.csv',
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
      const siparisStartMonth = Number(req.body.siparisStartMonth || 1);
      const lansmanRatio = 0.8; // sabit %80 bayi / %20 depo
      const donemParts = String(req.body.donem || '2026/2027').split('/');
      const baseYear = Number(donemParts[0]) || 2026;
      const forecastYear = Number(donemParts[1]) || (baseYear + 1);
      const priorYear = baseYear - 1;

      const workRaw = req.body.workMonth;
      const workMonths = (Array.isArray(workRaw) ? workRaw : (workRaw != null && workRaw !== '' ? [workRaw] : []))
        .map((v) => String(v).trim())
        .filter((v) => /^\d{4}-\d{2}$/.test(v))
        .sort();
      // Index YTD: seçilen baz yıl aylarının en büyüğü; yalnızca forecast yılı seçildiyse yıl sonu
      const basePrefix = String(baseYear) + '-';
      const forecastPrefix = String(forecastYear) + '-';
      const monthsBase = workMonths
        .filter((v) => v.startsWith(basePrefix))
        .map((v) => Number(v.slice(5)));
      let asOfMonth = Number(req.body.asOfMonth || 11);
      if (monthsBase.length) asOfMonth = Math.max(...monthsBase);
      else if (workMonths.some((v) => v.startsWith(forecastPrefix))) asOfMonth = 12;

      const includeBoyner = selectedBayiler.includes('BOYNER');
      const bayiler = selectedBayiler.length
        ? selectedBayiler
        : ['BEYMEN', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER'];
      const forceAbcRefresh =
        req.body.forceAbcRefresh === '1' ||
        req.body.forceAbcRefresh === 'true' ||
        req.body.forceAbcRefresh === 'on';

      const inputs = await parseAllInputs({ ...files, brand });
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
        workMonths,
        includeBoyner,
        bayiler,
        zam1: { month: zam1Month, factor: zam1Factor },
        zam2: { month: zam2Month, factor: zam2Factor },
        siparisStartMonth,
        lansmanRatio,
        forceAbcRefresh
      });

      const outName = `forecast-${brand}-${Date.now()}.xlsx`;
      const outPath = path.join(outputDir, outName);
      await writeForecastWorkbook(result, outPath);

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

async function respondJobWorkbook(res, jobId, job, extra = {}) {
  const brand = (job.result.config && job.result.config.brand) || 'MARKA';
  const outName = `forecast-${brand}-${Date.now()}.xlsx`;
  const outPath = path.join(outputDir, outName);
  await writeForecastWorkbook(job.result, outPath);
  const downloadUrl = `/api/download/${outName}`;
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

app.get('/api/jobs/:id/sheet/:sheet', (req, res) => {
  try {
    pruneJobs();
    const job = jobs.get(req.params.id);
    if (!job) {
      return res.status(404).json({ ok: false, error: 'Oturum bulunamadı. Lütfen Excel’i yeniden üretin.' });
    }
    const payload = shapeSheet(job.result, decodeURIComponent(req.params.sheet));
    res.json({ ok: true, jobId: req.params.id, ...payload });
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
      lansman: Array.isArray(req.body.lansman) ? req.body.lansman : []
    };

    // Geçmiş aylara (asOfMonth ve öncesi) forecast dokunulmaz
    const asOf = Number(job.result.config && job.result.config.asOfMonth) || 0;
    if (asOf > 0 && Array.isArray(edits.forecasts)) {
      edits.forecasts = edits.forecasts.filter((e) => Number(e.month) > asOf);
    }
    if (asOf > 0 && Array.isArray(edits.actuals)) {
      edits.actuals = edits.actuals.filter((e) => Number(e.month) > asOf);
    }

    applyEdits(job, edits);
    await respondJobWorkbook(res, req.params.id, job);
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

      const { stats } = applySellOutUpload(job, { salesRows, month, year, kind });

      const cfg = job.result.config || {};
      const ws = workspaces.findByLiveJobId(req.params.id)
        || (cfg.brand && cfg.forecastYear ? workspaces.get(cfg.brand, cfg.forecastYear) : null);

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

app.get('/api/download/:name', (req, res) => {
  const name = path.basename(req.params.name);
  const filePath = path.join(outputDir, name);
  if (!fs.existsSync(filePath)) return res.status(404).send('Dosya yok');
  res.download(filePath, name);
});

app.listen(PORT, () => {
  console.log(`Arcon Forecast Engine http://localhost:${PORT}`);
  console.log(`Job store: ${bootJobs.loaded} yüklendi, ${bootJobs.removed} süresi dolmuş temizlendi (TTL 14 gün)`);
});
