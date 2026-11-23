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

/**
 * CSV dosyasını obje dizisine çevirir.
 * @param {string} filePath
 * @param {object} [opts]
 * @returns {object[]}
 */
function readCsv(filePath, opts = {}) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length);
  if (!lines.length) return [];
  const delimiter = opts.delimiter || detectDelimiter(lines[0]);
  const headers = parseCsvLine(lines[0], delimiter).map(normalizeHeader);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i], delimiter);
    const obj = {};
    headers.forEach((h, idx) => {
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
