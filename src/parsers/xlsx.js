'use strict';

const ExcelJS = require('exceljs');
const { normalizeHeader } = require('./csv');

function headerScore(colsNormalized) {
  const joined = colsNormalized.join(' | ');
  let score = 0;
  const markers = [
    'durum', 'urun', 'barkod', 'referans', 'bayi', 'yil', 'ay sira', 'adet',
    'marka', 'ciro', 'stok kodu', 'stokku', 'envanter', 'net miktar', 'lansman',
    'psf', 'whs', 'bayi kodu', 'magaza kodu', 'mağaza kodu'
  ];
  for (const m of markers) {
    if (joined.includes(m)) score += m.length >= 5 ? 3 : 2;
  }
  const nonempty = colsNormalized.filter((c) => c && !/^\d+([.,]\d+)?$/.test(c));
  if (nonempty.length < 3) score = 0;
  return score;
}

function rowsFromWorksheet(ws) {
  if (!ws) return [];
  const matrix = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const values = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      let v = '';
      if (cell.value != null) {
        if (cell.text != null && String(cell.text).trim() !== '') v = String(cell.text).trim();
        else if (typeof cell.value === 'object' && cell.value.result != null) v = String(cell.value.result).trim();
        else v = String(cell.value).trim();
      }
      values[colNumber - 1] = v;
    });
    if (values.some((x) => x)) matrix.push(values);
  });
  if (!matrix.length) return [];

  let headerIdx = 0;
  let best = -1;
  const scan = Math.min(matrix.length, 40);
  for (let i = 0; i < scan; i++) {
    const cols = (matrix[i] || []).map(normalizeHeader);
    const sc = headerScore(cols);
    if (sc > best) {
      best = sc;
      headerIdx = i;
    }
  }
  if (best < 4) headerIdx = 0;

  const headers = (matrix[headerIdx] || []).map(normalizeHeader);
  const rows = [];
  for (let i = headerIdx + 1; i < matrix.length; i++) {
    const values = matrix[i] || [];
    const obj = {};
    headers.forEach((h, idx) => {
      if (!h) return;
      obj[h] = values[idx] != null ? String(values[idx]).trim() : '';
    });
    rows.push(obj);
  }
  return rows;
}

async function sheetToObjects(workbook, sheetName) {
  const ws = workbook.getWorksheet(sheetName);
  return rowsFromWorksheet(ws);
}

async function readXlsxSheets(filePath, sheetNames) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const out = {};
  for (const name of sheetNames) {
    out[name] = await sheetToObjects(workbook, name);
  }
  return out;
}

async function readFirstSheet(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const ws = workbook.worksheets[0];
  if (!ws) return [];
  return rowsFromWorksheet(ws);
}

module.exports = {
  sheetToObjects,
  readXlsxSheets,
  readFirstSheet
};
