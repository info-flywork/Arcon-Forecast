'use strict';

const ExcelJS = require('exceljs');
const { normalizeHeader } = require('./csv');

async function sheetToObjects(workbook, sheetName) {
  const ws = workbook.getWorksheet(sheetName);
  if (!ws) return [];
  const rows = [];
  let headers = [];
  ws.eachRow((row, rowNumber) => {
    const values = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      values[colNumber - 1] = cell.value != null ? String(cell.text != null ? cell.text : cell.value).trim() : '';
    });
    if (rowNumber === 1) {
      headers = values.map(normalizeHeader);
      return;
    }
    const obj = {};
    headers.forEach((h, i) => {
      if (!h) return;
      obj[h] = values[i] != null ? values[i] : '';
    });
    rows.push(obj);
  });
  return rows;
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
  return sheetToObjects(workbook, ws.name);
}

module.exports = {
  sheetToObjects,
  readXlsxSheets,
  readFirstSheet
};
