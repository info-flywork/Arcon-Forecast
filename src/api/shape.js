'use strict';

const { isGrey } = require('../engine/greyStock');

function round(x) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function shapeBayiRows(rows) {
  return (rows || []).map((row) => {
    const months = {};
    for (let m = 1; m <= 12; m++) {
      const s = row.months[m] || {};
      months[m] = {
        soA: round(s.soActual),
        soF: round(s.soForecast),
        soAf: round(s.soActualFy),
        siA: round(s.siActual),
        siF: round(s.siForecast),
        siAf: round(s.siActualFy),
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
      lansmanTarihi: p.lansmanTarihi || '',
      aks: p.aks || '',
      commLine: p.commLine || '',
      cinsiyet: p.cinsiyet || '',
      barkod1: p.barkod1 || '',
      barkod2: p.barkod2 || '',
      referans2: p.referans2 || '',
      bayiDurum: p.bayiDurum || '',
      grey: isGrey(p),
      abc: p.abc || '',
      index: round(row.index),
      months
    };
  });
}

function shapeLansman(result) {
  return (result.lansmanPlans || [])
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
}

function shapeSiparis(result) {
  return (result.siparis || []).map((s) => {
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
}

function shapePricing(result) {
  const catalog = result.catalog || [];
  const pricesByRef = result.pricesByRef || {};
  return catalog.map((p) => {
    const key = p.referans1 || p.barkod1 || '';
    const prices = pricesByRef[key] || { psf: {}, whs: {} };
    const psf = {};
    const whs = {};
    for (let m = 1; m <= 12; m++) {
      psf[m] = round(prices.psf && prices.psf[m]);
      whs[m] = round(prices.whs && prices.whs[m]);
    }
    return {
      ref: key,
      urun: p.urun || '',
      grey: isGrey(p),
      abc: p.abc || '',
      psf2026: round(p.psf2026),
      whs2026: round(p.whs2026),
      psf,
      whs
    };
  }).filter((r) => r.ref);
}

/**
 * Motor sonucunu ekran arayüzü için JSON'a dönüştürür.
 * @param {object} result
 * @param {{ mode?: 'preview'|'full' }} [opts]
 * preview: ÖZET + bayiler listesi (sheet’ler lazy yüklenir) — hızlı yanıt
 * full: tüm sheet verisi
 */
function shapeForecast(result, opts = {}) {
  const mode = opts.mode || 'preview';
  const bayiler = Object.keys(result.bayiForecasts || {});

  if (mode === 'preview') {
    return {
      bayiler,
      bayiForecasts: {},
      ozet: result.ozet,
      lansman: null,
      siparis: null,
      lazy: true
    };
  }

  const bayiForecasts = {};
  for (const bayi of bayiler) {
    bayiForecasts[bayi] = shapeBayiRows(result.bayiForecasts[bayi]);
  }

  return {
    bayiler,
    bayiForecasts,
    ozet: result.ozet,
    lansman: shapeLansman(result),
    siparis: shapeSiparis(result),
    lazy: false
  };
}

/**
 * Tek sheet verisi (lazy tab yükleme).
 * @param {object} result
 * @param {string} sheet
 */
function shapeSheet(result, sheet) {
  const raw = String(sheet || '');
  const name = raw.toUpperCase();
  const bayiler = Object.keys(result.bayiForecasts || {});

  if (name === 'ÖZET' || name === 'OZET') {
    return { sheet: 'ÖZET', ozet: result.ozet, bayiler };
  }
  if (name === 'TOTAL') {
    return { sheet: 'TOTAL', rows: shapeBayiRows(result.total), bayiler };
  }
  if (name === 'LANSMAN') {
    return { sheet: 'LANSMAN', lansman: shapeLansman(result), bayiler };
  }
  if (name === 'SİPARİŞ' || name === 'SIPARIS') {
    return { sheet: 'SİPARİŞ', siparis: shapeSiparis(result) };
  }
  if (
    name === 'SİP. ÖZET' ||
    name === 'SIP. OZET' ||
    name === 'SİPARİŞ ÖZET' ||
    name === 'SIPARIS OZET' ||
    raw === 'SİP. ÖZET' ||
    raw === 'Sipariş özeti'
  ) {
    const rows = ((result.raw && result.raw.sipOzet) || []).map((r) => ({
      faturaAy: r.faturaAy || '',
      ocd: r.ocd || '',
      ref: r.referans || '',
      barkod: r.barkod || '',
      urun: r.urunAdi || '',
      sektor: r.sektor || '',
      sektor1: r.sektor1 || '',
      exwork: round(r.exwork),
      adet: round(r.adet),
      euro: round(Number(r.adet) * Number(r.exwork))
    }));
    return { sheet: 'SİP. ÖZET', sipOzet: rows };
  }
  if (name === 'SRP,WHS' || name === 'SRP' || raw === 'SRP,WHS') {
    return { sheet: 'SRP,WHS', pricing: shapePricing(result) };
  }
  if (bayiler.includes(sheet) || bayiler.includes(name) || bayiler.includes(raw)) {
    const key = bayiler.includes(sheet) ? sheet : (bayiler.includes(raw) ? raw : name);
    return { sheet: key, rows: shapeBayiRows(result.bayiForecasts[key]), bayiler };
  }
  throw new Error('Sheet bulunamadı: ' + sheet);
}

module.exports = { shapeForecast, shapeSheet };
