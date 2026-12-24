#!/usr/bin/env node
/**
 * DEMO: Canlı job'daki INDEX DATA'nın (2025 / 2026, Oca–Ara) eksik aylarını doldurur,
 * böylece "Oca–Ara 2026 vs 2025 Adet" kolonu (ve SİPARİŞ 2025/2026 geçmişi) dolu gelir.
 *
 *   node scripts/fill-demo-index-data.js [MARKA] [YIL]   (varsayılan: SISLEY 2027)
 *
 * - Sadece AKTİF ürünler. Veri olan aylara dokunulmaz.
 * - 2026 eksik ay = bayi sheet'indeki 2026 actual (fill-demo-actuals ile dolmuş olmalı).
 * - 2025 eksik ay = aynı ayın 2026 adedi × 0,65–1,05 (deterministik), en az 1.
 * - Ana bayiler: SO → INDEX DATA, SI → INDEX DATA SI. DİĞER: sadece SI.
 * - Yedek: data/jobs/<id>.pre-demo-index.json. Sunucu kapalıyken çalıştırın.
 */
const fs = require('fs');
const path = require('path');
const { applyEdits } = require('../src/engine/applyEdits');
const { computeIndexes } = require('../src/engine/indexCalc');
const { isDigerSiOnly } = require('../src/engine/formulas');

const brand = String(process.argv[2] || 'SISLEY').toUpperCase();
const forecastYear = Number(process.argv[3] || 2027);
const root = path.join(__dirname, '..');

const ws = JSON.parse(fs.readFileSync(path.join(root, 'data', 'workspaces', `${brand}__${forecastYear}.json`), 'utf8'));
const jobId = ws.liveJobId;
const jobFile = path.join(root, 'data', 'jobs', `${jobId}.json`);
const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
const backup = path.join(root, 'data', 'jobs', `${jobId}.pre-demo-index.json`);
if (!fs.existsSync(backup)) fs.copyFileSync(jobFile, backup);

const result = job.result;
const inputs = job.inputs;
const cfg = result.config || {};
const baseYear = Number(cfg.baseYear || forecastYear - 1);
const priorYear = Number(cfg.priorYear || baseYear - 1);
inputs.indexData = inputs.indexData || [];
inputs.indexDataSi = inputs.indexDataSi || [];

function rand(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}
function isAktif(durum) {
  const d = String(durum || '').trim().toLocaleUpperCase('tr-TR');
  return d === 'AKTİF' || d === 'AKTIF';
}

// Mevcut veri: bayi|kod|yıl|ay → adet (referans ve barkod ayrı anahtarlar)
function existingIndex(rows) {
  const m = new Map();
  for (const r of rows) {
    for (const code of [r.referans, r.barkod]) {
      if (!code) continue;
      const k = `${String(r.bayi).toUpperCase()}|${code}|${r.yil}|${r.aySira}`;
      m.set(k, (m.get(k) || 0) + (Number(r.adet) || 0));
    }
  }
  return m;
}
const exSo = existingIndex(inputs.indexData);
const exSi = existingIndex(inputs.indexDataSi);
function has(ex, bayi, p, yil, ay) {
  const b = String(bayi).toUpperCase();
  return [p.referans1, p.barkod1, p.referans2, p.barkod2]
    .filter(Boolean)
    .some((c) => (ex.get(`${b}|${c}|${yil}|${ay}`) || 0) > 0);
}

const added = { so2025: 0, so2026: 0, si2025: 0, si2026: 0 };
for (const [bayi, rows] of Object.entries(result.bayiForecasts || {})) {
  const diger = isDigerSiOnly(bayi, cfg);
  for (const row of rows) {
    const p = row.product || {};
    if (!isAktif(p.durum)) continue;
    const ref = String(p.referans1 || p.barkod1 || '');
    const kinds = diger ? ['si'] : ['so', 'si'];
    for (const kind of kinds) {
      const target = kind === 'so' ? inputs.indexData : inputs.indexDataSi;
      const ex = kind === 'so' ? exSo : exSi;
      for (let m = 1; m <= 12; m++) {
        const x = row.months[m] || {};
        const act26 = Math.max(1, Math.round(Number(kind === 'so' ? x.soActual : x.siActual) || 0));
        const base = { marka: brand, bayi, barkod: p.barkod1 || '', referans: p.referans1 || '', aySira: m, demo: true };
        if (!has(ex, bayi, p, baseYear, m)) {
          target.push({ ...base, yil: baseYear, adet: act26 });
          added[`${kind}${baseYear}`] = (added[`${kind}${baseYear}`] || 0) + 1;
        }
        if (!has(ex, bayi, p, priorYear, m)) {
          const v = Math.max(1, Math.round(act26 * (0.65 + rand(`${bayi}|${ref}|${kind}|${m}`) * 0.4)));
          target.push({ ...base, yil: priorYear, adet: v });
          added[`${kind}${priorYear}`] = (added[`${kind}${priorYear}`] || 0) + 1;
        }
      }
    }
  }
}

// Kolon O (2026 vs 2025) yeniden
const bayiler = Object.keys(result.bayiForecasts || {});
const indexes = computeIndexes(result.catalog, inputs.indexData, inputs.indexDataSi, { ...cfg, bayiler });
for (const bayi of bayiler) {
  const map = indexes[bayi];
  for (const row of result.bayiForecasts[bayi]) {
    const key = row.product.referans1 || row.product.barkod1;
    const info = map && map.get(key);
    if (info) row.indexYtd = info.index;
  }
}
// SİPARİŞ 2025/2026 geçmişi yeni INDEX DATA'dan yeniden kurulsun
delete result.siparisHistory;
if (result.raw) {
  result.raw.indexData = inputs.indexData;
  result.raw.indexDataSi = inputs.indexDataSi;
}

applyEdits(job, {});
job.meta = { ...(job.meta || {}), demoIndexData: true };
job.updatedAt = Date.now();
fs.writeFileSync(jobFile + '.tmp', JSON.stringify(job), 'utf8');
fs.renameSync(jobFile + '.tmp', jobFile);

console.log(`${brand} ${forecastYear} job ${jobId}`);
console.log('Eklenen demo INDEX DATA satırı:', added);
console.log(`Yedek: ${path.relative(root, backup)}`);
