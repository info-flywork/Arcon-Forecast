'use strict';

const { mergeLansmanIntoRows } = require('../engine/lansmanMerge');
const { ozetOf, urunBayileri } = require('../api/shape');
const { rptDurumu } = require('../engine/monthLock');
const { buildMagazaDagitim } = require('../engine/magazaDagitim');

const fs = require('fs');
const path = require('path');
const { AYLAR, PRODUCT_START_ROW, SECTIONS, LANSMAN, SIPARIS, PRICING, monthBlockStart } = require('./sheetMaps');
const { loadTemplate, getTemplatePath } = require('./loadTemplate');
const { isGrey, sortAktifThenGrey } = require('../engine/greyStock');
const { sipOzetSatirlari, sipOzetAylik, tarihParcala, satirEuro } = require('../engine/sipOzet');
const {
  indexRatio,
  siparisEuro,
  sipOzetToplam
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

const ALT_RENK = { aks: 'FFFFF2CC', delist: 'FFA6A6A6', marka: 'FFFFD966', lansman: 'FFC5E0B3', genel: 'FFC59400' };

function sonUrunSatiri(ws) {
  let last = PRODUCT_START_ROW;
  for (let r = PRODUCT_START_ROW; r <= ws.rowCount; r++) if (ws.getCell(r, 9).value) last = r;
  return last;
}

/**
 * Taslaktaki alt toplamlar (ürünlerin altında): AKS'ler, DELİST, marka toplamı, LANSMAN, GENEL TOPLAM.
 * Değerler sayfadaki DURUM (A) ve AKS (C) kolonlarına göre formülle toplanır.
 * @param {number[]} sumCols toplanacak kolonlar
 * @param {{ aks: string[], brand: string, sadeceLansman?: boolean, oranlar?: Array<[number, number, number]>, sonKolon: number }} o
 *   oranlar: [kolon, pay kolonu, payda kolonu] → index yüzdesi
 */
function writeAltToplamlar(ws, sumCols, o) {
  const first = PRODUCT_START_ROW - 1;
  const last = sonUrunSatiri(ws);
  const sonSatir = ws.rowCount;
  const enSonKolon = Math.max(ws.columnCount, o.sonKolon); // columnCount pahalı: döngüde okunmaz
  for (let r = last + 1; r <= sonSatir; r++) {
    for (let c = 1; c <= enSonKolon; c++) ws.getCell(r, c).value = null;
  }
  const rng = (L) => `$${L}$${first}:$${L}$${last}`;
  const vals = (L) => `${L}$${first}:${L}$${last}`;
  const LANSMAN_D = ['L', 'LANSMAN', 'RPT'];
  const DELIST_D = ['DELİST', 'DELIST', 'GRİ', 'GRI', 'PASİF', 'PASIF'];
  const durumTopla = (L, list) => list.map((d) => `SUMIFS(${vals(L)},${rng('I')},"?*",${rng('A')},"${d}")`).join('+');
  const satirlar = o.aks.map((aks) => ({
    tip: 'aks',
    ad: aks,
    f: (L) => `SUMIFS(${vals(L)},${rng('I')},"?*",${rng('C')},"${aks === 'AKS GİRİLMEMİŞ' ? '' : aks}"` +
      (o.sadeceLansman ? '' : LANSMAN_D.concat(DELIST_D).map((d) => `,${rng('A')},"<>${d}"`).join('')) + ')'
  }));
  const ilk = last + 2;
  if (!o.sadeceLansman) {
    satirlar.push({ tip: 'delist', ad: 'DELİST', f: (L) => durumTopla(L, DELIST_D) });
    const son = ilk + satirlar.length - 1;
    satirlar.push({ tip: 'marka', ad: `${o.brand} TOPLAM`, f: (L) => `SUM(${L}${ilk}:${L}${son})` });
    satirlar.push({ tip: 'lansman', ad: `${o.brand} LANSMAN`, f: (L) => durumTopla(L, LANSMAN_D) });
  }
  satirlar.push({ tip: 'genel', ad: 'GENEL TOPLAM', f: (L) => `SUMIF(${rng('I')},"?*",${vals(L)})` });
  satirlar.forEach((s, i) => {
    const row = ilk + i;
    const boya = (c) => {
      const cell = ws.getCell(row, c);
      cell.style = {
        numFmt: ws.getCell(PRODUCT_START_ROW, c).numFmt || '#,##0',
        alignment: { vertical: 'middle' },
        font: { name: 'Calibri', size: 10, bold: true, color: { argb: s.tip === 'genel' ? 'FFFFFFFF' : 'FF000000' } },
        fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: ALT_RENK[s.tip] } }
      };
      return cell;
    };
    for (let c = 1; c <= 13; c++) boya(c);
    ws.getCell(row, 6).value = s.ad;
    for (const c of sumCols) boya(c).value = { formula: s.f(ws.getColumn(c).letter) };
    for (const [c, pay, payda] of o.oranlar || []) {
      boya(c).value = { formula: `IFERROR(${ws.getColumn(pay).letter}${row}/${ws.getColumn(payda).letter}${row}*100,"-")` };
    }
  });
}

/** AKS → taslaktaki alt toplam satırı. AKS'si boş ürünler taslakta DELIST toplamındadır. */
function taslakGrubu(aks) {
  const k = String(aks || '').trim().toLocaleUpperCase('tr-TR');
  if (!k || k === 'AKS GİRİLMEMİŞ') return 'DELIST';
  if (k.includes('AKSESUAR') || k.startsWith('SAÇ')) return 'SAÇ VE AKSESUAR';
  if (k.startsWith('CİLT')) return 'CİLT';
  return k;
}

/** Marka kısaltması: referansların çoğunun harf öneki (SLY103200 → SLY); yoksa marka adı */
function markaKodu(catalog, brand) {
  const say = {};
  for (const p of catalog || []) {
    const m = /^[A-Z]{2,}/.exec(String(p.referans1 || ''));
    if (m) say[m[0]] = (say[m[0]] || 0) + 1;
  }
  const en = Object.keys(say).sort((a, b) => say[b] - say[a])[0];
  return en && say[en] * 2 > catalog.length ? en : brand;
}

/**
 * Bayi / TOTAL sayfasının altı, taslaktaki düzenle: CİLT, PARFÜM, MAKYAJ, SAÇ VE AKSESUAR, DELIST,
 * <KOD> TOTAL, <KOD> LANSMAN, <KOD> GRAND TOTAL ve TRUE kontrol satırı (ürün toplamı = GRAND TOTAL).
 */
function writeTaslakToplamlar(ws, sumCols, o) {
  const first = PRODUCT_START_ROW - 1;
  const last = sonUrunSatiri(ws);
  const sonSatir = ws.rowCount;
  const enSonKolon = Math.max(ws.columnCount, o.sonKolon);
  const ilk = last + 2;
  for (let r = last + 1; r <= Math.max(sonSatir, ilk + 12); r++) {
    for (let c = 1; c <= enSonKolon; c++) {
      const cell = ws.getCell(r, c);
      cell.value = null;
      if (r <= ilk + 12) cell.style = {};
    }
  }
  const rng = (L) => `$${L}$${first}:$${L}$${last}`;
  const vals = (L) => `${L}$${first}:${L}$${last}`;
  const LANSMAN_D = ['L', 'LANSMAN', 'RPT'];
  const DELIST_D = ['DELİST', 'DELIST', 'GRİ', 'GRI', 'PASİF', 'PASIF'];
  const durumTopla = (L, list) => list.map((d) => `SUMIFS(${vals(L)},${rng('I')},"?*",${rng('A')},"${d}")`).join('+');
  const aksTopla = (L, list) => list.map((aks) =>
    `SUMIFS(${vals(L)},${rng('I')},"?*",${rng('C')},"${aks}"${LANSMAN_D.concat(DELIST_D).map((d) => `,${rng('A')},"<>${d}"`).join('')})`).join('+');

  const SIRA = ['CİLT', 'PARFÜM', 'MAKYAJ', 'SAÇ VE AKSESUAR'];
  const gruplar = new Map();
  for (const aks of o.aks) {
    const g = taslakGrubu(aks);
    if (g === 'DELIST') continue;
    if (!gruplar.has(g)) gruplar.set(g, []);
    gruplar.get(g).push(aks);
  }
  const yer = (k) => (SIRA.includes(k) ? SIRA.indexOf(k) : 50);
  const satirlar = [...gruplar.keys()].sort((a, b) => yer(a) - yer(b) || a.localeCompare(b, 'tr'))
    .map((ad) => ({ ad, f: (L) => aksTopla(L, gruplar.get(ad)) }));
  satirlar.push({ ad: 'DELIST', f: (L) => `${durumTopla(L, DELIST_D)}+${aksTopla(L, [''])}` });
  const total = ilk + satirlar.length;
  satirlar.push({ ad: `${o.kod} TOTAL`, f: (L) => `SUM(${L}${ilk}:${L}${total - 1})` });
  satirlar.push({ ad: `${o.kod} LANSMAN`, renk: 'FFC55A11', f: (L) => durumTopla(L, LANSMAN_D) });
  satirlar.push({ ad: `${o.kod} GRAND TOTAL`, f: (L) => `SUM(${L}${total}:${L}${total + 1})` });

  satirlar.forEach((s, i) => {
    const row = ilk + i;
    const boya = (c) => {
      const cell = ws.getCell(row, c);
      cell.style = {
        numFmt: ws.getCell(PRODUCT_START_ROW, c).numFmt || '#,##0',
        alignment: { vertical: 'middle', horizontal: 'right' },
        font: { name: 'Calibri', size: 11, italic: true, color: { argb: 'FFFFFFFF' } },
        fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: s.renk || 'FF1F3864' } }
      };
      return cell;
    };
    for (let c = 1; c <= 16; c++) if (c !== 14) boya(c);
    ws.getCell(row, 13).value = s.ad;
    for (const c of sumCols) boya(c).value = { formula: s.f(ws.getColumn(c).letter) };
    for (const [c, pay, payda] of o.oranlar) {
      boya(c).value = { formula: `IFERROR(${ws.getColumn(pay).letter}${row}/${ws.getColumn(payda).letter}${row}*100,"-")` };
    }
  });
  for (const c of sumCols) {
    const L = ws.getColumn(c).letter;
    const cell = ws.getCell(total + 3, c);
    cell.value = { formula: `ROUND(SUMIF(${rng('I')},"?*",${vals(L)})-${L}${total + 2},2)=0` };
    cell.alignment = { horizontal: 'right' };
  }
  return satirlar.map((_s, i) => ilk + i);
}

/** Bayi / TOTAL sayfası alt toplamları (turuncu satır toplamları şablonda formül olarak durur) */
function writeGrandTotal(ws, alt, aylar) {
  const sumCols = [];
  const oranlar = [];
  for (const key of ['soUnit', 'soTo', 'siUnit', 'siTo']) {
    const starts = [SECTIONS[key].ytdStart];
    for (let m = 0; m < 12; m++) starts.push(monthBlockStart(SECTIONS[key].monthStart, m));
    for (const st of starts) {
      sumCols.push(st, st + 1, st + 3);
      oranlar.push([st + 2, st + 1, st], [st + 4, st + 3, st + 1]);
    }
  }
  const satirlar = writeTaslakToplamlar(ws, sumCols, { ...alt, oranlar, sonKolon: SECTIONS.siTo.monthStart + 59 });
  // Turuncu grup satırları (REFERANS'ı boş, ÜRÜN'ü dolu) ve alt toplamlar: YTD son index aynı kuralla
  const ilkToplam = satirlar[0];
  for (let r = PRODUCT_START_ROW - 1; r < ilkToplam; r++) {
    if (ws.getCell(r, 9).value || !ws.getCell(r, 6).value) continue;
    satirlar.push(r);
    // Şablonda grup satırının ikinci aylık index'i 2026'ya bölünüyordu; ürün satırları gibi forecast'e bölünür
    for (const [c, pay, payda] of oranlar) {
      ws.getCell(r, c).value = { formula: `IFERROR(${ws.getColumn(pay).letter}${r}/${ws.getColumn(payda).letter}${r}*100,"-")` };
    }
  }
  for (const r of satirlar) for (const key of Object.keys(BOLUM_TUR)) writeYtdSonIndex(ws, r, key, aylar[BOLUM_TUR[key]]);
}

/** Turuncu grup satırlarına, altındaki ürünlerin toplamını yazar (REFERANS'ı boş, ÜRÜN'ü dolu satır = grup) */
function writeGrupToplamlari(ws, cols) {
  const last = sonUrunSatiri(ws);
  const gruplar = [];
  for (let r = PRODUCT_START_ROW - 1; r <= last; r++) {
    if (!ws.getCell(r, 9).value && ws.getCell(r, 6).value) gruplar.push(r);
  }
  gruplar.forEach((r, i) => {
    const son = i + 1 < gruplar.length ? gruplar[i + 1] - 1 : last;
    if (son <= r) return;
    for (const c of cols) {
      const L = ws.getColumn(c).letter;
      const cell = ws.getCell(r, c);
      cell.value = { formula: `SUBTOTAL(9,${L}${r + 1}:${L}${son})` };
      cell.numFmt = ws.getCell(PRODUCT_START_ROW, c).numFmt || '#,##0';
      cell.font = { ...(cell.font || {}), bold: true };
    }
  });
}

/** BAYİ DURUM kolonu (L): ürünün satıldığı bayiler */
function writeBayilerColumn(ws, urunBayi, toplam) {
  if (!ws) return;
  ws.getCell(8, 12).value = 'BAYİ DURUM';
  for (let r = PRODUCT_START_ROW - 1; r <= ws.rowCount; r++) {
    const x = urunBayi.get(String(ws.getCell(r, 9).value || '').trim());
    if (x) ws.getCell(r, 12).value = !x.acik.length ? 'Yok' : x.acik.length === toplam ? 'Tümü' : x.acik.join(', ');
  }
}

/** Gerçekleşeni yüklenmiş aylar (bayi bazında): { so: {BAYİ: [ay]}, si: {…} } */
function yukluAylar(result) {
  const out = { so: {}, si: {} };
  for (const [bayi, rows] of Object.entries(result.bayiForecasts || {})) {
    for (const [k, f] of [['so', 'soActualFy'], ['si', 'siActualFy']]) {
      out[k][bayi] = AYLAR.map((a) => a.no).filter((m) => rows.some((r) => r.months[m] && r.months[m][f]));
    }
  }
  return out;
}

/** Yüklenmiş ayların forecast hücresi: gerçekleşen altında kaldıysa kırmızı, eşit ya da üstündeyse yeşil */
function boyaForecast(ws, aylar) {
  if (!ws) return;
  const last = sonUrunSatiri(ws);
  for (const [key, k] of [['soUnit', 'so'], ['soTo', 'so'], ['siUnit', 'si'], ['siTo', 'si']]) {
    for (const m of aylar[k] || []) {
      const c = monthBlockStart(SECTIONS[key].monthStart, m - 1);
      for (let r = PRODUCT_START_ROW; r <= last; r++) {
        if (!ws.getCell(r, 9).value) continue;
        const cell = ws.getCell(r, c + 1);
        const deger = (x) => num(x && typeof x === 'object' ? x.result : x); // TOTAL hücreleri formül
        const f = deger(cell.value);
        const a = deger(ws.getCell(r, c + 3).value);
        if (!f && !a) continue;
        const dusuk = a < f;
        cell.style = {
          ...cell.style,
          font: { ...(cell.font || {}), bold: true, color: { argb: dusuk ? 'FF9C0006' : 'FF006100' } },
          fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: dusuk ? 'FFFFC7CE' : 'FFC6EFCE' } }
        };
      }
    }
  }
}

/** En sağ kolon: Forecast Index'i giren kişi ve tarihi */
function writeIndexGiren(ws, rows) {
  if (!ws) return;
  const c = SECTIONS.siTo.monthStart + 60;
  const h = ws.getCell(8, c);
  h.value = 'INDEX GİREN';
  h.style = { font: { bold: true }, alignment: { horizontal: 'center', vertical: 'middle', wrapText: true } };
  ws.getColumn(c).width = 28;
  const map = buildRefRowMap(ws);
  for (const r of rows || []) {
    const row = r.indexAt && map.get(String(r.product.referans1 || r.product.barkod1 || '').trim());
    if (!row) continue;
    const t = new Date(r.indexAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' });
    ws.getCell(row, c).value = `${r.indexBy || 'İsim yok'} · ${t}`;
  }
}

/** Lansman ayı kapanan ürünün DURUM'u bütün sayfalarda RPT yazılır */
function writeRptDurum(wb, result) {
  const rpt = new Set([...rptDurumu(result)].filter(([, x]) => x.rpt).map(([k]) => k));
  if (!rpt.size) return;
  for (const name of ['TOTAL', ...Object.keys(result.bayiForecasts || {}), 'LANSMAN', 'SRP,WHS', 'SİPARİŞ']) {
    const ws = wb.getWorksheet(name);
    if (!ws) continue;
    for (let r = PRODUCT_START_ROW - 1; r <= ws.rowCount; r++) {
      if (rpt.has(String(ws.getCell(r, 9).value || '').trim()) && isLansmanDurum({ durum: ws.getCell(r, 1).value })) ws.getCell(r, 1).value = 'RPT';
    }
  }
}

/** MAĞAZA DAĞITIM: lansman ürünü × mağaza adetleri */
function fillMagazaDagitim(wb, d) {
  const ws = wb.addWorksheet('MAĞAZA DAĞITIM');
  const boya = (cell, argb, bold) => {
    cell.style = {
      font: { name: 'Calibri', size: 10, bold: !!bold },
      fill: argb ? { type: 'pattern', pattern: 'solid', fgColor: { argb } } : undefined,
      alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
      border: { bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } }, right: { style: 'thin', color: { argb: 'FFBFBFBF' } } },
      numFmt: '#,##0'
    };
  };
  const meta = ['REFERANS', 'ÜRÜN', 'LANSMAN AYI', 'MİN. ADET / MAĞAZA', 'TOPLAM'];
  const kolon = [];
  d.gruplar.forEach((g) => g.magazalar.forEach((m, i) => kolon.push({ g, m, i })));
  meta.forEach((t, i) => { ws.getCell(2, i + 1).value = t; });
  kolon.forEach((k, i) => {
    ws.getCell(1, meta.length + 1 + i).value = k.g.bayi;
    ws.getCell(2, meta.length + 1 + i).value = k.m.ad;
  });
  const n = meta.length + kolon.length;
  for (let c = 1; c <= n; c++) {
    boya(ws.getCell(1, c), 'FFDDEBF7', true);
    boya(ws.getCell(2, c), 'FFF2F2F2', true);
    ws.getColumn(c).width = c === 1 ? 14 : c === 2 ? 46 : 13;
  }
  ws.getRow(2).height = 45;
  d.rows.forEach((r, i) => {
    const row = 3 + i;
    const vals = [r.ref, r.urun, AYLAR[r.ay - 1].tr, r.minAdet || null, r.toplam].concat(kolon.map((k) => r.dagitim[k.g.bayi][k.i]));
    vals.forEach((v, c) => {
      const cell = ws.getCell(row, c + 1);
      boya(cell, null, c === 4);
      cell.value = v;
      if (c === 1) cell.alignment = { vertical: 'middle', horizontal: 'left' };
    });
  });
  const last = 2 + d.rows.length;
  for (let c = 1; c <= n; c++) boya(ws.getCell(last + 1, c), 'FFFFD966', true);
  ws.getCell(last + 1, 2).value = 'GENEL TOPLAM';
  if (d.rows.length) {
    for (let c = 5; c <= n; c++) {
      const L = ws.getColumn(c).letter;
      ws.getCell(last + 1, c).value = { formula: `SUM(${L}3:${L}${last})` };
    }
  }
  freezeHeader(ws, 2, 2);
}

/** Başlık (9. satıra kadar) ve ÜRÜN kolonuna kadar sol taraf donuk */
function freezeHeader(ws, xSplit = 6, ySplit = 9) {
  const cell = `${ws.getColumn(xSplit + 1).letter}${ySplit + 1}`;
  ws.views = [{ state: 'frozen', xSplit, ySplit, topLeftCell: cell, activeCell: cell }];
}

function fillBayiSheet(ws, bayiName, rows, cfg, alt, aylar) {
  if (!ws || !rows) return;
  ws.getCell('I1').value = bayiName;
  ws.getCell('M2').value = cfg.ytdEndMonth || 12; // YTD kolonları bu aya kadar toplar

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

    writeYtdFormulas(ws, row, 'soUnit', aylar[BOLUM_TUR.soUnit]);

    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.soUnit.monthStart, m - 1);
      writeMonthBlock(
        ws, row, c, mon.soActual, mon.soForecast,
        mon.soIndex != null ? mon.soIndex : indexRatio(mon.soForecast, mon.soActual),
        mon.soActualFy || 0, blockOpts
      );
    }

    writeYtdFormulas(ws, row, 'soTo', aylar[BOLUM_TUR.soTo]);
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.soTo.monthStart, m - 1);
      writeMonthBlock(
        ws, row, c, mon.soActualCiro, mon.soForecastCiro,
        indexRatio(mon.soForecastCiro, mon.soActualCiro), mon.soActualFyCiro || 0, blockOpts
      );
    }

    writeYtdFormulas(ws, row, 'siUnit', aylar[BOLUM_TUR.siUnit]);
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.siUnit.monthStart, m - 1);
      writeMonthBlock(
        ws, row, c, mon.siActual, mon.siForecast,
        mon.siIndex != null ? mon.siIndex : indexRatio(mon.siForecast, mon.siActual),
        mon.siActualFy || 0, blockOpts
      );
    }

    writeYtdFormulas(ws, row, 'siTo', aylar[BOLUM_TUR.siTo]);
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(SECTIONS.siTo.monthStart, m - 1);
      writeMonthBlock(
        ws, row, c, mon.siActualCiro, mon.siForecastCiro,
        indexRatio(mon.siForecastCiro, mon.siActualCiro), mon.siActualFyCiro || 0, blockOpts
      );
    }
  }
  writeGrandTotal(ws, alt, aylar);
  freezeHeader(ws);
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
  writeOzetAks(ws, ozet, order);
  freezeHeader(ws, 3, 2);
}

/**
 * AKS kırılımı: genel tabloların altında önce T/O sonra UNIT; her AKS için toplam 3 satır,
 * bayi satırları altında gruplu (Excel'de + ile açılır), en altta genel toplam.
 */
function writeOzetAks(ws, ozet, order) {
  const AKS_START = 47;
  const thin = { style: 'thin' };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const kinds = [['SELL-IN', 'sellIn'], ['LANSMAN', 'lansman'], ['SELL-OUT', 'sellOut']];
  let row = AKS_START;
  const paint = (r, argb, white) => {
    for (let c = 2; c <= 16; c++) {
      const cell = ws.getCell(r, c);
      cell.style = {
        font: { name: 'Arial', size: 10, bold: true, color: { argb: white ? 'FFFFFFFF' : 'FF000000' } },
        fill: { type: 'pattern', pattern: 'solid', fgColor: { argb } },
        alignment: { horizontal: c === 3 ? 'left' : 'center', vertical: 'middle' },
        border,
        numFmt: '#,##0'
      };
    }
  };
  const write = (name, block, argb, white, detail) => {
    kinds.forEach(([label, key], i) => {
      paint(row, argb, white);
      if (i === 0) ws.getCell(row, 2).value = name;
      ws.getCell(row, 3).value = label;
      let sum = 0;
      for (let m = 1; m <= 12; m++) {
        const v = num(block[key] && block[key][m]);
        ws.getCell(row, 3 + m).value = v;
        sum += v;
      }
      ws.getCell(row, 16).value = sum;
      if (detail) { ws.getRow(row).outlineLevel = 1; ws.getRow(row).hidden = true; }
      row++;
    });
  };
  ws.properties.outlineProperties = { summaryBelow: false, summaryRight: false };
  for (const [metric, title] of [['to', 'AKS KIRILIMI · T/O'], ['unit', 'AKS KIRILIMI · UNIT']]) {
    paint(row, 'FFFFFFFF', false);
    ws.getCell(row, 2).value = title;
    AYLAR.forEach((ay, i) => { ws.getCell(row, 4 + i).value = ay.tr; });
    ws.getCell(row, 16).value = 'TOPLAM';
    row++;
    for (const part of ozet.aks || []) {
      write(part.aks, part[metric].TOTAL, 'FFF3D5B0', false, false);
      for (const bayi of order) {
        if (bayi !== 'TOTAL' && part[metric][bayi]) write(bayi, part[metric][bayi], 'FFFFFFFF', false, true);
      }
    }
    write('GENEL TOPLAM', ozet[metric].TOTAL, 'FFC59400', true, false);
    row += 2;
  }
}

/**
 * TOTAL ürün satırı, şablondaki canlı formüller:
 * aylık adet/tutar = bayi sayfalarının toplamı, YTD = SUMIFS (Ay Seçimi), İndex = oran.
 */
/**
 * YTD bloğu (canlı formül): Actual/Forecast = Ay Seçimi'ne kadar olan ayların toplamı (şablondaki SUMIFS).
 * @param {number[]} aylar satışı yüklenen aylar
 */
function writeYtdFormulas(ws, row, key, aylar) {
  const { ytdStart, monthStart } = SECTIONS[key];
  const L = (c) => ws.getColumn(c).letter;
  const ay1 = SECTIONS.soUnit.monthStart;
  const kriter = (n) => `$${L(ay1)}$${n}:$${L(ay1 + 59)}$${n}`;
  const aralik = `${L(monthStart)}${row}:${L(monthStart + 59)}${row}`;
  [[0, 'Actual'], [1, 'Forecast'], [3, 'Actual']].forEach(([i, tur]) => {
    ws.getCell(row, ytdStart + i).value = {
      formula: `SUMIFS(${aralik},${kriter(1)},1,${kriter(7)},"${tur}",${kriter(8)},"${ws.getCell(8, ytdStart + i).value}")`
    };
  });
  ws.getCell(row, ytdStart + 2).value = { formula: `IFERROR(${L(ytdStart + 1)}${row}/${L(ytdStart)}${row}*100,"-")` };
  writeYtdSonIndex(ws, row, key, aylar);
}

/**
 * Şablonda olup sistemde olmayan satırların (ör. "x") eski formül ve sabitlerini siler;
 * kalırlarsa barkodu boş satışları yakalayıp grup ve alt toplamlara fazladan adet ekliyorlar.
 */
function temizleFazlaSatirlar(ws, catalog) {
  if (!ws) return;
  const bilinen = new Set();
  for (const p of catalog || []) for (const k of [p.referans1, p.barkod1]) if (k) bilinen.add(String(k).trim());
  const enSon = ws.columnCount;
  for (let r = PRODUCT_START_ROW; r <= ws.rowCount; r++) {
    const kod = [8, 9].map((c) => String(ws.getCell(r, c).value || '').trim()).filter(Boolean);
    if (!kod.length || kod.some((k) => bilinen.has(k))) continue;
    for (let c = 14; c <= enSon; c++) if (ws.getCell(r, c).value != null) ws.getCell(r, c).value = null;
  }
}

/** YTD son index, ekrandaki gibi: Actual 2027 ÷ yalnız satışı yüklenen ayların forecast'i (Ay Seçimi'ne kadar) */
function writeYtdSonIndex(ws, row, key, aylar) {
  const { ytdStart, monthStart } = SECTIONS[key];
  const L = (c) => ws.getColumn(c).letter;
  const payda = (aylar || []).map((m) => {
    const fc = L(monthBlockStart(monthStart, m - 1) + 1);
    return `${fc}${row}*$${L(monthBlockStart(SECTIONS.soUnit.monthStart, m - 1) + 1)}$1`;
  }).join('+');
  ws.getCell(row, ytdStart + 4).value = payda
    ? { formula: `IFERROR(${L(ytdStart + 3)}${row}/(${payda})*100,"-")` }
    : '-';
}

const BOLUM_TUR = { soUnit: 'so', soTo: 'so', siUnit: 'si', siTo: 'si' };

function writeTotalFormulas(ws, row, item, bayiler, aylar) {
  for (const [key, alan] of [
    ['soUnit', ['soActual', 'soForecast', 'soActualFy']],
    ['soTo', ['soActualCiro', 'soForecastCiro', 'soActualFyCiro']],
    ['siUnit', ['siActual', 'siForecast', 'siActualFy']],
    ['siTo', ['siActualCiro', 'siForecastCiro', 'siActualFyCiro']]
  ]) {
    const { monthStart } = SECTIONS[key];
    const L = (c) => ws.getColumn(c).letter;
    const oran = (c, pay, payda, a, b) => {
      ws.getCell(row, c).value = { formula: `IFERROR(${L(pay)}${row}/${L(payda)}${row}*100,"-")`, result: b ? (a / b) * 100 : '-' };
    };
    writeYtdFormulas(ws, row, key, aylar[BOLUM_TUR[key]]);
    for (let m = 1; m <= 12; m++) {
      const mon = item.months[m] || {};
      const c = monthBlockStart(monthStart, m - 1);
      const v = alan.map((k) => num(mon[k]));
      [0, 1, 3].forEach((i, n) => {
        ws.getCell(row, c + i).value = bayiler.length
          ? { formula: bayiler.map((b) => `'${b.ad}'!${L(c + i)}${b.row}`).join('+'), result: v[n] }
          : v[n];
      });
      oran(c + 2, c + 1, c, v[1], v[0]);
      oran(c + 4, c + 3, c + 1, v[2], v[1]);
    }
  }
}

function fillTotal(ws, totalRows, bayiForecasts, alt, aylar) {
  if (!ws) return;
  const bayiSheets = Object.keys(bayiForecasts || {})
    .map((ad) => ({ ad, ws: ws.workbook.getWorksheet(ad) }))
    .filter((b) => b.ws)
    .map((b) => ({ ad: b.ad, map: buildRefRowMap(b.ws) }));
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
    writeTotalFormulas(ws, row, item, bayiSheets
      .map((b) => ({ ad: b.ad, row: b.map.get(String(key).trim()) }))
      .filter((b) => b.row), aylar);
  }
  writeGrandTotal(ws, alt, aylar);
  freezeHeader(ws);
}

function fillLansman(ws, plans, bayiler, alt) {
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

  const cols = [15];
  const starts = [LANSMAN.totalUnitStart, LANSMAN.totalToStart];
  for (const b of bayiler) if (bayiStarts[b]) starts.push(bayiStarts[b], bayiStarts[b] + toOff);
  for (const st of starts) for (let m = 0; m < 12; m++) cols.push(st + m);
  writeGrupToplamlari(ws, cols);
  const lansmanAks = new Set(lansmanPlans.map((pl) => String((pl.product && pl.product.aks) || '').trim().toLocaleUpperCase('tr-TR') || 'AKS GİRİLMEMİŞ'));
  writeAltToplamlar(ws, cols, { ...alt, aks: alt.aks.filter((a) => lansmanAks.has(a)), sadeceLansman: true, sonKolon: lastCol });
  freezeHeader(ws);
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
  }

  // Bordo TSF / PSF kolonları (AW–AY) kaldırıldı: fiyat stok listesinden okunacak
  for (let c = PRICING.tsf; c <= PRICING.psf; c++) {
    for (let r = 1; r <= ws.rowCount; r++) {
      const cell = ws.getCell(r, c);
      cell.value = null;
      cell.style = {};
    }
    ws.getColumn(c).hidden = true;
  }
}

/** SİP. ÖZET sağ tablo: SISLEY aylık + Lansman/Marka/Toplam (N–Y) */
function fillSipOzetRightSummary(ws, list, cfg) {
  if (!ws) return;
  const fy = Number(cfg && cfg.forecastYear) || 2027;

  ws.getCell(2, 14).value = (cfg && cfg.brand) || 'SISLEY'; // N
  ws.getCell(2, 15).value = 'Lansman Saleable'; // O
  ws.getCell(2, 16).value = 'Lansman POSM'; // P
  ws.getCell(2, 18).value = 'Marka Saleable'; // R
  ws.getCell(2, 19).value = 'Marka Tester'; // S
  ws.getCell(2, 21).value = 'Safety Saleable'; // U
  ws.getCell(2, 22).value = 'Safety Tester'; // V
  ws.getCell(2, 24).value = 'Toplam Saleable'; // X
  ws.getCell(2, 25).value = 'Toplam POSM'; // Y

  // Formüller canlı yazılır; result = dosya açılmadan okunan değer
  const aylar = sipOzetAylik(list, fy);
  const last = Math.max(3, 2 + list.length);
  const yaz = (adr, formula, result) => { ws.getCell(adr).value = { formula, result: +result.toFixed(2) }; };
  const ayEuro = (row, s1) => `SUMIFS($J$3:$J$${last},$A$3:$A$${last},">="&N${row},$A$3:$A$${last},"<"&EDATE(N${row},1),$G$3:$G$${last},"${s1}")`;
  let sumO = 0;
  let sumP = 0;
  for (let m = 1; m <= 12; m++) {
    const row = 2 + m; // R3=Ocak … R14=Aralık
    const o = aylar[m - 1].saleable;
    const p = aylar[m - 1].posm;
    sumO += o;
    sumP += p;
    ws.getCell(row, 14).value = new Date(Date.UTC(fy, m - 1, 1));
    ws.getCell(row, 14).numFmt = 'mmm-yy';
    yaz(`O${row}`, ayEuro(row, 'SALEABLE'), o);
    yaz(`P${row}`, ayEuro(row, '*POSM*'), p);
    for (const c of ['R', 'S', 'U', 'V']) ws.getCell(`${c}${row}`).value = 0; // Marka / Safety: veri yok
    yaz(`X${row}`, `O${row}+R${row}+U${row}`, sipOzetToplam(o, 0, 0));
    yaz(`Y${row}`, `P${row}+S${row}+V${row}`, sipOzetToplam(p, 0, 0));
  }
  ws.getCell(15, 14).value = 'Toplam';
  const top = { O: sumO, P: sumP, R: 0, S: 0, U: 0, V: 0, X: sumO, Y: sumP };
  for (const c of Object.keys(top)) yaz(`${c}15`, `SUM(${c}3:${c}14)`, top[c]);
  yaz('P18', 'SUM(O15:P15)', sumO + sumP); // Genel toplam (Saleable + POSM)
}

/** 'YYYY-MM-DD' → Excel tarihi (hücre biçimi mmm-yy: Oca-27) */
function excelTarih(v) {
  const t = tarihParcala(v);
  return t ? new Date(Date.UTC(t.yil, t.ay - 1, t.gun)) : v;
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
      excelTarih(r.faturaAy),
      excelTarih(r.ocd),
      r.referans,
      r.barkod,
      r.urunAdi,
      r.sektor,
      r.sektor1,
      r.exwork,
      r.adet,
      { formula: `I${row}*H${row}`, result: satirEuro(r) }
    ];
    vals.forEach((v, c) => {
      const cell = ws.getCell(row, c + 1);
      if (i) cell.style = ws.getCell(start, c + 1).style;
      cell.value = v;
    });
  });
  const last = Math.max(start, start + list.length - 1);
  ws.getCell('J1').value = { formula: `SUBTOTAL(9,J${start}:J${last})`, result: list.reduce((t, r) => t + satirEuro(r), 0) };
  ws.getCell('P20').value = null; // şablondaki kontrol sabit bir satıra bakıyordu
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

function fillSiparis(ws, siparis, alt) {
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
      const safetyT = num(mon.safetyTesterAdet);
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
      ws.getCell(row, base + 15).value = safetyT; // Safety Tester ADET (elle)
      ws.getCell(row, base + 16).value = siparisEuro(safetyT, testerEx);
      // YD tester karşılaması: ithalat dosyasından; yüklenmediyse boş
      const ydT = mon.ydTesterAdet != null ? num(mon.ydTesterAdet) : null;
      ws.getCell(row, base + 17).value = ydT;
      ws.getCell(row, base + 18).value = ydT != null ? siparisEuro(ydT, testerEx) : null;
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

  // Üst TOPLAM satırı (5), turuncu grup toplamları ve alt toplamlar
  const w = [];
  for (const base of starts) for (const o of [0, 2, 4, 5, 6, 7, 8, 9, 11, 13, 14, 15, 16, 17, 18]) w.push(base + o);
  for (const t of Object.values(salesCols)) if (t) for (let c = t - 12; c <= t; c++) w.push(c);
  const last = sonUrunSatiri(ws);
  for (const c of w) {
    const L = ws.getColumn(c).letter;
    if (ws.getCell(5, c).value != null) ws.getCell(5, c).value = { formula: `SUBTOTAL(9,${L}${PRODUCT_START_ROW - 1}:${L}${last})` };
  }
  writeGrupToplamlari(ws, w);
  writeAltToplamlar(ws, w, { ...alt, sonKolon: Math.max(...w) });
  freezeHeader(ws, 9, 9);
}

/**
 * Sisley şablonunu yükleyip motor çıktısıyla doldurur (sheet/kolon yapısı korunur).
 */
async function writeForecastWorkbook(result, outputPath, opts = {}) {
  // Şablonu kopyala → yapıyı birebir koru, sonra doldur
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.copyFileSync(getTemplatePath(), outputPath);
  const wb = await loadTemplate(outputPath);
  breakSharedFormulas(wb);

  const cfg = result.config || {};
  const bayiler = Object.keys(result.bayiForecasts || {});
  const raw = result.raw || {};
  const ozetVeri = ozetOf(result);
  const brand = cfg.brand || 'MARKA';
  for (const ad of [...bayiler, 'TOTAL', 'SRP,WHS', 'SİPARİŞ']) temizleFazlaSatirlar(wb.getWorksheet(ad), result.catalog);
  const yuklu = yukluAylar(result);
  const ortak = (k) => AYLAR.map((a) => a.no).filter((m) => bayiler.every((b) => yuklu[k][b].includes(m)));
  // TOTAL'in YTD index'i ekrandaki gibi: en az bir bayide satışı yüklenmiş aylar
  const herhangi = (k) => AYLAR.map((a) => a.no).filter((m) => bayiler.some((b) => yuklu[k][b].includes(m)));
  const alt = { aks: ((ozetVeri && ozetVeri.aks) || []).map((a) => a.aks), brand, kod: markaKodu(result.catalog, brand) };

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
  fillSipOzet(wb.getWorksheet('SİP. ÖZET'), sipOzetSatirlari(raw.sipOzet), cfg);

  // 2027 actual kaynakları (şimdilik boş bırak)

  for (const bayi of bayiler) {
    const ws = wb.getWorksheet(bayi);
    if (!ws) continue;
    fillBayiSheet(ws, bayi, mergeLansmanIntoRows(result.bayiForecasts[bayi], result.lansmanPlans, bayi, cfg.ytdEndMonth || 12), cfg, alt, { so: yuklu.so[bayi], si: yuklu.si[bayi] });
  }

  fillOzet(wb.getWorksheet('ÖZET'), ozetVeri, bayiler);
  // Lansman SI'sı bayi sayfalarındaki gibi TOTAL'e de eklenir (ekrandaki TOTAL ile aynı)
  fillTotal(wb.getWorksheet('TOTAL'), mergeLansmanIntoRows(result.total, result.lansmanPlans, null, cfg.ytdEndMonth || 12), result.bayiForecasts, alt, { so: herhangi('so'), si: herhangi('si') });
  fillLansman(wb.getWorksheet('LANSMAN'), result.lansmanPlans, bayiler, alt);
  fillPricing(wb.getWorksheet('SRP,WHS'), result.catalog, result.pricesByRef, cfg);
  fillSiparis(wb.getWorksheet('SİPARİŞ'), result.siparis, alt);

  // Gerçekleşen forecast'i tuttu mu (yeşil / kırmızı) ve en sağda index giren kişi
  for (const bayi of bayiler) boyaForecast(wb.getWorksheet(bayi), { so: yuklu.so[bayi], si: yuklu.si[bayi] });
  boyaForecast(wb.getWorksheet('TOTAL'), { so: ortak('so'), si: ortak('si') });
  for (const bayi of bayiler) writeIndexGiren(wb.getWorksheet(bayi), result.bayiForecasts[bayi]);
  writeIndexGiren(wb.getWorksheet('TOTAL'), result.total);
  writeRptDurum(wb, result);
  fillMagazaDagitim(wb, buildMagazaDagitim(result, opts.magazalar || []));

  const urunBayi = urunBayileri(result);
  for (const name of ['TOTAL', ...bayiler, 'LANSMAN', 'SRP,WHS', 'SİPARİŞ']) {
    writeBayilerColumn(wb.getWorksheet(name), urunBayi, bayiler.length);
  }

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
