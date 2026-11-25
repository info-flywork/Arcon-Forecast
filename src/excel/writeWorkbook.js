'use strict';

const fs = require('fs');
const path = require('path');
const { AYLAR, PRODUCT_START_ROW, SECTIONS, monthBlockStart } = require('./sheetMaps');
const { loadTemplate, getTemplatePath } = require('./loadTemplate');
const { isGrey, sortAktifThenGrey } = require('../engine/greyStock');

const GREY_FONT = { color: { argb: 'FF808080' } };
const GREY_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF0F0F0' }
};

function styleGreyMetaRow(ws, row, maxCol = 14) {
  for (let c = 1; c <= maxCol; c++) {
    const cell = ws.getCell(row, c);
    cell.font = { ...(cell.font || {}), ...GREY_FONT };
    cell.fill = GREY_FILL;
  }
}

function num(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

/** Başlık satırını kalın yazar (DURUM, LANSMAN TARİHİ, AKS …) */
function boldHeaderRow(ws, rowNum = 8, maxCol = 30) {
  if (!ws) return;
  const row = ws.getRow(rowNum);
  const last = Math.max(row.cellCount || 0, maxCol);
  for (let c = 1; c <= last; c++) {
    const cell = ws.getCell(rowNum, c);
    if (cell.value == null || cell.value === '') continue;
    cell.font = { ...(cell.font || {}), bold: true };
  }
  row.font = { ...(row.font || {}), bold: true };
}

/** ExcelJS şablon kaydında shared formula master hatasını önler */
function breakSharedFormulas(wb) {
  wb.eachSheet((ws) => {
    ws.eachRow((row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const v = cell.value;
        if (!v || typeof v !== 'object') return;
        if (v.sharedFormula != null || v.shareType) {
          if (v.formula) cell.value = { formula: v.formula, result: v.result };
          else if (v.result != null) cell.value = v.result;
          else cell.value = null;
        }
      });
    });
  });
}

function writeTable(ws, headers, rows, mapRow) {
  if (!ws) return;
  const keepRows = rows.length + 1;
  const oldCount = ws.rowCount || 1;
  headers.forEach((h, i) => { ws.getCell(1, i + 1).value = h; });
  rows.forEach((item, i) => {
    const vals = mapRow(item);
    const r = i + 2;
    // eski satırı temizle
    for (let c = 1; c <= Math.max(headers.length, 30); c++) ws.getCell(r, c).value = null;
    vals.forEach((v, c) => { ws.getCell(r, c + 1).value = v; });
  });
  for (let r = keepRows + 1; r <= oldCount; r++) {
    for (let c = 1; c <= Math.max(headers.length, 30); c++) ws.getCell(r, c).value = null;
  }
}

function buildRefRowMap(ws, refCol = 9, startRow = PRODUCT_START_ROW) {
  const map = new Map();
  if (!ws) return map;
  const max = Math.max(ws.rowCount || 0, startRow);
  for (let r = startRow; r <= max; r++) {
    const ref = String(ws.getCell(r, refCol).value || '').trim();
    const barkod = String(ws.getCell(r, 8).value || '').trim();
    if (ref) map.set(ref, r);
    if (barkod) map.set(barkod, r);
  }
  return map;
}

function nextFreeRow(ws, startRow = PRODUCT_START_ROW) {
  let r = Math.max(ws.rowCount || startRow, startRow);
  while (r >= startRow) {
    const has =
      ws.getCell(r, 6).value ||
      ws.getCell(r, 8).value ||
      ws.getCell(r, 9).value;
    if (has) return r + 1;
    r--;
  }
  return startRow;
}

function writeProductMeta(ws, row, p) {
  ws.getCell(row, 1).value = p.durum || 'AKTİF';
  ws.getCell(row, 2).value = p.lansmanTarihi || '';
  ws.getCell(row, 3).value = p.aks || '';
  ws.getCell(row, 4).value = p.commLine || '';
  ws.getCell(row, 5).value = p.productHierarchy || '';
  ws.getCell(row, 6).value = p.urun || '';
  ws.getCell(row, 7).value = p.cinsiyet || '';
  ws.getCell(row, 8).value = p.barkod1 || '';
  ws.getCell(row, 9).value = p.referans1 || '';
  ws.getCell(row, 10).value = p.barkod2 || '';
  ws.getCell(row, 11).value = p.referans2 || '';
  ws.getCell(row, 12).value = p.bayiDurum || '';
  ws.getCell(row, 13).value = p.abc || '';
}

function writeMonthBlock(ws, row, startCol, actual, forecast, indexVal, actual2) {
  ws.getCell(row, startCol).value = num(actual);
  ws.getCell(row, startCol + 1).value = num(forecast);
  ws.getCell(row, startCol + 2).value = num(indexVal);
  if (actual2 != null) {
    ws.getCell(row, startCol + 3).value = num(actual2);
    ws.getCell(row, startCol + 4).value = num(indexVal);
  }
}

function fillBayiSheet(ws, bayiName, rows, cfg) {
  if (!ws || !rows) return;
  ws.getCell('I1').value = bayiName;
  ws.getCell('M2').value = cfg.asOfMonth || 12;

  const refMap = buildRefRowMap(ws);
  let appendAt = nextFreeRow(ws);
  const ordered = sortAktifThenGrey(rows);

  for (const item of ordered) {
    const p = item.product || {};
    const key = p.referans1 || p.barkod1;
    if (!key) continue;
    let row = refMap.get(String(key).trim());
    if (!row) {
      row = appendAt++;
      refMap.set(String(key).trim(), row);
    }

    writeProductMeta(ws, row, p);
    if (isGrey(p)) styleGreyMetaRow(ws, row);
    ws.getCell(row, 15).value = num(item.indexYtd);
    ws.getCell(row, 16).value = num(item.index);

    // YTD SO unit Q/R
    writeMonthBlock(ws, row, SECTIONS.soUnit.ytdStart, item.ytd.soActual, item.ytd.soForecast, item.index, null);
    ws.getCell(row, SECTIONS.soUnit.ytdStart + 3).value = 0;
    ws.getCell(row, SECTIONS.soUnit.ytdStart + 4).value = num(item.index);

    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.soUnit.monthStart, m - 1);
      writeMonthBlock(ws, row, c, mon.soActual, mon.soForecast, item.index, mon.soActualFy || 0);
    }

    writeMonthBlock(ws, row, SECTIONS.soTo.ytdStart, item.ytd.soActualCiro || 0, item.ytd.soForecastCiro || 0, item.index, null);
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.soTo.monthStart, m - 1);
      writeMonthBlock(ws, row, c, mon.soActualCiro, mon.soForecastCiro, item.index, 0);
    }

    writeMonthBlock(ws, row, SECTIONS.siUnit.ytdStart, item.ytd.siActual, item.ytd.siForecast, item.index, null);
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.siUnit.monthStart, m - 1);
      writeMonthBlock(ws, row, c, mon.siActual, mon.siForecast, item.index, mon.siActualFy || 0);
    }

    writeMonthBlock(ws, row, SECTIONS.siTo.ytdStart, item.ytd.siActualCiro || 0, item.ytd.siForecastCiro || 0, item.index, null);
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.siTo.monthStart, m - 1);
      writeMonthBlock(ws, row, c, mon.siActualCiro, mon.siForecastCiro, item.index, 0);
    }
  }
}

function fillOzet(ws, ozet, bayiler) {
  if (!ws || !ozet) return;
  const preferred = ['BEYMEN', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER', 'BOYNER'];
  const selected = new Set(bayiler);
  const order = [...preferred.filter((b) => selected.has(b)), 'TOTAL'];

  const writeMetricBlock = (startRow, metric) => {
    let row = startRow;
    for (const bayi of order) {
      const block = ozet[metric] && ozet[metric][bayi];
      if (!block) {
        row += 3;
        continue;
      }
      ws.getCell(row, 2).value = bayi;
      const kinds = [
        ['SELL-IN', block.sellIn],
        ['LANSMAN', block.lansman],
        ['SELL-OUT', block.sellOut]
      ];
      for (const [label, series] of kinds) {
        ws.getCell(row, 3).value = label;
        let sum = 0;
        for (let m = 1; m <= 12; m++) {
          const v = num(series && series[m]);
          ws.getCell(row, 3 + m).value = v;
          sum += v;
        }
        ws.getCell(row, 16).value = sum;
        row++;
      }
    }
  };

  ws.getCell('B2').value = 'T/O';
  AYLAR.forEach((ay, i) => { ws.getCell(2, 4 + i).value = ay.tr; });
  ws.getCell(2, 16).value = 'TOPLAM';
  writeMetricBlock(3, 'to');

  ws.getCell('B24').value = 'UNIT';
  writeMetricBlock(25, 'unit');
}

function fillTotal(ws, totalRows, bayiForecasts) {
  if (!ws) return;
  ws.getCell('M2').value = 12;
  const refMap = buildRefRowMap(ws);
  let appendAt = nextFreeRow(ws);
  const ordered = sortAktifThenGrey(totalRows || []);

  for (const item of ordered) {
    const p = item.product || {};
    const key = p.referans1 || p.barkod1;
    if (!key) continue;
    let row = refMap.get(String(key).trim());
    if (!row) {
      row = appendAt++;
      refMap.set(String(key).trim(), row);
    }
    writeProductMeta(ws, row, p);
    if (isGrey(p)) styleGreyMetaRow(ws, row);
    ws.getCell(row, 16).value = num(item.index);

    // TOTAL sheet: same block layout as bayi (sums already in item)
    writeMonthBlock(ws, row, SECTIONS.soUnit.ytdStart, item.ytd?.soActual || 0, item.ytd?.soForecast || 0, item.index, null);
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.soUnit.monthStart, m - 1);
      writeMonthBlock(ws, row, c, mon.soActual, mon.soForecast, item.index, 0);
      // also expose lansman in Actual2027 slot if present
      if (mon.lansmanUnit) ws.getCell(row, c + 3).value = num(mon.lansmanUnit);
    }

    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.siUnit.monthStart, m - 1);
      writeMonthBlock(ws, row, c, mon.siActual, mon.siForecast, item.index, 0);
    }
  }
}

function fillLansman(ws, plans, bayiler) {
  if (!ws) return;
  ws.getCell(8, 16).value = 0.8;
  const refMap = buildRefRowMap(ws);
  let appendAt = nextFreeRow(ws);

  const bayiStarts = {
    BEYMEN: 41,
    COMMUNITE: 65,
    SEVİL: 89,
    SEPHORA: 113,
    DİĞER: 137
  };

  for (const plan of plans || []) {
    const p = plan.product || {};
    const key = p.referans1 || p.barkod1;
    if (!key) continue;
    let row = refMap.get(String(key).trim());
    if (!row) {
      row = appendAt++;
      refMap.set(String(key).trim(), row);
    }
    writeProductMeta(ws, row, p);
    ws.getCell(row, 2).value = plan.lansmanTarihi || p.lansmanTarihi || '';
    ws.getCell(row, 15).value = num(plan.lansmanAdet);
    ws.getCell(row, 16).value = num(plan.ratio || 0.8);

    for (let m = 1; m <= 12; m++) {
      let total = 0;
      for (const b of bayiler) total += (plan.byBayiMonth[b] && plan.byBayiMonth[b][m]) || 0;
      ws.getCell(row, 16 + m).value = total; // TOTAL unit Q..
    }

    for (const b of bayiler) {
      const start = bayiStarts[b];
      if (!start) continue;
      for (let m = 1; m <= 12; m++) {
        ws.getCell(row, start + m - 1).value = (plan.byBayiMonth[b] && plan.byBayiMonth[b][m]) || 0;
      }
    }
  }
}

function fillPricing(ws, catalog, pricesByRef, cfg) {
  if (!ws) return;
  if (cfg.zam1 && cfg.zam1.factor != null) ws.getCell('Q5').value = cfg.zam1.factor;
  if (cfg.zam2 && cfg.zam2.factor != null) ws.getCell('V5').value = cfg.zam2.factor;

  const refMap = buildRefRowMap(ws);
  let appendAt = nextFreeRow(ws);
  for (const p of catalog || []) {
    const key = p.referans1 || p.barkod1;
    if (!key) continue;
    let row = refMap.get(String(key).trim());
    if (!row) {
      row = appendAt++;
      refMap.set(String(key).trim(), row);
    }
    writeProductMeta(ws, row, p);
    const prices = pricesByRef[key] || { psf: {}, whs: {} };
    ws.getCell(row, 15).value = num(p.psf2026);
    for (let m = 1; m <= 12; m++) ws.getCell(row, 15 + m).value = num(prices.psf[m]);
    ws.getCell(row, 29).value = num(p.whs2026);
    for (let m = 1; m <= 12; m++) ws.getCell(row, 29 + m).value = num(prices.whs[m]);
  }
}

/** SİP. ÖZET — şablon başlık R2, veri R3+ (R1 özet formülleri korunur) */
function fillSipOzet(ws, rows) {
  if (!ws) return;
  const start = 3;
  const list = rows || [];
  const oldCount = Math.max(ws.rowCount || start, start);
  list.forEach((r, i) => {
    const row = start + i;
    const vals = [
      r.faturaAy,
      r.ocd,
      r.referans,
      r.barkod,
      r.urunAdi,
      r.sektor,
      r.sektor1,
      r.exwork,
      r.adet,
      num(r.adet) * num(r.exwork)
    ];
    vals.forEach((v, c) => {
      ws.getCell(row, c + 1).value = v;
    });
  });
  for (let row = start + list.length; row <= oldCount; row++) {
    for (let c = 1; c <= 10; c++) ws.getCell(row, c).value = null;
  }
}

function fillSiparis(ws, siparis) {
  if (!ws) return;
  const refMap = buildRefRowMap(ws, 4, PRODUCT_START_ROW);
  let appendAt = nextFreeRow(ws);
  sortAktifThenGrey(siparis || []).forEach((item) => {
    const p = item.product || {};
    const key = p.referans1 || p.barkod1;
    if (!key) return;
    let row = refMap.get(String(key).trim());
    if (!row) {
      row = appendAt++;
      refMap.set(String(key).trim(), row);
    }
    const prim = item.primary || {};
    ws.getCell(row, 1).value = p.durum || 'AKTİF';
    ws.getCell(row, 2).value = p.urun || '';
    ws.getCell(row, 3).value = p.barkod1 || '';
    ws.getCell(row, 4).value = p.referans1 || '';
    ws.getCell(row, 5).value = p.abc || '';
    ws.getCell(row, 6).value = num(item.stok && item.stok.depoStok);
    ws.getCell(row, 7).value = num(item.stok && item.stok.yoldaki);
    ws.getCell(row, 8).value = num(prim.needForecast);
    ws.getCell(row, 9).value = num(prim.siparisAdet);
    ws.getCell(row, 10).value = num(prim.safetyAdet);
    ws.getCell(row, 11).value = num(prim.siparisSalesBased);
    ws.getCell(row, 12).value = num(prim.gelen);
    ws.getCell(row, 13).value = num(prim.giden);
    ws.getCell(row, 14).value = num(prim.karsilamaPct);
    if (isGrey(p)) styleGreyMetaRow(ws, row, 14);
  });
}

/**
 * Sisley şablonunu yükleyip motor çıktısıyla doldurur (sheet/kolon yapısı korunur).
 */
async function writeForecastWorkbook(result, outputPath) {
  // Şablonu kopyala → yapıyı birebir koru, sonra doldur
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.copyFileSync(getTemplatePath(), outputPath);
  const wb = await loadTemplate(outputPath);
  breakSharedFormulas(wb);

  const cfg = result.config || {};
  const bayiler = Object.keys(result.bayiForecasts || {});
  const raw = result.raw || {};

  writeTable(
    wb.getWorksheet('INDEX DATA'),
    ['Yıl', 'Ay Sıra', 'Arcon Marka', 'Bayi', 'Arcon Barkod', 'Arcon Referans', 'SO Adet'],
    raw.indexData || [],
    (r) => [r.yil, r.aySira, r.marka, r.bayi, r.barkod, r.referans, r.adet]
  );

  writeTable(
    wb.getWorksheet('INDEX DATA SI'),
    ['Yıl', 'Ay Sıra', 'Arcon Marka', 'Bayi', 'Arcon Barkod', 'Arcon Referans', 'SI Adet'],
    raw.indexDataSi || [],
    (r) => [r.yil, r.aySira, r.marka, r.bayi, r.barkod, r.referans, r.adet]
  );

  writeTable(
    wb.getWorksheet('SO 2026'),
    ['Bayi', 'Ürün Adı', 'Arcon Referans', 'Arcon Barkod', 'Adet', 'Ciro Kdv Dahil', 'Ciro Kdv Hariç', 'Mağaza', 'Mağaza Kod', 'Ay Sıra', 'Ay', 'Yıl', 'Arcon Marka'],
    raw.so2026 || [],
    (r) => [r.bayi, '', r.referans, r.barkod, r.adet, r.ciro, r.ciro, '', '', r.aySira, '', r.yil, r.marka]
  );

  writeTable(
    wb.getWorksheet('SI 2026'),
    ['FİRMA', 'FATURA TARİHİ', 'YIL', 'FATURA AYI', 'AY', 'FATURA NO', 'C/H KODU', 'C/H ÜNVANI', 'C/H ÜNVANI', 'STOK KODU', 'STOK ADI', 'MARKA', '', '', '', '', '', '', 'SATIŞ MİKTARI', 'İADE MİKTARI', 'NET MİKTAR', 'SATIŞ TUTARI', 'İADE TUTARI', 'NET TUTAR', 'BARKODU'],
    raw.si2026 || [],
    (r) => {
      const row = new Array(25).fill('');
      row[0] = 'ARCON';
      row[2] = r.yil;
      row[4] = r.aySira;
      row[8] = r.bayi;
      row[9] = r.referans;
      row[11] = r.marka;
      row[20] = r.adet;
      row[23] = r.ciro;
      row[24] = r.barkod;
      return row;
    }
  );

  // SİP. ÖZET: şablon R2 başlık, veri R3’ten — writeTable kullanma (R1 formülleri bozulmasın)
  fillSipOzet(wb.getWorksheet('SİP. ÖZET'), raw.sipOzet || []);

  // 2027 actual kaynakları (şimdilik boş bırak)

  for (const bayi of bayiler) {
    const ws = wb.getWorksheet(bayi);
    if (!ws) continue;
    fillBayiSheet(ws, bayi, result.bayiForecasts[bayi], cfg);
  }

  fillOzet(wb.getWorksheet('ÖZET'), result.ozet, bayiler);
  fillTotal(wb.getWorksheet('TOTAL'), result.total, result.bayiForecasts);
  fillLansman(wb.getWorksheet('LANSMAN'), result.lansmanPlans, bayiler);
  fillPricing(wb.getWorksheet('SRP,WHS'), result.catalog, result.pricesByRef, cfg);
  fillSiparis(wb.getWorksheet('SİPARİŞ'), result.siparis);

  // Ürün sheet başlıkları (satır 8) kalın
  const headerSheets = [
    'TOTAL', 'BEYMEN', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER', 'BOYNER',
    'LANSMAN', 'SRP,WHS', 'SİPARİŞ'
  ];
  for (const name of headerSheets) {
    const ws = wb.getWorksheet(name);
    if (ws) boldHeaderRow(ws, 8, 280);
  }
  const ozet = wb.getWorksheet('ÖZET');
  if (ozet) boldHeaderRow(ozet, 2, 20);

  // Küçük metin logosunu temizle; görsel openpyxl ile eklenecek (doğru boyut)
  const logoSheets = [
    'TOTAL', 'BEYMEN', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER', 'BOYNER',
    'LANSMAN', 'SRP,WHS', 'SİPARİŞ'
  ];
  for (const name of logoSheets) {
    const ws = wb.getWorksheet(name);
    if (!ws) continue;
    for (const addr of ['A1', 'B1', 'C1', 'A2', 'B2', 'C2', 'A3', 'B3', 'C3']) {
      const cell = ws.getCell(addr);
      if (cell.value && /ARCON|★|⭐/i.test(String(cell.value))) cell.value = null;
    }
  }

  await wb.xlsx.writeFile(outputPath);
  embedArconLogo(outputPath, logoSheets);
  return outputPath;
}

/** Büyük ARCON + turuncu yıldız logosunu sheet sol üstüne yerleştirir */
function embedArconLogo(xlsxPath, sheetNames) {
  const logoPath = path.join(__dirname, '../../templates/arcon-logo.png');
  if (!fs.existsSync(logoPath)) return;
  try {
    const { spawnSync } = require('child_process');
    const script = `
import openpyxl
from openpyxl.drawing.image import Image as XLImage
import sys
path, logo = sys.argv[1], sys.argv[2]
sheets = sys.argv[3].split(',')
wb = openpyxl.load_workbook(path)
for name in sheets:
    if name not in wb.sheetnames: continue
    ws = wb[name]
    ws._images = []
    img = XLImage(logo)
    img.width = 320
    img.height = 56
    img.anchor = 'A1'
    ws.add_image(img)
wb.save(path)
print('logo-ok', len(sheets))
`;
    const r = spawnSync('python3', ['-c', script, xlsxPath, logoPath, sheetNames.join(',')], {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024
    });
    if (r.status !== 0) {
      console.warn('ARCON logo eklenemedi:', r.stderr || r.stdout);
    }
  } catch (err) {
    console.warn('ARCON logo eklenemedi:', err.message);
  }
}

module.exports = { writeForecastWorkbook };
