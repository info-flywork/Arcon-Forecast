'use strict';

const path = require('path');
const fs = require('fs');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');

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

function cellText(value, numFmt) {
  if (value == null || value === '') return '';
  const n = rawNumber(value);
  if (n != null) return formatNumber(n, numFmt);
  if (typeof value !== 'object') return String(value);
  if (value.richText) return value.richText.map((t) => t.text || '').join('');
  if (value.text != null) return String(value.text);
  if (value instanceof Date) return formatDate(value);
  if (value.sharedFormula != null) return '';
  if (value.formula != null) return '';
  return '';
}

function sheetLimits(name) {
  const n = String(name || '').toUpperCase();
  if (n === 'ÖZET' || n === 'OZET') return { maxRow: 45, maxCol: 16 };
  if (n === 'SİP. ÖZET' || n === 'SIP. OZET') return { maxRow: 120, maxCol: 18 };
  if (n === 'SRP,WHS' || n === 'SRP') return { maxRow: 450, maxCol: 35 };
  if (n === 'LANSMAN') return { maxRow: 450, maxCol: 60 };
  if (n === 'SİPARİŞ' || n === 'SIPARIS') return { maxRow: 450, maxCol: 45 };
  // TOTAL / bayiler — meta + YTD + 12 ay SO bloğu (~col 77+) + biraz SI
  return { maxRow: 450, maxCol: 100 };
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
  const maxCol = Math.min(ws.columnCount || lim.maxCol, lim.maxCol);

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

  const colWidths = [];
  for (let c = 1; c <= maxCol; c++) {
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

  for (let r = 1; r <= maxRow; r++) {
    const row = ws.getRow(r);
    const rh = row && row.height != null ? Math.max(16, Math.round(Number(row.height) * 1.2)) : null;
    const statusVal = String((ws.getCell(r, 1).value != null ? ws.getCell(r, 1).value : '') || '')
      .toLocaleUpperCase('tr');
    const isProductRow =
      isBayiLike && r >= 11 && (statusVal === 'AKTİF' || statusVal === 'GRİ' || statusVal === 'GRI');
    const trClass = isProductRow ? ' class="xlsx-product"' : '';
    html += rh ? `<tr${trClass} style="height:${rh}px">` : `<tr${trClass}>`;
    for (let c = 1; c <= maxCol; c++) {
      const key = `${r}:${c}`;
      if (skip.has(key)) continue;
      const cell = ws.getCell(r, c);
      const text = cellText(cell.value, cell.numFmt);
      const styles = [];
      let bg = null;
      if (!isProductRow && cell.fill && cell.fill.fgColor) {
        if (cell.fill.fgColor.argb) bg = argbToCss(cell.fill.fgColor.argb);
        else if (cell.fill.fgColor.theme != null) {
          bg = themeColor(cell.fill.fgColor.theme, cell.fill.fgColor.tint);
        }
      }
      if (isProductRow) {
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
      const border = cell.border;
      if (border) {
        for (const side of ['top', 'right', 'bottom', 'left']) {
          const b = border[side];
          if (!b || !b.style) continue;
          const bc =
            (b.color && argbToCss(b.color.argb)) ||
            (b.color && b.color.theme != null ? themeColor(b.color.theme, b.color.tint) : null) ||
            '#000';
          const w = b.style === 'medium' || b.style === 'thick' ? '2px' : '1px';
          styles.push(`border-${side}:${w} solid ${bc}`);
        }
      }
      const merge = mergeMap.get(key);
      const tag = 'td';
      html += `<${tag}`;
      if (merge) {
        if (merge.rowspan > 1) html += ` rowspan="${merge.rowspan}"`;
        if (merge.colspan > 1) html += ` colspan="${merge.colspan}"`;
      }
      if (styles.length) html += ` style="${styles.join(';')}"`;
      html += `>${escapeHtml(text)}</${tag}>`;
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

/**
 * Excel sheet → stil koruyan HTML tablo.
 */
async function workbookSheetToHtml(filePath, sheetName) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Excel dosyası bulunamadı');
  }
  const wb = await loadWorkbookSafe(filePath);
  const ws = wb.getWorksheet(sheetName);
  if (!ws) throw new Error('Sheet bulunamadı: ' + sheetName);
  return worksheetToHtml(ws, sheetName);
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
