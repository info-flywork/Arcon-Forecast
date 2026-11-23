'use strict';

const ExcelJS = require('exceljs');
const { AYLAR, BAYILER, PRODUCT_START_ROW } = require('./sheetMaps');

function setHeader(ws, values, row = 1) {
  values.forEach((v, i) => {
    ws.getCell(row, i + 1).value = v;
  });
}

function writeIndexSheet(wb, name, rows, adetHeader) {
  const ws = wb.addWorksheet(name);
  setHeader(ws, ['Yıl', 'Ay Sıra', 'Arcon Marka', 'Bayi', 'Arcon Barkod', 'Arcon Referans', adetHeader]);
  rows.forEach((r, i) => {
    const row = ws.getRow(i + 2);
    row.values = [r.yil, r.aySira, r.marka, r.bayi, r.barkod, r.referans, r.adet];
  });
}

function writeSalesSo(wb, rows) {
  const ws = wb.addWorksheet('SO 2026');
  setHeader(ws, [
    'Bayi', 'Ürün Adı', 'Arcon Referans', 'Arcon Barkod', 'Adet',
    'Ciro Kdv Dahil', 'Ciro Kdv Hariç', 'Mağaza', 'Mağaza Kod',
    'Ay Sıra', 'Ay', 'Yıl', 'Arcon Marka'
  ]);
  rows.forEach((r, i) => {
    ws.getRow(i + 2).values = [
      r.bayi, '', r.referans, r.barkod, r.adet,
      r.ciro, r.ciro, '', '', r.aySira, '', r.yil, r.marka
    ];
  });
}

function writeSalesSi(wb, rows) {
  const ws = wb.addWorksheet('SI 2026');
  setHeader(ws, [
    'FİRMA', 'FATURA TARİHİ', 'YIL', 'FATURA AYI', 'AY', 'FATURA NO',
    'C/H KODU', 'C/H ÜNVANI', 'C/H ÜNVANI', 'STOK KODU', 'STOK ADI', 'MARKA',
    '', '', '', '', '', '', 'SATIŞ MİKTARI', 'İADE MİKTARI', 'NET MİKTAR',
    'SATIŞ TUTARI', 'İADE TUTARI', 'NET TUTAR', 'BARKODU'
  ]);
  rows.forEach((r, i) => {
    const row = ws.getRow(i + 2);
    row.getCell(1).value = 'ARCON';
    row.getCell(3).value = r.yil;
    row.getCell(5).value = r.aySira;
    row.getCell(9).value = r.bayi;
    row.getCell(10).value = r.referans;
    row.getCell(12).value = r.marka;
    row.getCell(21).value = r.adet;
    row.getCell(24).value = r.ciro;
    row.getCell(25).value = r.barkod;
  });
}

function writeBayiSheet(wb, bayiName, rows, indexMap) {
  const ws = wb.addWorksheet(bayiName);
  ws.getCell('H1').value = 'Firma Adı';
  ws.getCell('I1').value = bayiName;
  ws.getCell('M1').value = 'Ay Seçimi';
  ws.getCell('M2').value = 12;

  // headers row 8
  const headers = [
    'DURUM', 'LANSMAN TARİHİ', 'AKS', 'COMM LINE', 'PRODUCT HIERARCHY', 'ÜRÜN',
    'K, E, U', 'BARKOD-1', 'REFERANS-1', 'BARKOD-2', 'REFERANS-2', 'BAYİ DURUM', 'A,B,C (SO)',
    '', '2026 vs 2025 Adet', 'Index'
  ];
  headers.forEach((h, i) => { ws.getCell(8, i + 1).value = h; });

  // section labels
  ws.getCell(5, 17).value = 'SELL OUT UNIT';
  ws.getCell(6, 17).value = 'YTD';
  let col = 22; // V
  for (const ay of AYLAR) {
    ws.getCell(5, col).value = 'SELL OUT UNIT';
    ws.getCell(6, col).value = ay.en;
    ws.getCell(8, col).value = '2026';
    ws.getCell(8, col + 1).value = '2027';
    ws.getCell(8, col + 2).value = 'İndex';
    col += 5;
  }

  const soToStart = col;
  ws.getCell(5, soToStart).value = 'SELL OUT T/O';
  col = soToStart + 5;
  for (const ay of AYLAR) {
    ws.getCell(5, col).value = 'SELL OUT T/O';
    ws.getCell(6, col).value = ay.en;
    col += 5;
  }

  const siUnitStart = col;
  ws.getCell(5, siUnitStart).value = 'SELL IN UNIT';
  col = siUnitStart + 5;
  for (const ay of AYLAR) {
    ws.getCell(5, col).value = 'SELL IN UNIT';
    ws.getCell(6, col).value = ay.en;
    col += 5;
  }

  const siToStart = col;
  ws.getCell(5, siToStart).value = 'SELL IN T/O';
  col = siToStart + 5;
  for (const ay of AYLAR) {
    ws.getCell(5, col).value = 'SELL IN T/O';
    ws.getCell(6, col).value = ay.en;
    col += 5;
  }

  rows.forEach((item, idx) => {
    const r = PRODUCT_START_ROW + idx;
    const p = item.product;
    ws.getCell(r, 1).value = p.durum;
    ws.getCell(r, 2).value = p.lansmanTarihi || '';
    ws.getCell(r, 3).value = p.aks || '';
    ws.getCell(r, 4).value = p.commLine || '';
    ws.getCell(r, 5).value = p.productHierarchy || '';
    ws.getCell(r, 6).value = p.urun || '';
    ws.getCell(r, 7).value = p.cinsiyet || '';
    ws.getCell(r, 8).value = p.barkod1 || '';
    ws.getCell(r, 9).value = p.referans1 || '';
    ws.getCell(r, 10).value = p.barkod2 || '';
    ws.getCell(r, 11).value = p.referans2 || '';
    ws.getCell(r, 12).value = p.bayiDurum || '';
    ws.getCell(r, 13).value = p.abc || '';
    ws.getCell(r, 15).value = item.indexYtd;
    ws.getCell(r, 16).value = item.index;

    // YTD SO
    ws.getCell(r, 17).value = item.ytd.soActual;
    ws.getCell(r, 18).value = item.ytd.soForecast;

    let c = 22;
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m];
      ws.getCell(r, c).value = mon.soActual;
      ws.getCell(r, c + 1).value = mon.soForecast;
      ws.getCell(r, c + 2).value = item.index;
      c += 5;
    }

    // SO T/O YTD placeholder then months
    c = soToStart;
    ws.getCell(r, c).value = item.ytd.soActual; // ciro ytd approx skipped
    c = soToStart + 5;
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m];
      ws.getCell(r, c).value = mon.soActualCiro;
      ws.getCell(r, c + 1).value = mon.soForecastCiro;
      c += 5;
    }

    c = siUnitStart;
    ws.getCell(r, c).value = item.ytd.siActual;
    ws.getCell(r, c + 1).value = item.ytd.siForecast;
    c = siUnitStart + 5;
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m];
      ws.getCell(r, c).value = mon.siActual;
      ws.getCell(r, c + 1).value = mon.siForecast;
      c += 5;
    }

    c = siToStart;
    ws.getCell(r, c).value = 0;
    c = siToStart + 5;
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m];
      ws.getCell(r, c).value = mon.siActualCiro;
      ws.getCell(r, c + 1).value = mon.siForecastCiro;
      c += 5;
    }
  });

  return ws;
}

function writeLansmanSheet(wb, plans, bayiler) {
  const ws = wb.addWorksheet('LANSMAN');
  ws.getCell('P8').value = 0.8;
  ws.getCell(8, 1).value = 'DURUM';
  ws.getCell(8, 6).value = 'ÜRÜN';
  ws.getCell(8, 8).value = 'BARKOD-1';
  ws.getCell(8, 9).value = 'REFERANS-1';
  ws.getCell(8, 14).value = 'Depo kalan (%20)';
  ws.getCell(8, 15).value = 'Lansman Adet';
  ws.getCell(8, 16).value = 0.8;

  let col = 17;
  ws.getCell(5, col).value = 'TOTAL';
  ws.getCell(6, col).value = 'SELL IN UNIT @ 2027';
  for (const ay of AYLAR) {
    ws.getCell(8, col).value = ay.tr;
    col++;
  }

  const bayiStarts = {};
  for (const bayi of bayiler) {
    bayiStarts[bayi] = col;
    ws.getCell(5, col).value = bayi;
    ws.getCell(6, col).value = 'SELL IN UNIT @ 2027';
    for (const ay of AYLAR) {
      ws.getCell(8, col).value = ay.tr;
      col++;
    }
  }

  plans.forEach((plan, idx) => {
    const r = PRODUCT_START_ROW + idx;
    const p = plan.product;
    ws.getCell(r, 1).value = p.durum;
    ws.getCell(r, 2).value = plan.lansmanTarihi || '';
    ws.getCell(r, 6).value = p.urun;
    ws.getCell(r, 8).value = p.barkod1;
    ws.getCell(r, 9).value = p.referans1;
    ws.getCell(r, 15).value = plan.lansmanAdet;
    ws.getCell(r, 16).value = plan.ratio;
    // Dağıtılan %80 aylık toplamda; depo kalan = %20 (bayilere yazılmaz)
    ws.getCell(r, 14).value = plan.depoKalan != null ? plan.depoKalan : 0;

    for (let m = 1; m <= 12; m++) {
      let total = 0;
      for (const bayi of bayiler) total += (plan.byBayiMonth[bayi] && plan.byBayiMonth[bayi][m]) || 0;
      ws.getCell(r, 16 + m).value = total;
    }

    for (const bayi of bayiler) {
      const start = bayiStarts[bayi];
      for (let m = 1; m <= 12; m++) {
        ws.getCell(r, start + m - 1).value = (plan.byBayiMonth[bayi] && plan.byBayiMonth[bayi][m]) || 0;
      }
    }
  });
}

function writePricingSheet(wb, catalog, pricesByRef, cfg) {
  const ws = wb.addWorksheet('SRP,WHS');
  ws.getCell('Q5').value = cfg.zam1.factor;
  ws.getCell('V5').value = cfg.zam2.factor;
  ws.getCell(8, 1).value = 'DURUM';
  ws.getCell(8, 6).value = 'ÜRÜN';
  ws.getCell(8, 8).value = 'BARKOD-1';
  ws.getCell(8, 9).value = 'REFERANS-1';
  ws.getCell(8, 15).value = '2026 PSF';
  for (let m = 1; m <= 12; m++) ws.getCell(8, 15 + m).value = `2027-${String(m).padStart(2, '0')}`;
  ws.getCell(8, 29).value = '2026 WHS';
  for (let m = 1; m <= 12; m++) ws.getCell(8, 29 + m).value = `WHS-2027-${m}`;

  catalog.forEach((p, idx) => {
    const r = PRODUCT_START_ROW + idx;
    const key = p.referans1 || p.barkod1;
    const prices = pricesByRef[key] || { psf: {}, whs: {} };
    ws.getCell(r, 1).value = p.durum;
    ws.getCell(r, 6).value = p.urun;
    ws.getCell(r, 8).value = p.barkod1;
    ws.getCell(r, 9).value = p.referans1;
    ws.getCell(r, 15).value = p.psf2026 || 0;
    for (let m = 1; m <= 12; m++) ws.getCell(r, 15 + m).value = prices.psf[m] || 0;
    ws.getCell(r, 29).value = p.whs2026 || 0;
    for (let m = 1; m <= 12; m++) ws.getCell(r, 29 + m).value = prices.whs[m] || 0;
  });
}

function writeSiparisSheet(wb, siparis) {
  const ws = wb.addWorksheet('SİPARİŞ');
  setHeader(ws, [
    'DURUM', 'ÜRÜN', 'BARKOD-1', 'REFERANS-1', 'ABC',
    'Depo Stok', 'Yoldaki', 'SI Forecast 3Ay', 'Sipariş Adet', 'Safety',
    'Satışa Göre İhtiyaç', 'Gelen', 'Giden', 'Karşılama %'
  ], 8);

  // aylık SI/SO / karşılama özeti sağda
  let c = 16;
  for (const ay of AYLAR) {
    ws.getCell(7, c).value = ay.tr;
    ws.getCell(8, c).value = 'SO';
    ws.getCell(8, c + 1).value = 'SI';
    ws.getCell(8, c + 2).value = 'Gelen';
    ws.getCell(8, c + 3).value = 'Giden';
    ws.getCell(8, c + 4).value = '%';
    c += 5;
  }

  siparis.forEach((item, idx) => {
    const r = PRODUCT_START_ROW + idx;
    const p = item.product;
    const prim = item.primary || {};
    ws.getCell(r, 1).value = p.durum;
    ws.getCell(r, 2).value = p.urun;
    ws.getCell(r, 3).value = p.barkod1;
    ws.getCell(r, 4).value = p.referans1;
    ws.getCell(r, 5).value = p.abc;
    ws.getCell(r, 6).value = item.stok.depoStok || 0;
    ws.getCell(r, 7).value = item.stok.yoldaki || 0;
    ws.getCell(r, 8).value = prim.needForecast || 0;
    ws.getCell(r, 9).value = prim.siparisAdet || 0;
    ws.getCell(r, 10).value = prim.safetyAdet || 0;
    ws.getCell(r, 11).value = prim.siparisSalesBased || 0;
    ws.getCell(r, 12).value = prim.gelen || 0;
    ws.getCell(r, 13).value = prim.giden || 0;
    ws.getCell(r, 14).value = prim.karsilamaPct || 0;

    let col = 16;
    for (let m = 1; m <= 12; m++) {
      const ord = item.orders[m];
      ws.getCell(r, col).value = item.months[m].soForecast;
      ws.getCell(r, col + 1).value = item.months[m].siForecast;
      ws.getCell(r, col + 2).value = ord.gelen;
      ws.getCell(r, col + 3).value = ord.giden;
      ws.getCell(r, col + 4).value = ord.karsilamaPct;
      col += 5;
    }
  });
}

function writeSipOzet(wb, rows) {
  const ws = wb.addWorksheet('SİP. ÖZET');
  setHeader(ws, [
    'Faturalama Ayı', 'OCD', 'Referans', 'Barkod', 'Ürün Adı', 'Sektör', 'Sektör1', 'Exwork', 'Adet', 'Euro'
  ]);
  (rows || []).forEach((r, i) => {
    const euro = (r.adet || 0) * (r.exwork || 0);
    ws.getRow(i + 2).values = [
      r.faturaAy, r.ocd, r.referans, r.barkod, r.urunAdi, r.sektor, r.sektor1, r.exwork, r.adet, euro
    ];
  });
}

function writeOzet(wb, ozet, bayiler) {
  const ws = wb.addWorksheet('ÖZET');
  ws.getCell('B2').value = 'T/O';
  AYLAR.forEach((ay, i) => { ws.getCell(2, 4 + i).value = ay.tr; });
  ws.getCell(2, 16).value = 'TOPLAM';

  let row = 3;
  const writeBlock = (label, metric) => {
    for (const bayi of [...bayiler, 'TOTAL']) {
      if (!ozet[metric][bayi]) continue;
      ws.getCell(row, 2).value = bayi;
      ws.getCell(row, 3).value = 'SELL-IN';
      let sum = 0;
      for (let m = 1; m <= 12; m++) {
        const v = ozet[metric][bayi].sellIn[m] || 0;
        ws.getCell(row, 3 + m).value = v;
        sum += v;
      }
      ws.getCell(row, 16).value = sum;
      row++;

      ws.getCell(row, 3).value = 'LANSMAN';
      sum = 0;
      for (let m = 1; m <= 12; m++) {
        const v = ozet[metric][bayi].lansman[m] || 0;
        ws.getCell(row, 3 + m).value = v;
        sum += v;
      }
      ws.getCell(row, 16).value = sum;
      row++;

      ws.getCell(row, 3).value = 'SELL-OUT';
      sum = 0;
      for (let m = 1; m <= 12; m++) {
        const v = ozet[metric][bayi].sellOut[m] || 0;
        ws.getCell(row, 3 + m).value = v;
        sum += v;
      }
      ws.getCell(row, 16).value = sum;
      row++;
    }
  };

  writeBlock('T/O', 'to');
  row += 2;
  ws.getCell(row, 2).value = 'UNIT';
  row++;
  writeBlock('UNIT', 'unit');
}

function writeTotal(wb, totalRows) {
  const ws = wb.addWorksheet('TOTAL');
  setHeader(ws, [
    'DURUM', 'LANSMAN TARİHİ', 'AKS', 'COMM LINE', 'ÜRÜN', 'BARKOD-1', 'REFERANS-1', 'ABC', 'Index'
  ], 8);
  let col = 10;
  for (const ay of AYLAR) {
    ws.getCell(6, col).value = ay.en;
    ws.getCell(8, col).value = 'SO 2026';
    ws.getCell(8, col + 1).value = 'SO 2027';
    ws.getCell(8, col + 2).value = 'SI 2027';
    ws.getCell(8, col + 3).value = 'LANSMAN';
    col += 4;
  }

  totalRows.forEach((item, idx) => {
    const r = PRODUCT_START_ROW + idx;
    const p = item.product;
    ws.getCell(r, 1).value = p.durum;
    ws.getCell(r, 5).value = p.urun;
    ws.getCell(r, 6).value = p.barkod1;
    ws.getCell(r, 7).value = p.referans1;
    ws.getCell(r, 8).value = p.abc;
    ws.getCell(r, 9).value = item.index;
    let c = 10;
    for (let m = 1; m <= 12; m++) {
      ws.getCell(r, c).value = item.months[m].soActual;
      ws.getCell(r, c + 1).value = item.months[m].soForecast;
      ws.getCell(r, c + 2).value = item.months[m].siForecast;
      ws.getCell(r, c + 3).value = item.months[m].lansmanUnit;
      c += 4;
    }
  });
}

function writeAySira(wb) {
  const ws = wb.addWorksheet('Ay_Sıra');
  AYLAR.forEach((ay, i) => {
    ws.getCell(i + 2, 1).value = ay.tr;
    ws.getCell(i + 2, 2).value = ay.no;
  });
}

/**
 * Engine sonucundan tam workbook üretir.
 */
async function writeForecastWorkbook(result, outputPath) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Arcon Forecast Engine';
  wb.created = new Date();

  const bayiler = Object.keys(result.bayiForecasts);

  writeOzet(wb, result.ozet, bayiler.filter((b) => b !== 'TOTAL'));
  writeTotal(wb, result.total);

  for (const bayi of bayiler) {
    writeBayiSheet(wb, bayi, result.bayiForecasts[bayi], result.indexes[bayi]);
  }

  writeLansmanSheet(wb, result.lansmanPlans, bayiler);
  writePricingSheet(wb, result.catalog, result.pricesByRef, result.config);
  writeSiparisSheet(wb, result.siparis);
  writeSipOzet(wb, result.raw.sipOzet);
  writeIndexSheet(wb, 'INDEX DATA', result.raw.indexData, 'SO Adet');
  writeIndexSheet(wb, 'INDEX DATA SI', result.raw.indexDataSi, 'SI Adet');
  writeSalesSo(wb, result.raw.so2026);
  writeSalesSi(wb, result.raw.si2026);
  writeAySira(wb);

  // boş 2027 actual sheetleri
  wb.addWorksheet('SO 2027');
  wb.addWorksheet('SI 2027');

  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}

module.exports = { writeForecastWorkbook };
