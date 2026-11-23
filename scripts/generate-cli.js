'use strict';

const path = require('path');
const fs = require('fs');
const { parseAllInputs } = require('../src/parsers/inputs');
const { runForecastEngine } = require('../src/engine');
const { writeForecastWorkbook } = require('../src/excel/writeWorkbook');

async function main() {
  const samples = path.join(__dirname, '../samples');
  const files = {
    catalog: path.join(samples, 'catalog.csv'),
    indexData: path.join(samples, 'index-data.csv'),
    indexDataSi: path.join(samples, 'index-data-si.csv'),
    so2026: path.join(samples, 'so-2026.csv'),
    si2026: path.join(samples, 'si-2026.csv'),
    noktalar: path.join(samples, 'noktalar.csv'),
    lansman: path.join(samples, 'lansman.csv'),
    stok: path.join(samples, 'stok.csv'),
    sipOzet: path.join(samples, 'sip-ozet.csv')
  };

  for (const [k, p] of Object.entries(files)) {
    if (!fs.existsSync(p)) console.warn('Eksik girdi:', k, p);
  }

  console.log('Parsing inputs...');
  const inputs = await parseAllInputs(files);
  console.log('Catalog:', inputs.catalog.length, 'SO:', inputs.so2026.length, 'Index:', inputs.indexData.length);

  console.log('Running engine...');
  const result = runForecastEngine(inputs, {
    brand: 'SISLEY',
    asOfMonth: 11, // Kasım → YTD Ekim
    includeBoyner: false,
    siparisStartMonth: 7
  });

  const outDir = path.join(__dirname, '../output');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `forecast-${result.config.brand}-${result.config.forecastYear}.xlsx`);
  console.log('Writing', outFile);
  await writeForecastWorkbook(result, outFile);
  console.log('OK', outFile);
  console.log('Bayiler:', Object.keys(result.bayiForecasts).join(', '));
  console.log('Lansman SKU:', result.lansmanPlans.length);
  console.log('ÖZET TOTAL Ocak SI unit:', result.ozet.unit.TOTAL.sellIn[1]);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
