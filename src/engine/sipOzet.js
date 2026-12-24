'use strict';

/** SİP. ÖZET: yüklenen dosyadaki bütün satırlar (lansman, promosyon, stand, POSM…) ve aylık Euro tablosu */

const { siparisEuro } = require('./formulas');

/** Eski kayıtlarda mükerrer başlık satırı olabilir → ele */
function sipOzetSatirlari(rows) {
  return (rows || []).filter((r) => {
    const ref = String(r.referans || '').trim().toLocaleLowerCase('tr-TR');
    const ad = String(r.urunAdi || '').trim().toLocaleLowerCase('tr-TR');
    if (ref === 'referans' || ref === 'referans-1' || ad === 'ürün adı') return false;
    return !!(ref || ad);
  });
}

/** Date ya da 'YYYY-MM-DD…' → { yil, ay, gun }; tarih değilse null */
function tarihParcala(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : { yil: v.getFullYear(), ay: v.getMonth() + 1, gun: v.getDate() };
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m && +m[2] >= 1 && +m[2] <= 12 ? { yil: +m[1], ay: +m[2], gun: +m[3] } : null;
}

function satirEuro(r) {
  return siparisEuro(r.adet, r.exwork != null ? r.exwork : 1);
}

/**
 * Faturalama ayına göre Euro (yalnız `yil` yılındaki satırlar): aylar[0] = Ocak … aylar[11] = Aralık.
 * Şablondaki SUMIFS yalnız ayın 1'ine yazılan satırları buluyordu; burada ayın bütün günleri sayılır.
 */
function sipOzetAylik(rows, yil) {
  const aylar = Array.from({ length: 12 }, () => ({ saleable: 0, posm: 0 }));
  for (const r of sipOzetSatirlari(rows)) {
    const t = tarihParcala(r.faturaAy);
    if (!t || (yil && t.yil !== yil)) continue;
    const s1 = String(r.sektor1 || '').trim().toLocaleUpperCase('en-US');
    if (s1 === 'SALEABLE') aylar[t.ay - 1].saleable += satirEuro(r);
    else if (s1.includes('POSM')) aylar[t.ay - 1].posm += satirEuro(r);
  }
  for (const a of aylar) { a.saleable = +a.saleable.toFixed(2); a.posm = +a.posm.toFixed(2); }
  return aylar;
}

module.exports = { sipOzetSatirlari, sipOzetAylik, tarihParcala, satirEuro };
