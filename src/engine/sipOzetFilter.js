'use strict';

/**
 * SİP. ÖZET sadece lansman ürünlerini içerir.
 * Lansman ürünü = katalogda durumu L olan ürün + aynı kod ailesindeki tester / sample.
 * Kod ailesi: SLY1 27140 (satış) · SLY2 27140 (tester) · SLY3 27140 (sample) · SLY8 82740 (tester)
 * → harf öneki + ilk rakamdan sonraki 5 hane aynı.
 */
function codeFamily(ref) {
  const m = String(ref || '').trim().toUpperCase().match(/^([A-Z]+)\d(\d{5})$/);
  return m ? m[1] + m[2] : null;
}

function isLansmanProduct(p) {
  const d = String((p && p.durum) || '').trim().toLocaleUpperCase('tr-TR');
  return d === 'L' || d === 'LANSMAN';
}

function isHeaderRow(r) {
  const ref = String(r.referans || '').trim().toLocaleLowerCase('tr-TR');
  return ref === 'referans' || ref === 'referans-1';
}

function filterSipOzetLansman(rows, catalog) {
  const refs = new Set();
  const families = new Set();
  for (const p of catalog || []) {
    if (!isLansmanProduct(p)) continue;
    for (const r of [p.referans1, p.referans2]) {
      const ref = String(r || '').trim().toUpperCase();
      if (!ref) continue;
      refs.add(ref);
      const f = codeFamily(ref);
      if (f) families.add(f);
    }
  }
  return (rows || []).filter((r) => {
    if (isHeaderRow(r)) return false;
    const ref = String(r.referans || '').trim().toUpperCase();
    if (!ref) return false;
    if (refs.has(ref)) return true;
    const f = codeFamily(ref);
    return !!(f && families.has(f));
  });
}

module.exports = { filterSipOzetLansman, codeFamily };
