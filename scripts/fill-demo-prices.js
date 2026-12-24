#!/usr/bin/env node
/**
 * DEMO: SRP,WHS fiyatlarını (TL) demo değerlerle doldurur.
 *
 *   node scripts/fill-demo-prices.js [MARKA] [YIL]   (varsayılan: SISLEY 2027)
 *
 * - 2026 PSF: 1.000–30.000 TL arası, ürün başına deterministik (10 TL'ye yuvarlı).
 *   Aynı COMM LINE'daki ürünler benzer bantta kalsın diye: line bazı × ürün sapması.
 * - 2026 WHS = PSF / 1,4 (şablon TSF böleni), 10 TL'ye yuvarlı.
 * - Satıştan türetilmiş bayi fiyatları kaldırılır → tüm bayiler liste fiyatını kullanır.
 * - Lansman ürünleri: manuel ilk fiyat (lansmanPsf/Whs) aynı kuralla yeniden yazılır.
 * - EXWORK (EUR) = WHS / 38 (TL→€) × 0,55–0,70.
 * - Zam zinciri, cirolar, SİPARİŞ € tutarları yeniden hesaplanır.
 * Yedek: data/jobs/<id>.pre-demo-prices.json. Sunucu kapalıyken çalıştırın.
 */
const fs = require('fs');
const path = require('path');
const { applyEdits } = require('../src/engine/applyEdits');

const brand = String(process.argv[2] || 'SISLEY').toUpperCase();
const forecastYear = Number(process.argv[3] || 2027);
const root = path.join(__dirname, '..');

const ws = JSON.parse(fs.readFileSync(path.join(root, 'data', 'workspaces', `${brand}__${forecastYear}.json`), 'utf8'));
const jobId = ws.liveJobId;
const jobFile = path.join(root, 'data', 'jobs', `${jobId}.json`);
const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
const backup = path.join(root, 'data', 'jobs', `${jobId}.pre-demo-prices.json`);
if (!fs.existsSync(backup)) fs.copyFileSync(jobFile, backup);

const result = job.result;
const inputs = job.inputs;
const cfg = result.config || {};

function rand(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}
const r10 = (x) => Math.round(x / 10) * 10;
const up = (s) => String(s || '').trim().toLocaleUpperCase('tr-TR');
const isLansman = (p) => up(p.durum) === 'L' || !!p.lansman;
const MIN = 1000;
const MAX = 30000;
const TL_PER_EUR = 38;

function demoPsf(p) {
  const key = String(p.referans1 || p.barkod1 || p.urun);
  // Log ölçekte: line bazı (2.000–15.000) × ürün sapması (0,5–2) → 1.000–30.000 arası
  const lineBase = Math.exp(Math.log(2000) + rand(`line|${p.commLine}`) * (Math.log(15000) - Math.log(2000)));
  const v = lineBase * Math.exp((rand(`psf|${key}`) - 0.5) * 2 * Math.log(2));
  return Math.min(MAX, Math.max(MIN, r10(v)));
}

let n = 0;
const lansmanPrices = [];
inputs.exworkByRef = inputs.exworkByRef || {};
for (const p of result.catalog) {
  const key = String(p.referans1 || p.barkod1 || '').trim();
  const psf = demoPsf(p);
  const whs = r10(psf / 1.4);
  p.psf2026 = psf;
  p.whs2026 = whs;
  p.priceSource = { psf: 'demo', whs: 'demo' };
  delete p.bayiPrices;
  if (isLansman(p) && key) lansmanPrices.push({ ref: key, psf, whs });
  if (key) {
    const ex = Math.round((whs / TL_PER_EUR) * (0.55 + rand(`${key}|ex`) * 0.15) * 100) / 100;
    inputs.exworkByRef[key] = ex;
    p.exwork = ex;
  }
  n++;
}

// Fiyat takvimini (zam zinciri) yeniden kurmak için mevcut zamı tekrar uygula
const zam = {
  zam1: { month: (cfg.zam1 && cfg.zam1.month) || 2, factor: (cfg.zam1 && cfg.zam1.factor) || 1.03 },
  zam2: { month: (cfg.zam2 && cfg.zam2.month) || 7, factor: (cfg.zam2 && cfg.zam2.factor) || 1.03 }
};
// Bayi satırları ürünün kendi kopyasını taşır (kayıtlı job'da katalogla aynı nesne değil) → senkronla.
// Gerçekleşen cirolar adet × yeni fiyattan yeniden hesaplansın.
const catByKey = new Map(result.catalog.map((p) => [String(p.referans1 || p.barkod1 || '').trim(), p]));
for (const rows of Object.values(result.bayiForecasts || {})) {
  for (const row of rows) {
    const src = catByKey.get(String(row.product.referans1 || row.product.barkod1 || '').trim());
    if (src) {
      row.product.psf2026 = src.psf2026;
      row.product.whs2026 = src.whs2026;
      row.product.exwork = src.exwork;
      row.product.priceSource = src.priceSource;
      delete row.product.bayiPrices;
    }
    for (let m = 1; m <= 12; m++) {
      const x = row.months[m];
      if (!x) continue;
      x.soActualCiroCalc = true;
      x.siActualCiroCalc = true;
    }
  }
}
applyEdits(job, { zam, lansmanPrices });

job.meta = { ...(job.meta || {}), demoPrices: true };
job.updatedAt = Date.now();
fs.writeFileSync(jobFile + '.tmp', JSON.stringify(job), 'utf8');
fs.renameSync(jobFile + '.tmp', jobFile);

const psfs = result.catalog.map((p) => p.psf2026).sort((a, b) => a - b);
console.log(`${brand} ${forecastYear} job ${jobId}`);
console.log(`Fiyatlanan ürün: ${n} (lansman: ${lansmanPrices.length})`);
console.log(`PSF min ${psfs[0]} · medyan ${psfs[psfs.length >> 1]} · max ${psfs[psfs.length - 1]}`);
console.log(`Yedek: ${path.relative(root, backup)}`);
