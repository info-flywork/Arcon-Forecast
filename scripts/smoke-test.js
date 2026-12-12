'use strict';

const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { parseAllInputs } = require('../src/parsers/inputs');
const { runForecastEngine } = require('../src/engine');
const { writeForecastWorkbook } = require('../src/excel/writeWorkbook');
const { assignAbc } = require('../src/engine/abcPareto');
const { buildLansmanPlan } = require('../src/engine/lansman');
const { buildPriceCalendar } = require('../src/engine/pricing');

async function main() {
  const samples = path.join(__dirname, '../samples');
  // Pareto snapshot'ı gerçek data/pareto yerine output/ altına yazılsın
  process.env.ARCON_PARETO_DIR = path.join(__dirname, '../output/smoke-pareto');
  const required = ['catalog.csv', 'index-data.csv', 'index-data-si.csv', 'so-2026.csv', 'noktalar.csv'];
  for (const f of required) {
    assert.ok(fs.existsSync(path.join(samples, f)), `Eksik sample: ${f}`);
  }

  const inputs = await parseAllInputs({
    catalog: path.join(samples, 'catalog.csv'),
    indexData: path.join(samples, 'index-data.csv'),
    indexDataSi: path.join(samples, 'index-data-si.csv'),
    so2026: path.join(samples, 'so-2026.csv'),
    si2026: path.join(samples, 'si-2026.csv'),
    noktalar: path.join(samples, 'noktalar.csv'),
    lansman: path.join(samples, 'lansman.csv'),
    stok: path.join(samples, 'stok.csv'),
    sipOzet: path.join(samples, 'sip-ozet.csv')
  });

  assert.ok(inputs.catalog.length > 0, 'katalog boş');

  // ABC: toplam A+B+C = n, A ciro payı ~80%
  const cat = inputs.catalog.map((c) => ({ ...c }));
  assignAbc(cat, inputs.so2026);
  const withAbc = cat.filter((c) => c.abc);
  assert.ok(withAbc.length === cat.length, 'ABC atanmadı');

  // Lansman %80
  const plans = buildLansmanPlan(cat, inputs.lansman, inputs.noktalar);
  for (const p of plans) {
    const dist = Object.values(p.byBayi).reduce((a, b) => a + b, 0);
    assert.strictEqual(dist, p.distributeTotal, 'lansman dağıtım toplamı');
    assert.strictEqual(p.distributeTotal, Math.round(p.lansmanAdet * 0.8));
    assert.strictEqual(p.depoKalan, p.lansmanAdet - p.distributeTotal, 'lansman %20 depo');
  }

  // Zam takvimi
  const prices = buildPriceCalendar(cat, { zam1: { month: 2, factor: 1.03 }, zam2: { month: 7, factor: 1.03 } });
  const firstKey = Object.keys(prices)[0];
  if (firstKey && prices[firstKey].psf2026 > 0) {
    assert.ok(prices[firstKey].psf[2] >= prices[firstKey].psf[1], 'şubat zam');
  }

  const result = runForecastEngine(inputs, { siparisStartMonth: 7, asOfMonth: 11, includeBoyner: false });
  assert.ok(result.ozet.unit.TOTAL);
  assert.ok(result.siparis.length === result.catalog.length);
  assert.strictEqual(result.config.ytdEndMonth, 10, 'Kasım → Ekim YTD');
  assert.ok(!result.config.bayiler.includes('BOYNER'), 'BOYNER varsayılan kapalı');
  assert.strictEqual(result.config.siparisHorizonMonths, 3);

  // Şablon formülleri: W=ROUND(IF(AKTİF,V*P/100,0)); EY=W*EY$4 (L→0)
  const { soUnitForecast, siUnitForecast, soToForecast } = require('../src/engine/formulas');
  const beymen = result.bayiForecasts.BEYMEN || [];
  const aktif = beymen.find((x) => x.product.durum === 'AKTİF' && x.months[1].soActual > 0);
  if (aktif) {
    const expectedSo = soUnitForecast(aktif.product.durum, aktif.months[1].soActual, aktif.index);
    assert.strictEqual(aktif.months[1].soForecast, expectedSo, 'SO forecast formülü');
    const expectedSi = siUnitForecast(aktif.product.durum, expectedSo, 1);
    assert.strictEqual(aktif.months[1].siForecast, expectedSi, 'SI forecast = SO×EY$4');
  }
  const delist = beymen.find((x) => String(x.product.durum || '').includes('DEL'));
  if (delist) {
    assert.strictEqual(delist.months[1].soForecast, 0, 'DELİST SO forecast 0');
    assert.strictEqual(delist.months[1].siForecast, 0, 'DELİST SI forecast 0');
  }

  const out = path.join(__dirname, '../output/smoke-forecast.xlsx');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await writeForecastWorkbook(result, out);
  assert.ok(fs.existsSync(out) && fs.statSync(out).size > 1000, 'xlsx yazılamadı');

  console.log('SMOKE OK');
  console.log('- catalog', result.catalog.length);
  console.log('- lansman', result.lansmanPlans.length);
  console.log('- output', out, fs.statSync(out).size, 'bytes');
}

main().catch((e) => {
  console.error('SMOKE FAIL', e);
  process.exit(1);
});
