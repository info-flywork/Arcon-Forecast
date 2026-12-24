/* Formül çubuğu: hücrenin nasıl hesaplandığını anlatan saf fonksiyonlar + tablo hücresi seçimi.
 * Hesap yapan yer sunucudur; buradaki `calc` yalnız gösterilen değerle karşılaştırılır,
 * tutmazsa çubuk uyarır (yanlış formül göstermemek için). */
(function (root) {
  'use strict';
  var AY = ['', 'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  function n(x) { return Number(x) || 0; }
  function f(x, d) { return n(x).toLocaleString('tr-TR', { maximumFractionDigits: d == null ? 2 : d }); }
  function eksi(x, d) { return n(x) < 0 ? '(' + f(x, d) + ')' : f(x, d); }
  function topla(a) { return a.reduce(function (s, x) { return s + n(x); }, 0); }
  function yuzde(d) { return '%' + f(d * 100); }
  /** [[ad, değer]] → "BEYMEN 3 + SEVİL 2" (sıfırlar yazılmaz) */
  function parcalar(p) {
    var dolu = p.filter(function (x) { return n(x[1]); });
    return dolu.length ? dolu.map(function (x) { return x[0] + ' ' + eksi(x[1]); }).join(' + ') : '0';
  }
  function bilgi(ad, formul, not) { return { ad: ad, formul: formul, sayi: '', calc: null, not: not || '' }; }

  // ---------- TOTAL / bayi ----------
  var KEY = {
    so: { u: { a: 'soA', f: 'soF', af: 'soAf', fAf: 'soFAf' }, p: { a: 'soAc', f: 'soFc', af: 'soAfc', fAf: 'soFcAf' } },
    si: { u: { a: 'siA', f: 'siF', af: 'siAf', fAf: 'siFAf' }, p: { a: 'siAc', f: 'siFc', af: 'siAfc', fAf: 'siFcAf' } }
  };
  function bayiAd(o) {
    var c = o.ctx;
    return (o.p ? AY[o.p] : 'YTD') + ' ' + (o.alan === 'so' ? 'Sell Out' : 'Sell In') + (o.para ? ' T/O ' : ' ') +
      ['Actual ' + c.by, 'Forecast ' + c.fy, 'Index (Forecast ÷ Actual)', 'Actual ' + c.fy, 'Index (Actual ÷ Forecast)'][o.pos];
  }
  function kutu(row, p) { return (p ? (row.months || {})[p] : row.ytd) || {}; }
  /** o: { row, list, d, bayi, alan, para, p (0 = YTD), pos (0-4), ctx: { by, fy, closed, ytdEnd, asOf } } */
  function bayiHucre(o) {
    var k = KEY[o.alan][o.para ? 'p' : 'u'];
    var c = o.ctx;
    var ad = bayiAd(o);
    var v = o.row ? kutu(o.row, o.p) : {};
    if (o.list) [k.a, k.f, k.af, k.fAf].forEach(function (x) { v[x] = topla(o.list.map(function (r) { return kutu(r, o.p)[x]; })); });
    if (o.pos === 2) {
      if (!n(v[k.f])) return { ad: ad, formul: 'Forecast ' + c.fy + ' ÷ Actual ' + c.by + ' × 100', sayi: 'Forecast 0', calc: null, not: '' };
      if (!n(v[k.a])) return { ad: ad, formul: 'Forecast ' + c.fy + ' ÷ Actual ' + c.by + ' × 100', sayi: c.by + ' satışı 0, oran hesaplanamaz', calc: null, not: '' };
      return { ad: ad, formul: 'Forecast ' + c.fy + ' ÷ Actual ' + c.by + ' × 100', sayi: f(v[k.f]) + ' ÷ ' + eksi(v[k.a]) + ' × 100', calc: v[k.f] / v[k.a] * 100, not: '' };
    }
    if (o.pos === 4) {
      var pay = n(v[k.af]);
      var hedef = o.p ? n(v[k.f]) : n(v[k.fAf]);
      var fr = 'Actual ' + c.fy + ' ÷ Forecast ' + c.fy + ' × 100';
      if (o.bos) return { ad: ad, formul: fr, sayi: c.fy + ' satışı yüklenmemiş', calc: null, not: '' };
      if (!hedef) return { ad: ad, formul: fr, sayi: 'Forecast 0', calc: null, not: '' };
      return { ad: ad, formul: fr, sayi: f(pay) + ' ÷ ' + f(hedef) + ' × 100', calc: pay / hedef * 100,
        not: o.p ? '' : 'Yalnız satışı yüklenen ayların forecast’iyle kıyaslanır' };
    }
    var key = o.pos === 0 ? k.a : o.pos === 1 ? k.f : k.af;
    // Turuncu grup / AKS / genel toplam satırları
    if (o.list) {
      var az = o.list.length <= 5;
      return { ad: ad, formul: f(o.list.length) + ' ürünün toplamı',
        sayi: az ? o.list.map(function (r) { return f(kutu(r, o.p)[key]); }).join(' + ') : '',
        calc: topla(o.list.map(function (r) { return kutu(r, o.p)[key]; })), not: '' };
    }
    if (!o.p) {
      var son = o.pos === 3 ? c.asOf : c.ytdEnd;
      var aylar = [];
      for (var i = 1; i <= son; i++) aylar.push(kutu(o.row, i)[key]);
      return { ad: ad, formul: son > 1 ? AY[1] + '–' + AY[son] + ' toplamı' : AY[1] + ' ayı',
        sayi: aylar.map(function (x) { return f(x); }).join(' + '), calc: topla(aylar), not: '' };
    }
    if (o.bayi === 'TOTAL') {
      if (!o.d) return { ad: ad, formul: 'Tüm bayilerin toplamı', sayi: '', calc: null, not: '', bekle: true };
      var ps = o.d.bayiler.map(function (b) { return [b.bayi, kutu(b.row, o.p)[key]]; });
      return { ad: ad, formul: 'Tüm bayilerin toplamı', sayi: parcalar(ps), calc: topla(ps.map(function (x) { return x[1]; })), not: '' };
    }
    if (o.pos === 3) return { ad: ad, formul: 'Yüklenen ' + AY[o.p] + ' ' + c.fy + (o.alan === 'so' ? ' sell-out' : ' sell-in') + ' dosyasından', sayi: '', calc: null, not: '' };
    if (o.pos === 0 && !o.para) return { ad: ad, formul: AY[o.p] + ' ' + c.by + ' satışı, yüklenen dosyadan', sayi: '', calc: null, not: '' };
    return bayiHesap(o, ad, v);
  }
  function bayiHesap(o, ad, v) {
    var c = o.ctx;
    var r = o.row;
    var m = o.p;
    var so = o.alan === 'so';
    var b = o.d && o.d.bayiler.filter(function (x) { return x.bayi === o.bayi; })[0];
    if (!b) return { ad: ad, formul: '…', sayi: '', calc: null, not: '', bekle: true };
    var isk = so ? o.d.soD : o.d.siD;
    var fiyatAd = so ? 'PSF' : 'WHS';
    if (o.pos === 0) {
      if (!(so ? b.soCalc : b.siCalc)[m]) return bilgi(ad, AY[m] + ' ' + c.by + ' cirosu, yüklenen dosyadan');
      var f0 = so ? b.psf0 : b.whs0;
      var adet = so ? v.soA : v.siA;
      return { ad: ad, formul: 'Actual ' + c.by + ' adet × ' + c.by + ' ' + fiyatAd + ' × (1 − ' + yuzde(isk) + ')',
        sayi: f(adet) + ' × ' + f(f0) + ' × ' + f(1 - isk), calc: n(adet) * f0 * (1 - isk), not: 'Dosyada ciro olmadığı için adetten hesaplandı' };
    }
    var kapandi = m <= c.closed;
    var kilit = kapandi ? 'Ay kapandı: forecast kilitli, artık değişmez' : '';
    var lans = so ? 0 : n(b.lansU[m]); // lansman yalnız Sell In'e girer
    if (o.para) {
      var ft = (so ? b.psf : b.whs)[m];
      var baz = so ? n(v.soF) : n(v.siF) - lans;
      var ek = so ? 0 : n(b.lansTo[m]);
      var oran = f(1 - isk);
      var parca = [];
      if (baz || !ek) parca.push(f(baz) + ' × ' + f(ft) + ' × ' + oran);
      if (ek) parca.push((baz ? 'lansman ' : '') + f(lans) + ' × ' + f(ek / lans / (1 - isk)) + ' × ' + oran);
      return { ad: ad, formul: 'Forecast adet × ' + AY[m] + ' ' + fiyatAd + ' × (1 − ' + yuzde(isk) + ')', sayi: parca.join(' + '),
        calc: baz * ft * (1 - isk) + ek, not: kilit, kilitli: kapandi };
    }
    var aktif = /^AKT[İI]F$/.test(String(r.durum || '').trim().toLocaleUpperCase('tr-TR'));
    var idx = r.indexOverride == null || r.indexOverride === '' ? null : Number(r.indexOverride);
    if (!so && !b.siOnly) {
      if (r.lansman) return { ad: ad, formul: 'Lansman dağıtımından (LANSMAN ekranı)', sayi: f(lans), calc: lans, not: kilit, kilitli: kapandi };
      var fk = o.d.factor;
      return { ad: ad, formul: 'Sell Out Forecast ' + (fk === 1 ? 'ile aynı' : '× ' + f(fk)) + (lans ? ' + lansman dağıtımı' : ''),
        sayi: f(v.soF) + (fk === 1 ? '' : ' × ' + f(fk)) + (lans ? ' + ' + f(lans) : ''), calc: Math.round(n(v.soF) * fk) + lans, not: kilit, kilitli: kapandi };
    }
    var neden = r.lansman ? 'Lansman ürünü: index’le hesaplanmaz, adetleri Sell In’e LANSMAN ekranından gelir'
      : !aktif ? 'Ürün AKTİF değil, forecast yapılmaz'
      : so && b.siOnly ? 'Bu bayiden satış (SO) verisi alınmıyor'
      : b.kapali ? 'Ürün bu bayide satılmıyor (BAYİ DURUM)'
      : idx == null ? 'Forecast Index girilmemiş' : '';
    var act = so ? v.soA : v.siA;
    var formul = 'Yuvarla(' + AY[m] + ' ' + c.by + ' Actual × Forecast Index ÷ 100)';
    if (neden) return { ad: ad, formul: neden, sayi: '', calc: lans, not: kilit, kilitli: kapandi };
    return { ad: ad, formul: formul + (lans ? ' + lansman' : ''), sayi: f(act) + ' × ' + f(idx) + ' ÷ 100' + (lans ? ' + ' + f(lans) : ''),
      ham: n(act) * idx / 100 + lans, calc: Math.round(n(act) * idx / 100) + lans, not: kilit, kilitli: kapandi };
  }
  /** Forecast Index ve 2026 vs 2025 kolonları */
  function bayiMeta(o) {
    var c = o.ctx;
    if (o.kol === 'idx') {
      var kim = o.row.indexAt ? 'Giren: ' + (o.row.indexBy || 'isim yok') + ' · ' + new Date(o.row.indexAt).toLocaleString('tr-TR') : '';
      return bilgi('Forecast Index', o.row.lansman ? 'Lansman ürününde index kullanılmaz' : o.bayi === 'TOTAL' ? 'Elle girilir, tüm bayilere uygulanır' : 'Elle girilir', kim);
    }
    var ad = c.by + ' vs ' + (c.by - 1) + ' Adet';
    var fr = c.by + ' satışı ÷ ' + (c.by - 1) + ' satışı × 100';
    var hedef = o.bayi === 'TOTAL' ? o.d && o.d.bayiler[0] : o.d && o.d.bayiler.filter(function (x) { return x.bayi === o.bayi; })[0];
    if (!hedef) return { ad: ad, formul: fr, sayi: '', calc: null, not: '', bekle: true };
    if (hedef.y26 == null) return bilgi(ad, fr);
    var not = o.bayi === 'TOTAL' ? 'TOTAL’de ' + hedef.bayi + ' oranı görünür' : '';
    if (!hedef.y25) return { ad: ad, formul: fr, sayi: (c.by - 1) + ' satışı yok, ' + c.by + ' satışı ' + f(hedef.y26), calc: hedef.y26 > 0 ? 100 : 0, not: not };
    return { ad: ad, formul: fr, sayi: f(hedef.y26) + ' ÷ ' + f(hedef.y25) + ' × 100', calc: hedef.y26 / hedef.y25 * 100, not: not };
  }

  // ---------- SİPARİŞ ----------
  var SP_AD = {
    fc: 'SI Adet Forecast', depo: 'Depo Stok', sip: 'Sipariş Adet', safety: 'Safety Sipariş Adet', yd: 'YD Karşılama Adet',
    tDepo: 'Tester Depo Stok', tSip: 'Tester Sipariş Adet', tSafety: 'Safety Tester Adet', tYd: 'YD Karşılama Tester Adet'
  };
  var SP_OZ = {
    depo: 'Depo Stok', ortSo: 'Aylık Ort. SO', ortSi: 'Aylık Ort. SI', ihtiyac6: '6 Aylık İhtiyaç', satisIhtiyac: 'Satışa Göre İhtiyaç',
    fcIhtiyac: 'Forecast’a Göre İhtiyaç', so2025: 'FY Toplam SO', si2025: 'FY Toplam SI', so2026: 'FY Toplam SO', si2026: 'FY Toplam SI',
    devirPct: 'Stok Devir Hızı', ayYeter: 'Stok Kaç Ay Yeter'
  };
  function spDepo(ad, r, d, deger) {
    if (!d) return { ad: ad, formul: 'Ürünün depo stoğu', sayi: '', calc: null, not: '', bekle: true };
    if (!d.lansDepo) return { ad: ad, formul: 'Ürünün depo stoğu (stok dosyasından)', sayi: '', calc: d.stok, not: '' };
    return { ad: ad, formul: 'Depo stoğu + lansmandan depoda kalan', sayi: f(d.stok) + ' + ' + f(d.lansDepo), calc: d.stok + d.lansDepo, not: '' };
  }
  /** Sipariş ayı dahil ufuk kadar ayın SI forecast'i */
  function spUfuk(r, m, horizon) {
    var a = [];
    for (var i = m; i < m + horizon && i <= 12; i++) a.push({ ay: i, v: n((r.m[i] || {}).fc) });
    return a;
  }
  /** o: { row, list, d, k, m (0 = ÖZET bölümü), meta } */
  function siparisHucre(o) {
    var r = o.row;
    var mt = o.meta || {};
    var py = mt.priorYear || 2025;
    var by = mt.baseYear || 2026;
    if (!o.m) return siparisOzet(o, py, by);
    var euro = /E$/.test(o.k);
    var k = euro ? o.k.slice(0, -1) : o.k;
    var ad = AY[o.m] + ' ' + (euro ? SP_AD[k].replace(' Adet', '') + ' Euro' : SP_AD[k]);
    if (o.list) {
      return { ad: ad, formul: f(o.list.length) + ' ürünün toplamı',
        sayi: o.list.length <= 5 ? o.list.map(function (x) { return f((x.m[o.m] || {})[o.k]); }).join(' + ') : '',
        calc: topla(o.list.map(function (x) { return (x.m[o.m] || {})[o.k]; })), not: '' };
    }
    var mv = r.m[o.m] || {};
    if (euro) {
      var t = k.charAt(0) === 't';
      var fy = t ? r.testerExwork : r.exwork;
      if ((k === 'yd' && !mv.ydSet) || (k === 'tYd' && !mv.tYdSet)) return bilgi(ad, 'Adet × ' + (t ? 'Tester Exwork' : 'Exwork'), 'Bu ay için YD Karşılama verisi yok');
      return { ad: ad, formul: 'Adet × ' + (t ? 'Tester Exwork' : 'Exwork'), sayi: f(mv[k]) + ' × ' + f(fy) + ' €', calc: n(mv[k]) * n(fy), not: '' };
    }
    if (k === 'fc') {
      if (!o.d) return { ad: ad, formul: 'Tüm bayilerin Sell In Forecast toplamı', sayi: '', calc: null, not: '', bekle: true };
      var ps = o.d.bayiler.map(function (b) { return [b.bayi, kutu(b.row, o.m).siF]; });
      return { ad: ad, formul: 'Tüm bayilerin ' + AY[o.m] + ' Sell In Forecast toplamı' + (r.lansman ? ' (lansman dağıtımı)' : ''),
        sayi: parcalar(ps), calc: topla(ps.map(function (x) { return x[1]; })), not: '' };
    }
    if (k === 'depo') return spDepo(ad, r, o.d);
    if (k === 'tDepo') return bilgi(ad, 'Ürünün tester stoğu (stok dosyasından)');
    if (k === 'yd' || k === 'tYd') return bilgi(ad, 'YD Karşılama dosyasından', mv[k + 'Set'] ? '' : 'Bu ay için veri yok');
    if (k !== 'sip') return bilgi(ad, 'Elle girilir, formülü yok');
    if (r.grey) return { ad: ad, formul: 'Delist ürüne sipariş verilmez', sayi: '', calc: 0, not: '' };
    var u = spUfuk(r, o.m, mt.horizon || 3);
    var ihtiyac = topla(u.map(function (x) { return x.v; }));
    var formul = u.map(function (x) { return AY[x.ay]; }).join(' + ') + ' SI Forecast − Depo Stok − Yoldaki';
    if (!o.d) return { ad: ad, formul: formul, sayi: '', calc: null, not: '', bekle: true };
    var ham = ihtiyac - n(mv.depo) - n(o.d.yoldaki);
    var sonuc = Math.max(0, Math.round(ham));
    var not = ham <= 0 ? 'Stok yettiği için sipariş 0' : '';
    if (mv.sipElle) not = 'Elle ' + f(mv.sip) + ' girilmiş; formülün sonucu ' + f(sonuc) + '. Kutuyu boşaltırsanız formüle döner';
    return { ad: ad, formul: formul, sayi: (u.length > 1 ? '(' : '') + u.map(function (x) { return f(x.v); }).join(' + ') + (u.length > 1 ? ')' : '') + ' − ' + eksi(mv.depo) + ' − ' + f(o.d.yoldaki),
      ham: ham, k0: ham < 0, calc: mv.sipElle ? n(mv.sip) : sonuc, formulSonuc: sonuc, elle: !!mv.sipElle, not: not };
  }
  function siparisOzet(o, py, by) {
    var k = o.k;
    var mt = o.meta || {};
    var yil = k.slice(-4) === '2025' ? py : by;
    var ad = 'Özet ' + (/20\d\d$/.test(k) ? yil + ' ' : '') + SP_OZ[k];
    var list = o.list;
    var z = list ? {} : o.row.ozet || {};
    if (list) ['depo', 'ortSiRaw'].forEach(function (x) { z[x] = topla(list.map(function (r) { return (r.ozet || {})[x]; })); });
    if (k === 'devirPct' || k === 'ayYeter') {
      var dv = k === 'devirPct';
      var fr = dv ? 'Aylık Ort. SI ÷ Depo Stok × 100' : 'Depo Stok ÷ Aylık Ort. SI';
      var not = dv && !list ? '%33 ve üstü Hızlı, %16,7 ve üstü Normal, altı Yavaş' : '';
      if (!z.depo) return { ad: ad, formul: fr, sayi: 'Depo stoğu 0', calc: null, not: '' };
      if (!z.ortSiRaw) return { ad: ad, formul: fr, sayi: by + ' SI satışı yok', calc: null, not: '' };
      return { ad: ad, formul: fr, sayi: dv ? f(z.ortSiRaw) + ' ÷ ' + f(z.depo) + ' × 100' : f(z.depo) + ' ÷ ' + f(z.ortSiRaw),
        calc: dv ? z.ortSiRaw / z.depo * 100 : z.depo / z.ortSiRaw, not: not, ondalik: 1 };
    }
    if (list) return { ad: ad, formul: f(list.length) + ' ürünün toplamı',
      sayi: list.length <= 5 ? list.map(function (r) { return eksi((r.ozet || {})[k]); }).join(' + ') : '',
      calc: topla(list.map(function (r) { return (r.ozet || {})[k]; })), not: '', ondalik: /^ort/.test(k) ? 1 : 0 };
    var ortSo = mt.soMonths ? n(z.so2026) / mt.soMonths : 0;
    var ortSi = mt.siMonths ? n(z.si2026) / mt.siMonths : 0;
    var ih = (ortSo + ortSi) / 2 * 6;
    if (k === 'depo') return spDepo(ad, o.row, o.d);
    if (k === 'ortSo' || k === 'ortSi') {
      var s = k === 'ortSo';
      return { ad: ad, formul: by + (s ? ' SO' : ' SI') + ' toplamı ÷ satış olan ay sayısı', sayi: f(s ? z.so2026 : z.si2026) + ' ÷ ' + f(s ? mt.soMonths : mt.siMonths), calc: s ? ortSo : ortSi, not: '', ondalik: 1 };
    }
    if (k === 'ihtiyac6') return { ad: ad, formul: '(Aylık Ort. SO + Aylık Ort. SI) ÷ 2 × 6', sayi: '(' + f(ortSo) + ' + ' + f(ortSi) + ') ÷ 2 × 6', ham: ih, calc: Math.round(ih), not: '' };
    if (k === 'satisIhtiyac') return { ad: ad, formul: 'Depo Stok − 6 Aylık İhtiyaç', sayi: f(z.depo) + ' − ' + f(ih), ham: z.depo - ih, calc: Math.round(z.depo - ih), not: z.depo < ih ? 'Eksi: stok 6 aya yetmiyor' : '' };
    if (k === 'fcIhtiyac') {
      var u = spUfuk(o.row, mt.startMonth || 1, mt.horizon || 3);
      var t = topla(u.map(function (x) { return x.v; }));
      return { ad: ad, formul: 'Depo Stok − (' + u.map(function (x) { return AY[x.ay]; }).join(' + ') + ' SI Forecast)',
        sayi: f(z.depo) + ' − (' + u.map(function (x) { return f(x.v); }).join(' + ') + ')', calc: z.depo - t, not: z.depo < t ? 'Eksi: stok bu forecast’e yetmiyor' : '' };
    }
    return bilgi(ad, yil + ' Ocak–Aralık ' + (k.slice(0, 2) === 'so' ? 'SO' : 'SI') + ' adetleri toplamı, tüm bayiler (INDEX DATA)');
  }

  // ---------- Tablo seçimi ----------
  function hucreMetni(td) {
    var i = td.querySelector('input');
    if (i && i.type === 'checkbox') return i.checked ? '✓' : '';
    return (i ? i.value : td.innerText || td.textContent || '').replace(/\s+/g, ' ').trim().replace(/^€ /, '');
  }
  /** "1.234,5" → 1234.5; sayı değilse null */
  function sayiOku(t) {
    var s = String(t).replace(/^%/, '').replace(/ ay$/, '');
    if (!/^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d+(,\d+)?$/.test(s)) return null;
    return Number(s.replace(/\./g, '').replace(',', '.'));
  }
  /**
   * o: { wrap, bar, satirlar: seçilebilir tr seçicisi, anlat(td, tr, kolon) → { ad, … }, urun(tr) → başlık }
   * Fareyle / Shift ile aralık, ok tuşlarıyla gezinme, Cmd/Ctrl+C ile Excel'e kopyalama.
   */
  function secim(o) {
    var table = o.table || o.wrap.querySelector('table');
    var kayma = o.kayma || function () { return 0; }; // üstteki rowspan'ın kapladığı kolon sayısı
    var trs = [].slice.call(table.querySelectorAll(o.satirlar));
    var no = new Map();
    trs.forEach(function (t, i) { no.set(t, i); });
    var a = null; // { r, c } başlangıç
    var b = null; // { r, c } bitiş (etkin hücre a'dır)
    var boyali = [];
    var suruk = false;
    o.wrap.tabIndex = 0;
    function kolon(td) { var c = kayma(td.parentNode); for (var x = td.previousElementSibling; x; x = x.previousElementSibling) c += x.colSpan; return c; }
    function hucre(r, c) {
      var tr = trs[r];
      if (!tr) return null;
      c -= kayma(tr);
      if (c < 0) return null;
      if (c < tr.children.length && !tr.dataset.genis) {
        var genis = [].some.call(tr.children, function (x) { return x.colSpan > 1; });
        tr.dataset.genis = genis ? '1' : '0';
      }
      if (tr.dataset.genis === '0') return tr.children[c] || null;
      var s = 0;
      for (var i = 0; i < tr.children.length; i++) { s += tr.children[i].colSpan; if (c < s) return tr.children[i]; }
      return null;
    }
    function gorunur(r) { return trs[r] && trs[r].offsetParent !== null; }
    function yer(td) { return { r: no.get(td.parentNode), c: kolon(td) }; }
    function araligi(fn) {
      var r1 = Math.min(a.r, b.r), r2 = Math.max(a.r, b.r), c1 = Math.min(a.c, b.c), c2 = Math.max(a.c, b.c);
      for (var r = r1; r <= r2; r++) {
        if (!gorunur(r)) continue;
        var onceki = null;
        for (var c = c1; c <= c2; c++) { var td = hucre(r, c); if (td && td !== onceki) fn(td, r, c); onceki = td; }
      }
    }
    function boya() {
      boyali.forEach(function (x) { x.classList.remove('fx-sec', 'fx-etkin'); });
      boyali = [];
      if (!a) return;
      araligi(function (td) { td.classList.add('fx-sec'); boyali.push(td); });
      var e = hucre(a.r, a.c);
      if (e) e.classList.add('fx-etkin');
    }
    function yaz() {
      var bar = o.bar;
      var ad = bar.querySelector('.fx-ad'), fr = bar.querySelector('.fx-formul'), sy = bar.querySelector('.fx-sayi'), nt = bar.querySelector('.fx-not');
      ad.textContent = fr.textContent = sy.textContent = nt.textContent = '';
      ad.title = fr.title = sy.title = nt.title = '';
      bar.classList.toggle('is-bos', !a);
      if (!a) { fr.textContent = 'Hücre seçin'; return; }
      if (boyali.length > 1) {
        var t = 0, k = 0;
        boyali.forEach(function (td) { var v = sayiOku(hucreMetni(td)); if (v != null) { t += v; k++; } });
        ad.textContent = f(boyali.length) + ' hücre seçili';
        fr.textContent = k ? 'Toplam ' + f(t) + '   ·   Ortalama ' + f(t / k) + '   ·   Sayı olan hücre ' + f(k) : 'Seçimde sayı yok';
        return;
      }
      var td = hucre(a.r, a.c);
      var tr = trs[a.r];
      if (!td) return;
      var x = o.anlat(td, tr, a.c) || {};
      var metin = hucreMetni(td);
      ad.textContent = [o.urun(tr), x.ad].filter(Boolean).join(' · ');
      fr.textContent = x.formul || metin;
      if (x.bekle) sy.textContent = '…';
      else if (x.sayi || x.calc != null) {
        var son = metin === '' || metin === '-' ? '0' : metin;
        if (x.elle) son = f(x.formulSonuc);
        var g = sayiOku(son);
        // Ekrandaki sayı yuvarlanmışsa ≈
        var tam = x.ham != null ? x.ham : x.calc;
        var esit = x.calc == null || g == null || Math.abs(tam - g) < 0.006 ? ' = ' : ' ≈ ';
        if (x.ok && esit === ' ≈ ') esit = ' = ' + f(tam) + ' → '; // tam adede bölündü
        if (x.k0) esit = ' = ' + f(tam) + ' → '; // eksi ihtiyaç: sipariş 0'a çekilir
        sy.textContent = x.calc == null ? x.sayi : ((x.sayi === son ? '' : x.sayi) + esit + son).trim();
      }
      var notlar = x.not ? [x.not] : [];
      var ek = uyusmaz(x, sayiOku(metin === '-' || metin === '' ? '0' : metin));
      if (ek) { notlar.push(ek); sy.textContent = x.sayi; }
      nt.textContent = notlar.join(' · ');
      [ad, fr, sy, nt].forEach(function (e) { e.title = e.textContent; });
    }
    function sec(p, uzat) {
      if (!uzat || !a) a = p;
      b = p;
      boya();
      yaz();
      if (!uzat && o.secildi) o.secildi(trs[a.r]);
    }
    function hedefHucre(e) {
      var td = e.target.closest && e.target.closest('td, th');
      return td && table.contains(td) && no.has(td.parentNode) ? td : null;
    }
    table.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      var td = hedefHucre(e);
      if (!td) return;
      sec(yer(td), e.shiftKey);
      if (e.target.closest('input, button, select, a')) return; // kutu ve düğmeler kendi işini yapar
      suruk = true;
      e.preventDefault();
      o.wrap.focus({ preventScroll: true });
    });
    table.addEventListener('mouseover', function (e) {
      if (!suruk) return;
      if (!(e.buttons & 1)) { suruk = false; return; }
      var td = hedefHucre(e);
      if (td) sec(yer(td), true);
    });
    table.addEventListener('mouseup', function () { suruk = false; });
    o.wrap.addEventListener('keydown', function (e) {
      if (!a || e.target !== o.wrap || e.metaKey || e.ctrlKey || e.altKey) return;
      var dr = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      var dc = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (e.key === 'Escape') { a = b = null; boya(); yaz(); return; }
      if (e.key === 'Enter') { var h = hucre(a.r, a.c); if (h && o.ac && o.ac(h)) e.preventDefault(); return; }
      if (!dr && !dc) return;
      e.preventDefault();
      var kok = e.shiftKey ? b : a;
      var r = kok.r + dr;
      var c = kok.c + dc;
      while (dr && trs[r] && (!gorunur(r) || !hucre(r, c))) r += dr;
      if (!trs[r]) return;
      var simdi = hucre(kok.r, kok.c);
      while (dc && c >= 0 && hucre(r, c) === simdi) c += dc; // birleşik hücreyi atla
      if (c < 0 || !hucre(r, c)) return;
      sec({ r: r, c: c }, e.shiftKey);
      gorunsun(hucre(r, c));
    });
    /** Hücreyi sabit kolon ve başlıkların altında bırakmadan görünür yapar */
    function gorunsun(td) {
      var w = o.wrap.getBoundingClientRect();
      var x = td.getBoundingClientRect();
      var sabit = getComputedStyle(td).position === 'sticky';
      var sol = w.left;
      if (o.sabitSon) { var s = o.wrap.querySelector(o.sabitSon); if (s) sol = s.getBoundingClientRect().right; }
      var ust = table.tHead.getBoundingClientRect().height + w.top;
      var alt = w.top + o.wrap.clientHeight - (table.tFoot ? table.tFoot.getBoundingClientRect().height : 0);
      if (!sabit) {
        if (x.left < sol) o.wrap.scrollLeft -= sol - x.left + 4;
        else if (x.right > w.left + o.wrap.clientWidth) o.wrap.scrollLeft += x.right - w.left - o.wrap.clientWidth + 4;
      }
      if (td.closest('tbody')) {
        if (x.top < ust) o.wrap.scrollTop -= ust - x.top + 2;
        else if (x.bottom > alt) o.wrap.scrollTop += x.bottom - alt + 2;
      }
    }
    o.wrap.addEventListener('copy', function (e) {
      if (!a || /^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.closest && e.target.closest('input')) return;
      var satir = [], son = null;
      araligi(function (td, r) {
        if (r !== son) { satir.push([]); son = r; }
        satir[satir.length - 1].push(hucreMetni(td));
      });
      e.clipboardData.setData('text/plain', satir.map(function (s) { return s.join('\t'); }).join('\n'));
      e.preventDefault();
    });
    yaz();
    return { yenile: function () { if (a) yaz(); }, birak: function () { a = b = null; boya(); } };
  }
  /** Hesaplanan değer ekrandakini tutmuyorsa neden; tutuyorsa '' */
  function uyusmaz(x, g) {
    if (x.calc == null || g == null) return '';
    var tol = x.ondalik ? 0.051 : x.ondalik === 0 ? 0.5 : Math.max(0.51, Math.abs(x.calc) * 1e-6);
    if (Math.abs(x.calc - g) <= tol) return '';
    return x.kilitli ? 'Ekrandaki değer ay kapanırken hesaplandı, bugünkü index ve fiyatla ' + f(x.calc) + ' olurdu'
      : 'Kayıtlı değer formülün sonucundan (' + f(x.calc) + ') farklı';
  }
  var CUBUK = '<div class="fx-bar is-bos"><div class="fx-ad"></div><div class="fx-orta"><span class="fx-im" aria-hidden="true">fx</span>' +
    '<div class="fx-metin" aria-live="polite"><div class="fx-formul"></div><div class="fx-alt"><span class="fx-sayi"></span><span class="fx-not"></span></div></div></div></div>';

  var api = { bayiHucre: bayiHucre, bayiMeta: bayiMeta, siparisHucre: siparisHucre, bilgi: bilgi, uyusmaz: uyusmaz, secim: secim, CUBUK: CUBUK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ArconFormul = api;
})(this);
