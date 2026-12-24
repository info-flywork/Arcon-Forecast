'use strict';

const { mergeLansmanIntoRows } = require('../engine/lansmanMerge');
const { buildOzet } = require('../engine/ozetTotal');

const { replenishByMonth, noktaSayilari } = require('../engine/lansman');

const { isGrey, sortAktifThenGrey } = require('../engine/greyStock');
const { sipOzetSatirlari, sipOzetAylik, satirEuro } = require('../engine/sipOzet');
const { lansmanYearMonth } = require('../engine/pricing');
const { rptDurumu } = require('../engine/monthLock');
const { closedThrough } = require('../engine/monthLock');
const { buildMagazaDagitim } = require('../engine/magazaDagitim');
const { priceAt } = require('../engine/pricing');
const { sumYtd } = require('../engine/indexCalc');
const { isDigerSiOnly, TEMPLATE_CONSTANTS } = require('../engine/formulas');
const { getSiparisTemplateMeta } = require('../excel/siparisTemplateMeta');

function round(x) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function roundMoney(x) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/** ÖZET; dondurulmuş eski kayıtlarda AKS kırılımı yoksa o an hesaplanır (kayıt değişmez) */
function ozetOf(result) {
  const o = result.ozet;
  if (!o || o.aks) return o;
  // Eski kayıt (AKS kırılımı yok): lansman T/O da eski hesapla saklanmış, tamamı yeniden kurulur
  return buildOzet(result.bayiForecasts, result.lansmanPlans, result.pricesByRef);
}

/** Bayi/TOTAL görünümü: LANSMAN adetleri SI Forecast'a eklenir (anlık). */
function withLansman(result, rows, bayi) {
  const ytdEnd = (result.config && result.config.ytdEndMonth) || 12;
  return mergeLansmanIntoRows(rows, result.lansmanPlans, bayi, ytdEnd);
}

/**
 * Ürün → { acik, izin }: satıldığı bayiler ve seçilebilecek bayiler (hepsi).
 * Lansman ürününde açık bayiler planın dağıttığı bayilerdir (katalogdaki BAYİ DURUM + elle seçim).
 */
function urunBayileri(result) {
  const out = new Map();
  const keyOf = (p) => String((p && (p.referans1 || p.barkod1)) || '').trim();
  const bayiler = Object.keys(result.bayiForecasts || {});
  const plan = new Map((result.lansmanPlans || []).map((l) => [keyOf(l.product), l.eligible]));
  for (const bayi of bayiler) {
    for (const row of result.bayiForecasts[bayi]) {
      const key = keyOf(row.product);
      if (!out.has(key)) out.set(key, { acik: [], izin: bayiler });
      const lans = plan.get(key);
      if (!row.bayiKapali && (!lans || lans.includes(bayi))) out.get(key).acik.push(bayi);
    }
  }
  return out;
}

/**
 * @param {number} [asOfMonth] — gerçekleşen (2027) verisinin yüklendiği son ay. YTD Actual 2027 ve
 *   karşılaştırma için aynı ayların forecast toplamı (soFAf / soFcAf …) bu aya kadar toplanır.
 */
function shapeBayiRows(rows, asOfMonth, urunBayi, rptMap) {
  const fyEnd = Math.max(0, Math.min(12, Number(asOfMonth) || 0));
  return (rows || []).map((row) => {
    const months = {};
    let soAfY = 0;
    let siAfY = 0;
    let soAfcY = 0;
    let siAfcY = 0;
    let soFAfY = 0;
    let siFAfY = 0;
    let soFcAfY = 0;
    let siFcAfY = 0;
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
        siFc: roundMoney(s.siForecastCiro),
        // 2027 gerçekleşen ciro (sell-out / sell-in dosyasından)
        soAfc: roundMoney(s.soActualFyCiro),
        siAfc: roundMoney(s.siActualFyCiro)
      };
      if (m <= fyEnd) {
        soAfY += Number(s.soActualFy) || 0;
        siAfY += Number(s.siActualFy) || 0;
        soAfcY += Number(s.soActualFyCiro) || 0;
        siAfcY += Number(s.siActualFyCiro) || 0;
        soFAfY += Number(s.soForecast) || 0;
        siFAfY += Number(s.siForecast) || 0;
        soFcAfY += Number(s.soForecastCiro) || 0;
        siFcAfY += Number(s.siForecastCiro) || 0;
      }
    }
    const y = row.ytd || {};
    const p = row.product || {};
    const durumUp = String(p.durum || '').trim().toLocaleUpperCase('tr-TR');
    const ub = (urunBayi && urunBayi.get(String(p.referans1 || p.barkod1 || '').trim())) || { acik: [], izin: [] };
    return {
      ref: p.referans1 || p.barkod1 || '',
      bayiAcik: ub.acik,
      bayiIzin: ub.izin,
      rpt: rptOf(rptMap, p).rpt,
      indexBy: row.indexBy || '',
      indexAt: row.indexAt || null,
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
        soAf: round(soAfY),
        soAfc: roundMoney(soAfcY),
        soFAf: round(soFAfY),
        soFcAf: roundMoney(soFcAfY),
        soAc: roundMoney(y.soActualCiro),
        soFc: roundMoney(y.soForecastCiro),
        siA: round(y.siActual),
        siF: round(y.siForecast),
        siAf: round(siAfY),
        siAfc: roundMoney(siAfcY),
        siFAf: round(siFAfY),
        siFcAf: roundMoney(siFcAfY),
        siAc: roundMoney(y.siActualCiro),
        siFc: roundMoney(y.siForecastCiro)
      },
      months
    };
  });
}

/** Ürünün RPT durumu (lansman planı yoksa { rpt: false }) */
function rptOf(map, p) {
  return (map && map.get(String((p && (p.referans1 || p.barkod1)) || '').trim())) || { rpt: false, rptAy: null };
}

function shapeLansman(result) {
  const rptMap = rptDurumu(result);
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
      rpt: rptOf(rptMap, p).rpt,
      rptAy: rptOf(rptMap, p).rptAy,
      // Tarih düzenleme kutusu için YYYY-MM (yıl yoksa forecast yılı)
      tarihYm: (() => {
        const t = (l && (l.lansmanTarihi || (l.product && l.product.lansmanTarihi))) || p.lansmanTarihi || '';
        const ym = lansmanYearMonth(t);
        if (!ym.month) return '';
        const y = ym.year || Number((result.config && result.config.forecastYear) || 2027);
        return `${y}-${String(ym.month).padStart(2, '0')}`;
      })(),
      adet: (l && l.lansmanAdet) || 0,
      ratio: (l && l.ratio) != null ? Number(l.ratio) : 0.8,
      dagitilan: (l && l.distributeTotal) || 0,
      depo: (l && l.depoKalan) || 0,
      minAdet: Number(p.lansmanMinAdet) || 0,
      byBayi: (l && l.byBayi) || {},
      byBayiMonth: shapedBayiMonth,
      byBayiMonthTo: shapedBayiMonthTo,
      // Lansman sonrası elle düzeltilen bayi/ay hücreleri
      manual: (l && l.byBayiMonthManual) || {},
      ratioByMonth: (l && l.ratioByMonth) || null,
      ratioManual: (l && l.ratioManual) || {},
      ratioByBayi: (l && l.ratioByBayi) || {},
      ratioBayiManual: (l && l.ratioBayiManual) || {},
      eligible: (l && l.eligible) || [],
      allowedBayiler: (l && (l.allowedBayiler || l.eligible)) || [],
      replenish: replenishByMonth(result.config && result.config.lansmanReplenishRatio != null ? result.config.lansmanReplenishRatio : 0.1),
      totalUnit,
      totalTo,
      // T/O'da kullanılan aylık WHS (buildLansmanPlan ile aynı sıra)
      whs: l ? Object.fromEntries(Array.from({ length: 12 }, (_, i) => {
        const pr = (result.pricesByRef || {})[key];
        return [i + 1, (pr && pr.whs && pr.whs[i + 1]) || Number(p.lansmanWhs) || p.whs2026 || 0];
      })) : null
    };
  }).filter(Boolean);

  return sortAktifThenGrey(rows);
}

/**
 * SİPARİŞ — Excel şablonu birebir: ürün bilgileri + 12 ay bloğu
 * (SI Forecast, Depo, Sipariş, Safety, YD Karşılama, Tester …) + sağ özet.
 * Değerler Excel yazıcısıyla (fillSiparis) aynı kaynaktan gelir.
 */
const AY_ADLARI = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
function shapeSiparis(result) {
  const cfg = result.config || {};
  const list = sortAktifThenGrey(result.siparis || []);
  const py = cfg.priorYear || 2025;
  const by = cfg.baseYear || 2026;
  // Aylık ortalama için veri olan ay sayısı (şablon: KB7 / KC7)
  let soMonths = 0;
  let siMonths = 0;
  for (const s of list) {
    const h = s.salesHistory;
    if (!h) continue;
    for (let m = 1; m <= 12; m++) {
      if (h.so && h.so[by] && h.so[by][m]) soMonths = Math.max(soMonths, m);
      if (h.si && h.si[by] && h.si[by][m]) siMonths = Math.max(siMonths, m);
    }
  }
  const sum12 = (arr) => {
    if (!arr) return 0;
    let t = 0;
    for (let m = 1; m <= 12; m++) t += Number(arr[m]) || 0;
    return t;
  };
  const urunBayi = urunBayileri(result);
  const rptMap = rptDurumu(result);
  const rows = list.map((s) => {
    const p = s.product || {};
    const ref = p.referans1 || p.barkod1 || '';
    const tpl = getSiparisTemplateMeta(ref) || {};
    // Birim fiyat = EXWORK (Excel: EURO = ADET × $N). YD dosyasından ya da katalogdan.
    const exwork = Number(s.exwork != null ? s.exwork : p.exwork) || 0;
    const testerExwork = Number(p.testerExwork) || exwork;
    const depo = Number(s.stok && s.stok.depoStok) || 0;
    const testerDepo = Number(s.stok && s.stok.testerStok) || 0;
    const orders = {};
    const m12 = {};
    for (let m = 1; m <= 12; m++) {
      const o = (s.orders || {})[m] || s.primary || {};
      const fcM = s.months && s.months[m];
      const sip = round(o.siparisAdet);
      const safety = round(o.safetyAdet);
      // YD Karşılama: yurt dışının gönderebileceği adet (yüklenen dosyadan; yoksa boş)
      const ydSet = o.ydAdet != null;
      const yd = ydSet ? round(o.ydAdet) : 0;
      const tSip = round(o.testerSiparis || 0);
      m12[m] = {
        fc: round(fcM && fcM.siForecast != null ? fcM.siForecast : o.needForecast),
        depo: round(depo),
        sip,
        sipFormul: round(o.siparisFormul != null ? o.siparisFormul : o.siparisAdet),
        sipElle: !!o.siparisElle,
        sipE: roundMoney(sip * exwork),
        safety,
        safetyE: roundMoney(safety * exwork),
        yd,
        ydSet,
        ydE: roundMoney(yd * exwork),
        tDepo: round(testerDepo),
        tSip,
        tSipE: roundMoney(tSip * testerExwork),
        tSafety: round(o.safetyTesterAdet || 0),
        tSafetyE: roundMoney(round(o.safetyTesterAdet || 0) * testerExwork),
        // YD tester karşılaması da ithalat dosyasından okunur
        tYd: round(o.ydTesterAdet || 0),
        tYdSet: o.ydTesterAdet != null,
        tYdE: roundMoney(round(o.ydTesterAdet || 0) * testerExwork)
      };
      orders[m] = {
        ihtiyac: round(o.needForecast),
        satisIhtiyac: round(o.needSales),
        depo: round(o.depo),
        yoldaki: round(o.yoldaki),
        siparis: sip,
        gelen: round(o.gelen),
        giden: round(o.giden),
        karsilama: round(o.karsilamaPct)
      };
    }
    const h = s.salesHistory;
    const so2025 = h && h.so ? sum12(h.so[py]) : 0;
    const si2025 = h && h.si ? sum12(h.si[py]) : 0;
    const so2026 = h && h.so ? sum12(h.so[by]) : 0;
    const si2026 = h && h.si ? sum12(h.si[by]) : 0;
    const ortSo = soMonths ? so2026 / soMonths : 0;
    const ortSi = siMonths ? si2026 / siMonths : 0;
    const ihtiyac6 = ((ortSo + ortSi) / 2) * 6;
    const durum = String(p.durum || '').trim().toLocaleUpperCase('tr-TR');
    return {
      ref,
      urun: p.urun || '',
      durum: p.durum || (isGrey(p) ? 'DELİST' : 'AKTİF'),
      grey: isGrey(p),
      lansman: durum === 'L' || durum === 'LANSMAN',
      rpt: rptOf(rptMap, p).rpt,
      tarih: (() => {
        const ym = lansmanYearMonth(p.lansmanTarihi);
        return ym.year && ym.month ? AY_ADLARI[ym.month - 1] + ' ' + ym.year : '';
      })(),
      aks: p.aks || '',
      commLine: p.commLine || '',
      hier: p.productHierarchy || '',
      cinsiyet: p.cinsiyet || '',
      barkod1: p.barkod1 || '',
      barkod2: p.barkod2 || '',
      referans2: p.referans2 || '',
      bayiAcik: (urunBayi.get(String(ref).trim()) || { acik: [] }).acik,
      abc: p.abc || '',
      exwork: roundMoney(exwork),
      testerExwork: roundMoney(testerExwork),
      testerBarkod1: tpl.testerBarkod1 || '',
      testerRef1: tpl.testerRef1 || '',
      testerBarkod2: tpl.testerBarkod2 || '',
      testerRef2: tpl.testerRef2 || '',
      testerBarkod3: tpl.testerBarkod3 || '',
      testerRef3: tpl.testerRef3 || '',
      m: m12,
      ozet: {
        depo: round(depo),
        ortSo: Math.round(ortSo * 10) / 10,
        ortSi: Math.round(ortSi * 10) / 10,
        ihtiyac6: round(ihtiyac6),
        satisIhtiyac: round(depo - ihtiyac6),
        fcIhtiyac: round(depo - (Number(s.primary && s.primary.needForecast) || 0)),
        so2025: round(so2025),
        si2025: round(si2025),
        so2026: round(so2026),
        si2026: round(si2026),
        // Stok devir hızı: depodaki stoğun ayda yüzde kaçı çıkıyor (aylık ort. SI / depo)
        devirPct: depo > 0 ? Math.round((ortSi / depo) * 1000) / 10 : null,
        ayYeter: depo > 0 && ortSi > 0 ? Math.round((depo / ortSi) * 10) / 10 : null,
        ortSiRaw: ortSi
      },
      orders
    };
  });
  rows.meta = { soMonths, siMonths, priorYear: py, baseYear: by, horizon: cfg.siparisHorizonMonths || 3, startMonth: cfg.siparisStartMonth || 1, ydUploads: result.ydUploads || {}, stokUpload: result.stokUpload || null };
  return rows;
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
      lansmanPsf: roundMoney(p.lansmanPsf),
      lansmanWhs: roundMoney(p.lansmanWhs),
      lansmanStart: prices.lansman ? prices.lansmanStart : null,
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
 * Formül çubuğu: bir ürünün hesabında kullanılan sayılar (bayi bazında fiyat, lansman payı, 2025/2026 satışı, stok).
 * Hesap motorunun kullandığı kaynaklardan okunur; hiçbir şeyi değiştirmez.
 */
function shapeFormul(result, inputs, ref) {
  const cfg = result.config || {};
  const key = String(ref || '').trim();
  const keyOf = (p) => String((p && (p.referans1 || p.barkod1)) || '').trim();
  const plan = (result.lansmanPlans || []).find((l) => keyOf(l.product) === key);
  const by = cfg.baseYear || 2026;
  const ytdEnd = cfg.ytdEndMonth || 12;
  const aylik = (fn) => { const o = {}; for (let m = 1; m <= 12; m++) o[m] = fn(m); return o; };
  const bayiler = [];
  for (const [bayi, rows] of Object.entries(result.bayiForecasts || {})) {
    const row = rows.find((r) => keyOf(r.product) === key);
    if (!row) continue;
    const p = row.product;
    const bp = (p.bayiPrices && p.bayiPrices[row.bayi || bayi]) || {};
    const fiyat = aylik((m) => priceAt(result.pricesByRef, key, m, p, row.bayi || bayi));
    const lans = (map) => aylik((m) => Number(plan && plan[map] && plan[map][bayi] && plan[map][bayi][m]) || 0);
    const siOnly = isDigerSiOnly(bayi, cfg);
    const kaynak = inputs && (siOnly ? inputs.indexDataSi : inputs.indexData);
    const satis = (yil) => (kaynak && kaynak.length ? sumYtd(kaynak, bayi, p, yil, ytdEnd) : null);
    bayiler.push({
      bayi,
      kapali: !!row.bayiKapali,
      siOnly,
      psf: aylik((m) => fiyat[m].psf),
      whs: aylik((m) => fiyat[m].whs),
      psf0: Number(bp.psf) || Number(p.psf2026) || 0,
      whs0: Number(bp.whs) || Number(p.whs2026) || 0,
      soCalc: aylik((m) => !!(row.months[m] && row.months[m].soActualCiroCalc)),
      siCalc: aylik((m) => !!(row.months[m] && row.months[m].siActualCiroCalc)),
      lansU: lans('byBayiMonth'),
      lansTo: lans('byBayiMonthTo'),
      y26: satis(by),
      y25: satis(cfg.priorYear || 2025),
      row: shapeBayiRows(withLansman(result, [row], bayi), cfg.asOfMonth)[0]
    });
  }
  const sip = (result.siparis || []).find((s) => keyOf(s.product) === key);
  const depo = Number(sip && sip.stok && sip.stok.depoStok) || 0;
  const lansDepo = Number(plan && plan.depoKalan) || 0;
  return {
    ref: key,
    soD: cfg.soToDiscount != null ? cfg.soToDiscount : TEMPLATE_CONSTANTS.soToDiscount,
    siD: cfg.siToDiscount != null ? cfg.siToDiscount : TEMPLATE_CONSTANTS.siToDiscount,
    factor: cfg.soToSiFactor != null ? cfg.soToSiFactor : TEMPLATE_CONSTANTS.soToSiFactor,
    closed: closedThrough(result),
    stok: depo - lansDepo,
    lansDepo,
    yoldaki: Number(sip && sip.stok && sip.stok.yoldaki) || 0,
    bayiler
  };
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
      ozet: ozetOf(result),
      lansman: null,
      siparis: null,
      lazy: true
    };
  }

  const bayiForecasts = {};
  for (const bayi of bayiler) {
    bayiForecasts[bayi] = shapeBayiRows(withLansman(result, result.bayiForecasts[bayi], bayi), result.config && result.config.asOfMonth, urunBayileri(result));
  }

  return {
    bayiler,
    bayiForecasts,
    ozet: ozetOf(result),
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
function shapeSheet(result, sheet, opts = {}) {
  const raw = String(sheet || '');
  const name = raw.toUpperCase();
  const bayiler = Object.keys(result.bayiForecasts || {});

  if (name === 'ÖZET' || name === 'OZET') {
    return { sheet: 'ÖZET', ozet: ozetOf(result), bayiler };
  }
  if (name === 'TOTAL') {
    return { sheet: 'TOTAL', rows: shapeBayiRows(withLansman(result, result.total, null), result.config && result.config.asOfMonth, urunBayileri(result), rptDurumu(result)), bayiler };
  }
  if (name === 'MAĞAZA DAĞITIM') {
    return { sheet: 'MAĞAZA DAĞITIM', magaza: buildMagazaDagitim(result, opts.magazalar), bayiler };
  }
  if (name === 'LANSMAN') {
    const cfg = result.config || {};
    // Formül çubuğu: bayi mağaza sayıları ve SI iskontosu
    const lansmanFx = { nokta: noktaSayilari(opts.noktalar), siD: cfg.siToDiscount != null ? cfg.siToDiscount : 0.03 };
    return { sheet: 'LANSMAN', lansman: shapeLansman(result), lansmanFx, bayiler };
  }
  if (name === 'SİPARİŞ' || name === 'SIPARIS') {
    const siparis = shapeSiparis(result);
    return { sheet: 'SİPARİŞ', siparis, siparisMeta: siparis.meta };
  }
  if (
    name === 'SİP. ÖZET' ||
    name === 'SIP. OZET' ||
    name === 'SİPARİŞ ÖZET' ||
    name === 'SIPARIS OZET' ||
    raw === 'SİP. ÖZET' ||
    raw === 'Sipariş özeti'
  ) {
    const raw = (result.raw && result.raw.sipOzet) || [];
    const rows = sipOzetSatirlari(raw).map((r) => ({
      faturaAy: r.faturaAy || '',
      ocd: r.ocd || '',
      ref: r.referans || '',
      barkod: r.barkod || '',
      urun: r.urunAdi || '',
      sektor: r.sektor || '',
      sektor1: r.sektor1 || '',
      exwork: round(r.exwork),
      adet: round(r.adet),
      euro: round(satirEuro(r))
    }));
    return { sheet: 'SİP. ÖZET', sipOzet: rows, sipOzetAylik: sipOzetAylik(raw, Number(result.config && result.config.forecastYear) || null) };
  }
  if (name === 'SRP,WHS' || name === 'SRP' || raw === 'SRP,WHS') {
    return { sheet: 'SRP,WHS', pricing: shapePricing(result) };
  }
  if (bayiler.includes(sheet) || bayiler.includes(name) || bayiler.includes(raw)) {
    const key = bayiler.includes(sheet) ? sheet : (bayiler.includes(raw) ? raw : name);
    return { sheet: key, rows: shapeBayiRows(withLansman(result, result.bayiForecasts[key], key), result.config && result.config.asOfMonth, urunBayileri(result), rptDurumu(result)), bayiler };
  }
  throw new Error('Sheet bulunamadı: ' + sheet);
}

module.exports = { shapeFormul, shapeForecast, shapeSheet, ozetOf, urunBayileri };
