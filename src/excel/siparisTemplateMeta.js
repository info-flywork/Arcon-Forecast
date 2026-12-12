'use strict';

/**
 * SİPARİŞ şablonundaki ürün bazlı tester bilgileri (N..U kolonları):
 * EXWORK, TESTER BARKOD/REF 1-3, TESTER EXWORK. Katalogda yok → şablondan bir kez okunur.
 */
const ExcelJS = require('exceljs');
const { getTemplatePath } = require('./loadTemplate');

let cache = null;
let loading = null;

function cellText(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.result != null) return String(v.result);
    if (v.text != null) return String(v.text);
    return '';
  }
  return String(v).trim();
}

async function primeSiparisTemplateMeta() {
  if (cache) return cache;
  if (loading) return loading;
  loading = (async () => {
    const map = new Map();
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(getTemplatePath());
      const ws = wb.getWorksheet('SİPARİŞ');
      if (ws) {
        for (let r = 11; r <= ws.rowCount; r++) {
          const ref = cellText(ws.getCell(r, 9).value);
          if (!ref) continue;
          map.set(ref, {
            testerBarkod1: cellText(ws.getCell(r, 15).value),
            testerRef1: cellText(ws.getCell(r, 16).value),
            testerBarkod2: cellText(ws.getCell(r, 17).value),
            testerRef2: cellText(ws.getCell(r, 18).value),
            testerBarkod3: cellText(ws.getCell(r, 19).value),
            testerRef3: cellText(ws.getCell(r, 20).value)
          });
        }
      }
    } catch (err) {
      console.warn('SİPARİŞ şablon tester bilgisi okunamadı:', err.message);
    }
    cache = map;
    return map;
  })();
  return loading;
}

function getSiparisTemplateMeta(ref) {
  return (cache && cache.get(String(ref || '').trim())) || null;
}

module.exports = { primeSiparisTemplateMeta, getSiparisTemplateMeta };
