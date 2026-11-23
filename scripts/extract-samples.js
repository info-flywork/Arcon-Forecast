'use strict';

const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { getTemplatePath } = require('../src/excel/loadTemplate');

function csvEscape(v) {
  const s = v == null ? '' : String(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function writeCsv(filePath, headers, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape(row[h])).join(','));
  }
  fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
}

function cellVal(cell) {
  if (!cell || cell.value == null) return '';
  const v = cell.value;
  if (typeof v === 'object' && v.result != null) return v.result;
  if (typeof v === 'object' && v.text != null) return v.text;
  if (typeof v === 'object' && v.richText) return v.richText.map((x) => x.text).join('');
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return v;
}

async function main() {
  const template = getTemplatePath();
  const outDir = path.join(__dirname, '../samples');
  fs.mkdirSync(outDir, { recursive: true });

  console.log('Reading template...', template);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(template);

  // INDEX DATA
  const indexWs = wb.getWorksheet('INDEX DATA');
  const indexRows = [];
  if (indexWs) {
    indexWs.eachRow((row, n) => {
      if (n === 1) return;
      indexRows.push({
        Yil: cellVal(row.getCell(1)),
        'Ay Sira': cellVal(row.getCell(2)),
        'Arcon Marka': cellVal(row.getCell(3)),
        Bayi: cellVal(row.getCell(4)),
        'Arcon Barkod': cellVal(row.getCell(5)),
        'Arcon Referans': cellVal(row.getCell(6)),
        'SO Adet': cellVal(row.getCell(7))
      });
    });
  }
  writeCsv(path.join(outDir, 'index-data.csv'), Object.keys(indexRows[0] || {
    Yil: '', 'Ay Sira': '', 'Arcon Marka': '', Bayi: '', 'Arcon Barkod': '', 'Arcon Referans': '', 'SO Adet': ''
  }), indexRows);
  console.log('index-data.csv', indexRows.length);

  const indexSiWs = wb.getWorksheet('INDEX DATA SI');
  const indexSiRows = [];
  if (indexSiWs) {
    indexSiWs.eachRow((row, n) => {
      if (n === 1) return;
      indexSiRows.push({
        Yil: cellVal(row.getCell(1)),
        'Ay Sira': cellVal(row.getCell(2)),
        'Arcon Marka': cellVal(row.getCell(3)),
        Bayi: cellVal(row.getCell(4)),
        'Arcon Barkod': cellVal(row.getCell(5)),
        'Arcon Referans': cellVal(row.getCell(6)),
        'SI Adet': cellVal(row.getCell(7))
      });
    });
  }
  writeCsv(path.join(outDir, 'index-data-si.csv'), Object.keys(indexSiRows[0] || {
    Yil: '', 'Ay Sira': '', 'Arcon Marka': '', Bayi: '', 'Arcon Barkod': '', 'Arcon Referans': '', 'SI Adet': ''
  }), indexSiRows);
  console.log('index-data-si.csv', indexSiRows.length);

  // SO 2026
  const soWs = wb.getWorksheet('SO 2026');
  const soRows = [];
  if (soWs) {
    soWs.eachRow((row, n) => {
      if (n === 1) return;
      soRows.push({
        Bayi: cellVal(row.getCell(1)),
        'Arcon Referans': cellVal(row.getCell(3)),
        'Arcon Barkod': cellVal(row.getCell(4)),
        Adet: cellVal(row.getCell(5)),
        'Ciro Kdv Hariç': cellVal(row.getCell(7)),
        'Ay Sira': cellVal(row.getCell(10)),
        Yil: cellVal(row.getCell(12)),
        'Arcon Marka': cellVal(row.getCell(13))
      });
    });
  }
  // Şablon SO sheet'i örnekte seyrek; INDEX DATA'dan 2026 satırlarını SO olarak da yaz
  if (soRows.length < 50) {
    for (const r of indexRows) {
      if (String(r.Yil) !== '2026') continue;
      soRows.push({
        Bayi: r.Bayi,
        'Arcon Referans': r['Arcon Referans'],
        'Arcon Barkod': r['Arcon Barkod'],
        Adet: r['SO Adet'],
        'Ciro Kdv Hariç': Number(r['SO Adet'] || 0) * 100,
        'Ay Sira': r['Ay Sira'],
        Yil: r.Yil,
        'Arcon Marka': r['Arcon Marka']
      });
    }
  }
  writeCsv(path.join(outDir, 'so-2026.csv'), Object.keys(soRows[0] || {
    Bayi: '', 'Arcon Referans': '', 'Arcon Barkod': '', Adet: '', 'Ciro Kdv Hariç': '', 'Ay Sira': '', Yil: '', 'Arcon Marka': ''
  }), soRows);
  console.log('so-2026.csv', soRows.length);

  // SI 2026
  const siWs = wb.getWorksheet('SI 2026');
  const siRows = [];
  if (siWs) {
    siWs.eachRow((row, n) => {
      if (n === 1) return;
      siRows.push({
        YIL: cellVal(row.getCell(3)),
        AY: cellVal(row.getCell(5)),
        'C/H ÜNVANI': cellVal(row.getCell(9)),
        'STOK KODU': cellVal(row.getCell(10)),
        MARKA: cellVal(row.getCell(12)),
        'NET MİKTAR': cellVal(row.getCell(21)),
        'NET TUTAR': cellVal(row.getCell(24)),
        BARKODU: cellVal(row.getCell(25))
      });
    });
  }
  if (siRows.length < 50) {
    for (const r of indexSiRows) {
      if (String(r.Yil) !== '2026') continue;
      siRows.push({
        YIL: r.Yil,
        AY: r['Ay Sira'],
        'C/H ÜNVANI': r.Bayi,
        'STOK KODU': r['Arcon Referans'],
        MARKA: r['Arcon Marka'],
        'NET MİKTAR': r['SI Adet'],
        'NET TUTAR': Number(r['SI Adet'] || 0) * 80,
        BARKODU: r['Arcon Barkod']
      });
    }
  }
  writeCsv(path.join(outDir, 'si-2026.csv'), Object.keys(siRows[0] || {
    YIL: '', AY: '', 'C/H ÜNVANI': '', 'STOK KODU': '', MARKA: '', 'NET MİKTAR': '', 'NET TUTAR': '', BARKODU: ''
  }), siRows);
  console.log('si-2026.csv', siRows.length);

  // Catalog from BEYMEN product rows
  const beymen = wb.getWorksheet('BEYMEN');
  const catalog = [];
  if (beymen) {
    for (let r = 11; r <= Math.min(beymen.rowCount, 450); r++) {
      const urun = cellVal(beymen.getCell(r, 6));
      const ref = cellVal(beymen.getCell(r, 9));
      const barkod = cellVal(beymen.getCell(r, 8));
      if (!urun && !ref && !barkod) continue;
      // skip category header rows (no barkod typically and F is category)
      if (!ref && !barkod) continue;
      catalog.push({
        DURUM: cellVal(beymen.getCell(r, 1)) || 'AKTİF',
        'LANSMAN TARİHİ': cellVal(beymen.getCell(r, 2)),
        AKS: cellVal(beymen.getCell(r, 3)),
        'COMM LINE': cellVal(beymen.getCell(r, 4)),
        'PRODUCT HIERARCHY': cellVal(beymen.getCell(r, 5)),
        ÜRÜN: urun,
        Cinsiyet: cellVal(beymen.getCell(r, 7)),
        'BARKOD-1': barkod,
        'REFERANS-1': ref,
        'BARKOD-2': cellVal(beymen.getCell(r, 10)),
        'REFERANS-2': cellVal(beymen.getCell(r, 11)),
        'BAYİ DURUM': cellVal(beymen.getCell(r, 12)),
        ABC: cellVal(beymen.getCell(r, 13)),
        '2026 PSF': '',
        '2026 WHS': ''
      });
    }
  }

  // prices from SRP,WHS — yalnızca sayısal değerleri al (formül sonucu yoksa boş bırak)
  const srp = wb.getWorksheet('SRP,WHS');
  if (srp) {
    const byRef = new Map();
    for (let r = 11; r <= Math.min(srp.rowCount, 500); r++) {
      const ref = cellVal(srp.getCell(r, 9));
      if (!ref) continue;
      const psf = cellVal(srp.getCell(r, 15));
      const whs = cellVal(srp.getCell(r, 29));
      byRef.set(String(ref), {
        psf: typeof psf === 'number' ? psf : '',
        whs: typeof whs === 'number' ? whs : ''
      });
    }
    for (const c of catalog) {
      const p = byRef.get(String(c['REFERANS-1']));
      if (p) {
        c['2026 PSF'] = p.psf;
        c['2026 WHS'] = p.whs;
      }
    }
  }

  writeCsv(path.join(outDir, 'catalog.csv'), Object.keys(catalog[0] || {}), catalog);
  console.log('catalog.csv', catalog.length);

  // noktalar (örnek)
  writeCsv(path.join(outDir, 'noktalar.csv'), ['Bayi', 'Nokta Sayisi'], [
    { Bayi: 'BEYMEN', 'Nokta Sayisi': 6 },
    { Bayi: 'COMMUNITE', 'Nokta Sayisi': 2 },
    { Bayi: 'SEVİL', 'Nokta Sayisi': 10 },
    { Bayi: 'SEPHORA', 'Nokta Sayisi': 8 },
    { Bayi: 'DİĞER', 'Nokta Sayisi': 5 },
    { Bayi: 'BOYNER', 'Nokta Sayisi': 4 }
  ]);

  // örnek lansman — katalogdan lansman tarihi olanlar veya ilk 3 SKU
  const lansman = catalog
    .filter((c) => c['LANSMAN TARİHİ'])
    .slice(0, 20)
    .map((c) => ({
      Referans: c['REFERANS-1'],
      Barkod: c['BARKOD-1'],
      Ürün: c.ÜRÜN,
      'Lansman Tarihi': c['LANSMAN TARİHİ'],
      'Lansman Adet': 90,
      'Raf Min': 4
    }));
  if (!lansman.length && catalog.length) {
    for (const c of catalog.slice(0, 3)) {
      lansman.push({
        Referans: c['REFERANS-1'],
        Barkod: c['BARKOD-1'],
        Ürün: c.ÜRÜN,
        'Lansman Tarihi': '2027-06-01',
        'Lansman Adet': 90,
        'Raf Min': 4
      });
    }
  }
  writeCsv(path.join(outDir, 'lansman.csv'), Object.keys(lansman[0] || {}), lansman);

  writeCsv(path.join(outDir, 'stok.csv'), ['Referans', 'Barkod', 'Depo Stok', 'Yoldaki', 'Tester Stok'],
    catalog.slice(0, 50).map((c) => ({
      Referans: c['REFERANS-1'],
      Barkod: c['BARKOD-1'],
      'Depo Stok': 5,
      Yoldaki: 0,
      'Tester Stok': 0
    }))
  );

  // SİP ÖZET
  const sip = wb.getWorksheet('SİP. ÖZET');
  const sipRows = [];
  if (sip) {
    sip.eachRow((row, n) => {
      if (n === 1) return;
      const ref = cellVal(row.getCell(3));
      const ad = cellVal(row.getCell(5));
      if (!ref && !ad) return;
      sipRows.push({
        'Faturalama Ayı': cellVal(row.getCell(1)),
        OCD: cellVal(row.getCell(2)),
        Referans: ref,
        Barkod: cellVal(row.getCell(4)),
        'Ürün Adı': ad,
        Sektör: cellVal(row.getCell(6)),
        Sektör1: cellVal(row.getCell(7)),
        Exwork: cellVal(row.getCell(8)),
        Adet: cellVal(row.getCell(9))
      });
    });
  }
  writeCsv(path.join(outDir, 'sip-ozet.csv'), Object.keys(sipRows[0] || {
    'Faturalama Ayı': '', OCD: '', Referans: '', Barkod: '', 'Ürün Adı': '', Sektör: '', Sektör1: '', Exwork: '', Adet: ''
  }), sipRows.slice(0, 200));
  console.log('sip-ozet.csv', sipRows.length);
  console.log('Done ->', outDir);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
