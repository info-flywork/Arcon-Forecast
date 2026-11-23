'use strict';

function round(x) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

/**
 * Motor sonucunu ekran arayüzü için kompakt JSON'a dönüştürür.
 */
function shapeForecast(result) {
  const bayiler = Object.keys(result.bayiForecasts || {});

  const bayiForecasts = {};
  for (const bayi of bayiler) {
    bayiForecasts[bayi] = (result.bayiForecasts[bayi] || []).map((row) => {
      const months = {};
      for (let m = 1; m <= 12; m++) {
        const s = row.months[m] || {};
        months[m] = {
          soA: round(s.soActual),
          soF: round(s.soForecast),
          siA: round(s.siActual),
          siF: round(s.siForecast),
          soFc: round(s.soForecastCiro),
          siFc: round(s.siForecastCiro)
        };
      }
      const p = row.product || {};
      return {
        ref: p.referans1 || p.barkod1 || '',
        urun: p.urun || '',
        hier: p.productHierarchy || '',
        durum: p.durum || '',
        abc: p.abc || '',
        index: round(row.index),
        months
      };
    });
  }

  const lansman = (result.lansmanPlans || [])
    .map((l) => {
      const p = l.product || {};
      return {
        ref: p.referans1 || p.barkod1 || '',
        urun: p.urun || '',
        tarih: l.lansmanTarihi || '',
        ay: l.month || null,
        adet: l.lansmanAdet || 0,
        dagitilan: l.distributeTotal || 0,
        depo: l.depoKalan || 0,
        byBayi: l.byBayi || {}
      };
    })
    .filter((x) => x.adet || x.dagitilan);

  const siparis = (result.siparis || []).map((s) => {
    const p = s.product || {};
    const orders = {};
    for (const [m, o] of Object.entries(s.orders || {})) {
      orders[m] = {
        ihtiyac: round(o.needForecast),
        satisIhtiyac: round(o.needSales),
        depo: round(o.depo),
        yoldaki: round(o.yoldaki),
        siparis: round(o.siparisAdet),
        karsilama: round(o.karsilamaPct)
      };
    }
    return { ref: p.referans1 || p.barkod1 || '', urun: p.urun || '', orders };
  });

  return { bayiler, bayiForecasts, ozet: result.ozet, lansman, siparis };
}

module.exports = { shapeForecast };
