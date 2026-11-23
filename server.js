'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const { parseAllInputs } = require('./src/parsers/inputs');
const { runForecastEngine } = require('./src/engine');
const { writeForecastWorkbook } = require('./src/excel/writeWorkbook');
const { shapeForecast } = require('./src/api/shape');

const app = express();
const PORT = process.env.PORT || 3847;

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

      const inputs = await parseAllInputs(files);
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
        lansmanRatio
      });

      const outName = `forecast-${brand}-${Date.now()}.xlsx`;
      const outPath = path.join(outputDir, outName);
      await writeForecastWorkbook(result, outPath);

      res.json({
        ok: true,
        downloadUrl: `/api/download/${outName}`,
        summary: {
          brand,
          donem: `${baseYear}/${forecastYear}`,
          selectedBayiler: bayiler,
          workMonths,
          asOfMonth: result.config.asOfMonth,
          ytdEndMonth: result.config.ytdEndMonth,
          bayiler: Object.keys(result.bayiForecasts),
          catalog: result.catalog.length,
          lansmanSku: result.lansmanPlans.length,
          totalOcakSellInUnit: result.ozet.unit.TOTAL.sellIn[1],
          totalOcakSellOutUnit: result.ozet.unit.TOTAL.sellOut[1]
        },
        data: shapeForecast(result)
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
});
