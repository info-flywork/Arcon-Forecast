'use strict';

const { isGrey, sortAktifThenGrey } = require('../engine/greyStock');

function round(x) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function roundMoney(x) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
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
        soAc: roundMoney(s.soActualCiro),
        soFc: roundMoney(s.soForecastCiro),
        siAc: roundMoney(s.siActualCiro),
        siFc: roundMoney(s.siForecastCiro)
      };
    }
    const y = row.ytd || {};
    const p = row.product || {};
    const durumUp = String(p.durum || '').trim().toLocaleUpperCase('tr-TR');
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
      lansman: durumUp === 'L' || durumUp === 'LANSMAN',
      abc: row.abc || p.abc || '',
      // Forecast Index sadece manuel; boşsa null (INDEX DATA yazılmaz)
      index: row.indexOverride != null && row.indexOverride !== ''
        ? round(row.indexOverride)
        : (p.indexOverride != null && p.indexOverride !== '' ? round(p.indexOverride) : null),
      indexOverride: row.indexOverride != null && row.indexOverride !== ''
        ? round(row.indexOverride)
        : (p.indexOverride != null && p.indexOverride !== '' ? round(p.indexOverride) : null),
      indexYtd: round(row.indexYtd != null ? row.indexYtd : row.index),
      ytd: {
        soA: round(y.soActual),
        soF: round(y.soForecast),
        soAf: 0,
        soAc: roundMoney(y.soActualCiro),
        soFc: roundMoney(y.soForecastCiro),
        siA: round(y.siActual),
        siF: round(y.siForecast),
        siAf: 0,
        siAc: roundMoney(y.siActualCiro),
        siFc: roundMoney(y.siForecastCiro)
      },
      months
    };
  });
}

function shapeLansman(result) {
  const planByKey = new Map();
  for (const l of result.lansmanPlans || []) {
    const p = l.product || {};
    const key = String(p.referans1 || p.barkod1 || '').trim();
    if (key) planByKey.set(key, l);
  }
  const bayiler = Object.keys(result.bayiForecasts || {});

  const rows = (result.catalog || []).map((p) => {
    const key = String(p.referans1 || p.barkod1 || '').trim();
    if (!key) return null;
    const l = planByKey.get(key);
    const durumUp = String(p.durum || '').trim().toLocaleUpperCase('tr-TR');
    const isL = durumUp === 'L' || durumUp === 'LANSMAN';
    const byBayiMonth = (l && l.byBayiMonth) || {};
    const byBayiMonthTo = (l && l.byBayiMonthTo) || {};
    const totalUnit = {};
    const totalTo = {};
    for (let m = 1; m <= 12; m++) {
      let u = 0;
      let t = 0;
      for (const b of bayiler) {
        u += (byBayiMonth[b] && byBayiMonth[b][m]) || 0;
        t += (byBayiMonthTo[b] && byBayiMonthTo[b][m]) || 0;
      }
      totalUnit[m] = round(u);
      totalTo[m] = roundMoney(t);
    }
    const shapedBayiMonth = {};
    const shapedBayiMonthTo = {};
    for (const b of bayiler) {
      shapedBayiMonth[b] = {};
      shapedBayiMonthTo[b] = {};
      for (let m = 1; m <= 12; m++) {
        shapedBayiMonth[b][m] = round((byBayiMonth[b] && byBayiMonth[b][m]) || 0);
        shapedBayiMonthTo[b][m] = roundMoney((byBayiMonthTo[b] && byBayiMonthTo[b][m]) || 0);
      }
    }
    return {
      ref: key,
      urun: p.urun || '',
      durum: p.durum || (isGrey(p) ? 'DELİST' : 'AKTİF'),
      aks: p.aks || '',
      commLine: p.commLine || '',
      hier: p.productHierarchy || '',
      cinsiyet: p.cinsiyet || '',
      barkod1: p.barkod1 || '',
      barkod2: p.barkod2 || '',
      referans2: p.referans2 || '',
      grey: isGrey(p),
      lansman: isL,
      tarih: (l && (l.lansmanTarihi || (l.product && l.product.lansmanTarihi))) || p.lansmanTarihi || '',
      ay: (l && l.month) || null,
      adet: (l && l.lansmanAdet) || 0,
      ratio: (l && l.ratio) != null ? Number(l.ratio) : 0.8,
      dagitilan: (l && l.distributeTotal) || 0,
      depo: (l && l.depoKalan) || 0,
      byBayi: (l && l.byBayi) || {},
      byBayiMonth: shapedBayiMonth,
      byBayiMonthTo: shapedBayiMonthTo,
      totalUnit,
      totalTo
    };
  }).filter(Boolean);

  return sortAktifThenGrey(rows);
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
        gelen: round(o.gelen),
        giden: round(o.giden),
        karsilama: round(o.karsilamaPct)
      };
    }
    return { ref: p.referans1 || p.barkod1 || '', urun: p.urun || '', orders };
  });
}

function shapePricing(result) {
  const catalog = result.catalog || [];
  const pricesByRef = result.pricesByRef || {};
  const cfg = result.config || {};
  return catalog.map((p) => {
    const key = p.referans1 || p.barkod1 || '';
    const prices = pricesByRef[key] || { psf: {}, whs: {} };
    const psf = {};
    const whs = {};
    for (let m = 1; m <= 12; m++) {
      psf[m] = roundMoney(prices.psf && prices.psf[m]);
      whs[m] = roundMoney(prices.whs && prices.whs[m]);
    }
    const durum = String(p.durum || '').trim().toLocaleUpperCase('tr-TR');
    return {
      ref: key,
      urun: p.urun || '',
      durum: p.durum || '',
      lansmanTarihi: p.lansmanTarihi || '',
      aks: p.aks || '',
      commLine: p.commLine || '',
      cinsiyet: p.cinsiyet || '',
      barkod1: p.barkod1 || '',
      grey: isGrey(p),
      lansman: durum === 'L' || durum === 'LANSMAN',
      abc: p.abc || '',
      psf2026: roundMoney(p.psf2026),
      whs2026: roundMoney(p.whs2026),
      psf,
      whs,
      tsf: roundMoney(prices.tsf),
      psfKdvSiz: roundMoney(prices.psfKdvSiz),
      psfKdvDahil: roundMoney(prices.psfKdvDahil || (prices.psf && prices.psf[12]) || 0),
      zam1Month: Number((cfg.zam1 && cfg.zam1.month) || 2),
      zam2Month: Number((cfg.zam2 && cfg.zam2.month) || 7),
      zam1Factor: Number((cfg.zam1 && cfg.zam1.factor) || 1.03),
      zam2Factor: Number((cfg.zam2 && cfg.zam2.factor) || 1.03)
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
