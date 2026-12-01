'use strict';

const path = require('path');
const fs = require('fs');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const { AYLAR, SIPARIS } = require('./sheetMaps');

function argbToCss(argb) {
  if (!argb) return null;
  const s = String(argb);
  if (s.length === 8) return `#${s.slice(2)}`;
  if (s.length === 6) return `#${s}`;
  return null;
}

function rawNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object') {
    if (typeof value.result === 'number' && Number.isFinite(value.result)) return value.result;
  }
  return null;
}

function formatNumber(n, numFmt) {
  const fmt = String(numFmt || '');
  if (/%/.test(fmt)) {
    const asPct = Math.abs(n) <= 1.5 ? n * 100 : n;
    const decimals = /\.00/.test(fmt) ? 2 : /\.0/.test(fmt) ? 1 : 0;
    return `${asPct.toFixed(decimals).replace('.', ',')}%`;
  }
  if (/0\.00/.test(fmt)) {
    return n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (Number.isInteger(n) || Math.abs(n - Math.round(n)) < 1e-9) {
    return Math.round(n).toLocaleString('tr-TR');
  }
  if (Math.abs(n) >= 10) return Math.round(n).toLocaleString('tr-TR');
  return n.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
}

function formatDate(d) {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}

/** Sadece SRP,WHS: Oca-27 … Ara-27 */
const SRP_AY_KISA = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
function formatSrpMonth(d) {
  return `${SRP_AY_KISA[d.getMonth()]}-${String(d.getFullYear()).slice(-2)}`;
}

function cellText(value, numFmt, opts) {
  if (value == null || value === '') return '';
  const n = rawNumber(value);
  if (n != null) return formatNumber(n, numFmt);
  if (typeof value !== 'object') return String(value);
  if (value.richText) return value.richText.map((t) => t.text || '').join('');
  if (value.text != null) return String(value.text);
  if (value instanceof Date) {
    return opts && opts.srpMonthShort ? formatSrpMonth(value) : formatDate(value);
  }
  // Formül + cached result (şablon IFERROR(...,"-") vb.)
  if (value.result != null && value.result !== '') {
    if (typeof value.result === 'number' && Number.isFinite(value.result)) {
      return formatNumber(value.result, numFmt);
    }
    return String(value.result);
  }
  if (value.sharedFormula != null) return '';
  if (value.formula != null) return '';
  return '';
}

function sheetLimits(name) {
  const n = String(name || '').toUpperCase();
  if (n === 'ÖZET' || n === 'OZET') return { maxRow: 45, maxCol: 16 };
  // SİP. ÖZET: sol liste A–J + sağ özet N–Y (SISLEY aylık / Lansman / Toplam)
  if (n === 'SİP. ÖZET' || n === 'SIP. OZET') return { maxRow: 120, maxCol: 25 };
  // SRP,WHS: PSF/WHS ayları (AO=41) + TSF/PSF (AW–AY = 49–51)
  if (n === 'SRP,WHS' || n === 'SRP') return { maxRow: 220, maxCol: 51 };
  // LANSMAN: TOTAL + BEYMEN…DİĞER unit/T/O (DİĞER T/O Aralık ≈ col 160)
  if (n === 'LANSMAN') return { maxRow: 220, maxCol: 165 };
  // SİPARİŞ: 12 ay bloğu (Y…JN) + özet (JR…PM ≈ 429)
  if (n === 'SİPARİŞ' || n === 'SIPARIS') return { maxRow: 150, maxCol: 429 };
  // TOTAL / bayiler — şablon sırası + en alttaki GRİ/DELİST ürünler (~355+)
  // SO UNIT → SO T/O → SI UNIT → SI T/O; maxRow gri bloğu kapsar
  return { maxRow: 450, maxCol: 280 };
}

/** Sheet’e göre gizlenecek kolonlar (1-based). SİPARİŞ: COMM LINE + PRODUCT HIERARCHY */
function hiddenColumns(name) {
  const n = String(name || '').toUpperCase();
  if (n === 'SİPARİŞ' || n === 'SIPARIS') return new Set([4, 5]);
  return new Set();
}

/**
 * ExcelJS, şablondan kopyalanmış drawing/comment'leri okurken çöküyor.
 * Önizleme için bunları zip'ten temizleyip yükle.
 */
async function loadWorkbookSafe(filePath) {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  Object.keys(zip.files)
    .filter(
      (n) =>
        /^xl\/(drawings|media|charts|comments|threadedComments)\//.test(n) ||
        /comments|vmlDrawing|printerSettings|embeddings/.test(n)
    )
    .forEach((n) => zip.remove(n));

  for (const name of Object.keys(zip.files)) {
    if (!/xl\/worksheets\/_rels\/.*\.rels$/.test(name) && name !== 'xl/_rels/workbook.xml.rels') {
      continue;
    }
    const xml = await zip.file(name).async('string');
    zip.file(
      name,
      xml.replace(
        /<Relationship[^>]*Target="[^"]*(?:drawings|media|charts|comments|vmlDrawing|printerSettings|threadedComment)[^"]*"[^>]*\/>/g,
        ''
      )
    );
  }
  for (const name of Object.keys(zip.files)) {
    if (!/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) continue;
    const xml = await zip.file(name).async('string');
    zip.file(
      name,
      xml
        .replace(/<drawing[^>]*\/>/g, '')
        .replace(/<legacyDrawing[^>]*\/>/g, '')
        .replace(/<legacyDrawingHF[^>]*\/>/g, '')
        .replace(/<picture[^>]*\/>/g, '')
    );
  }

  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return wb;
}

function worksheetToHtml(ws, sheetName) {
  const lim = sheetLimits(sheetName);
  const maxRow = Math.min(ws.rowCount || lim.maxRow, lim.maxRow);
  // Şablon başlıkları boş veri olsa da lim.maxCol’a kadar göster (SO T/O→SI Unit→SI T/O)
  const reported = Number(ws.columnCount) || 0;
  const maxCol = Math.min(Math.max(reported, lim.maxCol), lim.maxCol);

  /** @type {Map<string, {rowspan:number, colspan:number}>} */
  const mergeMap = new Map();
  /** @type {Set<string>} */
  const skip = new Set();
  const merges = (ws.model && ws.model.merges) || [];
  for (const m of merges) {
    const [a, b] = String(m).split(':');
    if (!a || !b) continue;
    const start = ws.getCell(a);
    const end = ws.getCell(b);
    const r1 = start.row;
    const c1 = start.col;
    const r2 = end.row;
    const c2 = end.col;
    if (r1 > maxRow || c1 > maxCol) continue;
    mergeMap.set(`${r1}:${c1}`, {
      rowspan: Math.min(r2, maxRow) - r1 + 1,
      colspan: Math.min(c2, maxCol) - c1 + 1
    });
    for (let r = r1; r <= Math.min(r2, maxRow); r++) {
      for (let c = c1; c <= Math.min(c2, maxCol); c++) {
        if (r === r1 && c === c1) continue;
        skip.add(`${r}:${c}`);
      }
    }
  }

  const hideCols = hiddenColumns(sheetName);

  const colWidths = [];
  for (let c = 1; c <= maxCol; c++) {
    if (hideCols.has(c)) continue;
    const col = ws.getColumn(c);
    const w = col && col.width != null ? Number(col.width) : 10;
    colWidths.push(Math.max(28, Math.round(w * 7)));
  }

  let html = '<div class="xlsx-sheet"><table class="xlsx-table"><colgroup>';
  for (const w of colWidths) {
    html += `<col style="width:${w}px">`;
  }
  html += '</colgroup>';

  // Ürün satırı (AKTİF/GRİ) olan sheet’ler — ÖZET / SİP. ÖZET hariç
  const isBayiLike = !/^(ÖZET|OZET|SİP\.?\s*ÖZET|SIP\.?\s*OZET)$/i.test(String(sheetName || '').trim());
  const isSrpWhs = /^SRP/i.test(String(sheetName || '')) ||
    /^(SİP\.?\s*ÖZET|SIP\.?\s*OZET)$/i.test(String(sheetName || '').trim());
  const isSiparis = /^(SİPARİŞ|SIPARIS)$/i.test(String(sheetName || '').trim());
  const siparisStarts = (SIPARIS && SIPARIS.monthBlockStarts) || [];
  const siparisWidth = (SIPARIS && SIPARIS.monthBlockWidth) || 21;

  function siparisMonthLabel(rowNum, col, text) {
    if (!isSiparis || rowNum < 6 || rowNum > 8 || !text || !/Ocak/i.test(text)) return text;
    for (let i = 0; i < siparisStarts.length; i++) {
      const s = siparisStarts[i];
      if (col >= s && col < s + siparisWidth) {
        const ay = AYLAR[i];
        return ay ? String(text).replace(/Ocak/gi, ay.tr) : text;
      }
    }
    return text;
  }

  for (let r = 1; r <= maxRow; r++) {
    const row = ws.getRow(r);
    const rh = row && row.height != null ? Math.max(16, Math.round(Number(row.height) * 1.2)) : null;
    const statusVal = String((ws.getCell(r, 1).value != null ? ws.getCell(r, 1).value : '') || '')
      .toLocaleUpperCase('tr');
    const statusFold = statusVal.replace(/İ/g, 'I');
    const isGreyRow =
      isBayiLike &&
      r >= 11 &&
      (statusVal === 'GRİ' ||
        statusFold === 'GRI' ||
        statusVal === 'DELİST' ||
        statusFold === 'DELIST' ||
        statusFold === 'PASIF' ||
        statusVal === 'PASİF' ||
        statusFold.indexOf('DEAKTIF') >= 0 ||
        statusFold.indexOf('DELIST') >= 0);
    const isLansmanRow = isBayiLike && r >= 11 && (statusVal === 'L' || statusVal === 'LANSMAN');
    const isAktifRow =
      isBayiLike && r >= 11 && (statusVal === 'AKTİF' || statusFold === 'AKTIF') && !isLansmanRow;
    const isProductRow = isAktifRow || isGreyRow || isLansmanRow;
    const trClass = isGreyRow
      ? ' class="xlsx-product xlsx-grey"'
      : isLansmanRow
        ? ' class="xlsx-product xlsx-lansman"'
        : isProductRow
          ? ' class="xlsx-product"'
          : '';
    html += rh ? `<tr${trClass} style="height:${rh}px">` : `<tr${trClass}>`;
    for (let c = 1; c <= maxCol; c++) {
      if (hideCols.has(c)) continue;
      const key = `${r}:${c}`;
      if (skip.has(key)) continue;
      const cell = ws.getCell(r, c);
      let text = cellText(cell.value, cell.numFmt, { srpMonthShort: isSrpWhs });
      text = siparisMonthLabel(r, c, text);
      if (isSiparis && text) {
        text = String(text)
          .replace(/Satışa Göre İhtiKDaç/gi, 'Satışa Göre İhtiyaç')
          .replace(/Forecaste Göre ihtiyaç/gi, "Forecast'a Göre İhtiyaç");
      }
      const styles = [];
      let bg = null;
      if (!isProductRow && cell.fill && cell.fill.fgColor) {
        if (cell.fill.fgColor.argb) bg = argbToCss(cell.fill.fgColor.argb);
        else if (cell.fill.fgColor.theme != null) {
          bg = themeColor(cell.fill.fgColor.theme, cell.fill.fgColor.tint);
        }
      }
      if (isGreyRow) {
        styles.push('background:#a6a6a6');
        styles.push('color:#111111');
      } else if (isLansmanRow) {
        styles.push('background:#c5e0b3');
      } else if (isAktifRow) {
        styles.push('background:#ffffff');
      } else if (bg && bg.toLowerCase() !== '#ffffff') {
        styles.push(`background:${bg}`);
      }
      if (cell.font) {
        if (cell.font.bold) styles.push('font-weight:700');
        if (cell.font.italic) styles.push('font-style:italic');
        let fc = null;
        if (cell.font.color && cell.font.color.argb) fc = argbToCss(cell.font.color.argb);
        else if (cell.font.color && cell.font.color.theme != null) {
          fc = themeColor(cell.font.color.theme, cell.font.color.tint);
        }
        if (fc) styles.push(`color:${fc}`);
        if (cell.font.size) styles.push(`font-size:${Math.max(9, Number(cell.font.size))}px`);
      }
      const align = cell.alignment && cell.alignment.horizontal;
      if (align) styles.push(`text-align:${align}`);
      else if (rawNumber(cell.value) != null) styles.push('text-align:right');
      if (cell.alignment && cell.alignment.vertical) styles.push(`vertical-align:${cell.alignment.vertical}`);
      if (cell.alignment && cell.alignment.wrapText) styles.push('white-space:pre-wrap');
      // Kenar çizgileri CSS’te (inline şişirmesin); sadece medium/thick vurgula
      const border = cell.border || {};
      for (const side of ['top', 'right', 'bottom', 'left']) {
        const b = border[side];
        if (!b || (b.style !== 'medium' && b.style !== 'thick')) continue;
        const bc =
          (b.color && argbToCss(b.color.argb)) ||
          (b.color && b.color.theme != null ? themeColor(b.color.theme, b.color.tint) : null) ||
          '#333';
        styles.push(`border-${side}:2px solid ${bc === '#FFFFFF' || bc === '#ffffff' ? '#333' : bc}`);
      }
      const merge = mergeMap.get(key);
      html += '<td';
      if (merge) {
        if (merge.rowspan > 1) html += ` rowspan="${merge.rowspan}"`;
        if (merge.colspan > 1) html += ` colspan="${merge.colspan}"`;
      }
      if (styles.length) html += ` style="${styles.join(';')}"`;
      html += `>${escapeHtml(text)}</td>`;
    }
    html += '</tr>';
  }
  html += '</table></div>';
  return { html, sheet: sheetName, maxRow, maxCol };
}

/** Office theme index → yaklaşık hex (Excel default theme) */
function themeColor(theme, tint) {
  const base = [
    '#FFFFFF', // 0 lt1
    '#000000', // 1 dk1
    '#E7E6E6', // 2 lt2
    '#44546A', // 3 dk2
    '#5B9BD5', // 4 accent1
    '#ED7D31', // 5 accent2
    '#A9D08E', // 6 accent3
    '#FFC000', // 7 accent4
    '#5B9BD5', // 8 accent5
    '#70AD47' // 9 accent6
  ];
  let hex = base[theme] || '#808080';
  if (tint != null && tint !== 0) {
    hex = applyTint(hex, Number(tint));
  }
  return hex;
}

function applyTint(hex, tint) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255;
  let g = (n >> 8) & 255;
  let b = n & 255;
  if (tint < 0) {
    r = Math.round(r * (1 + tint));
    g = Math.round(g * (1 + tint));
    b = Math.round(b * (1 + tint));
  } else {
    r = Math.round(r + (255 - r) * tint);
    g = Math.round(g + (255 - g) * tint);
    b = Math.round(b + (255 - b) * tint);
  }
  const h = (x) => x.toString(16).padStart(2, '0');
  return `#${h(Math.max(0, Math.min(255, r)))}${h(Math.max(0, Math.min(255, g)))}${h(Math.max(0, Math.min(255, b)))}`;
}

/** path+mtime → workbook; path+mtime+sheet → html */
const wbCache = new Map();
const htmlCache = new Map();
const CACHE_MAX = 8;

function cacheKey(filePath) {
  const st = fs.statSync(filePath);
  return `${filePath}::${st.mtimeMs}::${st.size}`;
}

function trimCache(map) {
  while (map.size > CACHE_MAX) {
    const first = map.keys().next().value;
    map.delete(first);
  }
}

async function loadWorkbookCached(filePath) {
  const key = cacheKey(filePath);
  if (wbCache.has(key)) return wbCache.get(key);
  const wb = await loadWorkbookSafe(filePath);
  wbCache.clear(); // eski mtime’ları düş
  wbCache.set(key, wb);
  return wb;
}

/**
 * Excel sheet → stil koruyan HTML tablo (workbook + HTML önbellekli).
 */
async function workbookSheetToHtml(filePath, sheetName) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Excel dosyası bulunamadı');
  }
  const key = `${cacheKey(filePath)}::${sheetName}`;
  if (htmlCache.has(key)) return htmlCache.get(key);

  const wb = await loadWorkbookCached(filePath);
  const ws = wb.getWorksheet(sheetName);
  if (!ws) throw new Error('Sheet bulunamadı: ' + sheetName);
  const payload = worksheetToHtml(ws, sheetName);
  htmlCache.set(key, payload);
  trimCache(htmlCache);
  return payload;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolveDownloadPath(downloadUrl, outputDir) {
  if (!downloadUrl) return null;
  const name = path.basename(String(downloadUrl).split('?')[0]);
  if (!name) return null;
  const full = path.join(outputDir, name);
  return fs.existsSync(full) ? full : null;
}

module.exports = {
  workbookSheetToHtml,
  worksheetToHtml,
  resolveDownloadPath,
  sheetLimits,
  loadWorkbookSafe
};
