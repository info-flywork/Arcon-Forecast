#!/usr/bin/env node
/**
 * DEMO: Canlı job'da 2026 actual'ı boş (0) olan aylara demo adet yazar,
 * böylece Forecast Index 12 ayın hepsine yansır.
 *
 *   node scripts/fill-demo-actuals.js [MARKA] [YIL]   (varsayılan: SISLEY 2027)
 *
 * - Sadece AKTİF ürünler doldurulur (Index formülü L/pasif için 0 üretir).
 * - Demo adet = satırın dolu aylarının ortalaması ±%30 (deterministik), en az 1.
 *   Hiç satışı olmayan satırlara 1–3 adet.
 * - DİĞER bayisinde SO doldurulmaz (DİĞER'den SO alınmıyor), sadece SI.
 * - Önce job dosyasının yedeği alınır (data/jobs/<id>.pre-demo.json).
 * - Sunucu job'ları RAM'de tuttuğu için çalıştırmadan önce sunucuyu durdurun.
 */
const fs = require('fs');
const path = require('path');
const { applyEdits } = require('../src/engine/applyEdits');
const { isDigerSiOnly } = require('../src/engine/formulas');

const brand = String(process.argv[2] || 'SISLEY').toUpperCase();
const forecastYear = Number(process.argv[3] || 2027);
const root = path.join(__dirname, '..');

const wsFile = path.join(root, 'data', 'workspaces', `${brand}__${forecastYear}.json`);
if (!fs.existsSync(wsFile)) {
  console.error('Workspace bulunamadı:', wsFile);
  process.exit(1);
}
const ws = JSON.parse(fs.readFileSync(wsFile, 'utf8'));
const jobId = ws.liveJobId;
const jobFile = path.join(root, 'data', 'jobs', `${jobId}.json`);
const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));

const backup = path.join(root, 'data', 'jobs', `${jobId}.pre-demo.json`);
if (!fs.existsSync(backup)) fs.copyFileSync(jobFile, backup);

const result = job.result;
const inputs = job.inputs || (job.inputs = {});
const cfg = result.config || {};
const baseYear = Number(cfg.baseYear || forecastYear - 1);
const ytdEnd = Number(cfg.ytdEndMonth || 10);

// Deterministik sözde rastgele: aynı ürün/bayi/ay hep aynı demo değeri alır
function rand(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function demoValue(series, seed) {
  const filled = series.filter((v) => v > 0);
  if (!filled.length) return 1 + Math.floor(rand(seed) * 3); // 1–3
  const avg = filled.reduce((a, b) => a + b, 0) / filled.length;
  const jitter = 0.7 + rand(seed) * 0.6; // ±%30
  return Math.max(1, Math.round(avg * jitter));
}

function isAktif(durum) {
  const d = String(durum || '').trim().toLocaleUpperCase('tr-TR');
  return d === 'AKTİF' || d === 'AKTIF';
}

let filledSo = 0;
let filledSi = 0;
const indexEdits = [];
inputs.so2026 = inputs.so2026 || [];
inputs.si2026 = inputs.si2026 || [];

for (const [bayi, rows] of Object.entries(result.bayiForecasts || {})) {
  const diger = isDigerSiOnly(bayi, cfg);
  for (const row of rows) {
    const p = row.product || {};
    if (!isAktif(p.durum)) continue;
    const ref = String(p.referans1 || p.barkod1 || '').trim();
    const soSeries = [];
    const siSeries = [];
    for (let m = 1; m <= 12; m++) {
      const x = row.months[m] || {};
      soSeries.push(Number(x.soActual) || 0);
      siSeries.push(Number(x.siActual) || 0);
    }
    for (let m = 1; m <= 12; m++) {
      const x = row.months[m];
      if (!x) continue;
      if (!diger && !(Number(x.soActual) > 0)) {
        const v = demoValue(soSeries, `${bayi}|${ref}|SO|${m}`);
        x.soActual = v;
        x.soActualCiroCalc = true; // ciro adetten yeniden hesaplansın
        inputs.so2026.push({ bayi, referans: p.referans1 || '', barkod: p.barkod1 || '', adet: v, ciro: 0, aySira: m, yil: baseYear, marka: brand, demo: true });
        filledSo++;
      }
      if (!(Number(x.siActual) > 0)) {
        // SI demo: SO varsa ona yakın, yoksa SI serisinden
        const base = !diger && x.soActual > 0 ? [x.soActual] : siSeries;
        const v = demoValue(base, `${bayi}|${ref}|SI|${m}`);
        x.siActual = v;
        x.siActualCiroCalc = true;
        inputs.si2026.push({ bayi, referans: p.referans1 || '', barkod: p.barkod1 || '', adet: v, ciro: 0, aySira: m, yil: baseYear, marka: brand, demo: true });
        filledSi++;
      }
    }
    // YTD actual toplamları
    let soY = 0;
    let siY = 0;
    for (let m = 1; m <= ytdEnd; m++) {
      soY += Number(row.months[m] && row.months[m].soActual) || 0;
      siY += Number(row.months[m] && row.months[m].siActual) || 0;
    }
    row.ytd = row.ytd || {};
    row.ytd.soActual = soY;
    row.ytd.siActual = siY;
    // Girilmiş Forecast Index varsa yeni actual'larla yeniden hesapla
    if (row.indexOverride != null && row.indexOverride !== '') {
      indexEdits.push({ bayi, ref, index: row.indexOverride });
    }
  }
}

applyEdits(job, { indexes: indexEdits });
job.meta = { ...(job.meta || {}), demoActuals2026: true };
job.updatedAt = Date.now();
fs.writeFileSync(jobFile + '.tmp', JSON.stringify(job), 'utf8');
fs.renameSync(jobFile + '.tmp', jobFile);

console.log(`${brand} ${forecastYear} job ${jobId}`);
console.log(`Demo SO ay-hücresi: ${filledSo}, demo SI ay-hücresi: ${filledSi}`);
console.log(`Index yeniden hesaplanan satır: ${indexEdits.length}`);
console.log(`Yedek: ${path.relative(root, backup)}`);
