(function () {
  'use strict';

  var AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

  var form = document.getElementById('forecast-form');
  var statusEl = document.getElementById('status');
  var resultEl = document.getElementById('result');
  var downloadEl = document.getElementById('download');
  var btn = document.getElementById('btn-generate');
  var summaryStrip = document.getElementById('summary-strip');
  var tabsEl = document.getElementById('tabs');
  var gridEl = document.getElementById('grid');
  var metricToggle = document.getElementById('metric-toggle');
  var filterEl = document.getElementById('sku-filter');
  var onlyNonzeroEl = document.getElementById('only-nonzero');
  var rowCountEl = document.getElementById('row-count');

  var state = { data: null, summary: null, tab: 'ÖZET', metric: 'soF', filter: '', onlyNonzero: true };

  function nf(x) { return (Number(x) || 0).toLocaleString('tr-TR'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function isCiro(m) { return m === 'soFc' || m === 'siFc'; }

  // ---- data fetch ----
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    btn.disabled = true;
    statusEl.textContent = 'Hesaplanıyor…';
    resultEl.classList.add('hidden');
    try {
      var fd = new FormData(form);
      var res = await fetch('/api/generate', { method: 'POST', body: fd });
      var payload = await res.json();
      if (!res.ok || !payload.ok) throw new Error(payload.error || 'Üretim başarısız');

      state.data = payload.data;
      state.summary = payload.summary;
      state.tab = 'ÖZET';
      downloadEl.href = payload.downloadUrl;

      renderSummary();
      renderTabs();
      render();
      resultEl.classList.remove('hidden');
      statusEl.textContent = 'Tamam';
      resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      statusEl.textContent = err.message || String(err);
    } finally {
      btn.disabled = false;
    }
  });

  // ---- controls ----
  metricToggle.addEventListener('change', function (e) {
    if (e.target.name === 'metric') { state.metric = e.target.value; render(); }
  });
  filterEl.addEventListener('input', function () { state.filter = filterEl.value.trim().toLocaleLowerCase('tr'); render(); });
  onlyNonzeroEl.addEventListener('change', function () { state.onlyNonzero = onlyNonzeroEl.checked; render(); });

  // ---- summary ----
  function renderSummary() {
    var s = state.summary || {};
    var chips = [
      ['Marka', s.brand],
      ['Katalog SKU', nf(s.catalog)],
      ['Bayi', (s.bayiler || []).length],
      ['Lansman SKU', nf(s.lansmanSku)],
      ['Çalışma ayı', s.asOfMonth ? AYLAR[s.asOfMonth - 1] : '-'],
      ['Index YTD', s.ytdEndMonth ? ('→ ' + AYLAR[s.ytdEndMonth - 1]) : '-'],
      ['Ocak SO', nf(s.totalOcakSellOutUnit) + ' ad'],
      ['Ocak SI', nf(s.totalOcakSellInUnit) + ' ad']
    ];
    summaryStrip.innerHTML = chips.map(function (c) {
      return '<span class="chip"><em>' + esc(c[0]) + '</em>' + esc(c[1]) + '</span>';
    }).join('');
  }

  // ---- tabs ----
  function tabList() {
    var d = state.data || {};
    return ['ÖZET'].concat(d.bayiler || [], ['LANSMAN', 'SİPARİŞ']);
  }
  function renderTabs() {
    tabsEl.innerHTML = tabList().map(function (t) {
      return '<button class="tab' + (t === state.tab ? ' active' : '') + '" data-tab="' + esc(t) + '">' + esc(t) + '</button>';
    }).join('');
  }
  tabsEl.addEventListener('click', function (e) {
    var b = e.target.closest('button.tab');
    if (!b) return;
    state.tab = b.getAttribute('data-tab');
    renderTabs();
    render();
  });

  // ---- render dispatch ----
  function render() {
    if (!state.data) return;
    var isBayi = (state.data.bayiler || []).indexOf(state.tab) >= 0;
    metricToggle.style.display = isBayi ? '' : 'none';
    if (state.tab === 'ÖZET') renderOzet();
    else if (state.tab === 'LANSMAN') renderLansman();
    else if (state.tab === 'SİPARİŞ') renderSiparis();
    else renderBayi(state.tab);
  }

  function matchFilter(r) {
    if (!state.filter) return true;
    return (String(r.ref) + ' ' + String(r.urun)).toLocaleLowerCase('tr').indexOf(state.filter) >= 0;
  }

  function monthHead() {
    return AYLAR.map(function (a) { return '<th class="num">' + a.slice(0, 3) + '</th>'; }).join('');
  }

  // ---- bayi grid ----
  function renderBayi(bayi) {
    var rows = (state.data.bayiForecasts[bayi] || []);
    var metric = state.metric;
    var ciro = isCiro(metric);
    var totals = new Array(13).fill(0);
    var shown = 0;
    var body = '';
    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      var vals = [];
      var sum = 0;
      for (var m = 1; m <= 12; m++) { var v = (r.months[m] || {})[metric] || 0; vals.push(v); sum += v; }
      if (state.onlyNonzero && sum === 0) return;
      shown++;
      for (var i = 0; i < 12; i++) totals[i] += vals[i];
      totals[12] += sum;
      body += '<tr><td class="ref">' + esc(r.ref) + '</td><td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) +
        '</td><td class="abc abc-' + esc(r.abc || '-') + '">' + esc(r.abc || '-') + '</td>' +
        '<td class="num idx">' + nf(r.index) + '</td>' +
        vals.map(function (v) { return '<td class="num' + (v ? '' : ' zero') + '">' + (v ? nf(v) : '') + '</td>'; }).join('') +
        '<td class="num tot">' + nf(sum) + '</td></tr>';
    });
    var foot = '<tr class="foot"><td colspan="4">TOPLAM (' + nf(shown) + ' ürün)</td>' +
      totals.slice(0, 12).map(function (v) { return '<td class="num">' + nf(v) + '</td>'; }).join('') +
      '<td class="num tot">' + nf(totals[12]) + '</td></tr>';
    var head = '<tr><th class="ref">Referans</th><th class="urun">Ürün</th><th>ABC</th><th class="num">Index</th>' +
      monthHead() + '<th class="num">Toplam</th></tr>';
    gridEl.innerHTML = '<table class="grid-table"><thead>' + head + '</thead><tbody>' + body + '</tbody><tfoot>' + foot + '</tfoot></table>';
    rowCountEl.textContent = nf(shown) + ' / ' + nf(rows.length) + ' ürün · ' +
      (ciro ? '₺ ciro' : 'adet') + ' · ' + (metric[0] === 's' && metric[1] === 'o' ? 'SELL-OUT' : 'SELL-IN');
  }

  // ---- ÖZET ----
  function renderOzet() {
    var oz = state.data.ozet || {};
    var ciro = isCiro(state.metric);
    var src = ciro ? oz.to : oz.unit;
    var keys = (state.data.bayiler || []).concat(['TOTAL']);
    var labels = [['sellIn', 'SELL-IN'], ['lansman', 'LANSMAN'], ['sellOut', 'SELL-OUT']];
    var body = '';
    keys.forEach(function (bayi) {
      var b = src[bayi]; if (!b) return;
      labels.forEach(function (lp, i) {
        var metricKey = lp[0];
        var sum = 0; var cells = '';
        for (var m = 1; m <= 12; m++) { var v = Math.round((b[metricKey] || {})[m] || 0); sum += v; cells += '<td class="num' + (v ? '' : ' zero') + '">' + (v ? nf(v) : '') + '</td>'; }
        body += '<tr class="' + (bayi === 'TOTAL' ? 'foot' : '') + (i === 0 ? ' grp' : '') + '">' +
          (i === 0 ? '<td class="ref" rowspan="3">' + esc(bayi) + '</td>' : '') +
          '<td class="tur">' + lp[1] + '</td>' + cells + '<td class="num tot">' + nf(sum) + '</td></tr>';
      });
    });
    var head = '<tr><th class="ref">Bayi</th><th>Tür</th>' + monthHead() + '<th class="num">Toplam</th></tr>';
    gridEl.innerHTML = '<table class="grid-table ozet"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    rowCountEl.textContent = (ciro ? '₺ ciro' : 'adet') + ' · bayi × ay özeti';
  }

  // ---- LANSMAN ----
  function renderLansman() {
    var rows = state.data.lansman || [];
    var bayiler = state.data.bayiler || [];
    var body = '';
    var shown = 0;
    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      shown++;
      body += '<tr><td class="ref">' + esc(r.ref) + '</td><td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        '<td class="num">' + (r.ay ? AYLAR[r.ay - 1] : '-') + '</td>' +
        '<td class="num">' + nf(r.adet) + '</td>' +
        '<td class="num tot">' + nf(r.dagitilan) + '</td>' +
        '<td class="num zero">' + nf(r.depo) + '</td>' +
        bayiler.map(function (b) { var v = (r.byBayi || {})[b] || 0; return '<td class="num' + (v ? '' : ' zero') + '">' + (v ? nf(v) : '') + '</td>'; }).join('') + '</tr>';
    });
    var head = '<tr><th class="ref">Referans</th><th class="urun">Ürün</th><th class="num">Lansman ayı</th><th class="num">İlk giriş</th><th class="num">Dağıtılan %80</th><th class="num">Depo %20</th>' +
      bayiler.map(function (b) { return '<th class="num">' + esc(b) + '</th>'; }).join('') + '</tr>';
    gridEl.innerHTML = '<table class="grid-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    rowCountEl.textContent = nf(shown) + ' lansman ürünü · ilk ay %80 dağıtım, %20 depo';
  }

  // ---- SİPARİŞ ----
  function renderSiparis() {
    var rows = state.data.siparis || [];
    var body = '';
    var shown = 0;
    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      var vals = []; var sum = 0;
      for (var m = 1; m <= 12; m++) { var o = (r.orders || {})[m] || {}; var v = o.siparis || 0; vals.push({ v: v, o: o }); sum += v; }
      if (state.onlyNonzero && sum === 0) return;
      shown++;
      body += '<tr><td class="ref">' + esc(r.ref) + '</td><td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        vals.map(function (x) {
          var t = 'ihtiyaç ' + nf(x.o.ihtiyac) + ' · depo ' + nf(x.o.depo) + ' · yoldaki ' + nf(x.o.yoldaki) + ' · karşılama %' + nf(x.o.karsilama);
          return '<td class="num' + (x.v ? '' : ' zero') + '" title="' + esc(t) + '">' + (x.v ? nf(x.v) : '') + '</td>';
        }).join('') +
        '<td class="num tot">' + nf(sum) + '</td></tr>';
    });
    var head = '<tr><th class="ref">Referans</th><th class="urun">Ürün</th>' + monthHead() + '<th class="num">Toplam</th></tr>';
    gridEl.innerHTML = '<table class="grid-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    rowCountEl.textContent = nf(shown) + ' ürün · aylık sipariş adedi (hücre üstüne gelince ihtiyaç/depo/karşılama)';
  }
})();
