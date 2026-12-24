#!/usr/bin/env node
/**
 * DEMO: Canlı job'da kalan boş girdileri demo değerlerle doldurur.
 *
 *   node scripts/fill-demo-rest.js [MARKA] [YIL]   (varsayılan: SISLEY 2027)
 *
 * Doldurulanlar (sadece boş olanlar; dolu/elle girilmiş değerlere dokunulmaz):
 *  1. Forecast Index  — AKTİF ürün × bayi, 90–130 arası
 *  2. EXWORK (€)      — WHS × 0,55–0,70
 *  3. Depo stoğu      — 0 olan AKTİF ürünlere ~2–4 aylık SI
 *  4. Yoldaki stok    — AKTİF ürünlere ~0,2–0,8 aylık SI
 *  5. Lansman PSF/WHS — aynı COMM LINE'ın medyan PSF'i, WHS = PSF × katalog WHS/PSF oranı
 *  6. Lansman min adet / mağaza — 3–6
 *  7. YD Karşılama    — sipariş önerisinin %70–100'ü (her ay)
 *
 * Yedek: data/jobs/<id>.pre-demo-rest.json. Sunucu kapalıyken çalıştırın.
 */
const fs = require('fs');
const path = require('path');
const { applyEdits, applyYdKarsilama } = require('../src/engine/applyEdits');

const brand = String(process.argv[2] || 'SISLEY').toUpperCase();
const forecastYear = Number(process.argv[3] || 2027);
const root = path.join(__dirname, '..');

const ws = JSON.parse(fs.readFileSync(path.join(root, 'data', 'workspaces', `${brand}__${forecastYear}.json`), 'utf8'));
const jobId = ws.liveJobId;
const jobFile = path.join(root, 'data', 'jobs', `${jobId}.json`);
const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
const backup = path.join(root, 'data', 'jobs', `${jobId}.pre-demo-rest.json`);
if (!fs.existsSync(backup)) fs.copyFileSync(jobFile, backup);

const result = job.result;
const inputs = job.inputs;

function rand(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}
const between = (seed, lo, hi) => lo + rand(seed) * (hi - lo);
const up = (s) => String(s || '').trim().toLocaleUpperCase('tr-TR');
const isAktif = (p) => ['AKTİF', 'AKTIF'].includes(up(p.durum));
const isLansman = (p) => up(p.durum) === 'L' || !!p.lansman;
const keyOf = (p) => String(p.referans1 || p.barkod1 || '').trim();
const median = (arr) => {
  const a = arr.filter((x) => x > 0).sort((x, y) => x - y);
  return a.length ? a[a.length >> 1] : 0;
};
const stats = {};
const inc = (k, n = 1) => { stats[k] = (stats[k] || 0) + n; };

// Ürün başına aylık ortalama SI (tüm bayiler, 2026 actual)
const avgSi = {};
for (const rows of Object.values(result.bayiForecasts)) {
  for (const row of rows) {
    const k = keyOf(row.product);
    let s = 0;
    for (let m = 1; m <= 12; m++) s += Number(row.months[m] && row.months[m].siActual) || 0;
    avgSi[k] = (avgSi[k] || 0) + s / 12;
  }
}

// 1. Forecast Index
const indexes = [];
for (const [bayi, rows] of Object.entries(result.bayiForecasts)) {
  for (const row of rows) {
    if (!isAktif(row.product)) continue;
    if (row.indexOverride != null && row.indexOverride !== '') continue;
    const ref = keyOf(row.product);
    indexes.push({ bayi, ref, index: Math.round(between(`${bayi}|${ref}|idx`, 90, 130)) });
  }
}
inc('forecastIndex', indexes.length);

// 2–4. EXWORK, depo, yoldaki
inputs.exworkByRef = inputs.exworkByRef || {};
inputs.stok = inputs.stok || [];
const stokByKey = new Map();
for (const s of inputs.stok) {
  if (s.referans) stokByKey.set(s.referans, s);
  if (s.barkod) stokByKey.set(s.barkod, s);
}
for (const p of result.catalog) {
  const k = keyOf(p);
  if (!k) continue;
  const whs = Number(p.whs2026) || Number(p.psf2026) * 0.714 || 0;
  if (!(Number(inputs.exworkByRef[k]) > 0) && !(Number(p.exwork) > 0) && whs > 0) {
    const ex = Math.round(whs * between(`${k}|ex`, 0.55, 0.7) * 100) / 100;
    inputs.exworkByRef[k] = ex;
    p.exwork = ex;
    inc('exwork');
  }
  if (!isAktif(p)) continue;
  let s = stokByKey.get(k) || stokByKey.get(p.barkod1);
  if (!s) {
    s = { referans: p.referans1 || '', barkod: p.barkod1 || '', urunAdi: p.urun, marka: brand, depoStok: 0, yoldaki: 0, testerStok: 0, demo: true };
    inputs.stok.push(s);
    stokByKey.set(k, s);
  }
  const ayl = Math.max(1, avgSi[k] || 1);
  if (!(Number(s.depoStok) > 0)) {
    s.depoStok = Math.round(ayl * between(`${k}|depo`, 2, 4));
    p.depoStok = s.depoStok;
    inc('depoStok');
  }
  if (!(Number(s.yoldaki) > 0)) {
    s.yoldaki = Math.round(ayl * between(`${k}|yol`, 0.2, 0.8));
    p.yoldaki = s.yoldaki;
    inc('yoldaki');
  }
}

// 5–6. Lansman fiyat ve min adet
const ratios = result.catalog
  .filter((p) => Number(p.psf2026) > 0 && Number(p.whs2026) > 0)
  .map((p) => p.whs2026 / p.psf2026);
const whsRatio = median(ratios) || 0.714;
const psfByLine = {};
for (const p of result.catalog) {
  if (!isAktif(p) || !(Number(p.psf2026) > 0)) continue;
  (psfByLine[p.commLine] = psfByLine[p.commLine] || []).push(Number(p.psf2026));
}
const psfAll = median(result.catalog.map((p) => Number(p.psf2026) || 0));
const curPrices = inputs.lansmanPrices || {};
const curMins = inputs.lansmanMins || {};
const lansmanPrices = [];
const lansmanMins = [];
for (const p of result.catalog) {
  if (!isLansman(p)) continue;
  const k = keyOf(p);
  const cur = curPrices[k] || {};
  let psf = Number(cur.psf) || 0;
  let whs = Number(cur.whs) || 0;
  if (!psf || !whs) {
    if (!psf) psf = Math.round((median(psfByLine[p.commLine] || []) || psfAll) * between(`${k}|lp`, 0.9, 1.15) * 100) / 100;
    if (!whs) whs = Math.round(psf * whsRatio * 100) / 100;
    lansmanPrices.push({ ref: k, psf, whs });
  }
  if (!(Number(curMins[k]) > 0)) {
    lansmanMins.push({ ref: k, min: Math.round(between(`${k}|min`, 3, 6)) });
  }
}
inc('lansmanFiyat', lansmanPrices.length);
inc('lansmanMin', lansmanMins.length);

applyEdits(job, { indexes, lansmanPrices, lansmanMins });

// 7. YD Karşılama: sipariş önerisinin %70–100'ü
const ydRows = [];
for (const item of result.siparis || []) {
  const k = keyOf(item.product);
  for (let m = 1; m <= 12; m++) {
    const o = item.orders && item.orders[m];
    if (!o || !(o.siparisAdet > 0)) continue;
    if (o.ydAdet != null) continue;
    ydRows.push({ referans: k, barkod: item.product.barkod1 || '', ay: m, adet: Math.round(o.siparisAdet * between(`${k}|yd|${m}`, 0.7, 1)) });
  }
}
if (ydRows.length) applyYdKarsilama(job, { rows: ydRows, month: 1 });
inc('ydKarsilama', ydRows.length);

job.meta = { ...(job.meta || {}), demoRest: true };
job.updatedAt = Date.now();
fs.writeFileSync(jobFile + '.tmp', JSON.stringify(job), 'utf8');
fs.renameSync(jobFile + '.tmp', jobFile);

console.log(`${brand} ${forecastYear} job ${jobId}`);
console.log('Doldurulan:', stats);
console.log(`Yedek: ${path.relative(root, backup)}`);
