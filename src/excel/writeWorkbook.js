'use strict';

const { mergeLansmanIntoRows } = require('../engine/lansmanMerge');

const fs = require('fs');
const path = require('path');
const { AYLAR, PRODUCT_START_ROW, SECTIONS, LANSMAN, SIPARIS, PRICING, monthBlockStart } = require('./sheetMaps');
const { loadTemplate, getTemplatePath } = require('./loadTemplate');
const { isGrey, sortAktifThenGrey } = require('../engine/greyStock');
const { filterSipOzetLansman } = require('../engine/sipOzetFilter');
const {
  indexRatio,
  siparisEuro,
  sipOzetToplam,
  srpTsfPsf,
  TEMPLATE_CONSTANTS
} = require('../engine/formulas');

/** Şablon DELİST/GRİ: satır boyu koyu gri (#A6A6A6) */
const GREY_FONT = { color: { argb: 'FF111111' } };
const GREY_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFA6A6A6' }
};
/** Şablon lansman (DURUM=L): yeşil #C5E0B3 */
const LANSMAN_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFC5E0B3' }
};

function isLansmanDurum(p) {
  const d = String((p && p.durum) || '')
    .trim()
    .toLocaleUpperCase('tr-TR');
  return d === 'L' || d === 'LANSMAN';
}

/** Şablon gri satır: meta + veri kolonları */
function styleGreyMetaRow(ws, row, maxCol = 280) {
  for (let c = 1; c <= maxCol; c++) {
    const cell = ws.getCell(row, c);
    cell.font = { ...(cell.font || {}), ...GREY_FONT };
    cell.fill = GREY_FILL;
  }
}

function styleLansmanRow(ws, row, maxCol = 280) {
  for (let c = 1; c <= maxCol; c++) {
    const cell = ws.getCell(row, c);
    cell.fill = LANSMAN_FILL;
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

/**
 * Şablon ay/YTD bloğu (değer = formül sonucu; logo/openpyxl cached result’ı siler):
 * Actual | Forecast=ROUND(IF($A="AKTİF",Actual*$P/100,0)) | Index | ActualFY | Index=IFERROR(ActualFY/Forecast*100,"-")
 */
function writeMonthBlock(ws, row, startCol, actual, forecast, indexVal, actual2, opts = {}) {
  const grey = !!opts.grey;
  const fc = num(forecast);

  ws.getCell(row, startCol).value = num(actual);
  // Şablon: ROUND(IFERROR(IF($A="AKTİF",V*$P/100,0),0),0) → motor zaten aynı mantıkla fc üretir
  ws.getCell(row, startCol + 1).value = fc;
  // Orta indeks: şablonda gri / sıfır forecast → "-"
  ws.getCell(row, startCol + 2).value = grey || fc === 0 ? '-' : num(indexVal);

  if (actual2 != null) {
    ws.getCell(row, startCol + 3).value = num(actual2);
    // Şablon: IFERROR(Y/W*100,"-")
    ws.getCell(row, startCol + 4).value = fc === 0 ? '-' : (num(actual2) / fc) * 100;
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

    const grey = isGrey(p);
    const lansman = isLansmanDurum(p);
    writeProductMeta(ws, row, p);
    // Bayi-bazlı ABC (adet): satırın kendi bayisine ait değer
    if (item.abc) ws.getCell(row, 13).value = item.abc;
    if (grey) styleGreyMetaRow(ws, row);
    else if (lansman) styleLansmanRow(ws, row);
    ws.getCell(row, 15).value = num(item.indexYtd);
    ws.getCell(row, 16).value = num(item.index);

    const blockOpts = { grey };

    // YTD SO unit Q/R/S/T/U
    // YTD: şablon SUMIFS(aylık Actual/Forecast) → motor ytd alanları
    writeMonthBlock(
      ws, row, SECTIONS.soUnit.ytdStart,
      item.ytd.soActual, item.ytd.soForecast,
      item.ytd.soIndex != null ? item.ytd.soIndex : item.index,
      0, blockOpts
    );

    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.soUnit.monthStart, m - 1);
      writeMonthBlock(
        ws, row, c, mon.soActual, mon.soForecast,
        mon.soIndex != null ? mon.soIndex : indexRatio(mon.soForecast, mon.soActual),
        mon.soActualFy || 0, blockOpts
      );
    }

    writeMonthBlock(
      ws, row, SECTIONS.soTo.ytdStart,
      item.ytd.soActualCiro || 0, item.ytd.soForecastCiro || 0,
      indexRatio(item.ytd.soForecastCiro, item.ytd.soActualCiro), 0, blockOpts
    );
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.soTo.monthStart, m - 1);
      writeMonthBlock(
        ws, row, c, mon.soActualCiro, mon.soForecastCiro,
        indexRatio(mon.soForecastCiro, mon.soActualCiro), 0, blockOpts
      );
    }

    writeMonthBlock(
      ws, row, SECTIONS.siUnit.ytdStart,
      item.ytd.siActual, item.ytd.siForecast,
      item.ytd.siIndex != null ? item.ytd.siIndex : item.index, 0, blockOpts
    );
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.siUnit.monthStart, m - 1);
      writeMonthBlock(
        ws, row, c, mon.siActual, mon.siForecast,
        mon.siIndex != null ? mon.siIndex : indexRatio(mon.siForecast, mon.siActual),
        mon.siActualFy || 0, blockOpts
      );
    }

    writeMonthBlock(
      ws, row, SECTIONS.siTo.ytdStart,
      item.ytd.siActualCiro || 0, item.ytd.siForecastCiro || 0,
      indexRatio(item.ytd.siForecastCiro, item.ytd.siActualCiro), 0, blockOpts
    );
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.siTo.monthStart, m - 1);
      writeMonthBlock(
        ws, row, c, mon.siActualCiro, mon.siForecastCiro,
        indexRatio(mon.siForecastCiro, mon.siActualCiro), 0, blockOpts
      );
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
    const grey = isGrey(p);
    const lansman = isLansmanDurum(p);
    writeProductMeta(ws, row, p);
    if (grey) styleGreyMetaRow(ws, row);
    else if (lansman) styleLansmanRow(ws, row);
    ws.getCell(row, 16).value = num(item.index);
    const blockOpts = { grey };

    // TOTAL sheet: same block layout as bayi (sums already in item)
    writeMonthBlock(
      ws, row, SECTIONS.soUnit.ytdStart,
      item.ytd?.soActual || 0, item.ytd?.soForecast || 0, item.index, 0, blockOpts
    );
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.soUnit.monthStart, m - 1);
      writeMonthBlock(ws, row, c, mon.soActual, mon.soForecast, item.index, 0, blockOpts);
      // also expose lansman in Actual2027 slot if present
      if (mon.lansmanUnit) ws.getCell(row, c + 3).value = num(mon.lansmanUnit);
    }

    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.siUnit.monthStart, m - 1);
      writeMonthBlock(ws, row, c, mon.siActual, mon.siForecast, item.index, 0, blockOpts);
    }
  }
}

function fillLansman(ws, plans, bayiler) {
  if (!ws) return;
  ws.getCell(8, 16).value = 0.8;
  // Eski açıklama yazısı kaldırıldı
  if (String(ws.getCell(3, 6).value || '').toLocaleLowerCase('tr-TR').indexOf('lansmanlarda') >= 0) {
    ws.getCell(3, 6).value = null;
  }

  // Sadece lansman ürünleri yazılır: şablondaki bütün ürün satırları temizlenir,
  // lansman ürünleri COMM LINE grup başlıklarıyla birlikte 10. satırdan itibaren sıralanır.
  const groupTplRow = PRODUCT_START_ROW - 1; // şablon: grup başlığı (turuncu)
  const prodTplRow = PRODUCT_START_ROW; // şablon: ürün satırı
  const lastCol = Math.max(ws.columnCount || 0, 280);
  const copyStyle = (r) => {
    const out = [];
    for (let c = 1; c <= lastCol; c++) out[c] = JSON.parse(JSON.stringify(ws.getCell(r, c).style || {}));
    return out;
  };
  const groupStyle = copyStyle(groupTplRow);
  const prodStyle = copyStyle(prodTplRow);
  const lastRow = Math.max(ws.rowCount || 0, PRODUCT_START_ROW);
  for (let r = groupTplRow; r <= lastRow; r++) {
    for (let c = 1; c <= lastCol; c++) {
      const cell = ws.getCell(r, c);
      cell.value = null;
      cell.style = JSON.parse(JSON.stringify(prodStyle[c] || {}));
    }
  }
  const lansmanPlans = (plans || []).filter((pl) => {
    const p = pl.product || {};
    return (p.referans1 || p.barkod1) && (isLansmanDurum(p) || pl.distributeTotal > 0);
  });
  const rowOf = new Map();
  let cursor = groupTplRow;
  let lastLine = null;
  for (const pl of lansmanPlans) {
    const p = pl.product || {};
    const line = String(p.commLine || p.productHierarchy || 'DİĞER').trim() || 'DİĞER';
    if (line !== lastLine) {
      lastLine = line;
      for (let c = 1; c <= lastCol; c++) ws.getCell(cursor, c).style = JSON.parse(JSON.stringify(groupStyle[c] || {}));
      ws.getCell(cursor, 6).value = line;
      cursor++;
    }
    rowOf.set(pl, cursor++);
  }

  // Şablon: TOTAL Q/AC, sonra her bayi UNIT + T/O (12’şer ay)
  const bayiStarts = { ...LANSMAN.bayiUnitStarts };
  const toOff = LANSMAN.bayiToOffset || 12;

  for (const plan of lansmanPlans) {
    const p = plan.product || {};
    const row = rowOf.get(plan);
    if (!row) continue;
    writeProductMeta(ws, row, p);
    if (isLansmanDurum(p) || plan.lansmanAdet) styleLansmanRow(ws, row);
    ws.getCell(row, 2).value = plan.lansmanTarihi || p.lansmanTarihi || '';
    ws.getCell(row, 15).value = num(plan.lansmanAdet);
    ws.getCell(row, 16).value = num(plan.ratio || 0.8);

    for (let m = 1; m <= 12; m++) {
      let total = 0;
      let totalTo = 0;
      for (const b of bayiler) {
        total += (plan.byBayiMonth[b] && plan.byBayiMonth[b][m]) || 0;
        totalTo += (plan.byBayiMonthTo && plan.byBayiMonthTo[b] && plan.byBayiMonthTo[b][m]) || 0;
      }
      ws.getCell(row, LANSMAN.totalUnitStart + m - 1).value = total;
      ws.getCell(row, LANSMAN.totalToStart + m - 1).value = totalTo || total;
    }

    for (const b of bayiler) {
      const start = bayiStarts[b];
      if (!start) continue;
      for (let m = 1; m <= 12; m++) {
        const u = (plan.byBayiMonth[b] && plan.byBayiMonth[b][m]) || 0;
        const t =
          (plan.byBayiMonthTo && plan.byBayiMonthTo[b] && plan.byBayiMonthTo[b][m]) != null
            ? plan.byBayiMonthTo[b][m]
            : u;
        ws.getCell(row, start + m - 1).value = u;
        ws.getCell(row, start + toOff + m - 1).value = t;
      }
    }
  }
}

/** SRP,WHS ay başlığı: Oca-27, Şub-27 … Ara-27 */
const SRP_AY_KISA = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
function srpMonthLabel(month1to12, year) {
  const yy = String(year != null ? year : 2027).slice(-2);
  return `${SRP_AY_KISA[month1to12 - 1]}-${yy}`;
}

function fillPricing(ws, catalog, pricesByRef, cfg) {
  if (!ws) return;
  if (cfg.zam1 && cfg.zam1.factor != null) ws.getCell('Q5').value = cfg.zam1.factor;
  if (cfg.zam2 && cfg.zam2.factor != null) ws.getCell('V5').value = cfg.zam2.factor;

  const fy = Number(cfg.forecastYear) || 2027;
  // Sadece bu sheet: ay başlıklarını kısalt (PSF P–AA, WHS AD–AO → Aralık)
  for (let m = 1; m <= 12; m++) {
    ws.getCell(8, 15 + m).value = srpMonthLabel(m, fy);
    ws.getCell(8, 29 + m).value = srpMonthLabel(m, fy);
  }
  ws.getCell(8, 15).value = '2026 PSF';
  ws.getCell(8, 29).value = '2026 WHS';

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
    // Lansman ürünü: lansman ayından önce fiyat yazılmaz (boş hücre)
    const preLaunch = (m) => !!(prices.lansman && (!prices.lansmanStart || m < prices.lansmanStart));
    for (let m = 1; m <= 12; m++) {
      ws.getCell(row, 15 + m).value = preLaunch(m) ? null : num(prices.psf[m]);
    }
    // WHS 2026 + Ocak…Aralık (AD–AO)
    ws.getCell(row, 29).value = num(p.whs2026);
    for (let m = 1; m <= 12; m++) {
      const v = prices.whs[m];
      ws.getCell(row, 29 + m).value = preLaunch(m)
        ? null
        : (v != null && v !== '' ? num(v) : num(p.whs2026));
    }

    // AW/AX/AY — şablon: TSF=AY/1.2/1.4, AX=AY/$AX$5
    const kdvFactor = num(ws.getCell('AX5').value) || TEMPLATE_CONSTANTS.psfKdvFactor;
    const tsfDiv = PRICING.tsfDivisor || TEMPLATE_CONSTANTS.tsfDivisor;
    let psfKdvDahil = num(prices.psf && (prices.psf[12] || prices.psf[1]));
    if (!psfKdvDahil) psfKdvDahil = num(prices.psf2026 || p.psf2026) || 10;
    const block =
      prices.tsf != null
        ? { tsf: prices.tsf, psfKdvSiz: prices.psfKdvSiz, psf: prices.psfKdvDahil || psfKdvDahil }
        : srpTsfPsf(psfKdvDahil, kdvFactor, tsfDiv);
    ws.getCell(row, PRICING.tsf).value = block.tsf;
    ws.getCell(row, PRICING.psfKdvSiz).value = block.psfKdvSiz;
    ws.getCell(row, PRICING.psf).value = block.psf;
  }
}

/** SİP. ÖZET sağ tablo: SISLEY aylık + Lansman/Marka/Toplam (N–Y) */
function fillSipOzetRightSummary(ws, list, cfg) {
  if (!ws) return;
  const fy = Number(cfg && cfg.forecastYear) || 2027;
  const AY_KISA = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

  ws.getCell(2, 14).value = (cfg && cfg.brand) || 'SISLEY'; // N
  ws.getCell(2, 15).value = 'Lansman Saleable'; // O
  ws.getCell(2, 16).value = 'Lansman POSM'; // P
  ws.getCell(2, 18).value = 'Marka Saleable'; // R
  ws.getCell(2, 19).value = 'Marka Tester'; // S
  ws.getCell(2, 21).value = 'Safety Saleable'; // U
  ws.getCell(2, 22).value = 'Safety Tester'; // V
  ws.getCell(2, 24).value = 'Toplam Saleable'; // X
  ws.getCell(2, 25).value = 'Toplam POSM'; // Y
  ws.getCell('G10').value = 'POSM';
  ws.getCell('G11').value = 'SALEABLE';

  // Ay bazlı Euro toplamları (Sektör1)
  const byMonth = {};
  for (let m = 1; m <= 12; m++) byMonth[m] = { saleable: 0, posm: 0 };
  for (const r of list || []) {
    const d = r.faturaAy instanceof Date ? r.faturaAy : r.faturaAy ? new Date(r.faturaAy) : null;
    const m = d && !Number.isNaN(d.getTime()) ? d.getMonth() + 1 : Number(r.ay) || 0;
    if (m < 1 || m > 12) continue;
    const euro = num(r.adet) * num(r.exwork != null ? r.exwork : 1);
    const s1 = String(r.sektor1 || '').toLocaleUpperCase('tr');
    if (s1 === 'SALEABLE') byMonth[m].saleable += euro;
    else if (s1 === 'POSM' || s1.indexOf('POSM') >= 0) byMonth[m].posm += euro;
  }

  let sumO = 0;
  let sumP = 0;
  for (let m = 1; m <= 12; m++) {
    const row = 2 + m; // R3=Ocak … R14=Aralık
    const o = +byMonth[m].saleable.toFixed(2);
    const p = +byMonth[m].posm.toFixed(2);
    sumO += o;
    sumP += p;
    ws.getCell(row, 14).value = `${AY_KISA[m - 1]}-${String(fy).slice(-2)}`;
    ws.getCell(row, 15).value = o; // Lansman Saleable
    ws.getCell(row, 16).value = p; // Lansman POSM
    ws.getCell(row, 18).value = 0; // Marka Saleable
    ws.getCell(row, 19).value = 0;
    ws.getCell(row, 21).value = 0;
    ws.getCell(row, 22).value = 0;
    ws.getCell(row, 24).value = sipOzetToplam(o, 0, 0); // X = O+R+U
    ws.getCell(row, 25).value = sipOzetToplam(p, 0, 0); // Y = P+S+V
  }
  ws.getCell(15, 14).value = 'Toplam';
  ws.getCell(15, 15).value = +sumO.toFixed(2);
  ws.getCell(15, 16).value = +sumP.toFixed(2);
  ws.getCell(15, 18).value = 0;
  ws.getCell(15, 19).value = 0;
  ws.getCell(15, 21).value = 0;
  ws.getCell(15, 22).value = 0;
  ws.getCell(15, 24).value = sipOzetToplam(sumO, 0, 0);
  ws.getCell(15, 25).value = sipOzetToplam(sumP, 0, 0);
  // Genel toplam (Saleable + POSM)
  ws.getCell(18, 16).value = +(sumO + sumP).toFixed(2);
}

/** SİP. ÖZET — şablon başlık R2, veri R3+ (R1 formülleri + sağ özet tablo) */
function fillSipOzet(ws, rows, cfg) {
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
      siparisEuro(r.adet, r.exwork != null ? r.exwork : 1) // J = I*H
    ];
    vals.forEach((v, c) => {
      ws.getCell(row, c + 1).value = v;
    });
  });
  for (let row = start + list.length; row <= oldCount; row++) {
    for (let c = 1; c <= 10; c++) ws.getCell(row, c).value = null;
  }
  fillSipOzetRightSummary(ws, list, cfg || {});
}

/** SİPARİŞ: COMM LINE (D) + PRODUCT HIERARCHY (E) kullanılmaz — temizle ve gizle */
function stripSiparisCommHierarchy(ws) {
  if (!ws) return;
  ws.getCell(8, 4).value = null;
  ws.getCell(8, 5).value = null;
  const maxR = Math.max(ws.rowCount || PRODUCT_START_ROW, PRODUCT_START_ROW);
  for (let r = 1; r <= maxR; r++) {
    ws.getCell(r, 4).value = null;
    ws.getCell(r, 5).value = null;
  }
  try {
    ws.getColumn(4).hidden = true;
    ws.getColumn(5).hidden = true;
  } catch (_e) {
    /* ignore */
  }
}

/** Şablondaki 12 ay bloğunda "Ocak" → gerçek ay adı (Şubat…Aralık) */
function relabelSiparisMonthHeaders(ws) {
  if (!ws) return;
  const starts = SIPARIS.monthBlockStarts || [];
  const width = SIPARIS.monthBlockWidth || 21;
  for (let i = 0; i < starts.length; i++) {
    const ay = AYLAR[i];
    if (!ay) continue;
    const start = starts[i];
    const end = start + width - 1;
    for (let r = 6; r <= 8; r++) {
      for (let c = start; c <= end; c++) {
        const cell = ws.getCell(r, c);
        const v = cell.value;
        if (v == null) continue;
        if (typeof v === 'string' && /Ocak/i.test(v)) {
          cell.value = v.replace(/Ocak/gi, ay.tr);
        }
      }
    }
  }
  // Özet başlık yazımları (görsel şablon)
  const fixes = [
    [8, 287, 'Satışa Göre İhtiyaç'],
    [8, 291, 'Satışa Göre İhtiyaç'],
    [8, 292, "Forecast'a Göre İhtiyaç"]
  ];
  for (const [r, c, label] of fixes) {
    if (ws.getCell(r, c).value != null) ws.getCell(r, c).value = label;
  }
}

/** Row 8 başlıklarından "20xx FY Toplam SO/SI" toplam kolonlarını bulur */
function findSiparisSalesCols(ws) {
  const cols = { so2025: null, si2025: null, so2026: null, si2026: null };
  if (!ws) return cols;
  const headerRow = 8;
  const max = ws.columnCount || 0;
  for (let c = 1; c <= max; c++) {
    const v = ws.getCell(headerRow, c).value;
    let txt = '';
    if (v == null) continue;
    if (typeof v === 'object' && v.richText) txt = v.richText.map((t) => t.text).join('');
    else txt = String(v);
    const norm = txt.toLocaleUpperCase('tr').replace(/[\s\n\r]+/g, '');
    if (!norm.includes('FYTOPLAM')) continue;
    if (norm.includes('2025') && norm.endsWith('SO')) cols.so2025 = c;
    else if (norm.includes('2025') && norm.endsWith('SI')) cols.si2025 = c;
    else if (norm.includes('2026') && norm.endsWith('SO')) cols.so2026 = c;
    else if (norm.includes('2026') && norm.endsWith('SI')) cols.si2026 = c;
  }
  return cols;
}

/** Aylık dizi (1..12) + toplamı, toplam kolonuna göre T-12..T-1 aralığına yazar */
function writeMonthlySeries(ws, row, totalCol, arr) {
  if (!totalCol || !arr) return;
  let sum = 0;
  for (let m = 1; m <= 12; m++) {
    const val = num(arr[m]);
    ws.getCell(row, totalCol - 13 + m).value = val;
    sum += val;
  }
  ws.getCell(row, totalCol).value = sum;
}

function fillSiparis(ws, siparis) {
  if (!ws) return;
  relabelSiparisMonthHeaders(ws);
  const refMap = buildRefRowMap(ws, 9, PRODUCT_START_ROW);
  let appendAt = nextFreeRow(ws);
  const starts = SIPARIS.monthBlockStarts || [];
  const salesCols = findSiparisSalesCols(ws);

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
    writeProductMeta(ws, row, p);

    // Şablon: Adet kolonları + EURO = Adet * $N / $U (exwork)
    const depo = num(item.stok && item.stok.depoStok);
    // Birim fiyat = EXWORK (YD dosyasından ya da katalogdan); şablonda N kolonu
    const exwork = num(item.exwork != null ? item.exwork : p.exwork);
    const testerEx = num(p.testerExwork) || exwork;
    if (exwork) ws.getCell(row, 14).value = exwork;
    const orders = item.orders || {};
    const monthFc = item.months || {};
    for (let i = 0; i < starts.length; i++) {
      const m = i + 1;
      const base = starts[i];
      const mon = orders[m] || prim;
      const sip = num(mon.siparisAdet);
      const safety = num(mon.safetyAdet);
      // YD Karşılama: yurt dışının gönderebileceği adet (yüklenen dosya); yüklenmediyse boş
      const ydSet = mon.ydAdet != null;
      const yd = ydSet ? num(mon.ydAdet) : null;
      const siFc = num(monthFc[m] && monthFc[m].siForecast != null ? monthFc[m].siForecast : mon.needForecast);
      const testerSip = num(mon.testerSiparis || 0);
      ws.getCell(row, base).value = siFc; // SI Adet Forecast
      ws.getCell(row, base + 2).value = depo; // Depo Stok
      ws.getCell(row, base + 4).value = sip; // Sipariş ADET
      ws.getCell(row, base + 5).value = siparisEuro(sip, exwork); // EURO = Adet*$N
      ws.getCell(row, base + 6).value = safety; // Safety ADET
      ws.getCell(row, base + 7).value = siparisEuro(safety, exwork);
      ws.getCell(row, base + 8).value = yd; // YD Karşılama ADET (dosyadan)
      ws.getCell(row, base + 9).value = ydSet ? siparisEuro(yd, exwork) : null;
      ws.getCell(row, base + 11).value = num(item.stok && item.stok.testerStok); // Tester Depo
      ws.getCell(row, base + 13).value = testerSip;
      ws.getCell(row, base + 14).value = siparisEuro(testerSip, testerEx);
      ws.getCell(row, base + 17).value = testerSip;
      ws.getCell(row, base + 18).value = siparisEuro(testerSip, testerEx);
    }
    // Sağ bölge: ürün bazında aylık SO/SI (2025/2026, tüm bayiler toplamı)
    const hist = item.salesHistory;
    if (hist) {
      const py = hist.priorYear;
      const by = hist.baseYear;
      writeMonthlySeries(ws, row, salesCols.so2025, hist.so && hist.so[py]);
      writeMonthlySeries(ws, row, salesCols.si2025, hist.si && hist.si[py]);
      writeMonthlySeries(ws, row, salesCols.so2026, hist.so && hist.so[by]);
      writeMonthlySeries(ws, row, salesCols.si2026, hist.si && hist.si[by]);
    }

    if (isGrey(p)) styleGreyMetaRow(ws, row, 20);
    else if (isLansmanDurum(p)) styleLansmanRow(ws, row, 20);
  });
  stripSiparisCommHierarchy(ws);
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

  // SİP. ÖZET: sol liste + sağ SISLEY özet tablo
  // SİP. ÖZET: sadece lansman ürünleri (+ tester / sample)
  fillSipOzet(wb.getWorksheet('SİP. ÖZET'), filterSipOzetLansman(raw.sipOzet || [], result.catalog), cfg);

  // 2027 actual kaynakları (şimdilik boş bırak)

  for (const bayi of bayiler) {
    const ws = wb.getWorksheet(bayi);
    if (!ws) continue;
    fillBayiSheet(ws, bayi, mergeLansmanIntoRows(result.bayiForecasts[bayi], result.lansmanPlans, bayi, cfg.ytdEndMonth || 12), cfg);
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
