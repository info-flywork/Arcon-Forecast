'use strict';

const fs = require('fs');

function detectDelimiter(line) {
  const commas = (line.match(/,/g) || []).length;
  const semis = (line.match(/;/g) || []).length;
  const tabs = (line.match(/\t/g) || []).length;
  if (tabs >= commas && tabs >= semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

/** Satırlara böler; tırnak içindeki satır sonu (ör. iki satıra bölünmüş ürün adı) kaydı bölmez */
function kayitlaraBol(raw) {
  const satirlar = raw.split(/\r?\n/);
  const out = [];
  let acik = null;
  for (const l of satirlar) {
    const tek = (l.match(/"/g) || []).length % 2 === 1;
    if (acik == null) {
      if (tek) acik = l;
      else out.push(l);
    } else {
      acik += ` ${l}`;
      if (tek) {
        out.push(acik);
        acik = null;
      }
    }
  }
  // Kapanmayan tırnak varsa dosyanın kalanı tek kayda yutulmasın: eski davranış
  return acik == null ? out : satirlar;
}

function parseCsvLine(line, delimiter) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function normalizeHeader(h) {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // combining marks (İ → I + mark)
    .trim()
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/\s+/g, ' ');
}

function headerScore(colsNormalized) {
  const joined = colsNormalized.join(' | ');
  let score = 0;
  const markers = [
    'durum', 'urun', 'barkod', 'referans', 'bayi', 'yil', 'ay sira', 'adet',
    'marka', 'ciro', 'stok kodu', 'stokku', 'envanter', 'net miktar', 'lansman',
    'psf', 'whs', 'bayi kodu', 'magaza kodu'
  ];
  for (const m of markers) {
    if (joined.includes(m)) score += m.length >= 5 ? 3 : 2;
  }
  // tamamen boş / sayısal satırları ele
  const nonempty = colsNormalized.filter((c) => c && !/^\d+([.,]\d+)?$/.test(c));
  if (nonempty.length < 3) score = 0;
  return score;
}

/**
 * CSV dosyasını obje dizisine çevirir.
 * Şablon TOTAL gibi dosyalarda başlık ilk satırda olmayabilir — ilk ~40 satırda arar.
 * @param {string} filePath
 * @param {object} [opts]
 * @returns {object[]}
 */
function readCsv(filePath, opts = {}) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = kayitlaraBol(raw).filter((l) => l.trim().length);
  if (!lines.length) return [];
  const delimiter = opts.delimiter || detectDelimiter(lines[0]);

  let headerIdx = 0;
  let best = -1;
  const scan = Math.min(lines.length, opts.headerScanRows || 40);
  for (let i = 0; i < scan; i++) {
    const cols = parseCsvLine(lines[i], delimiter).map(normalizeHeader);
    const sc = headerScore(cols);
    if (sc > best) {
      best = sc;
      headerIdx = i;
    }
  }
  if (best < 4) headerIdx = 0;

  const headers = parseCsvLine(lines[headerIdx], delimiter).map(normalizeHeader);
  const rows = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i], delimiter);
    const obj = {};
    headers.forEach((h, idx) => {
      if (!h) return;
      obj[h] = cols[idx] != null ? String(cols[idx]).trim() : '';
    });
    rows.push(obj);
  }
  return rows;
}

function pick(row, aliases) {
  for (const a of aliases) {
    const key = normalizeHeader(a);
    if (row[key] != null && row[key] !== '') return row[key];
  }
  // fuzzy includes — yalnızca 3+ karakterlik alias'larda (tek harf yanlış eşleşir)
  const keys = Object.keys(row);
  for (const a of aliases) {
    const needle = normalizeHeader(a);
    if (needle.length < 3) continue;
    const found = keys.find((k) => k === needle || (needle.length >= 3 && k.includes(needle)));
    if (found && row[found] !== '') return row[found];
  }
  return '';
}

function toNumber(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  const s = String(v).replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  // if European format already handled poorly, try simple replace
  const n = Number(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

function toInt(v) {
  return Math.round(toNumber(v));
}

module.exports = {
  readCsv,
  pick,
  toNumber,
  toInt,
  normalizeHeader
};
