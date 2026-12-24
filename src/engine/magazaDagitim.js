'use strict';

/**
 * Lansman ürünlerinin mağaza bazlı dağıtımı: bayinin lansman ayı adedi o bayinin mağazalarına bölünür.
 * Mağaza ağırlığı (dosyadaki AĞIRLIK kolonu) varsa ona göre, yoksa eşit.
 */

/** Adedi ağırlıklara göre tam sayı böler (en büyük kalan); toplam her zaman adede eşittir */
function bol(adet, agirliklar) {
  const top = agirliklar.reduce((a, b) => a + b, 0);
  if (!(adet > 0) || !(top > 0)) return agirliklar.map(() => 0);
  const raw = agirliklar.map((w) => (w / top) * adet);
  const out = raw.map(Math.floor);
  let kalan = adet - out.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - out[i], i])
    .sort((a, b) => b[0] - a[0] || a[1] - b[1])
    .forEach(([, i]) => { if (kalan > 0) { out[i]++; kalan--; } });
  return out;
}

/**
 * @param {object} result
 * @param {Array<{bayi,kod,ad,firma,sehir,agirlik}>} magazalar
 * @returns {{ gruplar: Array<{bayi, magazalar}>, rows: Array, agirlikli: boolean }}
 *   Mağaza listesi olmayan bayide tek kolon vardır (listeYok) ve bayinin tüm adedi orada görünür.
 */
function buildMagazaDagitim(result, magazalar) {
  const bayiler = Object.keys((result && result.bayiForecasts) || {});
  const gruplar = bayiler.map((bayi) => {
    const list = (magazalar || []).filter((m) => m.bayi === bayi);
    return list.length
      ? { bayi, magazalar: list }
      : { bayi, listeYok: true, magazalar: [{ bayi, kod: '', ad: 'Mağaza listesi yok', sehir: '', agirlik: null }] };
  });
  const rows = [];
  for (const l of (result && result.lansmanPlans) || []) {
    if (!(l.distributeTotal > 0)) continue;
    const p = l.product || {};
    const dagitim = {};
    let toplam = 0;
    for (const g of gruplar) {
      const adet = Math.round((l.byBayi && l.byBayi[g.bayi]) || 0);
      // Ağırlığı yazılmamış mağaza, ağırlık verilen bayide pay almaz
      const agirlikVar = g.magazalar.some((m) => m.agirlik > 0);
      dagitim[g.bayi] = bol(adet, g.magazalar.map((m) => (agirlikVar ? m.agirlik || 0 : 1)));
      toplam += adet;
    }
    rows.push({
      ref: p.referans1 || p.barkod1 || '', urun: p.urun || '', aks: p.aks || '', commLine: p.commLine || '',
      ay: l.month, adet: l.lansmanAdet || 0, minAdet: Number(l.minAdet) || 0, toplam, dagitim
    });
  }
  return { gruplar, rows, agirlikli: (magazalar || []).some((m) => m.agirlik > 0) };
}

module.exports = { buildMagazaDagitim, bol };
