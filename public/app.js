(function () {
  'use strict';

  var AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

  var pathName = location.pathname || '';
  var isSonucPage = /sonuc\.html/i.test(pathName);
  var isUretimPage = /uretim\.html/i.test(pathName);
  var isHubPage = !isSonucPage && !isUretimPage && (
    pathName === '/' || /index\.html$/i.test(pathName) || pathName === ''
  );
  // Tek sayfa ERP kabuğu (index): üretim + forecast aynı DOM’da
  var isAppShell = isHubPage && !!document.getElementById('erp-mod-nav');

  // Eski URL’ler → tek sayfaya
  if (isUretimPage || isSonucPage) {
    var rq = queryParams();
    var dest = '/?';
    if (isUretimPage) {
      dest += 'view=uretim';
      if (rq.get('brand')) dest += '&brand=' + encodeURIComponent(rq.get('brand'));
      if (rq.get('donem')) dest += '&donem=' + encodeURIComponent(rq.get('donem'));
    } else {
      dest += 'view=forecast';
      if (rq.get('job') || rq.get('jobId')) dest += '&job=' + encodeURIComponent(rq.get('job') || rq.get('jobId'));
      if (rq.get('brand')) dest += '&brand=' + encodeURIComponent(rq.get('brand'));
      if (rq.get('year')) dest += '&year=' + encodeURIComponent(rq.get('year'));
      if (rq.get('ro') === '1') dest += '&ro=1';
    }
    location.replace(dest);
    return;
  }

  function queryParams() {
    try { return new URLSearchParams(location.search || ''); }
    catch (_e) { return new URLSearchParams(); }
  }
  // Yenilemede aynı sheet'te kal: açık sheet URL'de (?sheet=) tutulur
  var initialSheet = queryParams().get('sheet') || '';
  function syncSheetToUrl() {
    try {
      var q = queryParams();
      if (state.tab && state.tab !== 'ÖZET') q.set('sheet', state.tab);
      else q.delete('sheet');
      var qs = q.toString();
      history.replaceState(null, '', location.pathname + (qs ? '?' + qs : ''));
    } catch (_e) { /* ignore */ }
  }
  function jobFromQuery() {
    var q = queryParams();
    return q.get('job') || q.get('jobId') || '';
  }

  var form = document.getElementById('forecast-form');
  var statusEl = document.getElementById('status');
  var resultEl = document.getElementById('result');
  var downloadEl = document.getElementById('download');
  var btn = document.getElementById('btn-generate');
  var btnEdit = document.getElementById('btn-edit');
  var btnSaveEdits = document.getElementById('btn-save-edits');
  var btnCancelEdits = document.getElementById('btn-cancel-edits');
  var editHint = document.getElementById('edit-hint');
  var selloutBar = document.getElementById('sellout-bar');
  var selloutMonth = document.getElementById('sellout-month');
  var selloutYear = document.getElementById('sellout-year');
  var selloutFile = document.getElementById('sellout-file');
  var selloutKind = document.getElementById('sellout-kind');
  var btnSellout = document.getElementById('btn-sellout');
  var selloutStatus = document.getElementById('sellout-status');
  var summaryStrip = document.getElementById('summary-strip');
  var tabsEl = document.getElementById('tabs');
  var gridEl = document.getElementById('grid');
  var metricToggle = document.getElementById('metric-toggle');
  var filterEl = document.getElementById('sku-filter');
  var onlyNonzeroEl = document.getElementById('only-nonzero');
  var showGreyEl = document.getElementById('show-grey');
  var stockAlertEl = document.getElementById('stock-alert');
  var rowCountEl = document.getElementById('row-count');
  var pageEl = document.querySelector('.page');

  var state = {
    data: null,
    summary: null,
    jobId: null,
    snapshot: null,
    draft: { actuals: {}, forecasts: {}, lansman: {}, indexes: {} },
    loadedSheets: {},
    editing: false,
    readOnly: false,
    viewMonth: null,
    tab: 'ÖZET',
    metric: 'soF',
    filter: '',
    onlyNonzero: true,
    showGrey: true
  };

  var HUB_PREF_KEY = 'arconForecastHub';
  function readHubPref() {
    try {
      var raw = localStorage.getItem(HUB_PREF_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_e) { return null; }
  }
  function saveHubPref(pref) {
    try { localStorage.setItem(HUB_PREF_KEY, JSON.stringify(pref || {})); }
    catch (_e) { /* ignore */ }
  }

  function clearDraft() {
    state.draft = { actuals: {}, forecasts: {}, lansman: {}, indexes: {} };
  }

  function draftIndexKey(bayi, ref) {
    return String(bayi || '') + '|' + String(ref || '');
  }

  // DİĞER bayisi: SO verisi yok → SI forecast doğrudan SI actual × index
  function isDigerName(bayi) {
    var u = String(bayi || '').trim().toLocaleUpperCase('tr-TR');
    return u === 'DİĞER' || u === 'DIGER' || u === 'OTHER';
  }

  var SESSION_KEY = 'arconForecastJob';
  function saveSession(extra) {
    try {
      var payload = {
        jobId: state.jobId,
        downloadUrl: downloadEl && downloadEl.getAttribute('href'),
        summary: state.summary,
        tab: state.tab
      };
      if (extra) Object.keys(extra).forEach(function (k) { payload[k] = extra[k]; });
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch (_e) { /* ignore */ }
  }
  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (_e) { /* ignore */ }
  }
  function readSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_e) {
      return null;
    }
  }

  function applyPayload(payload, opts) {
    opts = opts || {};
    state.data = payload.data || {};
    if (!state.data.bayiForecasts) state.data.bayiForecasts = {};
    state.summary = payload.summary;
    state.jobId = payload.jobId || null;
    state.snapshot = null;
    state.readOnly = !!(opts.readOnly != null ? opts.readOnly : payload.readOnly);
    if (opts.viewMonth != null) state.viewMonth = Number(opts.viewMonth);
    else if (payload.month != null) state.viewMonth = Number(payload.month);
    state.loadedSheets = {};
    state.sheetHtml = {};
    if (!opts.keepTab) {
      // İlk açılışta URL'deki sheet'e dön (yenileme), sonrasında ÖZET
      var want = initialSheet;
      initialSheet = '';
      var valid = false;
      try { valid = !!want && tabList().indexOf(want) >= 0; } catch (_e) { valid = false; }
      state.tab = valid ? want : 'ÖZET';
      syncSheetToUrl();
    }
    if (payload.downloadUrl && downloadEl) {
      downloadEl.href = payload.downloadUrl;
      downloadEl.setAttribute('download', '');
    }
    setEditMode(false);
    showSelloutBar(!!state.jobId);
    updateSonucChrome(payload);
    if (selloutStatus && !opts.keepSelloutStatus) selloutStatus.textContent = '';
    renderSummary();
    renderTabs();
    render();
    if (resultEl) resultEl.classList.remove('hidden');
    if (pageEl) pageEl.classList.add('result-wide');
    saveSession({
      brand: state.summary && state.summary.brand,
      forecastYear: state.summary && state.summary.donem
        ? Number(String(state.summary.donem).split('/')[1])
        : null,
      viewMonth: state.viewMonth,
      readOnly: state.readOnly
    });
  }

  // Yıllık forecasti gör: ilk hesaplanan yıllık forecast salt okunur açılır (hiç değişmez); henüz saklanmadıysa önce saklanır
  function updateBudgetButton(payload, ws) {
    var btn = document.getElementById('btn-budget');
    if (!btn) return;
    var inBudget = !!(payload && payload.kind === 'budget');
    var show = !!ws && (inBudget || !!ws.budget || !state.readOnly);
    btn.classList.toggle('hidden', !show);
    if (!show) return;
    btn.disabled = false;
    btn.textContent = inBudget ? 'Canlıya dön' : 'Yıllık forecasti gör';
    btn.title = inBudget ? '' : (ws.budget
      ? new Date(ws.budget.lockedAt).toLocaleDateString('tr-TR') + ' tarihinde saklandı, değişmez'
      : 'Henüz saklanmadı. İlk satış yüklenmeden önce kendiliğinden de saklanır.');
    btn.onclick = function () {
      if (inBudget) return loadJobIntoViewer(ws.liveJobId, { readOnly: false });
      if (ws.budget) return loadJobIntoViewer(ws.budget.jobId, { readOnly: true });
      if (!window.confirm(ws.brand + ' ' + ws.forecastYear +
        ' yıllık forecast’i henüz saklanmadı. Şu anki hâli yıllık forecast olarak saklansın mı? Sonradan değiştirilemez.')) return;
      btn.disabled = true;
      fetch('/api/workspaces/' + encodeURIComponent(ws.brand) + '/' + ws.forecastYear + '/budget', { method: 'POST' })
        .then(function (r) { return r.json(); })
        .then(function (body) {
          if (!body.ok) throw new Error(body.error || 'Yıllık forecast saklanamadı');
          return loadJobIntoViewer(body.workspace.budget.jobId, { readOnly: true });
        })
        .catch(function (err) {
          btn.disabled = false;
          if (selloutStatus) selloutStatus.textContent = err.message || String(err);
        });
    };
  }

  // Anlık Pareto: ABC'yi son 12 ayın satış cirosundan o an yeniden hesaplar (6 aylık düzen sürer)
  function updateParetoButton() {
    var btn = document.getElementById('btn-pareto');
    if (!btn) return;
    btn.classList.toggle('hidden', !state.jobId || state.readOnly);
    btn.disabled = false;
    btn.onclick = function () {
      var jobId = state.jobId;
      btn.disabled = true;
      if (selloutStatus) selloutStatus.textContent = 'Pareto hesaplanıyor…';
      fetch('/api/jobs/' + encodeURIComponent(jobId) + '/pareto', { method: 'POST' })
        .then(function (r) { return r.json(); })
        .then(function (b) {
          if (!b.ok) throw new Error(b.error || 'Pareto hesaplanamadı');
          if (state.jobId !== jobId) return;
          state.summary = b.summary;
          if (b.downloadUrl && downloadEl) downloadEl.href = b.downloadUrl;
          state.loadedSheets = {};
          state.data.bayiForecasts = {};
          state.data.pricing = null;
          state.data.siparis = null;
          if (selloutStatus) selloutStatus.textContent = 'Pareto güncellendi · son 12 ay satış cirosu · ' +
            nf(b.pareto.changed) + ' ürünün sınıfı değişti';
          renderSummary();
          render();
        })
        .catch(function (e) { if (selloutStatus) selloutStatus.textContent = e.message || String(e); })
        .then(function () { btn.disabled = false; });
    };
  }

  function updateSonucChrome(payload) {
    updateParetoButton();
    var title = document.getElementById('sonuc-title');
    var lead = document.getElementById('sonuc-lead');
    var back = document.getElementById('back-hub');
    var s = (payload && payload.summary) || state.summary || {};
    var ws = (payload && payload.workspace) || null;
    var brand = s.brand || (ws && ws.brand) || '';
    var year = (ws && ws.forecastYear)
      || (s.donem ? Number(String(s.donem).split('/')[1]) : null);
    var monthLabel = state.viewMonth ? AYLAR[state.viewMonth - 1] : null;
    if (title) {
      if (brand && year && monthLabel) {
        title.textContent = brand + ' ' + monthLabel + ' ' + year + ' forecast';
      } else if (brand && year) {
        title.textContent = brand + ' ' + year + ' forecast';
      } else {
        title.textContent = 'Excel önizleme';
      }
      if (brand && year && payload && payload.kind === 'budget') {
        title.textContent = brand + ' ' + year + ' yıllık forecast (ilk hesaplanan, değişmez)';
      }
    }
    updateBudgetButton(payload, ws);
    if (lead) {
      lead.textContent = '';
      lead.classList.add('hidden');
    }
    if (back && brand && year) {
      back.href = '/?year=' + encodeURIComponent(year) + '&brand=' + encodeURIComponent(brand);
    } else if (back) {
      back.href = '/';
    }
  }

  function goToHub(opts) {
    opts = opts || {};
    if (isAppShell && typeof window.__erpShowView === 'function') {
      if (opts.brand) {
        // hubState brand sync via event
        try {
          window.dispatchEvent(new CustomEvent('erp-brand', { detail: { brand: opts.brand, year: opts.year } }));
        } catch (_e) { /* ignore */ }
      }
      window.__erpShowView(opts.view || 'uretim');
      return;
    }
    var q = [];
    if (opts.year) q.push('year=' + encodeURIComponent(opts.year));
    if (opts.brand) q.push('brand=' + encodeURIComponent(opts.brand));
    if (opts.view) q.push('view=' + encodeURIComponent(opts.view));
    window.location.href = '/' + (q.length ? ('?' + q.join('&')) : '');
  }

  function goToSonuc(jobId, extra) {
    if (!jobId) return;
    extra = extra || {};
    if (isAppShell) {
      if (typeof window.__erpShowView === 'function') window.__erpShowView('forecast');
      loadJobIntoViewer(jobId, {
        brand: extra.brand,
        year: extra.year,
        viewMonth: extra.month != null ? Number(extra.month) : null,
        readOnly: !!extra.readOnly
      });
      return;
    }
    var q = ['job=' + encodeURIComponent(jobId), 'view=forecast'];
    if (extra.month) q.push('month=' + encodeURIComponent(extra.month));
    if (extra.brand) q.push('brand=' + encodeURIComponent(extra.brand));
    if (extra.year) q.push('year=' + encodeURIComponent(extra.year));
    if (extra.readOnly) q.push('ro=1');
    window.location.href = '/?' + q.join('&');
  }

  function showLastSessionLink() {
    var wrap = document.getElementById('last-session');
    var link = document.getElementById('open-last-session');
    var pref = readHubPref();
    var saved = readSession();
    if (!wrap || !link) return;
    if (pref && pref.year) {
      link.href = '/?year=' + encodeURIComponent(pref.year)
        + (pref.brand ? ('&brand=' + encodeURIComponent(pref.brand)) : '');
      wrap.classList.remove('hidden');
    } else if (saved && saved.jobId) {
      link.href = '/';
      wrap.classList.remove('hidden');
    } else {
      wrap.classList.add('hidden');
    }
  }

  function loadJobIntoViewer(jobId, opts) {
    opts = opts || {};
    if (!jobId) {
      if (statusEl) statusEl.textContent = 'Job bulunamadı — hub’dan ay seçin veya yeni dönem hesaplayın';
      return;
    }
    if (statusEl) {
      statusEl.classList.remove('hidden');
      statusEl.textContent = 'Önizleme yükleniyor…';
    }
    fetch('/api/jobs/' + encodeURIComponent(jobId))
      .then(function (r) { return r.json().then(function (body) { return { ok: r.ok, body: body }; }); })
      .then(function (res) {
        if (!res.ok || !res.body.ok) {
          clearSession();
          if (statusEl) statusEl.textContent = res.body && res.body.error ? res.body.error : 'Oturum bulunamadı';
          return;
        }
        applyPayload(res.body, {
          readOnly: opts.readOnly != null ? opts.readOnly : res.body.readOnly,
          viewMonth: opts.viewMonth != null ? opts.viewMonth : res.body.month
        });
        var navFc = document.getElementById('nav-forecast');
        if (navFc) navFc.disabled = false;
        if (typeof window.__erpShowView === 'function') window.__erpShowView('forecast');
        if (statusEl) {
          if (state.readOnly) {
            statusEl.classList.remove('hidden');
            statusEl.textContent = 'Salt okunur görünüm — düzenleme için canlı çalışmayı açın.';
          } else {
            statusEl.textContent = '';
            statusEl.classList.add('hidden');
          }
        }
      })
      .catch(function (err) {
        if (statusEl) {
          statusEl.classList.remove('hidden');
          statusEl.textContent = err.message || String(err);
        }
      });
  }

  // ---- ERP kabuk: üst marka + sol modül/sheet ----
  function initHub() {
    var yearEl = document.getElementById('hub-year');
    var brandTabs = document.getElementById('brand-tabs');
    var hubEmpty = document.getElementById('hub-empty');
    var viewUretim = document.getElementById('view-uretim');
    var viewForecast = document.getElementById('view-forecast');
    var navUretim = document.getElementById('nav-uretim');
    var navForecast = document.getElementById('nav-forecast');
    var erpSheets = document.getElementById('erp-sheets');
    var erpSheetsLabel = document.getElementById('erp-sheets-label');
    var hubStatus = document.getElementById('hub-status');
    var emptyCta = document.getElementById('hub-empty-cta');
    var formBrand = document.getElementById('form-brand');
    var donemSelectEl = document.getElementById('donem-select');
    if (!yearEl || !brandTabs) return;

    var q = queryParams();
    var pref = readHubPref() || {};
    var hubState = {
      year: Number(q.get('year') || pref.year || (new Date().getFullYear() + 1)),
      brand: String(q.get('brand') || pref.brand || 'SISLEY').toUpperCase(),
      brands: [],
      years: [],
      currentWs: null,
      view: q.get('view') || 'auto'
    };

    function setStatus(msg) {
      if (hubStatus) hubStatus.textContent = msg || '';
    }

    function syncFormBrand() {
      if (formBrand) formBrand.value = hubState.brand;
      if (donemSelectEl) {
        var donem = (hubState.year - 1) + '/' + hubState.year;
        ensureDonemOption(donem);
        donemSelectEl.value = donem;
        if (typeof updateFileYearLabels === 'function') updateFileYearLabels();
      }
    }

    function showView(view) {
      hubState.view = view;
      if (hubEmpty) hubEmpty.classList.add('hidden');
      if (viewUretim) viewUretim.classList.toggle('hidden', view !== 'uretim');
      if (viewForecast) viewForecast.classList.toggle('hidden', view !== 'forecast');
      if (navUretim) navUretim.classList.toggle('active', view === 'uretim');
      if (navForecast) navForecast.classList.toggle('active', view === 'forecast');
      var qs = '/?year=' + hubState.year + '&brand=' + encodeURIComponent(hubState.brand) + '&view=' + encodeURIComponent(view);
      if (view === 'forecast' && state.jobId) qs += '&job=' + encodeURIComponent(state.jobId);
      if (view === 'forecast' && state.tab && state.tab !== 'ÖZET') qs += '&sheet=' + encodeURIComponent(state.tab);
      history.replaceState(null, '', qs);
    }
    window.__erpShowView = showView;

    function openWorkspace() {
      var ws = hubState.currentWs;
      if (!ws) {
        showView('uretim');
        syncFormBrand();
        return;
      }
      var yearlyId = ws.liveJobId || ws.baselineJobId;
      if (!yearlyId) {
        showView('uretim');
        syncFormBrand();
        return;
      }
      goToSonuc(yearlyId, {
        brand: ws.brand,
        year: ws.forecastYear,
        readOnly: !ws.liveJobId
      });
    }

    function renderBrands() {
      brandTabs.innerHTML = hubState.brands.map(function (b) {
        var active = b.brand === hubState.brand ? ' active' : '';
        var mark = b.hasWorkspace ? '' : ' muted';
        return '<button type="button" class="brand-tab' + active + mark + '" data-brand="'
          + esc(b.brand) + '">' + esc(b.brand) + '</button>';
      }).join('');
      Array.prototype.forEach.call(brandTabs.querySelectorAll('.brand-tab'), function (btn) {
        btn.addEventListener('click', function () {
          hubState.brand = btn.getAttribute('data-brand');
          saveHubPref({ year: hubState.year, brand: hubState.brand });
          syncFormBrand();
          renderAll();
        });
      });
    }

    function renderWorkspace(ws) {
      hubState.currentWs = ws || null;
      var canOpen = !!(ws && (ws.liveJobId || ws.baselineJobId));
      if (navForecast) navForecast.disabled = !canOpen;

      if (!ws) {
        if (erpSheets) erpSheets.innerHTML = '';
        if (erpSheetsLabel) erpSheetsLabel.classList.add('hidden');
        if (hubState.view === 'forecast' || hubState.view === 'auto') {
          if (hubEmpty) hubEmpty.classList.remove('hidden');
          if (viewUretim) viewUretim.classList.add('hidden');
          if (viewForecast) viewForecast.classList.add('hidden');
          if (navUretim) navUretim.classList.remove('active');
          if (navForecast) navForecast.classList.remove('active');
        } else {
          showView('uretim');
          syncFormBrand();
        }
        return;
      }

      if (hubEmpty) hubEmpty.classList.add('hidden');
      if (hubState.view === 'uretim') {
        showView('uretim');
        syncFormBrand();
      } else if (hubState.view === 'forecast' || hubState.view === 'auto') {
        openWorkspace();
      }
    }

    function renderAll() {
      var current = hubState.brands.find(function (b) { return b.brand === hubState.brand; });
      renderBrands();
      renderWorkspace(current && current.workspace);
      saveHubPref({ year: hubState.year, brand: hubState.brand });
    }

    function load() {
      setStatus('Çalışmalar yükleniyor…');
      fetch('/api/workspaces?year=' + encodeURIComponent(hubState.year))
        .then(function (r) { return r.json(); })
        .then(function (body) {
          if (!body.ok) throw new Error(body.error || 'Yükleme hatası');
          hubState.brands = body.brands || [];
          hubState.years = body.years || [hubState.year];
          var years = hubState.years.slice();
          if (years.indexOf(hubState.year) < 0) years.unshift(hubState.year);
          for (var y = 2026; y <= 2032; y++) {
            if (years.indexOf(y) < 0) years.push(y);
          }
          years.sort(function (a, b) { return b - a; });
          yearEl.innerHTML = years.map(function (y) {
            return '<option value="' + y + '"' + (y === hubState.year ? ' selected' : '') + '>'
              + y + '</option>';
          }).join('');
          if (!hubState.brands.some(function (b) { return b.brand === hubState.brand; })) {
            hubState.brand = (hubState.brands[0] && hubState.brands[0].brand) || 'SISLEY';
          }
          setStatus('');
          syncFormBrand();

          var qJob = jobFromQuery();
          if (qJob && (hubState.view === 'forecast' || hubState.view === 'auto' || q.get('view') === 'forecast')) {
            hubState.view = 'forecast';
            showView('forecast');
            loadJobIntoViewer(qJob, { readOnly: q.get('ro') === '1' });
            renderBrands();
            hubState.currentWs = (hubState.brands.find(function (b) { return b.brand === hubState.brand; }) || {}).workspace || null;
            if (navForecast) navForecast.disabled = false;
            return;
          }
          renderAll();
        })
        .catch(function (err) {
          setStatus(err.message || String(err));
        });
    }

    if (navUretim) {
      navUretim.addEventListener('click', function () {
        showView('uretim');
        syncFormBrand();
        if (hubEmpty) hubEmpty.classList.add('hidden');
      });
    }
    if (navForecast) {
      navForecast.addEventListener('click', function () {
        openWorkspace();
      });
    }
    if (emptyCta) {
      emptyCta.addEventListener('click', function () {
        showView('uretim');
        syncFormBrand();
        if (hubEmpty) hubEmpty.classList.add('hidden');
      });
    }
    if (erpSheets) {
      erpSheets.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-tab]');
        if (!b) return;
        if (state.editing) flushDomEditsToDraft();
        state.tab = b.getAttribute('data-tab');
        syncSheetToUrl();
        renderTabs();
        render();
      });
    }

    yearEl.addEventListener('change', function () {
      hubState.year = Number(yearEl.value);
      saveHubPref({ year: hubState.year, brand: hubState.brand });
      hubState.view = 'auto';
      load();
    });

    window.addEventListener('erp-brand', function (ev) {
      var d = (ev && ev.detail) || {};
      if (d.brand) hubState.brand = String(d.brand).toUpperCase();
      if (d.year) hubState.year = Number(d.year);
      syncFormBrand();
    });

    load();
  }

  function renderErpSheets() {
    var erpSheets = document.getElementById('erp-sheets');
    var erpSheetsLabel = document.getElementById('erp-sheets-label');
    if (!erpSheets) return;
    var list = tabList();
    if (!list.length || !state.data) {
      erpSheets.innerHTML = '';
      if (erpSheetsLabel) erpSheetsLabel.classList.add('hidden');
      return;
    }
    if (erpSheetsLabel) erpSheetsLabel.classList.remove('hidden');
    erpSheets.innerHTML = list.map(function (t) {
      return '<button type="button" class="erp-nav-btn erp-sheet-btn' +
        (t === state.tab ? ' active' : '') + '" data-tab="' + esc(t) + '">' + esc(t) + '</button>';
    }).join('');
  }



  function draftActualKey(bayi, ref, month, field) {
    return bayi + '|' + ref + '|' + month + '|' + field;
  }
  function draftForecastKey(bayi, ref, month, field) {
    return bayi + '|' + ref + '|' + month + '|' + field;
  }

  function asOfMonth() {
    return Number((state.summary && state.summary.asOfMonth) || 11);
  }

  /** Kapanmış son ay: bu aya kadar forecast kilitli (0 = kapanan ay yok) */
  function closedMonth() {
    return Number((state.summary && state.summary.closedMonth) || 0);
  }

  function forecastMonths() {
    var cur = asOfMonth();
    var out = [];
    for (var i = 1; i <= 3; i++) {
      var m = cur + i;
      if (m >= 1 && m <= 12) out.push(m);
    }
    return out;
  }

  function isSoMetric(m) { return m === 'soF' || m === 'soFc' || m === 'soAf'; }
  function editMetricKeys() {
    var so = isSoMetric(state.metric);
    return {
      actualKey: so ? 'soAf' : 'siAf',
      forecastKey: so ? 'soF' : 'siF',
      canEdit: state.metric === 'soF' || state.metric === 'siF'
    };
  }

  function fillSelloutControls() {
    if (!selloutMonth || !selloutYear) return;
    var cur = asOfMonth();
    var fy = 2027;
    if (state.summary && state.summary.donem) {
      var p = String(state.summary.donem).split('/');
      fy = Number(p[1]) || fy;
    }
    selloutMonth.innerHTML = AYLAR.map(function (name, i) {
      var m = i + 1;
      return '<option value="' + m + '"' + (m === cur ? ' selected' : '') + '>' + name + '</option>';
    }).join('');
    selloutYear.value = fy;
  }

  function showSelloutBar(show) {
    if (!selloutBar) return;
    selloutBar.classList.toggle('hidden', !show);
    var fields = document.getElementById('sellout-fields');
    if (fields) fields.classList.toggle('hidden', !!state.readOnly);
    var title = selloutBar.querySelector('.sellout-title');
    if (title) title.classList.toggle('hidden', !!state.readOnly);
    if (show && !state.readOnly) fillSelloutControls();
  }

  function setEditMode(on) {
    if (!on) clearDraft();
    else clearDraft();
    state.editing = !!on;
    if (btnEdit) btnEdit.classList.add('hidden');
    if (btnSaveEdits) btnSaveEdits.classList.add('hidden');
    if (btnCancelEdits) btnCancelEdits.classList.add('hidden');
    if (editHint) editHint.classList.toggle('hidden', !state.editing);
    if (pageEl) pageEl.classList.toggle('result-wide', !!state.data);
    render();
  }

  function flushDomEditsToDraft() {
    if (!gridEl) return;
    Array.prototype.forEach.call(gridEl.querySelectorAll('input.cell-edit[data-kind]'), function (inp) {
      var kind = inp.getAttribute('data-kind');
      var ref = inp.getAttribute('data-ref');
      var bayi = inp.getAttribute('data-bayi');
      var month = Number(inp.getAttribute('data-month'));
      var field = inp.getAttribute('data-field');
      if (kind === 'actual') {
        state.draft.actuals[draftActualKey(bayi, ref, month, field)] = {
          bayi: bayi, ref: ref, month: month, field: field, value: inp.value
        };
      } else if (kind === 'forecast') {
        state.draft.forecasts[draftForecastKey(bayi, ref, month, field)] = {
          bayi: bayi, ref: ref, month: month, field: field, value: inp.value
        };
      } else if (kind === 'lansman') {
        state.draft.lansman[ref] = { ref: ref, tarih: inp.value };
      } else if (kind === 'index') {
        state.draft.indexes[draftIndexKey(bayi, ref)] = {
          bayi: bayi, ref: ref, value: inp.value
        };
      }
    });
  }

  function draftValue(kind, bayi, ref, month, field, fallback) {
    if (kind === 'actual') {
      var a = state.draft.actuals[draftActualKey(bayi, ref, month, field)];
      if (a) return a.value;
    } else if (kind === 'forecast') {
      var f = state.draft.forecasts[draftForecastKey(bayi, ref, month, field)];
      if (f) return f.value;
    } else if (kind === 'lansman') {
      var l = state.draft.lansman[ref];
      if (l) return l.tarih;
    } else if (kind === 'index') {
      var ix = state.draft.indexes[draftIndexKey(bayi, ref)];
      if (ix) return ix.value;
    }
    return fallback;
  }

  function nf(x) { return (Number(x) || 0).toLocaleString('tr-TR'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function isCiro(m) { return m === 'soFc' || m === 'siFc'; }

  // ---- shared multi dropdown ----
  function wireMultiDd(wrapId, triggerId, panelId, summaryId, updateSummary) {
    var wrap = document.getElementById(wrapId);
    var trigger = document.getElementById(triggerId);
    var panel = document.getElementById(panelId);
    if (!wrap || !trigger || !panel) return { setOpen: function () {}, wrap: null, panel: null };

    function setOpen(open) {
      wrap.classList.toggle('open', open);
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) panel.removeAttribute('hidden');
      else panel.setAttribute('hidden', '');
    }

    trigger.addEventListener('click', function (e) {
      e.preventDefault();
      setOpen(!wrap.classList.contains('open'));
    });
    panel.addEventListener('change', updateSummary);
    document.addEventListener('click', function (e) {
      if (!wrap.contains(e.target)) setOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') setOpen(false);
    });
    updateSummary();
    return { setOpen: setOpen, wrap: wrap, panel: panel };
  }

  var bayiSummary = document.getElementById('bayi-summary');
  function updateBayiSummary() {
    if (!form || !bayiSummary) return;
    var labels = Array.prototype.slice.call(form.querySelectorAll('input[name="bayi"]:checked')).map(function (el) {
      return el.parentNode.textContent.trim();
    });
    if (!labels.length) bayiSummary.textContent = 'Bayi seçin';
    else if (labels.length <= 2) bayiSummary.textContent = labels.join(', ');
    else bayiSummary.textContent = labels.length + ' bayi seçili';
  }
  var bayiDd = wireMultiDd('bayi-multi', 'bayi-trigger', 'bayi-panel', 'bayi-summary', updateBayiSummary);

  // ---- zam ayı (tek seçim, tıklayınca açılır) ----
  function wireZamMonth(wrapId, triggerId, panelId, summaryId, inputName, defaultMonth) {
    var panel = document.getElementById(panelId);
    var summary = document.getElementById(summaryId);
    if (!panel || !summary) return { setOpen: function () {} };

    var html = '';
    for (var m = 1; m <= 12; m++) {
      var checked = m === defaultMonth ? ' checked' : '';
      html += '<label class="multi-opt"><input type="radio" name="' + inputName + '" value="' + m + '"' +
        checked + ' /> ' + AYLAR[m - 1] + '</label>';
    }
    panel.innerHTML = html;

    function updateSummary() {
      var el = form && form.querySelector('input[name="' + inputName + '"]:checked');
      var month = el ? Number(el.value) : defaultMonth;
      summary.textContent = AYLAR[month - 1] || 'Ay seçin';
    }

    var dd = wireMultiDd(wrapId, triggerId, panelId, summaryId, updateSummary);
    panel.addEventListener('change', function () {
      updateSummary();
      if (dd.setOpen) dd.setOpen(false);
    });
    updateSummary();
    return dd;
  }

  if (form) {
    wireZamMonth('zam1-multi', 'zam1-trigger', 'zam1-panel', 'zam1-summary', 'zam1Month', 2);
    wireZamMonth('zam2-multi', 'zam2-trigger', 'zam2-panel', 'zam2-summary', 'zam2Month', 7);
  }

  // ---- dönem (2026/2027 → 2027/2028 …) ----
  var donemSelect = document.getElementById('donem-select');
  var donemNext = document.getElementById('donem-next');
  var labelSo = document.getElementById('label-so');
  var labelSi = document.getElementById('label-si');

  function parseDonem(v) {
    var p = String(v || '2026/2027').split('/');
    var base = Number(p[0]) || 2026;
    var forecast = Number(p[1]) || (base + 1);
    return { baseYear: base, forecastYear: forecast, priorYear: base - 1, value: base + '/' + forecast };
  }

  function ensureDonemOption(value) {
    if (!donemSelect) return;
    var exists = Array.prototype.some.call(donemSelect.options, function (o) { return o.value === value; });
    if (!exists) {
      var opt = document.createElement('option');
      opt.value = value;
      opt.textContent = value;
      donemSelect.appendChild(opt);
    }
  }

  function seedDonemOptions() {
    if (!donemSelect) return;
    donemSelect.innerHTML = '';
    for (var y = 2025; y <= 2032; y++) ensureDonemOption(y + '/' + (y + 1));
    donemSelect.value = '2026/2027';
  }

  function currentDonem() { return parseDonem(donemSelect && donemSelect.value); }

  function updateFileYearLabels() {
    var d = currentDonem();
    if (labelSo) labelSo.childNodes[0].textContent = 'SO ' + d.baseYear + ' ';
    if (labelSi) labelSi.childNodes[0].textContent = 'SI ' + d.baseYear + ' ';
  }

  if (form) {
    seedDonemOptions();
    (function prefillUretim() {
      var q = queryParams();
      var brand = q.get('brand');
      var donem = q.get('donem');
      if (brand && form.brand) {
        form.brand.value = String(brand).toUpperCase();
      }
      if (donem) {
        ensureDonemOption(donem);
        if (donemSelect) {
          donemSelect.value = donem;
          updateFileYearLabels();
        }
      }
    })();
    updateFileYearLabels();

    if (donemSelect) {
      donemSelect.addEventListener('change', function () {
        updateFileYearLabels();
      });
    }
    if (donemNext) {
      donemNext.addEventListener('click', function () {
        var d = currentDonem();
        var next = (d.baseYear + 1) + '/' + (d.forecastYear + 1);
        ensureDonemOption(next);
        donemSelect.value = next;
        updateFileYearLabels();
      });
    }

    // ---- data fetch ----
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var bayiChecks = form.querySelectorAll('input[name="bayi"]:checked');
      if (!bayiChecks.length) {
        statusEl.textContent = 'En az bir bayi seçin';
        if (bayiDd.setOpen) bayiDd.setOpen(true);
        return;
      }
      btn.disabled = true;
      var started = Date.now();
      statusEl.textContent = 'Hesaplanıyor… (20–40 sn sürebilir)';
      var tick = setInterval(function () {
        var sec = Math.round((Date.now() - started) / 1000);
        statusEl.textContent = 'Hesaplanıyor… ' + sec + ' sn';
      }, 1000);
      try {
        var fd = new FormData(form);
        // Zam oranı % olarak girilir → çarpana çevir (3 → 1.03). Motor çarpan bekler.
        var zp1 = Number(String(fd.get('zam1Pct') || '').replace(',', '.'));
        var zp2 = Number(String(fd.get('zam2Pct') || '').replace(',', '.'));
        fd.set('zam1Factor', String(1 + (Number.isFinite(zp1) ? zp1 : 0) / 100));
        fd.set('zam2Factor', String(1 + (Number.isFinite(zp2) ? zp2 : 0) / 100));
        var res = await fetch('/api/generate', { method: 'POST', body: fd });
        var payload = await res.json();
        if (!res.ok || !payload.ok) throw new Error(payload.error || 'Üretim başarısız');

        state.jobId = payload.jobId || null;
        state.summary = payload.summary || null;
        saveSession({ downloadUrl: payload.downloadUrl || null, tab: 'ÖZET' });
        var ws = payload.workspace || {};
        var brand = (ws.brand || (payload.summary && payload.summary.brand) || '').toUpperCase();
        var year = ws.forecastYear
          || (payload.summary && payload.summary.donem
            ? Number(String(payload.summary.donem).split('/')[1])
            : null);
        saveHubPref({ brand: brand, year: year });
        statusEl.textContent = 'Hazır — forecast açılıyor…';
        if (payload.jobId) {
          goToSonuc(payload.jobId, { brand: brand, year: year, readOnly: false });
        } else {
          goToHub({ brand: brand, year: year, view: 'forecast' });
        }
      } catch (err) {
        statusEl.textContent = err.message || String(err);
      } finally {
        clearInterval(tick);
        btn.disabled = false;
      }
    });

    showLastSessionLink();
  }

  if (isHubPage) {
    initHub();
  }

  if (isSonucPage) {
    var q = queryParams();
    var qJob = jobFromQuery();
    var qMonth = q.get('month') ? Number(q.get('month')) : null;
    var qRo = q.get('ro') === '1';
    var qBrand = (q.get('brand') || '').toUpperCase();
    var qYear = q.get('year') ? Number(q.get('year')) : null;
    var saved = readSession();

    // Marka+yıl (ay yok): canlı job’u tercih et — Forecast Index düzenlenebilsin
    if (qBrand && qYear && !qMonth) {
      fetch('/api/workspaces/' + encodeURIComponent(qBrand) + '/' + qYear)
        .then(function (r) { return r.json(); })
        .then(function (body) {
          var ws = body && body.workspace;
          var live = ws && ws.liveJobId;
          var prefer = live || (ws && ws.baselineJobId) || qJob || (saved && saved.jobId) || '';
          var ro = live ? false : (qRo || undefined);
          if (live && prefer === live && (qRo || (qJob && qJob !== live))) {
            // Eski salt-okunur / baseline URL → canlıya yönlendir
            goToSonuc(live, { brand: qBrand, year: qYear, readOnly: false });
            return;
          }
          loadJobIntoViewer(prefer, { viewMonth: qMonth, readOnly: ro });
        })
        .catch(function () {
          loadJobIntoViewer(qJob || (saved && saved.jobId) || '', {
            viewMonth: qMonth,
            readOnly: qRo || undefined
          });
        });
    } else {
      loadJobIntoViewer(qJob || (saved && saved.jobId) || '', {
        viewMonth: qMonth,
        readOnly: qRo || undefined
      });
    }
  }

  if (btnSellout) {
    btnSellout.addEventListener('click', async function () {
      if (!state.jobId) {
        if (selloutStatus) selloutStatus.textContent = 'Önce yıllık forecast üretin';
        return;
      }
      var kind = (selloutKind && selloutKind.value === 'SI') ? 'SI' : 'SO';
      var kindLabel = kind === 'SI' ? 'Sell-in' : 'Sell-out';
      var file = selloutFile && selloutFile.files && selloutFile.files[0];
      if (!file) {
        if (selloutStatus) selloutStatus.textContent = kindLabel.toLocaleUpperCase('tr-TR') + ' dosyası seçin';
        return;
      }
      // Yüklenen ay kapanır ve önceki aylar da kilitlenir: ay atlanıyorsa yanlış seçim olabilir
      var upMonth = Number(selloutMonth && selloutMonth.value) || asOfMonth();
      if (upMonth > closedMonth() + 1 && !window.confirm(
        AYLAR[upMonth - 1] + ' yüklenince ' + AYLAR[upMonth - 1] + ' ve önceki tüm ayların forecast\'i kilitlenir. ' +
        'Beklenen sıradaki ay: ' + AYLAR[closedMonth()] + '. Devam edilsin mi?')) return;
      var fd = new FormData();
      fd.append('sellout', file);
      fd.append('month', String(selloutMonth && selloutMonth.value ? selloutMonth.value : asOfMonth()));
      fd.append('year', String(selloutYear && selloutYear.value ? selloutYear.value : ''));
      fd.append('kind', kind);
      btnSellout.disabled = true;
      if (selloutStatus) selloutStatus.textContent = kindLabel + ' işleniyor…';
      try {
        var res = await fetch('/api/jobs/' + encodeURIComponent(state.jobId) + '/sellout', {
          method: 'POST',
          body: fd
        });
        var body = await res.json();
        if (!res.ok || !body.ok) throw new Error(body.error || 'Sell-out başarısız');
        clearDraft();
        applyPayload(body, { keepTab: true, keepSelloutStatus: true });
        fillSelloutControls();
        var st = body.sellout || {};
        if (selloutStatus) {
          selloutStatus.textContent =
            AYLAR[(st.month || 1) - 1] + ' işlendi · ' +
            nf(st.matchedSkuBayi) + ' SKU×bayi · ' +
            nf(st.usedRows) + ' satır' +
            (st.unmatchedSkuBayi ? (' · eşleşmeyen ' + nf(st.unmatchedSkuBayi)) : '');
        }
        statusEl.textContent = kindLabel + ' işlendi — Excel yenilendi';
        if (selloutFile) selloutFile.value = '';
      } catch (err) {
        if (selloutStatus) selloutStatus.textContent = err.message || String(err);
      } finally {
        btnSellout.disabled = false;
      }
    });
  }

  // ---- edit mode ----
  if (btnEdit) {
    btnEdit.addEventListener('click', function () {
      if (!state.jobId || !state.data) {
        statusEl.textContent = 'Önce Excel üretin';
        return;
      }
      state.snapshot = JSON.stringify({ data: state.data, summary: state.summary });
      if (state.metric !== 'soF' && state.metric !== 'siF') {
        state.metric = 'soF';
      }
      setEditMode(true);
      statusEl.textContent = 'Düzenleme modu';
    });
  }
  if (btnCancelEdits) {
    btnCancelEdits.addEventListener('click', function () {
      if (state.snapshot) {
        try {
          var snap = JSON.parse(state.snapshot);
          state.data = snap.data;
          state.summary = snap.summary;
        } catch (_e) { /* ignore */ }
      }
      state.snapshot = null;
      setEditMode(false);
      renderSummary();
      renderTabs();
      statusEl.textContent = 'Düzenleme iptal';
    });
  }
  if (btnSaveEdits) {
    btnSaveEdits.addEventListener('click', async function () {
      if (!state.jobId) {
        statusEl.textContent = 'Oturum yok — yeniden üretin';
        return;
      }
      var payload = collectEditsFromDom();
      btnSaveEdits.disabled = true;
      statusEl.textContent = 'Kaydediliyor…';
      try {
        var res = await fetch('/api/jobs/' + encodeURIComponent(state.jobId) + '/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        var body = await res.json();
        if (!res.ok || !body.ok) throw new Error(body.error || 'Kayıt başarısız');
        applyPayload(body, { keepTab: true });
        statusEl.textContent = 'Excel yenilendi';
      } catch (err) {
        statusEl.textContent = err.message || String(err);
      } finally {
        btnSaveEdits.disabled = false;
      }
    });
  }

  function collectEditsFromDom() {
    flushDomEditsToDraft();
    var actuals = [];
    var forecasts = [];
    var lansman = [];
    var indexes = [];
    Object.keys(state.draft.actuals).forEach(function (k) {
      var d = state.draft.actuals[k];
      var val = d.value === '' ? null : Number(d.value);
      var a = { bayi: d.bayi, ref: d.ref, month: d.month };
      if (d.field === 'soAf') a.soA = val;
      else a.siA = val;
      actuals.push(a);
    });
    Object.keys(state.draft.forecasts).forEach(function (k) {
      var d = state.draft.forecasts[k];
      var val = d.value === '' ? null : Number(d.value);
      var f = { bayi: d.bayi, ref: d.ref, month: d.month };
      if (d.field === 'soF') f.soF = val;
      else f.siF = val;
      forecasts.push(f);
    });
    Object.keys(state.draft.lansman).forEach(function (k) {
      lansman.push(state.draft.lansman[k]);
    });
    Object.keys(state.draft.indexes).forEach(function (k) {
      var d = state.draft.indexes[k];
      var ixEdit = { bayi: d.bayi, ref: d.ref, index: d.value === '' ? null : Number(d.value), by: kullaniciAdi() };
      indexes.push(ixEdit);
    });
    return { actuals: actuals, forecasts: forecasts, lansman: lansman, indexes: indexes };
  }

  /** Excel blok Index: IFERROR(Forecast/Actual*100,"-") */
  function periodIndexTxt(forecast, actual) {
    var f = Number(forecast) || 0;
    var a = Number(actual) || 0;
    if (!f) return '-';
    if (!a) return '';
    return nf(Math.round((f / a) * 100));
  }

  /**
   * Excel video gibi: Forecast Index (P) yazılınca
   * SO/SI UNIT + SO/SI T/O tüm aylar: Forecast = ROUND(Actual×P/100)
   * Blok Index sütunu = Forecast/Actual×100
   * Kapanmış aylara dokunulmaz.
   */
  function recalcBayiRowLocal(row, indexVal, bayi) {
    if (!row) return;
    // DİĞER SI-only istisnası markaya göre (sunucu summary.digerSiOnly); SISLEY'de DİĞER SO alır
    var digerSiOnly = !(state.summary && state.summary.digerSiOnly === false);
    var diger = isDigerName(bayi) && digerSiOnly;
    var ytdEnd = Number((state.summary && (state.summary.ytdDataEndMonth || state.summary.ytdEndMonth)) || 12);
    var durum = String(row.durum || '').trim().toLocaleUpperCase('tr-TR');
    var isAktif = durum === 'AKTİF' || durum === 'AKTIF';
    var isL = durum === 'L' || durum === 'LANSMAN' || !!row.lansman;
    var cleared = indexVal == null || indexVal === '';
    var idx = cleared ? null : Number(indexVal);
    if (!cleared && !Number.isFinite(idx)) return;
    row.indexOverride = idx;
    row.index = idx;
    var closed = closedMonth();
    if (!row.months) row.months = {};
    if (!row.ytd) row.ytd = {};

    // T/O birim fiyatı: herhangi bir aydan öğren (index değişince ölçek)
    var soPrice = 0;
    var siPrice = 0;
    for (var pm = 1; pm <= 12; pm++) {
      var pmon = row.months[pm];
      if (!pmon) continue;
      if (!soPrice && pmon.soF && pmon.soFc) soPrice = Number(pmon.soFc) / Number(pmon.soF);
      if (!siPrice && pmon.siF && pmon.siFc) siPrice = Number(pmon.siFc) / Number(pmon.siF);
    }
    if (!siPrice) siPrice = soPrice;

    var soFYtd = 0;
    var siFYtd = 0;
    var soFcYtd = 0;
    var siFcYtd = 0;
    for (var m = 1; m <= 12; m++) {
      var mon = row.months[m] || (row.months[m] = {});
      if (m > closed) {
        var mIdx = idx || 0;
        var soA = Number(mon.soA) || 0;
        var siA = Number(mon.siA) || 0;
        // DİĞER: SO yok → SI forecast = ROUND(SI actual × index/100); diğer bayiler: SI = SO
        var soF = (!diger && isAktif) ? Math.round((soA * mIdx) / 100) : 0;
        var siF = diger
          ? (isAktif ? Math.round((siA * mIdx) / 100) : 0)
          : soF;
        mon.soF = soF;
        mon.soFc = Math.round(soF * soPrice * 100) / 100;
        if (!isL) { // lansman ürününün SI adedi index'ten değil LANSMAN sayfasından gelir
          mon.siF = siF;
          mon.siFc = Math.round(siF * siPrice * 100) / 100;
        }
      }
      if (m <= ytdEnd) {
        soFYtd += Number(mon.soF) || 0;
        siFYtd += Number(mon.siF) || 0;
        soFcYtd += Number(mon.soFc) || 0;
        siFcYtd += Number(mon.siFc) || 0;
      }
    }
    row.ytd.soF = soFYtd;
    row.ytd.siF = siFYtd;
    row.ytd.soFc = Math.round(soFcYtd * 100) / 100;
    row.ytd.siFc = Math.round(siFcYtd * 100) / 100;
  }

  function findBayiRowLocal(bayi, ref) {
    var rows = (state.data && state.data.bayiForecasts && state.data.bayiForecasts[bayi]) || [];
    var key = String(ref || '').trim();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].ref || '').trim() === key) return rows[i];
    }
    return null;
  }

  function findIndexInput(bayi, ref) {
    var inputs = gridEl ? gridEl.querySelectorAll('input.cell-edit[data-kind="index"]') : [];
    for (var i = 0; i < inputs.length; i++) {
      if (inputs[i].getAttribute('data-ref') === String(ref) &&
          inputs[i].getAttribute('data-bayi') === String(bayi)) return inputs[i];
    }
    return null;
  }

  function moneyLocal(x) {
    var n = Number(x);
    if (!n) return '';
    return n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /**
   * Excel video: P=300 yazılınca SO UNIT / SO T/O / SI UNIT / SI T/O
   * tüm YTD+12 ay Forecast hücreleri + blok Index (Fc/Act×100) güncellenir.
   */
  function patchBayiRowForecastDom(bayi, ref) {
    var inp = findIndexInput(bayi, ref);
    var tr = inp && inp.closest('tr');
    if (!tr) return;
    var row = findBayiRowLocal(bayi, ref);
    if (!row) return;
    if (inp.parentNode) inp.parentNode.classList.toggle('bayi-idx-empty', inp.value === '');
    var metaCols = 12; // DURUM … Forecast Index
    var sectionFields = [
      { f: 'soF', a: 'soA', money: false },
      { f: 'soFc', a: 'soAc', money: true },
      { f: 'siF', a: 'siA', money: false },
      { f: 'siFc', a: 'siAc', money: true }
    ];
    var tds = tr.children;
    if (tds.length < metaCols + sectionFields.length * 13 * 5) return;

    for (var s = 0; s < sectionFields.length; s++) {
      var sec = sectionFields[s];
      for (var p = 0; p < 13; p++) {
        var base = metaCols + s * 13 * 5 + p * 5;
        var src = p === 0 ? (row.ytd || {}) : ((row.months && row.months[p]) || {});
        var fVal = Number(src[sec.f]) || 0;
        var aVal = Number(src[sec.a]) || 0;
        // [1] Forecast 2027
        if (tds[base + 1]) {
          tds[base + 1].textContent = fVal ? (sec.money ? moneyLocal(fVal) : nf(fVal)) : '';
        }
        // [2] Index = Forecast/Actual×100 (Excel blok index; P değil)
        if (tds[base + 2]) {
          tds[base + 2].textContent = periodIndexTxt(fVal, aVal);
        }
      }
    }
    var giren = tr.querySelector('td[data-giren]');
    if (giren) giren.innerHTML = girenTxt(row);
    patchBayiTotalsDom(bayi);
    fxYenile(ref);
  }

  // ---- Bayi sayfası ara toplam (COMM LINE) + dip toplam ----
  var BAYI_KEYS = ['soA', 'soF', 'soAf', 'soFAf', 'soAc', 'soFc', 'soAfc', 'soFcAf',
    'siA', 'siF', 'siAf', 'siFAf', 'siAc', 'siFc', 'siAfc', 'siFcAf'];
  function sumBayiRows(rows) {
    var out = { ytd: {}, months: {} };
    function add(to, src) {
      BAYI_KEYS.forEach(function (k) { if (src && src[k]) to[k] = (to[k] || 0) + Number(src[k]); });
    }
    for (var m = 1; m <= 12; m++) out.months[m] = {};
    rows.forEach(function (r) {
      add(out.ytd, r.ytd);
      for (var m = 1; m <= 12; m++) add(out.months[m], r.months && r.months[m]);
    });
    return out;
  }
  /**
   * Taslaktaki alt toplamlar: AKS'ler, delist, marka toplamı, lansman, genel toplam.
   * AKS satırlarına lansman ve delist ürünler girmez (taslakta da ayrı satırdadırlar).
   */
  function altToplamlar(rows) {
    var isL = function (r) { return r.lansman && !r.grey; };
    var byAks = {};
    var normal = rows.filter(function (r) { return !r.grey && !isL(r); });
    normal.forEach(function (r) {
      var k = String(r.aks || '').trim().toLocaleUpperCase('tr-TR') || 'AKS GİRİLMEMİŞ';
      (byAks[k] = byAks[k] || []).push(r);
    });
    var sira = ((state.data && state.data.ozet && state.data.ozet.aks) || []).map(function (a) { return a.aks; });
    var yer = function (k) { var i = sira.indexOf(k); return i < 0 ? 99 : i; };
    var delist = rows.filter(function (r) { return r.grey; });
    var lansman = rows.filter(isL);
    var marka = (state.summary && state.summary.brand) || 'MARKA';
    var out = Object.keys(byAks).sort(function (a, b) { return yer(a) - yer(b) || a.localeCompare(b, 'tr'); })
      .map(function (k) { return { tip: 'aks', ad: k, rows: byAks[k] }; });
    if (delist.length) out.push({ tip: 'delist', ad: 'DELİST (' + nf(delist.length) + ' ürün)', rows: delist });
    if (normal.length || delist.length) out.push({ tip: 'marka', ad: marka + ' TOPLAM', rows: normal.concat(delist) });
    if (lansman.length) out.push({ tip: 'lansman', ad: marka + ' LANSMAN', rows: lansman });
    out.push({ tip: 'genel', ad: state.filter ? 'GENEL TOPLAM (filtreye uyanlar)' : 'GENEL TOPLAM', rows: rows });
    return out;
  }

  /** AKS → taslaktaki alt toplam satırı. AKS'si boş ürünler taslakta DELIST toplamındadır. */
  function taslakGrubu(aks) {
    var k = String(aks || '').trim().toLocaleUpperCase('tr-TR');
    if (!k) return 'DELIST';
    if (k.indexOf('AKSESUAR') >= 0 || k.indexOf('SAÇ') === 0) return 'SAÇ VE AKSESUAR';
    if (k.indexOf('CİLT') === 0) return 'CİLT';
    return k;
  }
  /** Marka kısaltması: referansların çoğunun harf öneki (SLY103200 → SLY); yoksa marka adı */
  function markaKodu(rows) {
    var say = {};
    rows.forEach(function (r) { var m = /^[A-Z]{2,}/.exec(String(r.ref || '')); if (m) say[m[0]] = (say[m[0]] || 0) + 1; });
    var en = Object.keys(say).sort(function (a, b) { return say[b] - say[a]; })[0];
    return en && say[en] * 2 > rows.length ? en : (state.summary && state.summary.brand) || 'MARKA';
  }
  /** Bayi ve TOTAL sayfalarının altı, taslaktaki sırayla: CİLT, PARFÜM, MAKYAJ, SAÇ VE AKSESUAR, DELIST, TOTAL, LANSMAN, GRAND TOTAL */
  function taslakToplamlar(rows, kod) {
    var SIRA = ['CİLT', 'PARFÜM', 'MAKYAJ', 'SAÇ VE AKSESUAR'];
    var gruplar = {};
    var isL = function (r) { return r.lansman && !r.grey; };
    rows.forEach(function (r) {
      if (isL(r)) return;
      var k = r.grey ? 'DELIST' : taslakGrubu(r.aks);
      (gruplar[k] = gruplar[k] || []).push(r);
    });
    var yer = function (k) { var i = SIRA.indexOf(k); return k === 'DELIST' ? 99 : i < 0 ? 50 : i; };
    var out = Object.keys(gruplar).sort(function (a, b) { return yer(a) - yer(b) || a.localeCompare(b, 'tr'); })
      .map(function (k) { return { tip: 'aks', ad: k, rows: gruplar[k] }; });
    out.push({ tip: 'marka', ad: kod + ' TOTAL', rows: rows.filter(function (r) { return !isL(r); }) });
    out.push({ tip: 'lansman', ad: kod + ' LANSMAN', rows: rows.filter(isL) });
    out.push({ tip: 'genel', ad: kod + ' GRAND TOTAL' + (state.filter ? ' (filtreye uyanlar)' : ''), rows: rows });
    return out;
  }

  // ---- BAYİLER kolonu: ürünün satıldığı bayiler (tıkla → seç) ----
  function bayiListesi(acik, toplam) {
    if (!acik || !acik.length) return 'Yok';
    return acik.length === toplam ? 'Tümü' : acik.join(', ');
  }
  function bayilerHucre(r) {
    var hepsi = (state.data.bayiler || []);
    var txt = bayiListesi(r.bayiAcik, hepsi.length);
    var cls = 'bayi-bayiler' + (txt === 'Tümü' ? '' : ' is-kisitli');
    if (state.readOnly || r.grey) return '<td class="' + cls + '" title="' + esc((r.bayiAcik || []).join(', ')) + '">' + esc(txt) + '</td>';
    return '<td class="' + cls + '"><button type="button" class="bayi-sec-btn" data-ref="' + esc(r.ref) + '" title="' +
      esc((r.bayiAcik || []).join(', ') || 'Hiçbir bayi') + ' · değiştirmek için tıklayın">' + esc(txt) + ' ▾</button></td>';
  }
  // ---- Index giren: giriş ekranı olmadığı için isim bu tarayıcıda bir kez sorulur ----
  var KIM_KEY = 'arconForecastKullanici';
  function kullaniciAdi() {
    try { return (localStorage.getItem(KIM_KEY) || '').trim(); } catch (_e) { return ''; }
  }
  function girenTxt(r) {
    if (!r.indexAt) return '';
    var t = new Date(r.indexAt);
    return '<b>' + esc(r.indexBy || 'İsim yok') + '</b> ' + esc(t.toLocaleDateString('tr-TR') + ' ' + t.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }));
  }
  function kullaniciSor(sonra) {
    if (document.querySelector('dialog.kim-dlg')) return;
    var d = document.createElement('dialog');
    d.className = 'kim-dlg';
    d.innerHTML = '<form method="dialog"><label for="kim-ad">Adınız soyadınız</label>' +
      '<input id="kim-ad" type="text" maxlength="60" autocomplete="name" required>' +
      '<p>Girdiğiniz indexlerin yanında bu isim yazar. Bu tarayıcıda bir kez sorulur.</p>' +
      '<div><button type="button" class="btn" data-vazgec>Vazgeç</button><button type="submit" class="btn btn-dark">Kaydet</button></div></form>';
    document.body.appendChild(d);
    var inp = d.querySelector('input');
    inp.value = kullaniciAdi();
    d.querySelector('[data-vazgec]').addEventListener('click', function () { d.close(); });
    d.addEventListener('close', function () { d.remove(); });
    d.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var ad = inp.value.trim();
      if (!ad) return;
      try { localStorage.setItem(KIM_KEY, ad); } catch (_e) { /* ignore */ }
      d.close();
      var b = gridEl && gridEl.querySelector('.bayi-kim');
      if (b) b.textContent = 'Giren: ' + ad;
      if (sonra) sonra();
    });
    d.showModal();
    inp.focus();
    inp.select();
  }
  // İsim yazılmadan index girilemez
  if (gridEl) gridEl.addEventListener('focusin', function (e) {
    var t = e.target;
    if (!t.matches || !t.matches('input.cell-edit[data-kind="index"]') || kullaniciAdi()) return;
    t.blur();
    setTimeout(function () { kullaniciSor(function () { t.focus({ preventScroll: true }); }); }, 0); // tıklama bittikten sonra açılır ki odak kutuda kalsın
  });

  var bayiPop = null;
  function closeBayiPop() {
    if (!bayiPop) return;
    var btn = bayiPop.btn;
    bayiPop.el.remove();
    document.removeEventListener('mousedown', bayiPop.dis, true);
    document.removeEventListener('keydown', bayiPop.esc, true);
    window.removeEventListener('scroll', bayiPop.kay, true);
    bayiPop = null;
    if (btn && btn.isConnected) btn.focus({ preventScroll: true });
  }
  function openBayiPop(btn, r) {
    closeBayiPop();
    var tab = state.tab;
    var jobId = state.jobId;
    var ilk = (r.bayiAcik || []).slice();
    var el = document.createElement('div');
    el.className = 'bayi-pop';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', r.urun + ' bayileri');
    el.innerHTML = '<b>' + esc(r.urun) + '</b><span>Bu ürün hangi bayilerde satılacak?</span>' +
      (state.data.bayiler || []).map(function (b) {
        var izin = (r.bayiIzin || []).indexOf(b) >= 0;
        return '<label><input type="checkbox" value="' + esc(b) + '"' +
          (ilk.indexOf(b) >= 0 ? ' checked' : '') + (izin ? '' : ' disabled') + '> ' + esc(b) + '</label>';
      }).join('') +
      '<div class="bayi-pop-f"><button type="button" class="btn" data-vazgec>Vazgeç</button><button type="button" class="btn btn-dark" data-kaydet>Kaydet</button></div>' +
      '<p class="bayi-pop-err" role="alert"></p>';
    document.body.appendChild(el);
    var q = btn.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(q.left, window.innerWidth - el.offsetWidth - 8)) + 'px';
    el.style.top = (q.bottom + 4 + el.offsetHeight > window.innerHeight ? Math.max(8, q.top - el.offsetHeight - 4) : q.bottom + 4) + 'px';
    bayiPop = {
      el: el, btn: btn,
      dis: function (e) { if (!el.contains(e.target)) closeBayiPop(); },
      esc: function (e) { if (e.key === 'Escape') closeBayiPop(); },
      kay: function (e) { if (!el.contains(e.target)) closeBayiPop(); }
    };
    document.addEventListener('mousedown', bayiPop.dis, true);
    document.addEventListener('keydown', bayiPop.esc, true);
    window.addEventListener('scroll', bayiPop.kay, true);
    var first = el.querySelector('input:not(:disabled)');
    if (first) first.focus({ preventScroll: true });
    el.querySelector('[data-vazgec]').addEventListener('click', closeBayiPop);
    el.querySelector('[data-kaydet]').addEventListener('click', function () {
      var edits = [].slice.call(el.querySelectorAll('input:not(:disabled)')).filter(function (c) {
        return c.checked !== (ilk.indexOf(c.value) >= 0);
      }).map(function (c) { return { ref: r.ref, bayi: c.value, on: c.checked }; });
      if (!edits.length) { closeBayiPop(); return; }
      var kaydet = el.querySelector('[data-kaydet]');
      kaydet.disabled = true;
      kaydet.textContent = 'Kaydediliyor…';
      fetch('/api/jobs/' + encodeURIComponent(jobId) + '/apply', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lansmanBayiler: edits })
      })
        .then(function (x) { return x.json(); })
        .then(function (b) {
          if (!b.ok) throw new Error(b.error || 'Bayi seçimi kaydedilemedi');
          if (bayiPop && bayiPop.el === el) closeBayiPop();
          if (state.jobId !== jobId) return null;
          if (b.summary) state.summary = b.summary;
          if (b.downloadUrl && downloadEl) downloadEl.href = b.downloadUrl;
          if (b.data && b.data.ozet) state.data.ozet = b.data.ozet;
          state.loadedSheets = {};
          state.data.bayiForecasts = {};
          state.data.lansman = null;
          state.data.siparis = null;
          if (state.tab !== tab) { render(); return null; }
          return ensureSheetData(tab).then(function () {
            if (state.tab !== tab || state.jobId !== jobId || sheetNeedsLazy(tab)) return;
            var w = gridEl.querySelector('.bayi-sheet-wrap');
            var pos = w ? [w.scrollLeft, w.scrollTop, window.scrollY] : [0, 0, window.scrollY];
            renderTabContent(tab);
            w = gridEl.querySelector('.bayi-sheet-wrap');
            if (w) { w.scrollLeft = pos[0]; w.scrollTop = pos[1]; }
            window.scrollTo(0, pos[2]);
            if (statusEl) { statusEl.classList.remove('hidden'); statusEl.textContent = r.urun + ': bayi seçimi kaydedildi'; }
          });
        })
        .catch(function (e) {
          el.querySelector('.bayi-pop-err').textContent = e.message || String(e);
          kaydet.disabled = false;
          kaydet.textContent = 'Kaydet';
        });
    });
  }

  var bayiTotalGroups = null; // { bayi, refs: [[ref…], …] } — tr[data-tot] sırasıyla
  function patchBayiTotalsDom(bayi) {
    if (!bayiTotalGroups || bayiTotalGroups.bayi !== bayi || !gridEl) return;
    var byRef = {};
    ((state.data.bayiForecasts || {})[bayi] || []).forEach(function (r) { byRef[r.ref] = r; });
    var F = [['soF', 'soA', false], ['soFc', 'soAc', true], ['siF', 'siA', false], ['siFc', 'siAc', true]];
    gridEl.querySelectorAll('table.bayi-sheet tr[data-tot]').forEach(function (tr) {
      var refs = bayiTotalGroups.refs[Number(tr.getAttribute('data-tot'))] || [];
      var t = sumBayiRows(refs.map(function (x) { return byRef[x]; }).filter(Boolean));
      F.forEach(function (f, s) {
        for (var p = 0; p < 13; p++) {
          var src = p === 0 ? t.ytd : t.months[p];
          var base = 2 + s * 65 + p * 5; // etiket + boş hücre
          var v = src[f[0]] || 0;
          tr.children[base + 1].textContent = v ? (f[2] ? moneyLocal(v) : nf(v)) : '';
          tr.children[base + 2].textContent = periodIndexTxt(v, src[f[1]]);
        }
      });
    });
  }

  /** Satışı yüklenmiş ayın forecast hücresi: gerçekleşen altında kaldıysa kırmızı, eşit ya da üstündeyse yeşil */
  function sapmaCls(f, a) {
    f = Number(f) || 0;
    a = Number(a) || 0;
    if (!f && !a) return '';
    return a < f ? ' bayi-fc-alt' : ' bayi-fc-ust';
  }

  function applyIndexLocalAndRefresh(bayi, ref, rawValue, keepFocus) {
    var row = findBayiRowLocal(bayi, ref);
    if (!row) return;
    state.draft.indexes[draftIndexKey(bayi, ref)] = {
      bayi: bayi, ref: ref, value: rawValue == null ? '' : String(rawValue)
    };
    recalcBayiRowLocal(row, rawValue, bayi);
    // Tam tablo redraw yok → sayfa başına zıplamaz
    patchBayiRowForecastDom(bayi, ref);
    if (keepFocus) {
      state._indexFocus = {
        bayi: bayi,
        ref: ref,
        value: rawValue == null ? '' : String(rawValue)
      };
    }
  }

  var indexApplyBusy = false;
  var indexPersistTimer = null;
  // busy iken girilenler: kutu başına son değer (50→250 yarışı; art arda farklı satırlar da kaybolmaz)
  var indexPersistQueue = {};

  function persistIndexToServer(bayi, ref, rawValue) {
    if (!state.jobId || state.readOnly) return Promise.resolve();
    if (!bayi || !ref) return Promise.resolve();
    var indexVal = rawValue === '' || rawValue == null ? null : Number(rawValue);
    if (indexVal != null && !Number.isFinite(indexVal)) return Promise.resolve();

    // Önceki istek bitmeden yeni rakam gelirse kuyruğa al (yazarken 50 kalıp 250’nin düşmesi)
    if (indexApplyBusy) {
      indexPersistQueue[draftIndexKey(bayi, ref)] = { bayi: bayi, ref: ref, rawValue: rawValue };
      return Promise.resolve();
    }

    indexApplyBusy = true;
    if (statusEl) {
      statusEl.classList.remove('hidden');
      statusEl.textContent = bayi === 'TOTAL'
        ? 'Forecast Index tüm bayilere kaydediliyor…'
        : 'Forecast Index kaydediliyor…';
    }
    return fetch('/api/jobs/' + encodeURIComponent(state.jobId) + '/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ indexes: [{ bayi: bayi, ref: ref, index: indexVal, by: kullaniciAdi() }] })
    })
      .then(function (r) { return r.json().then(function (body) { return { ok: r.ok, body: body }; }); })
      .then(function (res) {
        if (!res.ok || !res.body.ok) throw new Error((res.body && res.body.error) || 'Index kaydı başarısız');
        if (res.body.summary) state.summary = res.body.summary;
        if (res.body.downloadUrl && downloadEl) {
          downloadEl.href = res.body.downloadUrl;
        }
        if (res.body.data && res.body.data.ozet) {
          state.data = state.data || {};
          state.data.ozet = res.body.data.ozet;
        }
        // Kayıt sürerken aynı kutuya yeni değer yazıldıysa taslağı koru
        var draftKey = draftIndexKey(bayi, ref);
        var draftNow = state.draft.indexes[draftKey];
        var changedSince = !!draftNow && draftNow.value !== (rawValue == null ? '' : String(rawValue));
        if (!changedSince) delete state.draft.indexes[draftKey];
        state.data.siparis = null; // sipariş ihtiyacı forecast'ten hesaplanır
        // TOTAL index → tüm bayi sheet cache’lerini de düş
        state.loadedSheets[bayi] = false;
        if (state.data && state.data.bayiForecasts) {
          if (bayi === 'TOTAL') {
            Object.keys(state.data.bayiForecasts).forEach(function (k) {
              delete state.data.bayiForecasts[k];
              state.loadedSheets[k] = false;
            });
          } else {
            delete state.data.bayiForecasts[bayi];
            delete state.data.bayiForecasts.TOTAL;
            state.loadedSheets.TOTAL = false;
          }
        }
        var wrap = gridEl && gridEl.querySelector('.bayi-sheet-wrap');
        var sl = wrap ? wrap.scrollLeft : 0;
        var st = wrap ? wrap.scrollTop : 0;
        var wy = window.scrollY || 0;
        return ensureSheetData(bayi).then(function () {
          // Sunucu cevabı otoritedir (DİĞER SI, TOTAL karması dahil) — yerel yeniden hesap yok
          var inpEl = findIndexInput(bayi, ref);
          if (inpEl && !changedSince) inpEl.value = indexVal == null ? '' : String(indexVal);
          if (!changedSince) patchBayiRowForecastDom(bayi, ref);
          if (wrap) {
            wrap.scrollLeft = sl;
            wrap.scrollTop = st;
          }
          window.scrollTo(0, wy);
          if (statusEl) {
            statusEl.textContent = bayi === 'TOTAL'
              ? 'Kayıt OK · TOTAL Index tüm bayilere uygulandı'
              : 'Kayıt OK · Forecast = ROUND(Actual×Index/100) · yan Index = Forecast/Actual×100';
          }
        });
      })
      .catch(function (err) {
        if (statusEl) {
          statusEl.classList.remove('hidden');
          statusEl.textContent = err.message || String(err);
        }
      })
      .then(function () {
        indexApplyBusy = false;
        var nextKey = Object.keys(indexPersistQueue)[0];
        if (nextKey) {
          var q = indexPersistQueue[nextKey];
          delete indexPersistQueue[nextKey];
          return persistIndexToServer(q.bayi, q.ref, q.rawValue);
        }
        return null;
      });
  }

  function scheduleIndexPersist(bayi, ref, rawValue) {
    if (indexPersistTimer) clearTimeout(indexPersistTimer);
    // Yazarken ara değerleri (2, 25, 250) sunucuya yollama — sadece son stabil değer
    indexPersistTimer = setTimeout(function () {
      indexPersistTimer = null;
      persistIndexToServer(bayi, ref, rawValue);
    }, 700);
  }

  // ---- controls ----
  if (metricToggle) {
    metricToggle.addEventListener('change', function (e) {
      if (e.target.name === 'metric') {
        state.metric = e.target.value;
        render();
      }
    });
  }
  if (filterEl) filterEl.addEventListener('input', function () { state.filter = filterEl.value.trim().toLocaleLowerCase('tr'); render(); });
  if (onlyNonzeroEl) onlyNonzeroEl.addEventListener('change', function () { state.onlyNonzero = onlyNonzeroEl.checked; render(); });
  if (showGreyEl) {
    showGreyEl.addEventListener('change', function () { state.showGrey = showGreyEl.checked; render(); });
  }

  // ---- summary ----
  function renderSummary() {
    if (!summaryStrip) return;
    var s = state.summary || {};
    var sc = s.stockCheck || {};
    var chips = [
      ['Marka', s.brand],
      ['Dönem', s.donem || '-'],
      ['Katalog SKU', nf(s.catalog)],
      ['Bayi', (s.bayiler || []).length],
      ['Lansman SKU', nf(s.lansmanSku)],
      ['Gri tutulan', nf(sc.greyKept)],
      ['Gri düşen', nf(sc.greyDropped)],
      ['Stoksuz katalog', nf(sc.missingStock)],
      ['Orphan stok', nf(sc.orphanStock)],
      ['Pareto ABC', (function () {
        var a = s.abc || {};
        if (!a.source) return '-';
        var src = a.source === 'cached' ? 'kilitli' : (a.source === 'forced' ? 'butonla yenilendi' : 'yenilendi');
        return src + (a.computedAt ? (' · ' + a.computedAt) : '') + (a.nextDue ? (' → ' + a.nextDue) : '');
      })()],
      ['Hesap', 'Yıllık'],
      ['Index YTD', s.ytdEndMonth ? ('→ ' + AYLAR[s.ytdEndMonth - 1]) : '-'],
      ['Ocak SO', nf(s.totalOcakSellOutUnit) + ' ad'],
      ['Ocak SI', nf(s.totalOcakSellInUnit) + ' ad']
    ];
    summaryStrip.innerHTML = chips.map(function (c) {
      return '<span class="chip"><em>' + esc(c[0]) + '</em>' + esc(c[1]) + '</span>';
    }).join('');
    renderStockAlert(sc);
  }

  function renderStockAlert(sc) {
    if (!stockAlertEl) return;
    sc = sc || {};
    var parts = [];
    if (sc.missingStock) parts.push(nf(sc.missingStock) + ' katalog SKU stok dosyasında yok');
    if (sc.orphanStock) parts.push(nf(sc.orphanStock) + ' orphan stok satırı');
    if (sc.greyZero) parts.push(nf(sc.greyZero) + ' gri ürün stoksuz (satır duruyor)');
    if (sc.greyKept) parts.push(nf(sc.greyKept) + ' gri/DELİST satır (sheet sonunda)');
    if (sc.aktifNoStock) parts.push(nf(sc.aktifNoStock) + ' aktif ürün depo/yoldaki 0');
    if (!parts.length) {
      stockAlertEl.classList.add('hidden');
      stockAlertEl.innerHTML = '';
      return;
    }
    var samples = sc.samples || {};
    var lists = [
      ['missingStock', 'Stoksuz katalog'],
      ['orphanStock', 'Orphan stok'],
      ['greyDropped', 'Düşen gri'],
      ['aktifNoStock', 'Aktif stoksuz']
    ].map(function (pair) {
      var arr = samples[pair[0]] || [];
      if (!arr.length) return '';
      return '<li><strong>' + esc(pair[1]) + ':</strong> ' +
        arr.map(function (r) { return '<code>' + esc(r) + '</code>'; }).join(', ') + '</li>';
    }).join('');
    stockAlertEl.classList.remove('hidden');
    stockAlertEl.innerHTML =
      '<details open><summary>Katalog ↔ stok: ' + esc(parts.join(' · ')) + '</summary>' +
      (lists ? '<ul>' + lists + '</ul>' : '') +
      '</details>';
  }

  // ---- tabs (Excel sheet sırasına yakın) ----
  var BAYI_TAB_ORDER = ['BEYMEN', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER', 'BOYNER'];
  function tabList() {
    var d = state.data || {};
    var selected = d.bayiler || [];
    var ordered = BAYI_TAB_ORDER.filter(function (b) { return selected.indexOf(b) >= 0; });
    selected.forEach(function (b) {
      if (ordered.indexOf(b) < 0) ordered.push(b);
    });
    return ['ÖZET', 'TOTAL'].concat(ordered, ['LANSMAN', 'MAĞAZA DAĞITIM', 'SRP,WHS', 'SİPARİŞ', 'SİP. ÖZET']);
  }
  function renderTabs() {
    if (tabsEl && !tabsEl.hasAttribute('hidden')) {
      tabsEl.className = 'tabs tabs-sheet';
      tabsEl.innerHTML = tabList().map(function (t) {
        return '<button class="tab tab-sheet' + (t === state.tab ? ' active' : '') +
          '" data-tab="' + esc(t) + '">' + esc(t) +
          '<span class="tab-caret" aria-hidden="true"></span></button>';
      }).join('');
    }
    if (typeof renderErpSheets === 'function') renderErpSheets();
  }
  if (tabsEl) {
    tabsEl.addEventListener('click', function (e) {
      var b = e.target.closest('button.tab');
      if (!b) return;
      if (state.editing) flushDomEditsToDraft();
      state.tab = b.getAttribute('data-tab');
      syncSheetToUrl();
      renderTabs();
      render();
    });
  }

  if (gridEl) {
    gridEl.addEventListener('change', function (e) {
      if (!(e.target && e.target.classList && e.target.classList.contains('cell-edit'))) return;
      if (e.target.getAttribute('data-kind') === 'index') {
        var bayiC = e.target.getAttribute('data-bayi');
        var refC = e.target.getAttribute('data-ref');
        var valC = e.target.value;
        applyIndexLocalAndRefresh(bayiC, refC, valC, false);
        if (indexPersistTimer) {
          clearTimeout(indexPersistTimer);
          indexPersistTimer = null;
        }
        persistIndexToServer(bayiC, refC, valC);
        return;
      }
      if (!state.editing) return;
      flushDomEditsToDraft();
    });
    gridEl.addEventListener('input', function (e) {
      if (!(e.target && e.target.classList && e.target.classList.contains('cell-edit'))) return;
      if (e.target.getAttribute('data-kind') === 'index') {
        var bayiI = e.target.getAttribute('data-bayi');
        var refI = e.target.getAttribute('data-ref');
        var valI = e.target.value;
        // Excel gibi anında sağdaki Forecast hücrelerini güncelle
        applyIndexLocalAndRefresh(bayiI, refI, valI, true);
        scheduleIndexPersist(bayiI, refI, valI);
        return;
      }
      if (state.editing) flushDomEditsToDraft();
    });
    gridEl.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      if (!(e.target && e.target.classList && e.target.classList.contains('cell-edit'))) return;
      if (e.target.getAttribute('data-kind') !== 'index') return;
      e.preventDefault();
      e.target.blur();
    });
  }

  function sheetNeedsLazy(tab) {
    if (!tab || tab === 'ÖZET') return false;
    if (state.loadedSheets[tab] === true) return false;
    if (tab === 'LANSMAN') return state.data.lansman == null;
    if (tab === 'MAĞAZA DAĞITIM') return true; // lansman değişince bayatlar: loadedSheets sıfırlanınca yeniden yüklenir
    if (tab === 'SRP,WHS') return state.data.pricing == null;
    if (tab === 'SİPARİŞ') return state.data.siparis == null;
    if (tab === 'SİP. ÖZET') return state.data.sipOzet == null;
    return !(state.data.bayiForecasts && state.data.bayiForecasts[tab]);
  }

  function applySheetPayload(tab, body) {
    if (!state.data.bayiForecasts) state.data.bayiForecasts = {};
    if (tab === 'LANSMAN' && body.lansman) { state.data.lansman = body.lansman; state.data.lansmanFx = body.lansmanFx; }
    else if (tab === 'MAĞAZA DAĞITIM' && body.magaza) state.data.magaza = body.magaza;
    else if (tab === 'SRP,WHS' && body.pricing) state.data.pricing = body.pricing;
    else if (tab === 'SİPARİŞ' && body.siparis) { state.data.siparis = body.siparis; state.data.siparisMeta = body.siparisMeta || null; }
    else if (tab === 'SİP. ÖZET' && body.sipOzet) { state.data.sipOzet = body.sipOzet; state.data.sipOzetAylik = body.sipOzetAylik; }
    else if (body.rows) state.data.bayiForecasts[tab] = body.rows;
    state.loadedSheets[tab] = true;
  }

  function ensureSheetData(tab) {
    if (!state.jobId || !sheetNeedsLazy(tab)) return Promise.resolve();
    if (state.loadedSheets[tab] === 'loading') return state.loadedSheets['_' + tab] || Promise.resolve();
    state.loadedSheets[tab] = 'loading';
    var p = fetch('/api/jobs/' + encodeURIComponent(state.jobId) + '/sheet/' + encodeURIComponent(tab))
      .then(function (r) { return r.json(); })
      .then(function (body) {
        if (!body.ok) throw new Error(body.error || 'Sheet yüklenemedi');
        applySheetPayload(tab, body);
      })
      .catch(function (err) {
        state.loadedSheets[tab] = false;
        if (gridEl && state.tab === tab) {
          gridEl.innerHTML = '<p class="status">' + esc(err.message || String(err)) + '</p>';
        }
      });
    state.loadedSheets['_' + tab] = p;
    return p;
  }

  function renderTabContent(tab) {
    if (tab === 'ÖZET') renderOzet();
    else if (tab === 'LANSMAN') renderLansman();
    else if (tab === 'MAĞAZA DAĞITIM') renderMagaza();
    else if (tab === 'SRP,WHS') renderPricing();
    else if (tab === 'SİPARİŞ') renderSiparis();
    else if (tab === 'SİP. ÖZET') renderSipOzet();
    else renderBayi(tab);
  }

  // ---- render: ÖZET anında; diğer sheet’ler lazy JSON ----
  function render() {
    if (!gridEl) return;
    var t = state.tab;
    if (!sheetNeedsLazy(t)) {
      renderTabContent(t);
      return;
    }
    gridEl.innerHTML = '<p class="status">Sheet yükleniyor…</p>';
    ensureSheetData(t).then(function () {
      if (state.tab !== t) return;
      if (!sheetNeedsLazy(t)) renderTabContent(t);
    });
  }

  function matchFilter(r) {
    if (!state.filter) return true;
    return (String(r.ref) + ' ' + String(r.urun)).toLocaleLowerCase('tr').indexOf(state.filter) >= 0;
  }

  function monthHead(editableMonths, currentMonth) {
    var fcSet = {};
    (editableMonths || []).forEach(function (m) { fcSet[m] = true; });
    return AYLAR.map(function (a, i) {
      var m = i + 1;
      var cls = 'num';
      var label = a.slice(0, 3);
      if (state.editing && m === currentMonth) {
        cls += ' edit-col';
        label = label + ' · Gerç.';
      } else if (state.editing && fcSet[m]) {
        cls += ' edit-col';
        label = label + ' · Fc';
      }
      return '<th class="' + cls + '">' + label + '</th>';
    }).join('');
  }

  function cellInput(opts) {
    return '<td class="num editable' + (opts.extraClass ? ' ' + opts.extraClass : '') + '">' +
      '<input class="cell-edit" type="number" min="0" step="1"' +
      ' data-kind="' + esc(opts.kind) + '"' +
      ' data-field="' + esc(opts.field) + '"' +
      (opts.bayi ? ' data-bayi="' + esc(opts.bayi) + '"' : '') +
      ' data-ref="' + esc(opts.ref) + '"' +
      (opts.month != null ? ' data-month="' + opts.month + '"' : '') +
      ' value="' + (opts.value != null && opts.value !== '' ? opts.value : '') + '" /></td>';
  }

  // ---- bayi / TOTAL: SO UNIT → SO T/O → SI UNIT → SI T/O (şablon sırası) ----
  // Excel'deki dondurma: tablonun ilk n kolonu yatay kaydırmada sabit kalır.
  // Genişlikler ilk veri satırından ölçülür; grup satırlarında etiket sabitlenir.
  function freezeLeftColumns(table, n, rowSel) {
    if (!table) return;
    var ref = table.querySelector('tbody ' + (rowSel || 'tr.bayi-row'));
    if (!ref || ref.children.length < n) return;
    var lefts = [];
    var x = 0;
    for (var i = 0; i < n; i++) { lefts.push(x); x += ref.children[i].getBoundingClientRect().width; }
    var rows = [table.querySelector('thead tr')].concat([].slice.call(table.querySelectorAll('tbody tr')));
    rows.forEach(function (tr) {
      if (!tr || tr.children.length < n) return;
      for (var c = 0; c < n; c++) {
        var cell = tr.children[c];
        if (cell.colSpan > 1) return;
        cell.classList.add('frz');
        if (c === n - 1) cell.classList.add('frz-last');
        cell.style.left = lefts[c] + 'px';
      }
    });
  }

  function renderBayi(bayi) {
    var rows = (state.data.bayiForecasts[bayi] || []);
    var fy = (state.summary && state.summary.donem)
      ? Number(String(state.summary.donem).split('/')[1])
      : 2027;
    var by = fy - 1;
    var prior = by - 1;
    var asOf = asOfMonth();
    var ytdEnd = Number((state.summary && (state.summary.ytdDataEndMonth || state.summary.ytdEndMonth)) || 12);
    var ytdRange = 'Oca–' + AYLAR[Math.max(0, ytdEnd - 1)].slice(0, 3) + ' ' + by + ' vs ' + prior;
    var shown = 0;
    var body = '';
    var lastLine = null;
    var closed = closedMonth();
    var metaCols = 12;
    var block = 5; // Act26 | Fc27 | Idx | Act27 | Idx
    var sectionCols = 13 * block; // YTD + 12 ay
    var sections = [
      // fAf: YTD'de Actual 2027 ile karşılaştırılan forecast = sadece gerçekleşen ayların toplamı
      { label: 'SELL OUT UNIT', a: 'soA', f: 'soF', af: 'soAf', fAf: 'soFAf', cls: 'bayi-sec-so-unit', cell: '', money: false },
      { label: 'SELL OUT T/O', a: 'soAc', f: 'soFc', af: 'soAfc', fAf: 'soFcAf', cls: 'bayi-sec-so-to', cell: 'bayi-to', money: true },
      { label: 'SELL IN UNIT', a: 'siA', f: 'siF', af: 'siAf', fAf: 'siFAf', cls: 'bayi-sec-si-unit', cell: 'bayi-si', money: false },
      { label: 'SELL IN T/O', a: 'siAc', f: 'siFc', af: 'siAfc', fAf: 'siFcAf', cls: 'bayi-sec-si-to', cell: 'bayi-si-to', money: true }
    ];

    function money(x) {
      var n = Number(x);
      if (!n) return '';
      return n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    function idxFyCell(forecast, actualFy) {
      if (!forecast) return '-';
      return nf(Math.round((Number(actualFy) || 0) / forecast * 100));
    }
    function fiveBlock(vals, cellClass, asMoney) {
      var cls = cellClass ? (' ' + cellClass) : '';
      var fmt = asMoney ? money : nf;
      var a = vals.a || 0;
      var f = vals.f || 0;
      var af = vals.af || 0;
      var fAf = vals.fAf != null ? vals.fAf : f;
      // Excel: blok Index = Forecast/Actual×100 (Forecast Index P sütunu ayrı)
      return '<td class="num bayi-a' + cls + '">' + (a ? fmt(a) : '') + '</td>' +
        '<td class="num bayi-f' + cls + (vals.renk ? sapmaCls(f, af) : '') + '">' + (f ? fmt(f) : (vals.renk && af ? '0' : '')) + '</td>' +
        '<td class="num bayi-i' + cls + '">' + esc(periodIndexTxt(f, a)) + '</td>' +
        '<td class="num bayi-af' + cls + '">' + (af ? fmt(af) : '') + '</td>' +
        '<td class="num bayi-i' + cls + '">' +
          esc(vals.done || af ? idxFyCell(fAf, af) : (f ? '' : '-')) + '</td>';
    }
    // Gerçekleşeni yüklenmiş aylar (SO ve SI ayrı): satışı olmayan ürün de 0 olarak sayılır
    // TOTAL: ay ancak bütün bayilerin satışı yüklendiyse kıyaslanır (yoksa hepsi eksik görünür)
    var done = { so: {}, si: {} };
    ['so', 'si'].forEach(function (k) {
      var la = (state.summary && state.summary.loadedActuals && state.summary.loadedActuals[k]) || {};
      var lists = bayi === 'TOTAL' ? Object.keys(la).map(function (b) { return la[b]; }) : [la[bayi] || []];
      var eksik = false;
      for (var dm = 1; dm <= 12; dm++) {
        var n = lists.filter(function (l) { return l.indexOf(dm) >= 0; }).length;
        if (n && n === lists.length) done[k][dm] = done[k].any = true;
        else if (n) eksik = true;
      }
      if (eksik) done[k].any = false;
    });
    function sectionCells(r, ytd, sec) {
      var kind = sec.af.slice(0, 2); // so | si
      var html = fiveBlock({
        done: done[kind].any,
        a: ytd[sec.a],
        f: ytd[sec.f],
        af: sec.af ? ytd[sec.af] : 0,
        fAf: sec.fAf && ytd[sec.fAf] != null ? ytd[sec.fAf] : null
      }, sec.cell, sec.money);
      for (var mi = 1; mi <= 12; mi++) {
        var mon = r.months[mi] || {};
        html += fiveBlock({
          a: mon[sec.a],
          f: mon[sec.f],
          af: sec.af ? mon[sec.af] : 0,
          done: done[kind][mi],
          renk: done[kind][mi]
        }, sec.cell, sec.money);
      }
      return html;
    }
    function periodHeads(extraClass) {
      var html = '<th class="bayi-mh ' + (extraClass || '') + '" colspan="5">YTD</th>';
      AYLAR.forEach(function (a, i) {
        var locked = i + 1 <= closed;
        html += '<th class="bayi-mh ' + (extraClass || '') + (locked ? ' bayi-mh-locked' : '') + '" colspan="5"' +
          (locked ? ' title="Kapanmış ay: forecast değişmez"' : '') + '>' + esc(a) + (locked ? ' 🔒' : '') + '</th>';
      });
      return html;
    }
    function periodSubs(asMoney) {
      var unit = asMoney ? ' ₺' : '';
      var one =
        '<th class="bayi-sub">Actual' + unit + '<br>' + by + '</th>' +
        '<th class="bayi-sub bayi-sub-fc">Forecast' + unit + '<br>' + fy + '</th>' +
        '<th class="bayi-sub bayi-sub-fc">Index</th>' +
        '<th class="bayi-sub">Actual' + unit + '<br>' + fy + '</th>' +
        '<th class="bayi-sub">Index</th>';
      var html = '';
      for (var i = 0; i < 13; i++) html += one;
      return html;
    }

    // COMM LINE grupları (Excel turuncu satır) + delist + dip toplam: hangi satırlar toplanacak
    bayiTotalGroups = { bayi: bayi, refs: [] };
    var groupRows = [];
    var allRows = [];
    var gLine = null;
    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      allRows.push(r);
      if (r.grey) return;
      var line = String(r.commLine || r.hier || 'DİĞER').trim() || 'DİĞER';
      if (line !== gLine) { gLine = line; groupRows.push([]); }
      groupRows[groupRows.length - 1].push(r);
    });
    function totalRow(cls, label, list) {
      var idx = bayiTotalGroups.refs.push(list.map(function (r) { return r.ref; })) - 1;
      var t = sumBayiRows(list);
      return '<tr class="' + cls + '" data-tot="' + idx + '"><td class="bayi-tot-label" colspan="5">' + esc(label) + '</td>' +
        '<td colspan="' + (metaCols - 5) + '"></td>' +
        sections.map(function (sec) { return sectionCells(t, t.ytd, sec); }).join('') + '<td class="bayi-giren"></td></tr>';
    }
    var groupIdx = 0;

    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      if (r.grey && !state.showGrey) return;
      // Excel birebir: sıfır forecast’li AKTİF/L satırları da listelenir (onlyNonzero uygulanmaz)

      // Excel: DELİST bloğunda turuncu COMM LINE satırı yok — sadece AKTİF/L grupları
      var line = String(r.commLine || r.hier || 'DİĞER').trim() || 'DİĞER';
      if (!r.grey && line !== lastLine) {
        lastLine = line;
        body += totalRow('bayi-group', line, groupRows[groupIdx++]);
      }

      shown++;
      var rowCls = 'bayi-row' + (r.grey ? ' grey-sku' : '') + (r.lansman && !r.grey ? ' bayi-lansman' : '');
      var ytd = r.ytd || {};
      var draftIx = draftValue('index', bayi, r.ref, null, 'index', null);
      // Forecast Index kutusu: sadece manuel giriş (boş gelir; INDEX DATA yazılmaz)
      var fcIdx = draftIx != null && draftIx !== ''
        ? Number(draftIx)
        : (r.indexOverride != null && r.indexOverride !== '' ? Number(r.indexOverride) : null);
      if (fcIdx != null && !Number.isFinite(fcIdx)) fcIdx = null;
      var dataCells = '';
      sections.forEach(function (sec) {
        dataCells += sectionCells(r, ytd, sec);
      });

      // Ürün bu bayide satılmıyorsa index girilmez, forecast 0'dır
      var kapali = bayi !== 'TOTAL' && !r.grey && (r.bayiAcik || []).indexOf(bayi) < 0;
      if (kapali) rowCls += ' bayi-kapali';
      var canEditIndex = !state.readOnly && !r.grey && !kapali;
      var idxDisplay = draftIx != null ? draftIx : (fcIdx != null ? fcIdx : '');
      var idxCell;
      if (canEditIndex) {
        idxCell = cellInput({
          kind: 'index',
          field: 'index',
          bayi: bayi,
          ref: r.ref,
          value: idxDisplay,
          extraClass: 'bayi-idx-fc' + (fcIdx != null ? '' : ' bayi-idx-empty')
        });
      } else {
        idxCell = '<td class="num idx bayi-idx-fc' + (fcIdx != null ? '' : ' bayi-idx-empty') + '">' +
          (fcIdx != null ? nf(fcIdx) : '') +
        '</td>';
      }

      if (r.indexAt) idxCell = idxCell.replace('<td ', '<td title="Giren: ' + esc((r.indexBy || 'İsim yok') + ' · ' + new Date(r.indexAt).toLocaleString('tr-TR')) + '" ');
      body += '<tr class="' + rowCls + '" data-r="' + esc(r.ref) + '">' +
        '<td class="bayi-durum">' + esc(r.rpt ? 'RPT' : r.durum || '') + '</td>' +
        '<td class="bayi-meta">' + esc(r.lansmanTarihi || '') + '</td>' +
        '<td class="bayi-meta">' + esc(r.aks || '') + '</td>' +
        '<td class="bayi-meta bayi-comm" title="' + esc(r.commLine || '') + '">' + esc(r.commLine || '') + '</td>' +
        '<td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        bayilerHucre(r) +
        '<td class="bayi-meta">' + esc(r.cinsiyet || '') + '</td>' +
        '<td class="bayi-meta">' + esc(r.barkod1 || '') + '</td>' +
        '<td class="ref">' + esc(r.ref) + '</td>' +
        '<td class="abc abc-' + esc(r.abc || '-') + '">' + esc(r.abc || '-') + '</td>' +
        '<td class="num idx bayi-idx-ytd" title="' + esc(ytdRange) + '">' + nf(r.indexYtd != null ? r.indexYtd : r.index) + '</td>' +
        idxCell +
        dataCells +
        '<td class="bayi-giren" data-giren="' + esc(r.ref) + '">' + girenTxt(r) + '</td>' +
        '</tr>';
    });

    // Taslaktaki gibi en altta; GRAND TOTAL hep görünür
    var altRows = taslakToplamlar(allRows, markaKodu(rows)).map(function (t) { return totalRow('bayi-tot-' + t.tip, t.ad, t.rows); });

    var secHeads = sections.map(function (sec) {
      return '<th class="bayi-sec ' + sec.cls + '" colspan="' + sectionCols + '">' + esc(sec.label) + '</th>';
    }).join('');
    var monthHeadRow = sections.map(function (sec, i) {
      return periodHeads(i % 2 ? 'bayi-mh-alt' : '');
    }).join('');
    var monthSubRow = sections.map(function (sec) { return periodSubs(!!sec.money); }).join('');

    var header =
      '<div class="bayi-chrome">' +
        '<div class="bayi-chrome-left">' +
          '<div class="bayi-logo">ARCON <span class="bayi-star" aria-hidden="true">★</span></div>' +
          '<div class="bayi-firma">' +
            '<span class="bayi-firma-label">Firma Adı</span>' +
            '<strong>' + esc(bayi) + '</strong>' +
          '</div>' +
        '</div>' +
        '<div class="bayi-chrome-right">' +
          (state.readOnly ? '' : '<button type="button" class="btn bayi-kim" title="Girdiğiniz indexlerin yanında bu isim yazar">Giren: ' + esc(kullaniciAdi() || 'isim yazın') + '</button>') +
          '<div class="bayi-badge">' + esc(ytdRange) + ' Adet</div>' +
          '<div class="bayi-ay">' +
            '<span>Ay Seçimi</span>' +
            '<strong>' + esc(String(asOf)) + '</strong>' +
          '</div>' +
        '</div>' +
      '</div>';

    var table =
      ArconFormul.CUBUK + '<div class="bayi-sheet-wrap">' +
      '<table class="bayi-sheet">' +
      '<thead>' +
      '<tr>' +
        '<th rowspan="3">DURUM</th>' +
        '<th rowspan="3">LANSMAN TARİHİ</th>' +
        '<th rowspan="3">AKS</th>' +
        '<th rowspan="3">COMM LINE</th>' +
        '<th rowspan="3" class="urun">ÜRÜN</th>' +
        '<th rowspan="3" title="Ürünün satıldığı bayiler; değiştirmek için ürünün satırındaki hücreye tıklayın">BAYİ DURUM</th>' +
        '<th rowspan="3">K/E/U</th>' +
        '<th rowspan="3">BARKOD-1</th>' +
        '<th rowspan="3">REFERANS-1</th>' +
        '<th rowspan="3">ABC</th>' +
        '<th rowspan="3" class="bayi-idx-ytd-h">' + esc(ytdRange) + '<br>Adet</th>' +
        '<th rowspan="3" class="bayi-idx-fc-h" title="Excel: ROUND(Actual × Index / 100)">Forecast<br>Index</th>' +
        secHeads +
        '<th rowspan="3" class="bayi-giren">INDEX GİREN</th>' +
      '</tr>' +
      '<tr>' + monthHeadRow + '</tr>' +
      '<tr>' + monthSubRow + '</tr>' +
      '</thead>' +
      '<tbody>' + body + altRows.slice(0, -1).join('') + '</tbody>' +
      '<tfoot>' + altRows[altRows.length - 1] + '</tfoot>' +
      '</table></div>';

    gridEl.innerHTML = header + table;
    var kimBtn = gridEl.querySelector('.bayi-kim');
    if (kimBtn) kimBtn.addEventListener('click', function () { kullaniciSor(null); });
    // DURUM → ÜRÜN sabit (5 kolon), gerisi sağa kayar
    freezeLeftColumns(gridEl.querySelector('table.bayi-sheet'), 5);
    fxBayi(bayi, { by: by, fy: fy, closed: closed, ytdEnd: ytdEnd, asOf: asOf }, sections);
    gridEl.querySelector('table.bayi-sheet').addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('button.bayi-sec-btn');
      if (!btn) return;
      var r = rows.filter(function (x) { return x.ref === btn.getAttribute('data-ref'); })[0];
      if (r) openBayiPop(btn, r);
    });
    if (state._indexFocus && state._indexFocus.bayi === bayi) {
      var focus = state._indexFocus;
      var focusInp = findIndexInput(bayi, focus.ref);
      if (focusInp) {
        focusInp.focus();
        var len = String(focusInp.value || '').length;
        try { focusInp.setSelectionRange(len, len); } catch (_e) { /* ignore */ }
      }
      state._indexFocus = null;
    }
    if (rowCountEl) {
      rowCountEl.textContent = nf(shown) + ' / ' + nf(rows.length) +
        ' ürün · SO UNIT + SO T/O + SI UNIT + SI T/O' +
        (!state.readOnly
          ? (bayi === 'TOTAL'
            ? ' · TOTAL Forecast Index → tüm bayilere uygulanır'
            : ' · Formül: Forecast = ROUND(Actual × Index / 100) — örn. 15×220/100 = 33')
          : '');
    }
  }

  // ---- Formül çubuğu: seçilen hücrenin hesabı (metinler public/formul.js) ----
  var fxSec = null;    // açık tablonun seçimi
  var fxDetay = {};    // ref → sunucudan gelen hesap bilgileri
  /** Ürünün fiyat / bayi / stok ayrıntısı; gelince çubuk yeniden yazılır */
  function fxGetir(ref) {
    var kayit = fxDetay[ref];
    if (kayit) return kayit.veri;
    kayit = fxDetay[ref] = { veri: null };
    var depo = fxDetay;
    fetch('/api/jobs/' + encodeURIComponent(state.jobId) + '/formul?ref=' + encodeURIComponent(ref))
      .then(function (r) { return r.json(); })
      .then(function (b) {
        if (!b.ok) throw new Error(b.error);
        if (depo !== fxDetay || fxDetay[ref] !== kayit) return;
        kayit.veri = b.formul;
        if (fxSec) fxSec.yenile();
      })
      .catch(function () { if (fxDetay[ref] === kayit) delete fxDetay[ref]; });
    return null;
  }
  /** Değer değişti: ayrıntı yeniden istenir, çubuk güncellenir */
  function fxYenile(ref) {
    if (ref != null) delete fxDetay[ref];
    if (fxSec) fxSec.yenile();
  }
  function fxBasla(sel, opts) {
    fxDetay = {};
    opts.wrap = gridEl.querySelector(sel);
    opts.bar = gridEl.querySelector('.fx-bar');
    fxSec = ArconFormul.secim(opts);
  }
  function fxBaslik(tr) {
    var u = tr.querySelector('td.urun, td.sp-urun, .bayi-tot-label, .sp-group-name, th:nth-child(4)');
    return u ? u.textContent.trim() : '';
  }
  function fxBayi(bayi, ctx, sections) {
    var META = ['Durum', 'Lansman Tarihi', 'AKS', 'Comm Line', 'Ürün', 'Bayi Durum', 'K/E/U', 'Barkod-1', 'Referans-1', 'ABC'];
    fxBasla('.bayi-sheet-wrap', {
      satirlar: 'tbody tr, tfoot tr',
      sabitSon: 'thead tr:first-child th:nth-child(5)',
      urun: fxBaslik,
      ac: function (td) { var i = td.querySelector('input, button'); if (i) { i.focus(); if (i.select) i.select(); } return !!i; },
      anlat: function (td, tr, c) {
        var ref = tr.getAttribute('data-r');
        var row = ref ? findBayiRowLocal(bayi, ref) : null;
        var o = { row: row, bayi: bayi, ctx: ctx };
        if (!row) {
          var refs = (bayiTotalGroups.refs[Number(tr.getAttribute('data-tot'))] || []);
          o.list = (state.data.bayiForecasts[bayi] || []).filter(function (r) { return refs.indexOf(r.ref) >= 0; });
        }
        if (c < 12) {
          if (!row) return {};
          if (c < 10) return ArconFormul.bilgi(META[c], c === 9 ? (row.abc || '-') + ' sınıfı: ürünün satış cirosundaki payına göre (Pareto)' : '');
          o.kol = c === 11 ? 'idx' : 'ytd';
          if (c === 10) o.d = fxGetir(ref);
          return ArconFormul.bayiMeta(o);
        }
        var i = c - 12;
        var sec = sections[Math.floor(i / 65)];
        if (!sec) return ArconFormul.bilgi('Index Giren', '');
        o.alan = sec.af.slice(0, 2);
        o.para = sec.money;
        o.p = Math.floor((i % 65) / 5);
        o.pos = i % 5;
        o.bos = !td.textContent.trim();
        if (row) o.d = fxGetir(ref);
        return ArconFormul.bayiHucre(o);
      }
    });
  }
  function fxSiparis(KEYS, OZET, META, sabit) {
    fxBasla('.sp-wrap', {
      satirlar: 'tr.sp-tot-row, tbody tr',
      sabitSon: 'thead tr:first-child th.sp-stk-last',
      urun: fxBaslik,
      ac: function (td) { if (!td.classList.contains('sp-edit')) return false; openSpEdit(td); return true; },
      anlat: function (td, tr, c) {
        var ref = tr.getAttribute('data-r');
        var rows = state.data.siparis || [];
        var o = { meta: state.data.siparisMeta || {} };
        if (ref) o.row = rows.filter(function (r) { return r.ref === ref; })[0];
        else {
          var g = spCtx.tots[Number(tr.getAttribute('data-sptot'))];
          o.list = rows.filter(function (r) { return g && g.refs[r.ref]; });
        }
        var i = c - sabit - META.length;
        if (i < 0) {
          if (!o.row) return {};
          var ad = c < sabit ? ['Durum', 'Lansman Tarihi', 'AKS', 'Ürün', 'K/E/U', 'Barkod-1', 'Referans-1'][c] : META[c - sabit].replace('<br>', ' ');
          return ArconFormul.bilgi(ad, ad === 'EXWORK' ? 'Birim fiyat (€): YD dosyasındaki, yoksa ürün listesindeki fiyat'
            : ad === 'A,B,C (SO)' ? (o.row.abc || '-') + ' sınıfı: ürünün satış cirosundaki payına göre (Pareto)' : '');
        }
        if (i < 12 * KEYS.length) { o.m = Math.floor(i / KEYS.length) + 1; o.k = KEYS[i % KEYS.length].k; }
        else { o.m = 0; o.k = OZET[i - 12 * KEYS.length].k; }
        if (o.row) o.d = fxGetir(ref);
        return ArconFormul.siparisHucre(o);
      }
    });
  }

  // ---- SRP,WHS (Excel şablon görünümü) ----
  function renderPricing() {
    var rows = state.data.pricing || [];
    var fy = (state.summary && state.summary.donem)
      ? Number(String(state.summary.donem).split('/')[1])
      : 2027;
    var yy = String(fy).slice(-2);
    var SRP_AY = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
    var zam1 = Number((rows[0] && rows[0].zam1Month) || (state.summary && state.summary.zam1Month) || 2);
    var zam2 = Number((rows[0] && rows[0].zam2Month) || (state.summary && state.summary.zam2Month) || 7);
    var zam1Factor = Number((rows[0] && rows[0].zam1Factor) || (state.summary && state.summary.zam1Factor) || 1.03);
    var zam2Factor = Number((rows[0] && rows[0].zam2Factor) || (state.summary && state.summary.zam2Factor) || 1.03);
    var shown = 0;
    var body = '';
    var lastLine = null;
    var metaCols = 8;
    var priceCols = 1 + 12 + 1 + 12; // PSF2026+12 | WHS2026+12
    var totalCols = metaCols + priceCols;

    function money(x) {
      var n = Number(x);
      if (!n) return '';
      return n.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    }
    function monthCls(m) {
      return (m === zam1 || m === zam2) ? ' srp-zam' : '';
    }
    function zamFactorLabel(factor) {
      var f = Number(factor);
      if (!Number.isFinite(f) || f <= 0) return '';
      var pct = Math.round((f - 1) * 1000) / 10;
      var pctTxt = (pct % 1 === 0 ? String(pct) : String(pct).replace('.', ','));
      return '%' + pctTxt;
    }
    function monthHeadLabel(a, m) {
      var label = a + '-' + yy;
      if (m === zam1) {
        return label + '<br><span class="srp-zam-rate">' + esc(zamFactorLabel(zam1Factor)) + '</span>';
      }
      if (m === zam2) {
        return label + '<br><span class="srp-zam-rate">' + esc(zamFactorLabel(zam2Factor)) + '</span>';
      }
      return label;
    }

    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      if (r.grey && !state.showGrey) return;
      // Excel: DELİST bloğunda turuncu COMM LINE satırı yok
      var line = String(r.commLine || 'DİĞER').trim() || 'DİĞER';
      if (!r.grey && line !== lastLine) {
        lastLine = line;
        body += '<tr class="srp-group"><td colspan="' + totalCols + '">' + esc(line) + '</td></tr>';
      }
      shown++;
      var isLansman = !!(r.lansman || String(r.durum || '').trim().toLocaleUpperCase('tr-TR') === 'L');
      var rowCls = 'srp-row' + (r.grey ? ' grey-sku' : '') + (isLansman && !r.grey ? ' srp-lansman' : '');
      var psfCells = '';
      var whsCells = '';
      // Lansman: fiyat belli değil → lansman ayına ilk fiyat manuel girilir,
      // sonraki aylar aynı fiyat (zam ayında zam oranıyla çarpılır).
      var lStart = (!r.grey && r.lansmanStart) ? Number(r.lansmanStart) : 0;
      for (var m = 1; m <= 12; m++) {
        var pv = (r.psf && r.psf[m]) || 0;
        var wv = (r.whs && r.whs[m]) || 0;
        if (m === lStart) {
          psfCells += '<td class="num srp-psf srp-lp-cell' + monthCls(m) + '">' +
            '<input class="srp-lp" data-lp="psf" data-ref="' + esc(r.ref) + '" data-start="' + lStart + '" data-base="' + (r.psf2026 || 0) + '" type="number" min="0" step="0.01"' +
            ' value="' + (r.lansmanPsf || '') + '" placeholder="' + (pv ? money(pv) : 'PSF') + '" title="Lansman ilk PSF (manuel)"></td>';
          whsCells += '<td class="num srp-whs srp-lp-cell' + monthCls(m) + '">' +
            '<input class="srp-lp" data-lp="whs" data-ref="' + esc(r.ref) + '" data-start="' + lStart + '" data-base="' + (r.whs2026 || 0) + '" type="number" min="0" step="0.01"' +
            ' value="' + (r.lansmanWhs || '') + '" placeholder="' + (wv ? money(wv) : 'WHS') + '" title="Lansman ilk WHS (manuel)"></td>';
          continue;
        }
        psfCells += '<td class="num srp-psf' + monthCls(m) + '" data-psf-m="' + m + '">' + (pv ? money(pv) : '') + '</td>';
        whsCells += '<td class="num srp-whs' + monthCls(m) + '" data-whs-m="' + m + '">' + (wv ? money(wv) : '') + '</td>';
      }
      body += '<tr class="' + rowCls + '" data-srp-ref="' + esc(r.ref) + '">' +
        '<td class="srp-durum">' + esc(r.durum || (r.grey ? 'DELİST' : 'AKTİF')) + '</td>' +
        '<td class="srp-meta">' + esc(r.lansmanTarihi || '') + '</td>' +
        '<td class="srp-meta">' + esc(r.aks || '') + '</td>' +
        '<td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        '<td class="srp-meta">' + esc(r.cinsiyet || '') + '</td>' +
        '<td class="srp-meta">' + esc(r.barkod1 || '') + '</td>' +
        '<td class="ref">' + esc(r.ref) + '</td>' +
        '<td class="abc abc-' + esc(r.abc || '-') + '">' + esc(r.abc || '-') + '</td>' +
        '<td class="num srp-base" data-psf-base="' + (r.psf2026 || 0) + '">' + money(r.psf2026) + '</td>' +
        psfCells +
        '<td class="num srp-base srp-whs" data-whs-base="' + (r.whs2026 || 0) + '">' + money(r.whs2026) + '</td>' +
        whsCells +
        '</tr>';
    });

    var psfMonthTh = SRP_AY.map(function (a, i) {
      return '<th class="srp-m' + monthCls(i + 1) + '" data-zam-th="' + (i + 1) + '">' + monthHeadLabel(a, i + 1) + '</th>';
    }).join('');
    var whsMonthTh = SRP_AY.map(function (a, i) {
      return '<th class="srp-m srp-whs-h' + monthCls(i + 1) + '" data-zam-th="' + (i + 1) + '">' + monthHeadLabel(a, i + 1) + '</th>';
    }).join('');

    function pctOf(factor) {
      var f = Number(factor);
      if (!Number.isFinite(f) || f <= 0) return 0;
      return Math.round((f - 1) * 1000) / 10;
    }
    function monthOpts(sel) {
      return SRP_AY.map(function (a, i) {
        return '<option value="' + (i + 1) + '"' + ((i + 1) === sel ? ' selected' : '') + '>' + a + '</option>';
      }).join('');
    }
    var zamEditor =
      '<div class="srp-zam-editor" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
        '<span style="font-weight:600">Zam (tahmini):</span>' +
        '<label>1. zam <select data-zam="m1">' + monthOpts(zam1) + '</select> ' +
          '<input data-zam="p1" type="number" step="0.1" value="' + pctOf(zam1Factor) + '" style="width:58px">%</label>' +
        '<label>2. zam <select data-zam="m2">' + monthOpts(zam2) + '</select> ' +
          '<input data-zam="p2" type="number" step="0.1" value="' + pctOf(zam2Factor) + '" style="width:58px">%</label>' +
        '<button type="button" data-zam-apply class="btn">Uygula</button>' +
        '<button type="button" data-lp-apply class="btn" title="Lansman ürünlerinde lansman ayına girilen ilk PSF/WHS">Lansman fiyatlarını kaydet</button>' +
      '</div>';

    var chrome =
      '<div class="srp-chrome">' +
        '<div class="srp-chrome-left">' +
          '<div class="bayi-logo">ARCON <span class="bayi-star" aria-hidden="true">★</span></div>' +
        '</div>' +
        zamEditor +
      '</div>';

    var table =
      ArconFormul.CUBUK + '<div class="srp-sheet-wrap">' +
      '<table class="srp-sheet">' +
      '<thead>' +
      '<tr>' +
        '<th rowspan="2">DURUM</th>' +
        '<th rowspan="2">LANSMAN TARİHİ</th>' +
        '<th rowspan="2">AKS</th>' +
        '<th rowspan="2" class="urun">ÜRÜN</th>' +
        '<th rowspan="2">K/E/U</th>' +
        '<th rowspan="2">BARKOD-1</th>' +
        '<th rowspan="2">REFERANS-1</th>' +
        '<th rowspan="2">ABC</th>' +
        '<th class="srp-sec srp-sec-psf" colspan="13">PSF</th>' +
        '<th class="srp-sec srp-sec-whs" colspan="13">WHS</th>' +
      '</tr>' +
      '<tr>' +
        '<th class="srp-base-h">2026 PSF</th>' + psfMonthTh +
        '<th class="srp-base-h srp-whs-h">2026 WHS</th>' + whsMonthTh +
      '</tr>' +
      '</thead>' +
      '<tbody>' + body + '</tbody>' +
      '</table></div>';

    gridEl.innerHTML = chrome + table;
    // Ortak (değişebilir) zam: zam ayı/oranı değişince lansman satırları da aynı nesneyi kullanır
    var liveZam = { m1: zam1, f1: zam1Factor, m2: zam2, f2: zam2Factor, money: money, yy: yy, ay: SRP_AY, label: zamFactorLabel };
    wireSrpZamEditor(liveZam);
    wireSrpLansmanPrices(liveZam);
    fxSrp(liveZam);
    if (rowCountEl) {
      rowCountEl.textContent = nf(shown) + ' / ' + nf(rows.length) +
        ' ürün · SRP,WHS · zam: ' + SRP_AY[zam1 - 1] + ' ' + zamFactorLabel(zam1Factor) +
        ', ' + SRP_AY[zam2 - 1] + ' ' + zamFactorLabel(zam2Factor);
    }
  }

  // Lansman ilk fiyatı (manuel): Excel gibi yazarken sonraki aylar anında hesaplanır
  // (önceki ay × zam, sadece zam aylarında), kayıt arka planda yapılır.
  var srpLpQueue = {};
  var srpLpSaving = false;
  var srpLpTimer = null;

  function srpChain(start, base, zam) {
    var out = {};
    for (var m = 1; m <= 12; m++) {
      if (!start || m < start || !base) { out[m] = 0; continue; }
      if (m === start) { out[m] = base; continue; }
      var v = out[m - 1];
      if (m === Number(zam.m1)) v = Math.round(v * Number(zam.f1 || 1));
      else if (m === Number(zam.m2)) v = Math.round(v * Number(zam.f2 || 1));
      out[m] = v;
    }
    return out;
  }

  function srpLpFlush() {
    if (srpLpSaving) return;
    var list = Object.keys(srpLpQueue).map(function (k) { return srpLpQueue[k]; });
    if (!list.length) return;
    srpLpQueue = {};
    srpLpSaving = true;
    var jobId = state.jobId;
    list.forEach(function (x) {
      var tr = gridEl && gridEl.querySelector('tr[data-srp-ref="' + CSS.escape(x.ref) + '"]');
      if (tr) tr.classList.add('srp-row-saving');
    });
    fetch('/api/jobs/' + encodeURIComponent(jobId) + '/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lansmanPrices: list })
    })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
      .then(function (res) {
        if (!res.ok || !res.body.ok) throw new Error((res.body && res.body.error) || 'Lansman fiyatı kaydedilemedi');
        if (state.jobId !== jobId) return;
        if (res.body.summary) state.summary = res.body.summary;
        if (res.body.downloadUrl && downloadEl) downloadEl.href = res.body.downloadUrl;
        // Diğer sayfalar (bayi, LANSMAN, ÖZET) yeni fiyatla tekrar yüklensin
        state.data.lansman = null;
        state.loadedSheets = {};
        if (state.data && state.data.bayiForecasts) state.data.bayiForecasts = {};
        if (res.body.data && res.body.data.ozet) state.data.ozet = res.body.data.ozet;
        // Ekrandaki SRP verisini sessizce güncelle (yeniden çizmeden; odak kaybolmasın)
        return fetch('/api/jobs/' + encodeURIComponent(jobId) + '/sheet/' + encodeURIComponent('SRP,WHS'))
          .then(function (r) { return r.json(); })
          .then(function (b) {
            if (b && b.pricing) {
              state.data.pricing = b.pricing;
              state.loadedSheets['SRP,WHS'] = true;
            }
          });
      })
      .catch(function (e) {
        if (statusEl) { statusEl.classList.remove('hidden'); statusEl.textContent = e.message; }
      })
      .then(function () {
        srpLpSaving = false;
        list.forEach(function (x) {
          var tr = gridEl && gridEl.querySelector('tr[data-srp-ref="' + CSS.escape(x.ref) + '"]');
          if (tr) tr.classList.remove('srp-row-saving');
        });
        if (Object.keys(srpLpQueue).length) srpLpFlush();
      });
  }

  function wireSrpLansmanPrices(zam) {
    if (!gridEl) return;
    var btn = gridEl.querySelector('[data-lp-apply]');

    function rowValues(tr, ref) {
      var e = { ref: ref, psf: '', whs: '' };
      tr.querySelectorAll('input.srp-lp').forEach(function (i) {
        e[i.getAttribute('data-lp')] = String(i.value || '').replace(',', '.');
      });
      return e;
    }

    function recalcRow(tr) {
      ['psf', 'whs'].forEach(function (kind) {
        var inp = tr.querySelector('input.srp-lp[data-lp="' + kind + '"]');
        if (!inp) return;
        var start = Number(inp.getAttribute('data-start')) || 0;
        var typed = Number(String(inp.value || '').replace(',', '.'));
        var base = (Number.isFinite(typed) && typed > 0) ? typed : (Number(inp.getAttribute('data-base')) || 0);
        var chain = srpChain(start, base, zam);
        for (var m = 1; m <= 12; m++) {
          var td = tr.querySelector('td[data-' + kind + '-m="' + m + '"]');
          if (td) td.textContent = chain[m] ? zam.money(chain[m]) : '';
        }
      });
      fxYenile();
    }

    gridEl.querySelectorAll('input.srp-lp').forEach(function (inp) {
      var tr = inp.closest('tr');
      var ref = inp.getAttribute('data-ref');
      // Zam ayı/oranı değişince (wireSrpZamEditor) lansman zinciri de yeniden hesaplanır
      inp.addEventListener('srp-recalc', function () { recalcRow(tr); });
      inp.addEventListener('input', function () {
        recalcRow(tr);
        srpLpQueue[ref] = rowValues(tr, ref);
        clearTimeout(srpLpTimer);
        srpLpTimer = setTimeout(srpLpFlush, 700);
      });
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          clearTimeout(srpLpTimer);
          srpLpFlush();
          // Excel gibi: Enter → alttaki lansman giriş kutusuna geç
          var all = [].slice.call(gridEl.querySelectorAll('input.srp-lp[data-lp="' + inp.getAttribute('data-lp') + '"]'));
          var next = all[all.indexOf(inp) + 1];
          if (next) { next.focus(); next.select(); } else inp.blur();
        }
      });
    });
    if (btn) {
      btn.addEventListener('click', function () {
        gridEl.querySelectorAll('tr[data-srp-ref]').forEach(function (tr) {
          if (!tr.querySelector('input.srp-lp')) return;
          var ref = tr.getAttribute('data-srp-ref');
          srpLpQueue[ref] = rowValues(tr, ref);
        });
        clearTimeout(srpLpTimer);
        srpLpFlush();
      });
    }
  }

  // Üretim sonrası zam revizesi (marka bazında ay/oran değişebilir — tahmin).
  // Zam ayı veya oranı değişince tablo ANINDA yeniden hesaplanır (Excel gibi),
  // kayıt arka planda yapılır; "Uygula" kaydı hemen yapar ve sayfayı yeniler.
  var srpZamTimer = null;
  var srpZamSeq = 0;
  var srpZamSaving = false;   // aynı anda tek kayıt
  var srpZamPending = null;   // kayıt sürerken gelen son değişiklik (rerender bayrağı)

  function wireSrpZamEditor(zam) {
    var box = gridEl && gridEl.querySelector('.srp-zam-editor');
    if (!box) return;
    var btn = box.querySelector('[data-zam-apply]');

    function readInputs() {
      var m1 = Number(box.querySelector('[data-zam="m1"]').value) || 2;
      var m2 = Number(box.querySelector('[data-zam="m2"]').value) || 7;
      var p1 = Number(String(box.querySelector('[data-zam="p1"]').value).replace(',', '.'));
      var p2 = Number(String(box.querySelector('[data-zam="p2"]').value).replace(',', '.'));
      return {
        m1: m1,
        m2: m2,
        f1: 1 + (Number.isFinite(p1) ? p1 : 0) / 100,
        f2: 1 + (Number.isFinite(p2) ? p2 : 0) / 100
      };
    }

    function recalcAll() {
      var z = readInputs();
      zam.m1 = z.m1; zam.m2 = z.m2; zam.f1 = z.f1; zam.f2 = z.f2;
      // Başlıklar: zam ayı vurgusu + oran etiketi
      gridEl.querySelectorAll('th[data-zam-th]').forEach(function (th) {
        var m = Number(th.getAttribute('data-zam-th'));
        var isZam = m === z.m1 || m === z.m2;
        th.classList.toggle('srp-zam', isZam);
        var lbl = zam.ay[m - 1] + '-' + zam.yy;
        if (m === z.m1) lbl += '<br><span class="srp-zam-rate">' + esc(zam.label(z.f1)) + '</span>';
        else if (m === z.m2) lbl += '<br><span class="srp-zam-rate">' + esc(zam.label(z.f2)) + '</span>';
        th.innerHTML = lbl;
      });
      gridEl.querySelectorAll('tr[data-srp-ref]').forEach(function (tr) {
        for (var m = 1; m <= 12; m++) {
          var isZam = m === z.m1 || m === z.m2;
          tr.querySelectorAll('td[data-psf-m="' + m + '"], td[data-whs-m="' + m + '"]').forEach(function (td) {
            td.classList.toggle('srp-zam', isZam);
          });
        }
        var lpInp = tr.querySelector('input.srp-lp');
        if (lpInp) {
          // Lansman satırı: kendi giriş kutusu üzerinden (lansman ayından başlayan zincir)
          lpInp.dispatchEvent(new CustomEvent('srp-recalc'));
          return;
        }
        ['psf', 'whs'].forEach(function (kind) {
          var baseTd = tr.querySelector('td[data-' + kind + '-base]');
          var base = baseTd ? Number(baseTd.getAttribute('data-' + kind + '-base')) || 0 : 0;
          var chain = srpChain(1, base, zam);
          for (var m = 1; m <= 12; m++) {
            var td = tr.querySelector('td[data-' + kind + '-m="' + m + '"]');
            if (td) td.textContent = chain[m] ? zam.money(chain[m]) : '';
          }
        });
      });
      if (rowCountEl) {
        rowCountEl.textContent = rowCountEl.textContent.replace(/zam:.*$/,
          'zam: ' + zam.ay[z.m1 - 1] + ' ' + zam.label(z.f1) + ', ' + zam.ay[z.m2 - 1] + ' ' + zam.label(z.f2));
      }
      fxYenile();
    }

    function save(rerender) {
      clearTimeout(srpZamTimer);
      if (srpZamSaving) {
        // Önceki kayıt bitince sadece en son değer gönderilir
        srpZamPending = { rerender: !!rerender || !!(srpZamPending && srpZamPending.rerender) };
        return Promise.resolve();
      }
      srpZamSaving = true;
      var z = readInputs();
      var jobId = state.jobId;
      var seq = ++srpZamSeq;
      if (statusEl) { statusEl.classList.remove('hidden'); statusEl.textContent = 'Zam kaydediliyor…'; }
      if (btn && rerender) { btn.disabled = true; btn.textContent = 'Uygulanıyor…'; }
      return fetch('/api/jobs/' + encodeURIComponent(jobId) + '/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zam: { zam1: { month: z.m1, factor: z.f1 }, zam2: { month: z.m2, factor: z.f2 } } })
      })
        .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
        .then(function (res) {
          if (!res.ok || !res.body.ok) throw new Error((res.body && res.body.error) || 'Zam uygulanamadı');
          if (state.jobId !== jobId || seq !== srpZamSeq) return; // daha yeni bir değişiklik var
          if (res.body.summary) state.summary = res.body.summary;
          if (res.body.downloadUrl && downloadEl) downloadEl.href = res.body.downloadUrl;
          // Fiyat + ciro değişti → diğer sheet cache’lerini düş
          state.loadedSheets = {};
          state.data.lansman = null;
          if (state.data && state.data.bayiForecasts) state.data.bayiForecasts = {};
          if (res.body.data && res.body.data.ozet) state.data.ozet = res.body.data.ozet;
          if (statusEl) statusEl.textContent = 'Zam kaydedildi — tüm sayfalar güncellendi';
          if (rerender) {
            state.data.pricing = null;
            render();
            return;
          }
          // Ekrandaki SRP verisini sessizce güncelle (odak kaybolmasın)
          return fetch('/api/jobs/' + encodeURIComponent(jobId) + '/sheet/' + encodeURIComponent('SRP,WHS'))
            .then(function (r) { return r.json(); })
            .then(function (b) {
              if (b && b.pricing && seq === srpZamSeq) {
                state.data.pricing = b.pricing;
                state.loadedSheets['SRP,WHS'] = true;
              }
            });
        })
        .catch(function (e) {
          if (statusEl) { statusEl.classList.remove('hidden'); statusEl.textContent = e.message; }
        })
        .then(function () {
          srpZamSaving = false;
          if (btn && rerender) { btn.disabled = false; btn.textContent = 'Uygula'; }
          if (srpZamPending) {
            var next = srpZamPending;
            srpZamPending = null;
            save(next.rerender);
          }
        });
    }

    box.querySelectorAll('[data-zam]').forEach(function (el) {
      var onChange = function () {
        recalcAll();
        clearTimeout(srpZamTimer);
        srpZamTimer = setTimeout(function () { save(false); }, 800);
      };
      el.addEventListener('input', onChange);
      el.addEventListener('change', onChange);
      if (el.tagName === 'INPUT') {
        el.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); recalcAll(); save(false); }
        });
      }
    });
    if (btn) {
      btn.addEventListener('click', function () { recalcAll(); save(true); });
    }
  }

  // ---- ÖZET (şablon birebir: T/O + UNIT) ----
  var ozetView = 'ozet'; // 'ozet' | 'hedef'
  var ozetAksOpen = {}; // AKS → bayi kırılımı açık mı
  function ozetBayiler() {
    var preferred = ['BEYMEN', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER', 'BOYNER'];
    var selected = state.data.bayiler || [];
    return preferred.filter(function (b) { return selected.indexOf(b) >= 0; })
      .concat(selected.filter(function (b) { return preferred.indexOf(b) < 0; }));
  }
  function ozetMonthTh() {
    return AYLAR.map(function (a) { return '<th class="ozet-m">' + esc(a) + '</th>'; }).join('') + '<th class="ozet-m">TOPLAM</th>';
  }
  function ozetNum(v, asMoney) {
    if (asMoney) return v ? v.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : '–';
    return Math.round(v) ? nf(Math.round(v)) : '–';
  }
  function renderOzet() {
    var tabs = '<div class="ozet-views">' +
      [['ozet', 'Özet'], ['hedef', 'Yıllık hedef kıyası']].map(function (v) {
        return '<button type="button" class="ozet-view' + (ozetView === v[0] ? ' is-on' : '') + '" data-ozet-view="' + v[0] + '">' + v[1] + '</button>';
      }).join('') + '</div>';
    gridEl.innerHTML = tabs + (ozetView === 'hedef' ? '' : ArconFormul.CUBUK) + '<div class="ozet-wrap"></div>';
    gridEl.querySelectorAll('button.ozet-view').forEach(function (b) {
      b.addEventListener('click', function () {
        ozetView = b.getAttribute('data-ozet-view');
        renderOzet();
      });
    });
    var box = gridEl.querySelector('.ozet-wrap');
    if (ozetView === 'hedef') renderHedef(box);
    else renderOzetTables(box);
  }

  // AKS grupları üstte (cilt, makyaj, parfüm …; tıklayınca bayiler açılır), altta bayiler, en altta dip toplam
  function renderOzetTables(box) {
    var oz = state.data.ozet || {};
    var labels = [['sellIn', 'SELL-IN'], ['lansman', 'LANSMAN'], ['sellOut', 'SELL-OUT']];
    // yer: { a: AKS, b: bayi } — formül çubuğu satırı bundan tanır
    function trio(name, b, cls, asMoney, aks, yer) {
      return labels.map(function (lp, i) {
        var series = (b && b[lp[0]]) || {};
        var sum = 0;
        var cells = '';
        for (var m = 1; m <= 12; m++) {
          var v = Number(series[m]) || 0;
          sum += v;
          cells += '<td class="ozet-num">' + ozetNum(v, asMoney) + '</td>';
        }
        return '<tr class="' + cls + (i === 0 ? ' ozet-grp' : '') + '" data-k="' + (asMoney ? 'to' : 'unit') + '" data-l="' + lp[0] +
          '" data-a="' + esc((yer && yer.a) || '') + '" data-b="' + esc((yer && yer.b) || '') + '">' +
          (i === 0 ? '<td class="ozet-bayi" rowspan="3">' + (aks
            ? '<button type="button" class="ozet-aks-btn" data-aks="' + esc(aks) + '" aria-expanded="' + !!ozetAksOpen[aks] + '" title="Bayi kırılımını aç / kapat">' +
              (ozetAksOpen[aks] ? '▾ ' : '▸ ') + esc(name) + '</button>'
            : esc(name)) + '</td>' : '') +
          '<td class="ozet-tur">' + lp[1] + '</td>' + cells +
          '<td class="ozet-num ozet-tot">' + ozetNum(sum, asMoney) + '</td></tr>';
      }).join('');
    }
    function band(text) { return '<tr class="ozet-band-h"><td colspan="15">' + text + '</td></tr>'; }
    function bayiRows(src, asMoney, aks) {
      return ozetBayiler().map(function (b, i) {
        return trio(b, src && src[b], i % 2 ? 'ozet-band-b' : 'ozet-band-a', asMoney, '', { a: aks, b: b });
      }).join('');
    }
    function block(kind, label, asMoney) {
      var body = band('AKS bazında') + (oz.aks || []).map(function (a) {
        return trio(a.aks, a[kind].TOTAL, 'ozet-aks', asMoney, a.aks, { a: a.aks }) + (ozetAksOpen[a.aks] ? bayiRows(a[kind], asMoney, a.aks) : '');
      }).join('') + band('Bayi bazında') + bayiRows(oz[kind], asMoney) +
        trio('GENEL TOPLAM', (oz[kind] || {}).TOTAL, 'ozet-total', asMoney);
      return '<table class="ozet-sheet"><thead><tr><th class="ozet-kind">' + label + '</th><th class="ozet-tur-h"></th>' +
        ozetMonthTh() + '</tr></thead><tbody>' + body + '</tbody></table>';
    }
    box.innerHTML = block('to', 'T/O ₺', true) + block('unit', 'UNIT (adet)', false);
    fxOzet(oz, box);
    box.querySelectorAll('button.ozet-aks-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-aks');
        ozetAksOpen[k] = !ozetAksOpen[k];
        var y = window.scrollY;
        renderOzet();
        window.scrollTo(0, y);
      });
    });
  }

  // Yıllık hedef (saklanan bütçe) ↔ güncel forecast ↔ gerçekleşen
  function renderHedef(box) {
    var jobId = state.jobId;
    box.innerHTML = '<p class="status">Hedef yükleniyor…</p>';
    fetch('/api/jobs/' + encodeURIComponent(jobId) + '/target')
      .then(function (r) { return r.json(); })
      .then(function (b) {
        if (!b.ok) throw new Error(b.error || 'Hedef yüklenemedi');
        if (state.jobId !== jobId || state.tab !== 'ÖZET' || !box.isConnected) return;
        var t = b.target;
        if (!t) {
          box.innerHTML = '<p class="status">Yıllık forecast henüz saklanmadı. Üstteki “Yıllık forecasti gör” düğmesine basınca saklanır ve kıyas burada görünür.</p>';
          return;
        }
        drawHedef(box, t);
      })
      .catch(function (e) { if (box.isConnected) box.innerHTML = '<p class="status">' + esc(e.message || String(e)) + '</p>'; });
  }

  // AKS'ler üstte (tıklayınca bayiler açılır), altta bayiler, en altta genel toplam — Özet ile aynı düzen
  function drawHedef(box, t) {
    var bayiler = ozetBayiler();
    var aksOf = function (src, aks) { return (src.aks || []).filter(function (a) { return a.aks === aks; })[0] || {}; };
    var aksList = (t.current.aks || []).concat(t.budget.aks || []).map(function (a) { return a.aks; })
      .filter(function (a, i, l) { return l.indexOf(a) === i; });
    // SELL-IN: lansman dahil
    var series = function (src, kind, bayi, tur, m) {
      var x = src[kind] && src[kind][bayi];
      if (!x) return 0;
      return (Number(x[tur] && x[tur][m]) || 0) + (tur === 'sellIn' && x.lansman ? Number(x.lansman[m]) || 0 : 0);
    };
    var sum = function (a) { return a.reduce(function (x, y) { return x + y; }, 0); };
    var pct = function (v, h) {
      if (!h) return '<td class="ozet-num">–</td>';
      var p = Math.round(v / h * 100);
      return '<td class="ozet-num' + (p < 80 ? ' hedef-alt' : p > 120 ? ' hedef-ust' : '') + '">%' + nf(p) + '</td>';
    };
    var table = function (kind, asMoney, tur, label) {
      // Satışı yüklenmiş bayi-ay: yalnız bunların hedefi gerçekleşenle kıyaslanır
      var yuklu = function (b, m) { return series(t.actual, kind, b, tur, m) !== 0; };
      // src: { budget, current, actual } — genel tablo ya da tek AKS
      var grup = function (src, bayi, ad, cls, aks) {
        var parca = bayi === 'TOTAL' ? bayiler : [bayi];
        var hasActual = false;
        var H = [], G = [], A = [], HA = [], Y = [];
        for (var m = 1; m <= 12; m++) {
          H.push(series(src.budget, kind, bayi, tur, m));
          G.push(series(src.current, kind, bayi, tur, m));
          A.push(series(src.actual, kind, bayi, tur, m));
          var y = parca.filter(function (b) { return yuklu(b, m); });
          Y.push(y.length > 0);
          if (y.length) hasActual = true;
          HA.push(sum(y.map(function (b) { return series(src.budget, kind, b, tur, m); })));
        }
        var isim = aks
          ? '<button type="button" class="ozet-aks-btn" data-aks="' + esc(aks) + '" aria-expanded="' + !!ozetAksOpen[aks] + '" title="Bayi kırılımını aç / kapat">' +
            (ozetAksOpen[aks] ? '▾ ' : '▸ ') + esc(ad) + '</button>'
          : esc(ad);
        var line = function (l, cells, first) {
          return '<tr class="' + cls + (first ? ' ozet-grp' : '') + '">' +
            (first ? '<td class="ozet-bayi" rowspan="' + (hasActual ? 6 : 4) + '">' + isim + '</td>' : '') +
            '<td class="ozet-tur">' + l + '</td>' + cells + '</tr>';
        };
        var nums = function (a) {
          return a.concat(sum(a)).map(function (v) { return '<td class="ozet-num">' + ozetNum(v, asMoney) + '</td>'; }).join('');
        };
        var diff = H.map(function (h, i) { return G[i] - h; });
        var html = line('Hedef', nums(H), true) + line('Güncel', nums(G)) +
          line('Fark', diff.concat(sum(diff)).map(function (v) {
            return '<td class="ozet-num">' + (Math.round(v) > 0 ? '+' : '') + ozetNum(v, asMoney) + '</td>';
          }).join('')) +
          line('Güncel / hedef', G.map(function (g, i) { return pct(g, H[i]); }).join('') + pct(sum(G), sum(H)));
        if (hasActual) {
          html += line('Gerçekleşen', nums(A)) +
            line('Gerçekleşen / hedef', A.map(function (a, i) {
              return Y[i] ? pct(a, HA[i]) : '<td class="ozet-num"></td>';
            }).join('') + pct(sum(A), sum(HA)));
        }
        return html;
      };
      var bayiRows = function (src) {
        return bayiler.map(function (b, i) { return grup(src, b, b, i % 2 ? 'ozet-band-b' : 'ozet-band-a'); }).join('');
      };
      var band = function (x) { return '<tr class="ozet-band-h"><td colspan="15">' + x + '</td></tr>'; };
      var body = band('AKS bazında') + aksList.map(function (aks) {
        var src = { budget: aksOf(t.budget, aks), current: aksOf(t.current, aks), actual: aksOf(t.actual, aks) };
        return grup(src, 'TOTAL', aks, 'ozet-aks', aks) + (ozetAksOpen[aks] ? bayiRows(src) : '');
      }).join('') + band('Bayi bazında') + bayiRows(t) + grup(t, 'TOTAL', 'GENEL TOPLAM', 'ozet-total');
      return '<table class="ozet-sheet hedef-sheet"><thead><tr><th class="ozet-kind">' + label + '</th><th class="ozet-tur-h"></th>' +
        ozetMonthTh() + '</tr></thead><tbody>' + body + '</tbody></table>';
    };
    box.innerHTML = '<p class="hedef-note"><b>Hedef:</b> ' + new Date(t.lockedAt).toLocaleDateString('tr-TR') +
      ' tarihinde saklanan ilk yıllık forecast, değişmez. <b>Güncel:</b> index ve zam değişiklikleriyle bugünkü forecast. ' +
      '<b>Gerçekleşen:</b> yüklenen satış; yalnızca satışı yüklenmiş bayi ve ayların hedefiyle kıyaslanır. ' +
      'SELL-IN lansmanı da içerir. Kırmızı: hedefin %80’inin altı, mavi: %120’sinin üstü.</p>' +
      table('to', true, 'sellOut', 'SELL-OUT T/O ₺') + table('to', true, 'sellIn', 'SELL-IN T/O ₺') +
      table('unit', false, 'sellOut', 'SELL-OUT UNIT') + table('unit', false, 'sellIn', 'SELL-IN UNIT');
    box.querySelectorAll('button.ozet-aks-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-aks');
        ozetAksOpen[k] = !ozetAksOpen[k];
        // Tıklanan satır ekranda aynı yerde kalsın
        var ti = Array.prototype.indexOf.call(box.querySelectorAll('table'), b.closest('table'));
        var y = b.getBoundingClientRect().top;
        drawHedef(box, t);
        var yeni = Array.prototype.filter.call(box.querySelectorAll('table')[ti].querySelectorAll('button.ozet-aks-btn'),
          function (x) { return x.getAttribute('data-aks') === k; })[0];
        if (yeni) { box.scrollTop += yeni.getBoundingClientRect().top - y; yeni.focus({ preventScroll: true }); }
      });
    });
  }

  // ---- LANSMAN (Excel: meta + Lansman Adet/%80 + TOTAL/bayi SI UNIT+T/O aylık) ----
  function lansmanDagitilacak(r) {
    var yok = r.ay && !(r.eligible || []).length; // bütün tikler kaldırıldı
    return r.dagitilan || (r.adet && !yok ? Math.round(r.adet * (r.ratio != null ? r.ratio : 0.8)) : 0);
  }

  function renderLansman() {
    var rows = state.data.lansman || [];
    var bayiler = state.data.bayiler || [];
    var fy = (state.summary && state.summary.donem)
      ? Number(String(state.summary.donem).split('/')[1])
      : 2027;
    var AY_KISA = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
    var body = '';
    var shown = 0;
    var lastLine = null;
    var metaCols = 11;
    var monthCols = 12;
    var blocks = [{ key: 'TOTAL', label: 'TOTAL', unit: true, to: true }];
    bayiler.forEach(function (b) {
      blocks.push({ key: b, label: b, unit: true, to: true });
    });
    var nL = 0;
    var nAktif = 0;
    var nGrey = 0;

    function money(x) {
      var n = Number(x);
      if (!n) return '';
      return n.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    }
    function monthCells(map, asMoney, sepColor) {
      var html = '';
      for (var m = 1; m <= 12; m++) {
        var v = (map && map[m]) || 0;
        html += '<td class="num' + (asMoney ? ' lansman-to' : '') + '"' +
          ((sepColor && m === 1) ? ' style="border-left:3px solid ' + sepColor + '"' : '') + '>' +
          (v ? (asMoney ? money(v) : nf(v)) : '-') + '</td>';
      }
      return html;
    }
    // Tahmin % kolonu: genel / ürüne özel — tıklayınca satırın altında 12 ay açılır
    function ratioCells(r) {
      if (!(r.lansman && !r.grey && r.ay)) return '<td class="lansman-prt-cell"></td>';
      var n = Object.keys(r.ratioManual || {}).length +
        Object.keys(r.ratioBayiManual || {}).reduce(function (s, b) { return s + Object.keys(r.ratioBayiManual[b] || {}).length; }, 0);
      var open = !!lansmanRatioOpen[r.ref];
      return '<td class="lansman-prt-cell"><button type="button" class="lansman-pr-toggle' + (n ? ' is-manual' : '') +
        (open ? ' is-open' : '') + '" data-ref="' + esc(r.ref) + '" title="Bu ürünün lansman sonrası aylık tahmin oranları">' +
        'Oranlar ' + (open ? '▴' : '▾') + '</button></td>';
    }
    function defaultPct(r) {
      var d = r.replenish && typeof r.replenish === 'object' ? r.replenish[12] : r.replenish;
      return Math.round(((d != null) ? Number(d) : 0.1) * 1000) / 10;
    }
    // Açık ürün için 12 aylık oran satırı
    // Açılır pencere: ay × (TOTAL + bayiler) oran tablosu, lansmandan sonraki aydan Aralık'a.
    // TOTAL = ürünün aylık oranı (bütün bayilere); bayi kolonu = o bayiye özel (boş → TOTAL)
    function ratioPopover(r) {
      var elig = r.eligible || [];
      var pctOf = function (v) { return v != null ? Math.round(v * 1000) / 10 : ''; };
      var head = '<th></th><th style="background:' + bayiRenk('TOTAL', 0).mid + '">TOTAL</th>' +
        bayiler.map(function (b, i) {
          return '<th style="background:' + bayiRenk(b, i + 1).mid + '" title="' + esc(b) + '">' + esc(b) + '</th>';
        }).join('');
      var body = '';
      for (var m = r.ay + 1; m <= 12; m++) {
        var tv = r.ratioByMonth ? r.ratioByMonth[m] : null;
        var tman = r.ratioManual && r.ratioManual[m];
        body += '<tr><th' + (m === r.ay + 1 ? ' title="Lansman sonrası ay — bayide ürün var, varsayılan %0"' : '') + '>' +
          AY_KISA[m - 1] + '</th>' +
          '<td class="pop-total"><input class="lansman-pr' + (tman ? ' is-manual' : '') + '" type="text" inputmode="decimal" autocomplete="off"' +
          ' data-ref="' + esc(r.ref) + '" data-bayi="TOTAL" data-m="' + m + '" value="' + pctOf(tv) + '" title="' +
          (tman ? 'Bu ürün için girildi — silerseniz varsayılana döner' : 'Varsayılan — bütün bayilere uygulanır') + '"></td>';
        bayiler.forEach(function (b) {
          if (elig.indexOf(b) < 0) { body += '<td class="pop-off">–</td>'; return; }
          var bv = r.ratioByBayi && r.ratioByBayi[b] ? r.ratioByBayi[b][m] : null;
          var bman = r.ratioBayiManual && r.ratioBayiManual[b] && r.ratioBayiManual[b][m];
          body += '<td><input class="lansman-pr' + (bman ? ' is-manual' : ' is-inherit') + '" type="text" inputmode="decimal" autocomplete="off"' +
            ' data-ref="' + esc(r.ref) + '" data-bayi="' + esc(b) + '" data-m="' + m + '" value="' + pctOf(bv) + '" title="' +
            (bman ? esc(b) + ' için girildi — silerseniz TOTAL oranına döner' : 'TOTAL oranı — ' + esc(b) + ' için değiştirebilirsiniz') + '"></td>';
        });
        body += '</tr>';
      }
      var n = Object.keys(r.ratioManual || {}).length +
        Object.keys(r.ratioBayiManual || {}).reduce(function (s, b) { return s + Object.keys(r.ratioBayiManual[b] || {}).length; }, 0);
      return '<div class="lansman-pop" data-ref="' + esc(r.ref) + '" role="dialog">' +
        '<div class="lansman-pop-h"><b>' + esc(r.ref) + '</b><button type="button" class="lansman-pop-x" aria-label="Kapat">×</button></div>' +
        '<div class="lansman-pop-sub">Aylık tahmin · lansman adedinin %\'si · bayi boşsa TOTAL oranı</div>' +
        (body
          ? '<table class="lansman-pop-t"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>'
          : '<div class="lansman-pop-sub">Bu yıl içinde tahmin ayı yok</div>') +
        '<div class="lansman-pop-f"><span>Lansman ayı otomatik %80 · sonraki ay %0 · sonra %' + defaultPct(r) + '</span>' +
        (n ? '<button type="button" class="lansman-pr-reset" data-ref="' + esc(r.ref) + '">Varsayılana dön</button>' : '') +
        '</div></div>';
    }
    // Lansman sonrası aylar: bayi SI adedi oranlardan gelir (elle girilmez).
    // Hücreye çift tıklayınca (ya da Enter) ürünün «Oranlar» penceresi açılır.
    function siCells(r, b, sepColor) {
      var map = (r.byBayiMonth || {})[b] || {};
      var html = '';
      for (var m = 1; m <= 12; m++) {
        var v = map[m] || 0;
        var st = (sepColor && m === 1) ? ' style="border-left:3px solid ' + sepColor + '"' : '';
        if (m > r.ay) {
          html += '<td class="num lansman-si-ro" data-ref="' + esc(r.ref) + '"' + st +
            ' title="RPT dönemi · oranlardan hesaplanır, değiştirmek için çift tıklayın">' + (v ? nf(v) : '-') + '</td>';
        } else {
          html += '<td class="num' + (m === r.ay ? ' lansman-ay" title="Lansman ayı' : '') + '"' + st + '>' + (v ? nf(v) : '-') + '</td>';
        }
      }
      return html;
    }
    // Her bayiye ayrı renk (koyu: bayi adı, orta: SELL IN UNIT, koyu: T/O, açık: ay başlıkları)
    var BAYI_RENK = {
      'TOTAL': { dark: '#833c0c', mid: '#c65911', light: '#fbe5d6' },
      'BEYMEN': { dark: '#1f3864', mid: '#2f5597', light: '#dae3f3' },
      'COMMUNITE': { dark: '#4b2366', mid: '#7030a0', light: '#e8dbf1' },
      'SEVİL': { dark: '#375623', mid: '#548235', light: '#e2efda' },
      'SEPHORA': { dark: '#1a1a1a', mid: '#404040', light: '#e7e6e6' },
      'DİĞER': { dark: '#145a63', mid: '#2a8c96', light: '#d9eff1' },
      'BOYNER': { dark: '#7b1414', mid: '#c00000', light: '#f8dcdc' }
    };
    var YEDEK_RENK = [
      { dark: '#7f6000', mid: '#bf9000', light: '#fff2cc' },
      { dark: '#203864', mid: '#4472c4', light: '#dae3f3' },
      { dark: '#3a3838', mid: '#757171', light: '#e7e6e6' }
    ];
    function bayiRenk(key, i) {
      return BAYI_RENK[key] || YEDEK_RENK[i % YEDEK_RENK.length];
    }
    function monthHeads(renk, first) {
      return AY_KISA.map(function (a, idx) {
        return '<th class="lansman-mh" style="background:' + renk.light +
          ((first && idx === 0) ? ';border-left:3px solid ' + renk.dark : '') + '">' + a + '</th>';
      }).join('');
    }

    // LANSMAN sayfası: sadece lansman edilecek ürünler (L ya da bu yıl dağıtımı olan)
    var gorunen = rows.filter(function (r) { return matchFilter(r) && !r.grey && (r.lansman || r.dagitilan > 0); });
    function lineOf(r) { return String(r.commLine || r.hier || 'DİĞER').trim() || 'DİĞER'; }
    var dagitilacak = lansmanDagitilacak;
    var fxListeler = []; // toplam satırlarının ürünleri (formül çubuğu)
    function toplamSatir(cls, label, list) {
      var topla = function (al) {
        var o = {};
        list.forEach(function (r) { var x = al(r) || {}; for (var m = 1; m <= 12; m++) o[m] = (o[m] || 0) + (Number(x[m]) || 0); });
        return o;
      };
      var adet = 0, pct = 0;
      list.forEach(function (r) { adet += r.adet || 0; pct += dagitilacak(r); });
      fxListeler.push(list);
      return '<tr class="' + cls + '" data-fxl="' + (fxListeler.length - 1) + '"><td class="lansman-tot-label" colspan="6">' + esc(label) + '</td><td colspan="' + (metaCols - 6) + '"></td>' +
        '<td class="num">' + (adet ? nf(adet) : '') + '</td><td class="num">' + (pct ? nf(pct) : '') + '</td>' +
        '<td colspan="' + (bayiler.length + 2) + '"></td>' +
        monthCells(topla(function (r) { return r.totalUnit; }), false, bayiRenk('TOTAL', 0).dark) +
        monthCells(topla(function (r) { return r.totalTo; }), true) +
        bayiler.map(function (b, i) {
          return monthCells(topla(function (r) { return (r.byBayiMonth || {})[b]; }), false, bayiRenk(b, i + 1).dark) +
            monthCells(topla(function (r) { return (r.byBayiMonthTo || {})[b]; }), true);
        }).join('') + '</tr>';
    }
    var gruplar = [];
    gorunen.forEach(function (r) {
      var g = gruplar[gruplar.length - 1];
      if (!g || g.line !== lineOf(r)) gruplar.push(g = { line: lineOf(r), rows: [] });
      g.rows.push(r);
    });
    var grupNo = 0;

    gorunen.forEach(function (r) {
      // Excel: turuncu ayırıcı satır (COMM LINE değişince); DELİST bloğunda yok
      var line = String(r.commLine || r.hier || 'DİĞER').trim() || 'DİĞER';
      if (!r.grey && line !== lastLine) {
        lastLine = line;
        body += toplamSatir('lansman-group', line, gruplar[grupNo++].rows);
      }
      shown++;
      if (r.grey) nGrey++;
      else if (r.lansman) nL++;
      else nAktif++;

      var tarihVal = r.tarih || (r.ay ? AYLAR[r.ay - 1] : '');
      var tarihCell;
      if (r.lansman && !r.grey) {
        // Sadece lansman ürünleri: tarih her zaman elle değiştirilebilir (ürün gecikirse)
        tarihCell = '<td class="lansman-meta lansman-tarih-cell"><input class="lansman-tarih" type="month"' +
          ' data-ref="' + esc(r.ref) + '" value="' + esc(r.tarihYm || '') + '"' +
          ' title="Lansman tarihi (ürün gecikirse değiştirin)"></td>';
      } else {
        tarihCell = '<td class="lansman-meta">' + esc(tarihVal || '') + '</td>';
      }

      var durum = r.durum || (r.grey ? 'DELİST' : (r.lansman ? 'L' : 'AKTİF'));
      var rowCls = 'lansman-row' +
        (r.grey ? ' grey-sku' : '') +
        (r.lansman && !r.grey ? ' lansman-l' : '');
      var pct80 = dagitilacak(r);

      var dataHtml =
        '<td class="num lansman-adet">' + (r.adet ? nf(r.adet) : '') + '</td>' +
        '<td class="num lansman-pct">' + (pct80 ? nf(pct80) : '') + '</td>' +
        bayiler.map(function (b) {
          if (!(r.lansman && !r.grey && r.ay)) return '<td class="lansman-tik"></td>';
          var izin = (r.allowedBayiler || []).indexOf(b) >= 0;
          var on = (r.eligible || []).indexOf(b) >= 0;
          return '<td class="lansman-tik"><input type="checkbox" class="lansman-bayi" data-ref="' + esc(r.ref) + '" data-bayi="' + esc(b) + '"' +
            (on ? ' checked' : '') + (izin && !state.readOnly ? '' : ' disabled') + ' aria-label="' + esc(b + ' · ' + r.urun) + '" title="' +
            esc(b + (on ? ': dağıtılıyor' : ': dağıtılmıyor')) + '"></td>';
        }).join('') +
        ((r.lansman && !r.grey)
          ? '<td class="num lansman-min-cell"><input class="lansman-min" data-ref="' + esc(r.ref) +
            '" type="number" min="0" step="1" value="' + (r.minAdet || '') +
            '" title="Mağaza başına minimum dağıtılacak adet (yurt dışı ekibi)"></td>'
          : '<td class="num lansman-min-cell"></td>') +
        ratioCells(r) +
        monthCells(r.totalUnit, false, bayiRenk('TOTAL', 0).dark) +
        monthCells(r.totalTo, true);

      bayiler.forEach(function (b) {
        var sep = bayiRenk(b, bayiler.indexOf(b) + 1).dark;
        if (r.lansman && !r.grey && r.ay) dataHtml += siCells(r, b, sep);
        else dataHtml += monthCells((r.byBayiMonth || {})[b], false, sep);
        dataHtml += monthCells((r.byBayiMonthTo || {})[b], true);
      });

      body += '<tr class="' + rowCls + '" data-fxr="' + esc(r.ref) + '">' +
        '<td class="lansman-durum">' + esc(r.rpt ? 'RPT' : durum) + '</td>' +
        tarihCell +
        '<td class="lansman-meta">' + esc(r.aks || '') + '</td>' +
        '<td class="lansman-meta lansman-comm">' + esc(r.commLine || '') + '</td>' +
        '<td class="lansman-meta lansman-hier" title="' + esc(r.hier || '') + '">' + esc(r.hier || '') + '</td>' +
        '<td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        '<td class="lansman-meta">' + esc(r.cinsiyet || '') + '</td>' +
        '<td class="lansman-meta">' + esc(r.barkod1 || '') + '</td>' +
        '<td class="ref">' + esc(r.ref) + '</td>' +
        '<td class="lansman-meta">' + esc(r.barkod2 || '') + '</td>' +
        '<td class="lansman-meta">' + esc(r.referans2 || '') + '</td>' +
        dataHtml +
        '</tr>';
    });

    // Alt toplamlar: AKS'ler (bütün satırlar lansman ürünü), en altta genel toplam
    var lansmanAlt = altToplamlar(gorunen.map(function (r) { return Object.assign({}, r, { lansman: false }); }))
      .filter(function (t) { return t.tip !== 'marka'; })
      .map(function (t) { return toplamSatir('lansman-tot-' + t.tip, t.ad, t.rows); });

    var secHeads = '';
    var monthHeadRow = '';
    blocks.forEach(function (blk, i) {
      var renk = bayiRenk(blk.key, i);
      secHeads +=
        '<th class="lansman-sec" style="background:' + renk.mid + ';border-left:3px solid ' + renk.dark +
          '" colspan="' + monthCols + '">SELL IN UNIT @ ' + fy + '</th>' +
        '<th class="lansman-sec" style="background:' + renk.dark + '" colspan="' + monthCols + '">SELL IN T/O @ ' + fy + '</th>';
      monthHeadRow += monthHeads(renk, true) + monthHeads(renk, false);
    });
    var bayiNameRow = blocks.map(function (blk, i) {
      var renk = bayiRenk(blk.key, i);
      return '<th class="lansman-bayi-h" style="background:' + renk.dark + ';border-left:3px solid ' + renk.dark +
        '" colspan="' + (monthCols * 2) + '">' + esc(blk.label) + '</th>';
    }).join('');

    var replenishSrc = (rows[0] && rows[0].replenish) || {};
    var replenishPct = {};
    for (var rm = 1; rm <= 12; rm++) {
      var rv = typeof replenishSrc === 'object' ? replenishSrc[rm] : replenishSrc;
      replenishPct[rm] = Math.round(((rv != null) ? Number(rv) : 0.5) * 1000) / 10;
    }
    var chrome =
      '<div class="lansman-chrome">' +
        '<div class="bayi-logo">ARCON <span class="bayi-star" aria-hidden="true">★</span></div>' +
      '</div>';

    var table =
      ArconFormul.CUBUK + '<div class="lansman-sheet-wrap">' +
      '<table class="lansman-sheet">' +
      '<thead>' +
      '<tr>' +
        '<th rowspan="3">DURUM</th>' +
        '<th rowspan="3"' + (state.editing ? ' class="edit-col"' : '') + '>LANSMAN TARİHİ</th>' +
        '<th rowspan="3">AKS</th>' +
        '<th rowspan="3">COMM LINE</th>' +
        '<th rowspan="3">PRODUCT HIERARCHY</th>' +
        '<th rowspan="3" class="urun">ÜRÜN</th>' +
        '<th rowspan="3">K/E/U</th>' +
        '<th rowspan="3">BARKOD-1</th>' +
        '<th rowspan="3">REFERANS-1</th>' +
        '<th rowspan="3">BARKOD-2</th>' +
        '<th rowspan="3">REFERANS-2</th>' +
        '<th rowspan="3" class="lansman-adet-h">Lansman Adet</th>' +
        '<th rowspan="3" class="lansman-pct-h">%80</th>' +
        '<th rowspan="2" colspan="' + bayiler.length + '" class="lansman-tik-h" title="Tiki kaldırılan bayiye dağıtım yapılmaz, adet kalan bayilere bölünür">BAYİ DURUM</th>' +
        '<th rowspan="3" class="lansman-min-h">Min. Adet<br>/ Mağaza</th>' +
        '<th rowspan="3" class="lansman-prt-h" title="Lansman sonrası aylık tahmin oranı: genel ya da ürüne özel">Tahmin<br>%</th>' +
        bayiNameRow +
      '</tr>' +
      '<tr>' + secHeads + '</tr>' +
      '<tr>' + bayiler.map(function (b) { return '<th class="lansman-tik-h">' + esc(b) + '</th>'; }).join('') + monthHeadRow + '</tr>' +
      '</thead>' +
      '<tbody>' + body + lansmanAlt.slice(0, -1).join('') + '</tbody>' +
      '<tfoot>' + lansmanAlt[lansmanAlt.length - 1] + '</tfoot>' +
      '</table></div>';

    var popRow = null;
    rows.forEach(function (r) { if (lansmanRatioOpen[r.ref] && r.lansman && !r.grey && r.ay) popRow = r; });
    gridEl.innerHTML = chrome + table + (popRow ? ratioPopover(popRow) : '');
    // DURUM → ÜRÜN sabit (6 kolon), gerisi sağa kayar
    freezeLeftColumns(gridEl.querySelector('table.lansman-sheet'), 6, 'tr.lansman-row');
    if (popRow) positionLansmanPop();
    fxLansman(gorunen, fxListeler, bayiler);
    wireLansmanMins();
    wireLansmanAuto();
    wireLansmanRatioToggle();
    wireLansmanTarih();
    gridEl.querySelectorAll('input.lansman-bayi').forEach(function (c) {
      c.addEventListener('change', function () {
        var tr = c.closest('tr');
        if (tr) tr.classList.add('lansman-row-saving');
        reloadLansmanAfter({ lansmanBayiler: [{ ref: c.getAttribute('data-ref'), bayi: c.getAttribute('data-bayi'), on: c.checked }] });
      });
    });
    if (rowCountEl) {
      rowCountEl.textContent = nf(shown) + ' lansman ürünü · SI UNIT + T/O aylık' +
        (state.editing ? ' · L tarihi düzenlenebilir' : '');
    }
  }

  // Lansman: mağaza başına minimum adet (manuel) — yazarken arka planda kaydedilir
  var lansmanMinQueue = {};
  var lansmanMinTimer = null;
  var lansmanMinSaving = false;
  function flushLansmanMins() {
    if (lansmanMinSaving) return;
    var list = Object.keys(lansmanMinQueue).map(function (k) { return lansmanMinQueue[k]; });
    if (!list.length) return;
    lansmanMinQueue = {};
    lansmanMinSaving = true;
    var jobId = state.jobId;
    fetch('/api/jobs/' + encodeURIComponent(jobId) + '/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lansmanMins: list })
    })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
      .then(function (res) {
        if (!res.ok || !res.body.ok) throw new Error((res.body && res.body.error) || 'Minimum adet kaydedilemedi');
        if (state.jobId !== jobId) return;
        if (res.body.downloadUrl && downloadEl) downloadEl.href = res.body.downloadUrl;
        // Ekrandaki LANSMAN verisinde değeri güncelle (yeniden çizmeden)
        (state.data.lansman || []).forEach(function (row) {
          list.forEach(function (x) { if (row.ref === x.ref) row.minAdet = Number(x.min) || 0; });
        });
      })
      .catch(function (e) {
        if (statusEl) { statusEl.classList.remove('hidden'); statusEl.textContent = e.message; }
      })
      .then(function () {
        lansmanMinSaving = false;
        if (Object.keys(lansmanMinQueue).length) flushLansmanMins();
      });
  }
  // Lansman tarihi değişince: kaydet, LANSMAN dağıtımını ve fiyatları yeniden çek
  function wireLansmanTarih() {
    if (!gridEl) return;
    gridEl.querySelectorAll('input.lansman-tarih').forEach(function (inp) {
      inp.setAttribute('data-orig', inp.value);
      inp.addEventListener('change', function () {
        var v = String(inp.value || '');
        if (!/^\d{4}-\d{2}$/.test(v) || v === inp.getAttribute('data-orig')) return;
        var ref = inp.getAttribute('data-ref');
        var jobId = state.jobId;
        var wrap = gridEl.querySelector('.lansman-sheet-wrap');
        var scrollTop = wrap ? wrap.scrollTop : 0;
        var scrollLeft = wrap ? wrap.scrollLeft : 0;
        var winY = window.scrollY;
        inp.disabled = true;
        inp.closest('tr').classList.add('lansman-row-saving');
        fetch('/api/jobs/' + encodeURIComponent(jobId) + '/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lansman: [{ ref: ref, tarih: v + '-01' }] })
        })
          .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
          .then(function (res) {
            if (!res.ok || !res.body.ok) throw new Error((res.body && res.body.error) || 'Lansman tarihi kaydedilemedi');
            if (state.jobId !== jobId) return;
            if (res.body.summary) state.summary = res.body.summary;
            if (res.body.downloadUrl && downloadEl) downloadEl.href = res.body.downloadUrl;
            if (res.body.data && res.body.data.ozet) state.data.ozet = res.body.data.ozet;
            state.data.pricing = null;
            state.loadedSheets = {};
            if (state.data && state.data.bayiForecasts) state.data.bayiForecasts = {};
            return fetch('/api/jobs/' + encodeURIComponent(jobId) + '/sheet/LANSMAN')
              .then(function (r) { return r.json(); })
              .then(function (b) {
                if (b && b.lansman) {
                  state.data.lansman = b.lansman;
                  state.loadedSheets['LANSMAN'] = true;
                }
                render();
                var w = gridEl.querySelector('.lansman-sheet-wrap');
                if (w) { w.scrollTop = scrollTop; w.scrollLeft = scrollLeft; }
                window.scrollTo(0, winY);
              });
          })
          .catch(function (e) {
            inp.disabled = false;
            inp.closest('tr').classList.remove('lansman-row-saving');
            if (statusEl) { statusEl.classList.remove('hidden'); statusEl.textContent = e.message; }
          });
      });
    });
  }

  // LANSMAN düzenlenebilir hücreleri: yazarken otomatik kaydet (gecikmeli), Enter → hemen + sonraki hücre
  var lansmanRatioOpen = {}; // ref → oran penceresi açık mı (tek seferde bir ürün)
  // Pencere açıldığı yerde ekranda sabit kalır (kaydırma ve kayıt sonrası yenileme onu oynatmaz)
  var lansmanPopPos = null;
  function positionLansmanPop(reanchor) {
    var pop = gridEl && gridEl.querySelector('.lansman-pop');
    if (!pop) return;
    if (!lansmanPopPos || reanchor) {
      var btn = gridEl.querySelector('button.lansman-pr-toggle[data-ref="' + pop.getAttribute('data-ref') + '"]');
      if (!btn) return;
      var b = btn.getBoundingClientRect();
      var w = pop.offsetWidth, h = pop.offsetHeight;
      var left = Math.min(Math.max(8, b.left), window.innerWidth - w - 8);
      var top = b.bottom + 4;
      if (top + h > window.innerHeight - 8) top = Math.max(8, b.top - h - 4);
      lansmanPopPos = { left: left, top: top };
    }
    pop.style.left = lansmanPopPos.left + 'px';
    pop.style.top = lansmanPopPos.top + 'px';
  }
  function closeLansmanPop() {
    if (!Object.keys(lansmanRatioOpen).length) return;
    lansmanRatioOpen = {};
    lansmanPopPos = null;
    var pop = gridEl && gridEl.querySelector('.lansman-pop');
    if (pop) pop.remove();
    gridEl.querySelectorAll('button.lansman-pr-toggle.is-open').forEach(function (x) {
      x.classList.remove('is-open');
      x.textContent = x.textContent.replace('▴', '▾');
    });
  }
  var lansmanPopGlobalWired = false;
  function lansmanOranAc(ref) {
    if (lansmanRatioOpen[ref]) return;
    var btn = gridEl.querySelector('button.lansman-pr-toggle[data-ref="' + ref + '"]');
    if (btn) btn.click();
  }
  function wireLansmanRatioToggle() {
    if (!gridEl) return;
    if (!lansmanPopGlobalWired) {
      lansmanPopGlobalWired = true;
      document.addEventListener('mousedown', function (e) {
        if (!gridEl.querySelector('.lansman-pop')) return;
        if (e.target.closest && (e.target.closest('.lansman-pop') || e.target.closest('button.lansman-pr-toggle'))) return;
        closeLansmanPop();
      });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeLansmanPop(); });
      window.addEventListener('resize', function () {
        var pop = gridEl.querySelector('.lansman-pop');
        if (!pop || !lansmanPopPos) return;
        lansmanPopPos.left = Math.min(lansmanPopPos.left, window.innerWidth - pop.offsetWidth - 8);
        lansmanPopPos.top = Math.min(lansmanPopPos.top, window.innerHeight - pop.offsetHeight - 8);
        positionLansmanPop();
      });
    }
    gridEl.querySelectorAll('button.lansman-pr-toggle').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var ref = btn.getAttribute('data-ref');
        var wasOpen = !!lansmanRatioOpen[ref];
        lansmanRatioOpen = {};
        lansmanPopPos = null;
        if (!wasOpen) lansmanRatioOpen[ref] = true;
        var w = gridEl.querySelector('.lansman-sheet-wrap');
        var st = w ? w.scrollTop : 0; var sl = w ? w.scrollLeft : 0; var y = window.scrollY;
        render();
        var w2 = gridEl.querySelector('.lansman-sheet-wrap');
        if (w2) { w2.scrollTop = st; w2.scrollLeft = sl; }
        window.scrollTo(0, y);
        positionLansmanPop(true); // kaydırma geri yüklendikten sonra butona göre yerleştir
        if (lansmanRatioOpen[ref]) {
          var first = gridEl.querySelector('.lansman-pop input.lansman-pr');
          if (first) { first.focus({ preventScroll: true }); first.select(); }
        }
      });
    });
    // Lansman sonrası adet hücresine çift tıklama → o ürünün oran penceresi (tek tık hücreyi seçer)
    gridEl.querySelectorAll('td.lansman-si-ro').forEach(function (td) {
      td.addEventListener('dblclick', function () { lansmanOranAc(td.getAttribute('data-ref')); });
    });
    var x = gridEl.querySelector('.lansman-pop-x');
    if (x) x.addEventListener('click', closeLansmanPop);
    gridEl.querySelectorAll('button.lansman-pr-reset').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var ref = btn.getAttribute('data-ref');
        btn.disabled = true;
        reloadLansmanAfter({ lansmanRatios: [{ ref: ref, reset: true }] });
      });
    });
  }
  var lansmanAutoTimer = null;
  var lansmanLastSent = null; // { sel, val } — en son kaydedilen hücre
  function lansmanCellSelector(inp) {
    var cls = inp.classList.contains('lansman-si') ? 'lansman-si'
      : inp.classList.contains('lansman-pr') ? 'lansman-pr' : 'lansman-ratio-input';
    var sel = 'input.' + cls;
    ['data-ref', 'data-bayi', 'data-m'].forEach(function (a) {
      var v = inp.getAttribute(a);
      if (v != null) sel += '[' + a + '="' + String(v).replace(/"/g, '\\"') + '"]';
    });
    return sel;
  }
  function lansmanCellPayload(inp, v) {
    var m = Number(inp.getAttribute('data-m'));
    if (inp.classList.contains('lansman-si')) {
      return { lansmanSi: [{ ref: inp.getAttribute('data-ref'), bayi: inp.getAttribute('data-bayi'), month: m, adet: v }] };
    }
    if (inp.classList.contains('lansman-pr')) {
      return { lansmanRatios: [{ ref: inp.getAttribute('data-ref'), bayi: inp.getAttribute('data-bayi') || '', month: m, pct: v }] };
    }
    var n = Number(String(v).replace(',', '.'));
    if (v === '' || !Number.isFinite(n) || n < 0) return null; // genel oran boş bırakılamaz
    var body = {}; body[m] = n / 100;
    return { lansmanReplenishRatio: body };
  }
  function wireLansmanAuto() {
    if (!gridEl) return;
    var inputs = [].slice.call(gridEl.querySelectorAll('input.lansman-pr, input.lansman-ratio-input'));
    inputs.forEach(function (inp) {
      inp.setAttribute('data-orig', inp.value);
      function save(nextInp) {
        clearTimeout(lansmanAutoTimer);
        var v = String(inp.value || '').trim();
        var nextSel = nextInp ? lansmanCellSelector(nextInp) : null;
        if (v === inp.getAttribute('data-orig')) {
          if (nextInp) { nextInp.focus(); nextInp.select(); }
          return;
        }
        var payload = lansmanCellPayload(inp, v);
        if (!payload) return;
        inp.setAttribute('data-orig', v);
        lansmanLastSent = { sel: lansmanCellSelector(inp), val: v };
        var tr = inp.closest('tr');
        if (tr) tr.classList.add('lansman-row-saving');
        reloadLansmanAfter(payload, function () {
          if (!nextSel) return;
          var el = gridEl.querySelector(nextSel);
          if (el) { el.focus({ preventScroll: true }); el.select(); }
        });
      }
      inp.addEventListener('input', function () {
        var clean = inp.value.replace(/[^0-9.,]/g, '');
        if (clean !== inp.value) inp.value = clean;
        clearTimeout(lansmanAutoTimer);
        lansmanAutoTimer = setTimeout(function () { save(null); }, 700);
      });
      inp.addEventListener('change', function () { save(null); });
      inp.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        var same = [].slice.call(gridEl.querySelectorAll('input.' + inp.classList[0]));
        save(same[same.indexOf(inp) + 1] || null);
      });
    });
  }

  function reloadLansmanAfter(payload, done) {
    var jobId = state.jobId;
    var wrap = gridEl.querySelector('.lansman-sheet-wrap');
    var scrollTop = wrap ? wrap.scrollTop : 0;
    var scrollLeft = wrap ? wrap.scrollLeft : 0;
    var winY = window.scrollY;
    fetch('/api/jobs/' + encodeURIComponent(jobId) + '/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
      .then(function (res) {
        if (!res.ok || !res.body.ok) throw new Error((res.body && res.body.error) || 'Kaydedilemedi');
        if (state.jobId !== jobId) return;
        if (res.body.summary) state.summary = res.body.summary;
        if (res.body.downloadUrl && downloadEl) downloadEl.href = res.body.downloadUrl;
        if (res.body.data && res.body.data.ozet) state.data.ozet = res.body.data.ozet;
        state.loadedSheets = {};
        state.data.bayiForecasts = {}; // lansman adetleri bayi SI'sına ve siparişe eklenir
        state.data.siparis = null;
        return fetch('/api/jobs/' + encodeURIComponent(jobId) + '/sheet/LANSMAN')
          .then(function (r) { return r.json(); })
          .then(function (b) {
            if (b && b.lansman) {
              state.data.lansman = b.lansman;
              state.loadedSheets['LANSMAN'] = true;
            }
            // Kayıt sürerken başka hücreye yazılıyorsa odak ve yazılan değer korunur
            var act = document.activeElement;
            var actSel = (act && act.tagName === 'INPUT' && gridEl.contains(act) &&
              /lansman-(si|pr|ratio-input)/.test(act.className)) ? lansmanCellSelector(act) : null;
            var actVal = actSel ? act.value : null;
            // Sadece kayıt gönderildikten SONRA yazılan değer korunur (aynı değer → sunucu değeri gösterilir)
            var actDirty = actSel ? (act.value !== act.getAttribute('data-orig') &&
              !(lansmanLastSent && lansmanLastSent.sel === actSel && lansmanLastSent.val === String(act.value).trim())) : false;
            render();
            var w = gridEl.querySelector('.lansman-sheet-wrap');
            if (w) { w.scrollTop = scrollTop; w.scrollLeft = scrollLeft; }
            window.scrollTo(0, winY);
            positionLansmanPop();
            if (actSel) {
              var re = gridEl.querySelector(actSel);
              if (re) {
                if (actDirty) re.value = actVal;
                re.focus({ preventScroll: true });
                try { var L = re.value.length; re.setSelectionRange(L, L); } catch (e) { /* imleç sona */ }
                if (actDirty) re.dispatchEvent(new Event('input'));
              }
            }
            if (done) done();
          });
      })
      .catch(function (e) {
        if (statusEl) { statusEl.classList.remove('hidden'); statusEl.textContent = e.message; }
        render();
      });
  }

  function wireLansmanMins() {
    if (!gridEl) return;
    var inputs = [].slice.call(gridEl.querySelectorAll('input.lansman-min'));
    inputs.forEach(function (inp, idx) {
      var ref = inp.getAttribute('data-ref');
      inp.addEventListener('input', function () {
        lansmanMinQueue[ref] = { ref: ref, min: String(inp.value || '') };
        clearTimeout(lansmanMinTimer);
        lansmanMinTimer = setTimeout(flushLansmanMins, 600);
      });
      inp.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        clearTimeout(lansmanMinTimer);
        flushLansmanMins();
        var next = inputs[idx + 1];
        if (next) { next.focus(); next.select(); } else inp.blur();
      });
    });
  }

  // ---- SİPARİŞ (Excel SİPARİŞ sheet'i birebir) ----
  function renderSiparis() {
    var rows = state.data.siparis || [];
    var AY_ADI = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
    // Ay bloğu: Excel sırasıyla 15 kolon
    var BLOK = [
      { k: 'fc', l: 'SI Adet Forecast', single: true },
      { k: 'depo', l: 'Depo Stok', single: true },
      { k: 'sip', l: 'Sipariş', pair: 'sipE' },
      { k: 'safety', l: 'Safety Sipariş', pair: 'safetyE' },
      { k: 'yd', l: 'YD Karşılama Sipariş', pair: 'ydE', yd: true },
      { k: 'tDepo', l: 'Tester Depo Stok', single: true, tester: true },
      { k: 'tSip', l: 'Tester Sipariş', pair: 'tSipE', tester: true },
      { k: 'tSafety', l: 'Safety Tester Sipariş', pair: 'tSafetyE', tester: true },
      { k: 'tYd', l: 'YD Karşılama Tester Sipariş', pair: 'tYdE', yd: true, tester: true }
    ];
    var KEYS = [];
    BLOK.forEach(function (c) { KEYS.push({ k: c.k, euro: false, c: c }); if (c.pair) KEYS.push({ k: c.pair, euro: true, c: c }); });
    var BLOK_W = KEYS.length; // 15
    var OZET = [
      { k: 'depo', l: 'Depo Stok', cls: 'sp-o-y' },
      { k: 'ortSo', l: 'AYLIK ORT. SO', dec: true },
      { k: 'ortSi', l: 'AYLIK ORT. SI', dec: true },
      { k: 'ihtiyac6', l: '6 Aylık İhtiyaç' },
      { k: 'satisIhtiyac', l: 'Satışa Göre İhtiyaç', cls: 'sp-o-k' },
      { k: 'fcIhtiyac', l: "Forecast'a Göre İhtiyaç" },
      { k: 'so2025', l: '2025 FY Toplam SO', cls: 'sp-o-so' },
      { k: 'si2025', l: '2025 FY Toplam SI', cls: 'sp-o-si' },
      { k: 'so2026', l: '2026 FY Toplam SO', cls: 'sp-o-so' },
      { k: 'si2026', l: '2026 FY Toplam SI', cls: 'sp-o-si' },
      { k: 'devirPct', l: 'Stok Devir Hızı<br>(aylık %)', devir: true },
      { k: 'ayYeter', l: 'Stok Kaç<br>Ay Yeter', yeter: true }
    ];
    // Stok devir: ayda stoğun %33+'ı çıkıyorsa hızlı (≤3 ay), %17–33 normal (3–6 ay), altı yavaş/riskli
    function devirSinif(r) {
      var o = r.ozet || {};
      if (!o.depo) return null;
      if (r.lansman && !o.ortSiRaw) return { cls: 'sp-dv-new', t: 'Lansman' };
      var p = o.devirPct || 0;
      if (p >= 33) return { cls: 'sp-dv-fast', t: 'Hızlı' };
      if (p >= 16.7) return { cls: 'sp-dv-mid', t: 'Normal' };
      return { cls: 'sp-dv-slow', t: p > 0 ? 'Yavaş · riskli' : 'Hareketsiz · riskli' };
    }
    // Sabit (dondurulmuş) sol kolonlar — Excel'de REFERANS-1'e kadar donuk
    var STICKY = [
      { l: 'DURUM', w: 52 }, { l: 'LANSMAN TARİHİ', w: 86 }, { l: 'AKS', w: 58 },
      { l: 'ÜRÜN', w: 250 }, { l: 'K/E/U', w: 54 }, { l: 'BARKOD-1', w: 108 }, { l: 'REFERANS-1', w: 88 }
    ];
    var left = 0;
    STICKY.forEach(function (c) { c.left = left; left += c.w; });
    var META = ['BARKOD-2', 'REFERANS-2', 'BAYİ DURUM', 'A,B,C<br>(SO)', 'EXWORK', 'TESTER BARKOD-1', 'TESTER REF-1',
      'TESTER BARKOD-2', 'TESTER REF-2', 'TESTER BARKOD-3', 'TESTER REF-3', 'TESTER EXWORK'];

    function stickyAttr(i, extraCls) {
      var c = STICKY[i];
      return ' class="sp-stk' + (i === STICKY.length - 1 ? ' sp-stk-last' : '') + (extraCls ? ' ' + extraCls : '') +
        '" style="left:' + c.left + 'px;min-width:' + c.w + 'px;max-width:' + c.w + 'px;width:' + c.w + 'px"';
    }
    function money(x) {
      var n = Number(x);
      if (!n) return '-';
      return n.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    }
    function cnt(x) { return x ? nf(x) : '-'; }
    function dec(x) {
      var n = Number(x);
      if (!n) return '-';
      return n.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
    }

    // Toplam satırları (başlık altı, turuncu gruplar, alt toplamlar) aynı hesaptan yazılır
    var tots = []; // { refs: {ref: true}, tot: { ay: { kolon: toplam } } } — tr[data-sptot] sırasıyla
    function toplamHucreler(list, tag) {
      var tot = {};
      var oz = {};
      var refs = {};
      list.forEach(function (r) {
        refs[r.ref] = true;
        for (var m = 1; m <= 12; m++) {
          var t = (tot[m] = tot[m] || {});
          var mv = (r.m || {})[m] || {};
          KEYS.forEach(function (x) { t[x.k] = (t[x.k] || 0) + (mv[x.k] || 0); });
        }
        OZET.forEach(function (o) { oz[o.k] = (oz[o.k] || 0) + ((r.ozet || {})[o.k] || 0); });
        oz.ortSiRaw = (oz.ortSiRaw || 0) + ((r.ozet || {}).ortSiRaw || 0);
      });
      tots.push({ refs: refs, tot: tot });
      var html = '';
      for (var tm = 1; tm <= 12; tm++) {
        KEYS.forEach(function (x, j) {
          var v = (tot[tm] || {})[x.k] || 0;
          html += '<' + tag + ' class="sp-tot num' + (j === 0 ? ' sp-msep' : '') + '">' + (x.euro ? money(v) : cnt(v)) + '</' + tag + '>';
        });
      }
      OZET.forEach(function (o, j) {
        var v = oz[o.k] || 0;
        var txt = o.dec ? dec(v) : cnt(v);
        if (o.devir) txt = oz.depo && oz.ortSiRaw ? '%' + dec(oz.ortSiRaw / oz.depo * 100) : '-';
        if (o.yeter) txt = oz.ortSiRaw && oz.depo ? dec(oz.depo / oz.ortSiRaw) + ' ay' : '-';
        html += '<' + tag + ' class="sp-tot num' + (j === 0 ? ' sp-osep' : '') + '">' + txt + '</' + tag + '>';
      });
      return html;
    }
    function toplamSatir(cls, label, list) {
      var no = tots.length;
      var html = '';
      STICKY.forEach(function (_c, i) {
        html += '<td' + stickyAttr(i, i === 3 ? 'sp-group-name' : '') + '>' + (i === 3 ? esc(label) : '') + '</td>';
      });
      return '<tr class="' + cls + '" data-sptot="' + no + '">' + html + '<td colspan="' + META.length + '"></td>' + toplamHucreler(list, 'td') + '</tr>';
    }

    var gorunen = rows.filter(matchFilter);
    var lineOf = function (r) { return String(r.commLine || r.hier || 'DİĞER').trim() || 'DİĞER'; };
    var gruplar = [];
    gorunen.forEach(function (r) {
      if (r.grey) return;
      var g = gruplar[gruplar.length - 1];
      if (!g || g.line !== lineOf(r)) gruplar.push(g = { line: lineOf(r), rows: [] });
      g.rows.push(r);
    });
    var grupNo = 0;
    var body = '';
    var shown = 0;
    var lastLine = null;
    gorunen.forEach(function (r) {
      if (r.grey && !state.showGrey) return;
      var line = lineOf(r);
      if (!r.grey && line !== lastLine) {
        lastLine = line;
        body += toplamSatir('sp-group', line, gruplar[grupNo++].rows);
      }
      shown++;
      var cls = 'sp-row' + (r.grey ? ' grey-sku' : '') + (r.lansman && !r.grey ? ' sp-l' : '');
      var html = '<tr class="' + cls + '" data-r="' + esc(r.ref) + '">' +
        '<td' + stickyAttr(0, 'sp-durum') + '>' + esc(r.rpt ? 'RPT' : r.durum || '') + '</td>' +
        '<td' + stickyAttr(1, 'sp-c') + '>' + esc(r.tarih || '') + '</td>' +
        '<td' + stickyAttr(2, 'sp-c') + '>' + esc(r.aks || '') + '</td>' +
        '<td' + stickyAttr(3, 'sp-urun') + ' title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        '<td' + stickyAttr(4, 'sp-c') + '>' + esc(r.cinsiyet || '') + '</td>' +
        '<td' + stickyAttr(5, 'sp-c') + '>' + esc(r.barkod1 || '') + '</td>' +
        '<td' + stickyAttr(6, 'sp-ref') + '>' + esc(r.ref) + '</td>' +
        '<td class="sp-c">' + esc(r.barkod2 || '') + '</td>' +
        '<td class="sp-c">' + esc(r.referans2 || '') + '</td>' +
        '<td class="sp-c">' + esc(bayiListesi(r.bayiAcik, (state.data.bayiler || []).length)) + '</td>' +
        '<td class="sp-c sp-abc abc-' + esc(r.abc || '-') + '">' + esc(r.abc || '-') + '</td>' +
        '<td class="num">' + money(r.exwork) + '</td>' +
        '<td class="sp-c">' + esc(r.testerBarkod1 || '') + '</td>' +
        '<td class="sp-c">' + esc(r.testerRef1 || '') + '</td>' +
        '<td class="sp-c">' + esc(r.testerBarkod2 || '') + '</td>' +
        '<td class="sp-c">' + esc(r.testerRef2 || '') + '</td>' +
        '<td class="sp-c">' + esc(r.testerBarkod3 || '') + '</td>' +
        '<td class="sp-c">' + esc(r.testerRef3 || '') + '</td>' +
        '<td class="num">' + money(r.testerExwork) + '</td>';
      for (var m = 1; m <= 12; m++) {
        var mv = (r.m || {})[m] || {};
        KEYS.forEach(function (x, j) {
          var v = mv[x.k] || 0;
          var c = 'num' + (j === 0 ? ' sp-msep' : '') + (x.c.yd ? ' sp-yd' : '') + (x.euro ? ' sp-eur' : '') +
            (x.k === 'sip' ? ' sp-sip' : '') + (x.k === 'fc' ? ' sp-fc' : '');
          if (SP_ALAN[x.k]) {
            var alan = SP_ALAN[x.k];
            html += '<td class="' + c + (!r.grey && !state.readOnly ? ' sp-edit' : '') + (alan === 'sip' && mv.sipElle ? ' sp-elle' : '') + '"' +
              ' data-ref="' + esc(r.ref) + '" data-m="' + m + '" data-f="' + alan + '" title="' + esc(spTitle(alan, mv)) + '">' + cnt(v) + '</td>';
            return;
          }
          if (x.c.yd) {
            // YD Karşılama (ürün / tester): yüklenen dosyadan; siparişin altında kalırsa kırmızı
            var ydSet = x.c.tester ? mv.tYdSet : mv.ydSet;
            var ydAdet = (x.c.tester ? mv.tYd : mv.yd) || 0;
            var ydSip = (x.c.tester ? mv.tSip : mv.sip) || 0;
            if (!ydSet) { html += '<td class="' + c + ' sp-yd-empty">-</td>'; return; }
            var eksik = ydAdet < ydSip;
            var tt = 'Sipariş ' + nf(ydSip) + ' · karşılanan ' + nf(ydAdet) +
              (ydSip ? ' (%' + Math.round(ydAdet / ydSip * 100) + ')' : '');
            html += '<td class="' + c + ' sp-yd-set' + (eksik ? ' sp-yd-short' : '') + '" title="' + esc(tt) + '">' +
              (x.euro ? money(v) : nf(v)) + '</td>';
            return;
          }
          html += '<td class="' + c + '">' + (x.euro ? money(v) : cnt(v)) + '</td>';
        });
      }
      var dv = devirSinif(r);
      OZET.forEach(function (o, j) {
        var v = (r.ozet || {})[o.k] || 0;
        if (o.devir || o.yeter) {
          var txt = !dv ? '-' : (o.devir
            ? (dv.t === 'Lansman' ? '' : '%' + dec(v) + ' ') + '<span class="sp-dv-tag">' + dv.t + '</span>'
            : (v ? dec(v) + ' ay' : (dv.t === 'Lansman' ? '-' : '∞')));
          html += '<td class="num sp-dv ' + (dv ? dv.cls : '') + '"' + (dv ? ' title="Depo ' + nf((r.ozet || {}).depo) +
            ' · aylık ort. SI ' + dec((r.ozet || {}).ortSiRaw) + '"' : '') + '>' + txt + '</td>';
          return;
        }
        html += '<td class="num' + (j === 0 ? ' sp-osep' : '') + (o.cls ? ' ' + o.cls : '') + '">' + (o.dec ? dec(v) : cnt(v)) + '</td>';
      });
      body += html + '</tr>';
    });

    // Başlık: 1) ay bandı  2) kolon grupları  3) ADET / EURO  4) TOPLAM (Excel 5. satır)
    var h1 = '', h2 = '', h3 = '', h4 = '';
    STICKY.forEach(function (c, i) { h1 += '<th rowspan="3"' + stickyAttr(i) + '>' + c.l + '</th>'; });
    META.forEach(function (l) { h1 += '<th rowspan="3" class="sp-meta-h">' + l + '</th>'; });
    for (var mm = 1; mm <= 12; mm++) {
      h1 += '<th colspan="' + BLOK_W + '" class="sp-month ' + (mm % 2 ? 'sp-month-a' : 'sp-month-b') + '"><span class="sp-month-lbl" style="left:' + (left + 10) + 'px">' + AY_ADI[mm - 1].toLocaleUpperCase('tr-TR') + '</span></th>';
      BLOK.forEach(function (c, j) {
        var hc = (j === 0 ? ' sp-msep' : '') + (c.yd ? ' sp-yd-h' : '') + (c.tester ? ' sp-t-h' : '');
        if (c.single) h2 += '<th rowspan="2" class="sp-sub' + hc + '">' + (c.k === 'fc' ? AY_ADI[mm - 1] + ' ayı<br>' : '') + c.l + '</th>';
        else {
          h2 += '<th colspan="2" class="sp-sub' + hc + '">' + AY_ADI[mm - 1] + ' ' + c.l + '</th>';
          h3 += '<th class="sp-ae' + (c.yd ? ' sp-yd-h' : '') + '">ADET</th><th class="sp-ae' + (c.yd ? ' sp-yd-h' : '') + '">EURO</th>';
        }
      });
    }
    h1 += '<th colspan="' + OZET.length + '" class="sp-month sp-ozet-h">ÖZET</th>';
    OZET.forEach(function (o, j) {
      h2 += '<th rowspan="2" class="sp-sub' + (j === 0 ? ' sp-osep' : '') + (o.cls ? ' ' + o.cls + '-h' : '') + '">' + o.l + '</th>';
    });
    // TOPLAM satırı
    h4 += '<th' + stickyAttr(0, 'sp-tot-l') + '></th><th' + stickyAttr(1, 'sp-tot-l') + '></th><th' + stickyAttr(2, 'sp-tot-l') + '></th>' +
      '<th' + stickyAttr(3, 'sp-tot-l') + '>TOPLAM</th><th' + stickyAttr(4, 'sp-tot-l') + '></th><th' + stickyAttr(5, 'sp-tot-l') + '></th><th' + stickyAttr(6, 'sp-tot-l') + '></th>' +
      '<th colspan="' + META.length + '" class="sp-tot"></th>';
    var ustNo = tots.length;
    h4 += toplamHucreler(gorunen, 'th');
    altToplamlar(gorunen).forEach(function (t) { body += toplamSatir('sp-alt sp-alt-' + t.tip, t.ad, t.rows); });

    spCtx = {
      tots: tots, keys: KEYS, money: money, cnt: cnt,
      rowBase: STICKY.length + META.length, totBase: STICKY.length + 1, width: BLOK_W
    };

    // Stok dosyası: depo / tester stoğu ve varsa Ocak başlangıç fiyatları
    var stUp = state.data.siparisMeta && state.data.siparisMeta.stokUpload;
    var stokWarn = stUp && stUp.unmatched && stUp.unmatched.length ? ydUnmatchedHtml('Stok dosyası', stUp.unmatched) : '';
    var stokBar = state.readOnly ? '' :
      '<div class="sp-yd-bar">' +
        '<div class="sp-yd-title" title="Depo ve tester stoğunu günceller">Stok yükle</div>' +
        '<input id="sp-stok-file" type="file" accept=".xlsx,.xls,.csv" aria-label="Stok dosyası">' +
        '<button type="button" id="sp-stok-btn" class="btn btn-dark">Stok işle</button>' +
        '<div class="sp-yd-info" id="sp-stok-info"></div>' +
      '</div>';

    // YD Karşılama dosya yükleme (her ay: 8'inde sipariş, ~1 hafta sonra yurt dışı dönüşü)
    var ydUp = (state.data.siparisMeta && state.data.siparisMeta.ydUploads) || {};
    if (!spYdMonth) {
      spYdMonth = 1;
      for (var um = 1; um <= 12; um++) { if (!ydUp[um]) { spYdMonth = um; break; } }
    }
    // Bulunamayan barkodlar: o ay yeniden yüklenene kadar ekranda kalır
    var ydWarn = Object.keys(ydUp).map(Number).sort(function (a, b) { return a - b; }).map(function (k) {
      var list = (ydUp[k] && ydUp[k].unmatched) || [];
      return list.length ? ydUnmatchedHtml(AY_ADI[k - 1] + ' YD dosyası', list) : '';
    }).join('');
    var ydBar =
      '<div class="sp-yd-bar">' +
        '<div class="sp-yd-title" title="Yurt dışının siparişe karşılık gönderebileceği adet">YD Karşılama yükle</div>' +
        '<label>Sipariş ayı<select id="sp-yd-month">' + AY_ADI.map(function (a, i) {
          return '<option value="' + (i + 1) + '"' + (i + 1 === spYdMonth ? ' selected' : '') + '>' + a + (ydUp[i + 1] ? ' ✓' : '') + '</option>';
        }).join('') + '</select></label>' +
        '<input id="sp-yd-file" type="file" accept=".xlsx,.xls,.csv" aria-label="YD Karşılama dosyası">' +
        '<button type="button" id="sp-yd-btn" class="btn btn-dark">YD Karşılama işle</button>' +
        '<div class="sp-yd-info" id="sp-yd-info"></div>' +
      '</div>';

    gridEl.innerHTML =
      '<div class="lansman-chrome"><div class="bayi-logo">ARCON <span class="bayi-star" aria-hidden="true">★</span></div><div class="sp-bars">' + stokBar + ydBar + '</div></div>' + stokWarn + ydWarn +
      ArconFormul.CUBUK + '<div class="sp-wrap"><table class="sp-sheet"><thead>' +
      '<tr>' + h1 + '</tr><tr>' + h2 + '</tr><tr>' + h3 + '</tr><tr class="sp-tot-row" data-sptot="' + ustNo + '">' + h4 + '</tr>' +
      '</thead><tbody>' + body + '</tbody></table></div>';
    if (rowCountEl) rowCountEl.textContent = nf(shown) + ' ürün · aylık SI forecast, depo, sipariş, safety, YD karşılama, tester';
    wireSiparisYd();
    wireSiparisStok();
    wireSiparisEdit();
    fxSiparis(KEYS, OZET, META, STICKY.length);
  }

  function eslesmeyenTablo(list) {
    return '<div class="sp-yd-warn-list"><table><thead><tr><th>Barkod</th><th>Referans</th><th>Ürün</th><th>Adet</th><th>Uyarı</th></tr></thead><tbody>' +
      list.map(function (u) {
        // Eski yüklemelerde neden boş ya da eski metin olabilir
        var neden = !u.neden || u.neden === 'Sistemde bu kod yok' || u.neden === 'Eşleşme bulunamadı' ? 'Eşleşme bulunamadı' : 'Eşleşme bulunamadı: ' + u.neden;
        return '<tr><td>' + esc(u.barkod || '-') + '</td><td>' + esc(u.referans || '-') + '</td><td>' + esc(u.urun || '-') + '</td><td>' + nf(u.adet) + '</td><td>' + esc(neden) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function ydUnmatchedHtml(ay, list) {
    return '<details class="sp-yd-warn" open role="alert"><summary>⚠ ' + esc(ay) + ': ' + nf(list.length) + ' ürün için eşleşme bulunamadı, adetleri alınmadı</summary>' +
      eslesmeyenTablo(list) + '</details>';
  }
  /** Yükleme biter bitmez açılan uyarı penceresi; aynı liste ekranda da kalır */
  function eslesmeUyar(dosya, list) {
    if (!list || !list.length) return;
    var d = document.createElement('dialog');
    d.className = 'uyari-dlg';
    d.setAttribute('aria-labelledby', 'uyari-bas');
    d.innerHTML = '<h3 id="uyari-bas">⚠ Eşleşme bulunamadı</h3>' +
      '<p>' + esc(dosya) + ' içindeki ' + nf(list.length) + ' ürün sistemdeki ürünlerle eşleşmedi. Bu ürünlerin adetleri alınmadı.</p>' +
      '<div class="sp-yd-warn">' + eslesmeyenTablo(list) + '</div>' +
      '<form method="dialog"><button type="submit" class="btn btn-dark" autofocus>Tamam</button></form>';
    d.addEventListener('close', function () { d.remove(); });
    document.body.appendChild(d);
    d.showModal();
  }

  // ---- SİPARİŞ: elle sipariş / tester adedi (tıkla → yaz; Enter alt satıra geçer) ----
  var spCtx = null;
  var SP_ALAN = { sip: 'sip', tSip: 'tester', safety: 'safety', tSafety: 'tSafety' }; // kolon → kayıt alanı
  var SP_KOLON = { sip: 'sip', tester: 'tSip', safety: 'safety', tSafety: 'tSafety' };
  var spQueue = {};
  var spTimer = null;
  var spSaving = false;
  function spTitle(alan, mv) {
    if (alan !== 'sip') return ({ tester: 'Tester sipariş', safety: 'Safety sipariş', tSafety: 'Safety tester sipariş' })[alan] + ' adedi (elle girilir)';
    return mv.sipElle ? 'Elle girildi · formül: ' + nf(mv.sipFormul || 0) + ' · boşaltırsanız formüle döner'
      : 'Formülden geldi · değiştirmek için tıklayın';
  }
  function wireSiparisEdit() {
    var table = gridEl.querySelector('table.sp-sheet');
    if (!table) return;
    table.addEventListener('click', function (e) {
      var td = e.target.closest && e.target.closest('td.sp-edit');
      if (td && !td.querySelector('input')) openSpEdit(td);
    });
  }
  function openSpEdit(td) {
    var ref = td.getAttribute('data-ref');
    var m = Number(td.getAttribute('data-m'));
    var alan = td.getAttribute('data-f');
    var row = (state.data.siparis || []).filter(function (r) { return r.ref === ref; })[0];
    if (!row) return;
    var mv = row.m[m];
    var kol = SP_KOLON[alan];
    var start = alan === 'sip' ? String(mv.sip || 0) : (mv[kol] ? String(mv[kol]) : '');
    var inp = document.createElement('input');
    inp.type = 'text';
    inp.inputMode = 'numeric';
    inp.className = 'sp-input';
    inp.value = start;
    td.appendChild(inp); // kutu hücrenin üstüne oturur; hücre ve satır boyu değişmez
    inp.focus({ preventScroll: true });
    inp.select();
    var closed = false;
    function close(save) {
      if (closed) return;
      closed = true;
      var v = inp.value.trim();
      if (save && v !== start) applySpLocal(row, m, alan, v);
      drawSpRow(td.parentNode, row, m);
    }
    inp.addEventListener('input', function () {
      var clean = inp.value.replace(/[^0-9]/g, '');
      if (clean !== inp.value) inp.value = clean;
    });
    inp.addEventListener('blur', function () { close(true); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { close(false); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var same = [].slice.call(gridEl.querySelectorAll('td.sp-edit[data-f="' + alan + '"][data-m="' + m + '"]'));
      var next = same[same.indexOf(td) + 1];
      close(true);
      if (next) { openSpEdit(next); next.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    });
  }
  function applySpLocal(row, m, alan, raw) {
    var mv = row.m[m];
    var before = {};
    spCtx.keys.forEach(function (x) { before[x.k] = mv[x.k] || 0; });
    var r2 = function (x) { return Math.round(x * 100) / 100; };
    if (alan === 'sip') {
      mv.sipElle = raw !== '';
      mv.sip = raw === '' ? (mv.sipFormul || 0) : Number(raw);
      mv.sipE = r2(mv.sip * (row.exwork || 0));
    } else {
      var kol = SP_KOLON[alan];
      mv[kol] = Number(raw) || 0;
      mv[kol + 'E'] = r2(mv[kol] * ((alan === 'safety' ? row.exwork : row.testerExwork) || 0));
    }
    spCtx.tots.forEach(function (g) {
      if (!g.refs[row.ref]) return;
      spCtx.keys.forEach(function (x) { g.tot[m][x.k] = (g.tot[m][x.k] || 0) + (mv[x.k] || 0) - before[x.k]; });
    });
    spQueue[state.jobId + '|' + row.ref + '|' + m + '|' + alan] = { job: state.jobId, edit: { ref: row.ref, month: m, field: alan, adet: raw } };
    clearTimeout(spTimer);
    spTimer = setTimeout(flushSpEdits, 500);
  }
  /** Değişen ayın hücreleri + ürünün girdiği toplam satırları (tablo yeniden çizilmez) */
  function drawSpRow(tr, row, m) {
    var totTrs = [].slice.call(gridEl.querySelectorAll('table.sp-sheet tr[data-sptot]')).map(function (t) {
      return { tr: t, g: spCtx.tots[Number(t.getAttribute('data-sptot'))] };
    }).filter(function (t) { return t.g.refs[row.ref]; });
    var mv = row.m[m];
    spCtx.keys.forEach(function (x, j) {
      if (!SP_ALAN[x.k.replace(/E$/, '')]) return;
      var fmt = x.euro ? spCtx.money : spCtx.cnt;
      var td = tr.children[spCtx.rowBase + (m - 1) * spCtx.width + j];
      td.textContent = fmt(mv[x.k] || 0);
      if (x.k === 'sip') { td.classList.toggle('sp-elle', !!mv.sipElle); td.title = spTitle('sip', mv); }
      totTrs.forEach(function (t) { t.tr.children[spCtx.totBase + (m - 1) * spCtx.width + j].textContent = fmt(t.g.tot[m][x.k] || 0); });
    });
    fxYenile();
  }
  function flushSpEdits() {
    if (spSaving) return;
    var keys = Object.keys(spQueue);
    if (!keys.length) return;
    var jobId = spQueue[keys[0]].job;
    var list = [];
    keys.forEach(function (k) { if (spQueue[k].job === jobId) { list.push(spQueue[k].edit); delete spQueue[k]; } });
    spSaving = true;
    if (statusEl) { statusEl.classList.remove('hidden'); statusEl.textContent = 'Sipariş kaydediliyor…'; }
    fetch('/api/jobs/' + encodeURIComponent(jobId) + '/apply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siparis: list })
    })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        if (!b.ok) throw new Error(b.error || 'Sipariş kaydedilemedi');
        if (state.jobId === jobId && b.downloadUrl && downloadEl) downloadEl.href = b.downloadUrl;
        if (statusEl) statusEl.textContent = 'Sipariş kaydedildi';
      })
      .catch(function (e) {
        if (statusEl) statusEl.textContent = 'Kaydedilemedi: ' + (e.message || e);
        // Ekranda kaydedilmemiş adet kalmasın: sunucudaki değerler yeniden yüklenir
        if (state.jobId === jobId) { state.data.siparis = null; state.loadedSheets['SİPARİŞ'] = false; if (state.tab === 'SİPARİŞ') render(); }
      })
      .then(function () { spSaving = false; flushSpEdits(); });
  }

  var spYdMonth = 0;
  function wireSiparisYd() {
    var sel = document.getElementById('sp-yd-month');
    var fileEl = document.getElementById('sp-yd-file');
    var btn = document.getElementById('sp-yd-btn');
    var info = document.getElementById('sp-yd-info');
    if (!sel || !btn) return;
    sel.addEventListener('change', function () { spYdMonth = Number(sel.value); });
    btn.addEventListener('click', function () {
      var f = fileEl && fileEl.files && fileEl.files[0];
      if (!f) { info.textContent = 'Önce YD Karşılama dosyasını seçin.'; info.className = 'sp-yd-info is-err'; return; }
      var fd = new FormData();
      fd.append('yd', f);
      fd.append('month', sel.value);
      btn.disabled = true;
      info.textContent = 'Yükleniyor…';
      info.className = 'sp-yd-info';
      var jobId = state.jobId;
      fetch('/api/jobs/' + encodeURIComponent(jobId) + '/yd', { method: 'POST', body: fd })
        .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
        .then(function (res) {
          var yd = (res.body && res.body.yd) || {};
          if (!res.ok || !res.body.ok) {
            var none = (yd.unmatched || []).map(function (u) { return u.barkod || u.referans; });
            eslesmeUyar('YD Karşılama dosyası', yd.unmatched);
            throw new Error(((res.body && res.body.error) || 'Yükleme başarısız') + (none.length ? ' Eşleşme bulunamayanlar: ' + none.join(', ') : ''));
          }
          var msg = AYLAR[(yd.months && yd.months[0] || Number(sel.value)) - 1] + ': ' + nf(yd.matched) + ' ürün yazıldı' +
            (yd.prices ? ' · ' + nf(yd.prices) + ' birim fiyat' : '') +
            (yd.testerMatched ? ' · ' + nf(yd.testerMatched) + ' tester' : '') +
            (yd.unmatched && yd.unmatched.length ? ' · ' + nf(yd.unmatched.length) + ' ürün için eşleşme bulunamadı (aşağıda)' : '');
          if (res.body.downloadUrl && downloadEl) downloadEl.href = res.body.downloadUrl;
          return fetch('/api/jobs/' + encodeURIComponent(jobId) + '/sheet/' + encodeURIComponent('SİPARİŞ'))
            .then(function (r) { return r.json(); })
            .then(function (b) {
              state.data.siparis = b.siparis;
              state.data.siparisMeta = b.siparisMeta || null;
              spYdMonth = 0;
              render();
              var i2 = document.getElementById('sp-yd-info');
              if (i2) { i2.textContent = msg; i2.className = 'sp-yd-info ' + (yd.unmatched && yd.unmatched.length ? 'is-err' : 'is-ok'); }
              eslesmeUyar('YD Karşılama dosyası', yd.unmatched);
            });
        })
        .catch(function (e) {
          info.textContent = e.message || String(e);
          info.className = 'sp-yd-info is-err';
        })
        .then(function () { btn.disabled = false; });
    });
  }

  /** Dosya kutusu + düğme: yükler, sonucu bilgi satırına yazar, sekmeyi yeniden çizer */
  function dosyaYukle(o) {
    var btn = document.getElementById(o.btn);
    if (!btn) return;
    btn.addEventListener('click', function () {
      var info = document.getElementById(o.info);
      var yaz = function (t, cls) { var el = document.getElementById(o.info); if (el) { el.textContent = t; el.className = 'sp-yd-info' + (cls ? ' ' + cls : ''); } };
      var f = document.getElementById(o.file).files[0];
      if (!f) { yaz('Önce dosyayı seçin.', 'is-err'); return; }
      var fd = new FormData();
      fd.append(o.alan, f);
      var jobId = state.jobId;
      var tab = state.tab;
      btn.disabled = true;
      yaz('Yükleniyor…');
      fetch('/api/jobs/' + encodeURIComponent(jobId) + '/' + o.alan, { method: 'POST', body: fd })
        .then(function (r) { return r.json(); })
        .then(function (b) {
          if (!b.ok) {
            eslesmeUyar('Stok dosyası', b.stok && b.stok.unmatched);
            throw new Error(b.error || 'Yükleme başarısız');
          }
          if (state.jobId !== jobId) return null;
          if (b.summary) state.summary = b.summary;
          if (b.downloadUrl && downloadEl) downloadEl.href = b.downloadUrl;
          if (b.data && b.data.ozet) state.data.ozet = b.data.ozet;
          state.loadedSheets = {};
          state.data.bayiForecasts = {};
          state.data.lansman = state.data.pricing = state.data.siparis = null;
          if (state.tab !== tab) { render(); return null; }
          return ensureSheetData(tab).then(function () {
            if (state.tab !== tab || state.jobId !== jobId) return;
            renderTabContent(tab);
            var m = o.mesaj(b);
            yaz(m.t, m.hata ? 'is-err' : 'is-ok');
            eslesmeUyar('Stok dosyası', b.stok && b.stok.unmatched);
          });
        })
        .catch(function (e) { yaz(e.message || String(e), 'is-err'); })
        .then(function () { btn.disabled = false; });
      if (info) info.scrollIntoView({ block: 'nearest' });
    });
  }
  function wireSiparisStok() {
    dosyaYukle({
      btn: 'sp-stok-btn', file: 'sp-stok-file', info: 'sp-stok-info', alan: 'stok',
      mesaj: function (b) {
        var s = b.stok;
        var fiyat = s.fiyatYazilan ? ' · ' + nf(s.fiyatYazilan) + ' ürünün fiyatı SRP,WHS’ye yazıldı'
          : ' · dosyada PSF / WHS yok, fiyatlar değişmedi';
        return {
          t: nf(s.matched) + ' ürün, ' + nf(s.testerMatched) + ' tester stoğu güncellendi' + fiyat +
            (s.absent ? ' · dosyada olmayan ' + nf(s.absent) + ' ürünün stoğu 0' : '') +
            (s.digerSektor ? ' · stand / promosyon gibi ' + nf(s.digerSektor) + ' satır atlandı' : '') +
            (s.unmatched.length ? ' · ' + nf(s.unmatched.length) + ' ürün için eşleşme bulunamadı (aşağıda)' : ''),
          hata: s.unmatched.length > 0
        };
      }
    });
  }

  // ---- MAĞAZA DAĞITIM: lansman ürünü × mağaza adetleri ----
  // ---------- Formül çubuğu: LANSMAN, SRP,WHS, ÖZET ----------
  function fxSayi(v) { return Number(v || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 }); }
  function fxArti(list) { return list.filter(function (x) { return x[1]; }).map(function (x) { return (x[0] ? x[0] + ' ' : '') + fxSayi(x[1]); }).join(' + '); }
  function fxTop(list) { return list.reduce(function (t, x) { return t + (Number(x) || 0); }, 0); }

  function fxLansman(rows, listeler, bayiler) {
    var fx = state.data.lansmanFx || {};
    var nokta = fx.nokta || {};
    var META = ['Durum', 'Lansman Tarihi', 'AKS', 'Comm Line', 'Product Hierarchy', 'Ürün', 'K/E/U', 'Barkod-1', 'Referans-1', 'Barkod-2', 'Referans-2'];
    var ilk = 13 + bayiler.length + 2;
    fxBasla('.lansman-sheet-wrap', {
      satirlar: 'tbody tr, tfoot tr',
      sabitSon: 'thead th.frz-last',
      urun: function (tr) { var u = tr.querySelector('td.urun, .lansman-tot-label'); return u ? u.textContent : ''; },
      ac: function (td) {
        if (td.classList.contains('lansman-si-ro')) { lansmanOranAc(td.getAttribute('data-ref')); return true; }
        var i = td.querySelector('input:not(:disabled)');
        if (!i) return false;
        i.focus();
        return true;
      },
      anlat: function (td, tr, c) {
        var liste = listeler[tr.getAttribute('data-fxl')];
        var ref = tr.getAttribute('data-fxr');
        var r = ref ? rows.filter(function (x) { return x.ref === ref; })[0] : null;
        var i = c - ilk;
        var m = i % 12 + 1;
        var blok = Math.floor(i / 24);
        var para = i % 24 >= 12;
        var b = blok ? bayiler[blok - 1] : 'TOTAL';
        var ad = i >= 0 ? b + ' ' + AYLAR[m - 1] + ' Sell In ' + (para ? 'T/O' : 'adet') : c === 11 ? 'Lansman Adet' : c === 12 ? 'Dağıtılacak (%80)' : '';
        if (liste) {
          if (!ad) return {};
          return { ad: ad, formul: nf(liste.length) + ' ürünün toplamı', sayi: '', not: '', calc: fxTop(liste.map(function (x) {
            if (c === 11) return x.adet;
            if (c === 12) return lansmanDagitilacak(x);
            var kaynak = blok ? ((para ? x.byBayiMonthTo : x.byBayiMonth) || {})[b] : para ? x.totalTo : x.totalUnit;
            return (kaynak || {})[m];
          })) };
        }
        if (!r) return {};
        if (c < META.length) return ArconFormul.bilgi(META[c], c === 1 ? 'Elle değiştirilebilir (ürün gecikirse)' : td.textContent);
        if (c === 11) return ArconFormul.bilgi(ad, 'SİP. ÖZET’teki sipariş adedi (yoksa lansman dosyasındaki)', 'Bayilere ' + nf(r.dagitilan) + ', depoda ' + nf(r.depo));
        if (c === 12) {
          var d = lansmanDagitilacak(r);
          if (!(r.eligible || []).length) return ArconFormul.bilgi(ad, 'Hiçbir bayi seçili değil: dağıtım yok');
          return { ad: ad, formul: 'Yuvarla(Lansman Adet × %' + fxSayi(r.ratio * 100) + ')', sayi: nf(r.adet) + ' × ' + fxSayi(r.ratio), ham: r.adet * r.ratio, calc: Math.round(r.adet * r.ratio), not: 'Kalan ' + nf(r.adet - d) + ' depoda' };
        }
        if (c < 13 + bayiler.length) {
          var tb = bayiler[c - 13];
          return ArconFormul.bilgi(tb, (r.eligible || []).indexOf(tb) >= 0 ? 'İşaretli: bu bayiye dağıtılıyor' : 'İşaretsiz: bu bayiye dağıtılmıyor, payı diğerlerine geçer');
        }
        if (c === ilk - 2) return ArconFormul.bilgi('Min. Adet / Mağaza', 'Elle girilir');
        if (c === ilk - 1) return ArconFormul.bilgi('Tahmin %', 'Lansmandan sonraki ayların oranları; “Oranlar” düğmesinden değişir');

        if (!blok) {
          var src = (para ? r.byBayiMonthTo : r.byBayiMonth) || {};
          var parca = bayiler.map(function (x) { return [x, (src[x] || {})[m]]; });
          return { ad: ad, formul: 'Bayilerin toplamı', sayi: fxArti(parca), calc: fxTop(parca.map(function (x) { return x[1]; })), not: '' };
        }
        var v = ((r.byBayiMonth || {})[b] || {})[m] || 0;
        if (para) {
          var w = (r.whs || {})[m] || 0;
          return { ad: ad, formul: 'Adet × ' + AYLAR[m - 1] + ' WHS × (1 − %' + fxSayi(fx.siD * 100) + ')', sayi: nf(v) + ' × ' + fxSayi(w) + ' × ' + fxSayi(1 - fx.siD), calc: v * w * (1 - fx.siD), not: '' };
        }
        if (m < r.ay) return ArconFormul.bilgi(ad, 'Lansmandan önce dağıtım yok');
        if ((r.eligible || []).indexOf(b) < 0) return ArconFormul.bilgi(ad, b + ' seçili değil: dağıtım yok');
        var nTop = fxTop(r.eligible.map(function (x) { return nokta[x]; }));
        var pay = nTop ? (nokta[b] || 0) / nTop : 1 / r.eligible.length;
        var payF = nTop ? ' × ' + b + ' mağaza sayısı ÷ toplam mağaza' : ' ÷ bayi sayısı';
        var payS = nTop ? ' × ' + nf(nokta[b] || 0) + ' ÷ ' + nf(nTop) : ' ÷ ' + nf(r.eligible.length);
        var oran = m === r.ay ? null : ((r.ratioByBayi || {})[b] || {})[m] || 0;
        var ozel = oran != null && ((r.ratioBayiManual || {})[b] || {})[m];
        if (oran === 0) return ArconFormul.bilgi(ad, 'Tahmin oranı %0', m === r.ay + 1 ? 'Lansmandan sonraki ay: bayide ürün var' : '');
        var taban = m === r.ay ? r.dagitilan : ozel ? r.adet * oran : Math.round(r.adet * oran);
        var ham = taban * pay;
        var x = {
          ad: ad, ham: ham, ok: true, calc: Math.abs(ham - v) < 1 ? v : Math.round(ham),
          formul: (m === r.ay ? 'Dağıtılacak adet' : 'Aylık adet') + payF, sayi: fxSayi(taban) + payS,
          not: m === r.ay ? '' : 'Aylık adet = ' + nf(r.adet) + ' × %' + fxSayi(oran * 100) + (ozel ? ' (bu bayiye özel oran)' : '')
        };
        if (ham !== v) x.not += (x.not ? '; tam' : 'Tam') + ' adede yuvarlanır' + (ozel ? '' : ', toplam korunur');
        return x;
      }
    });
  }

  function fxSrp(zam) {
    var META = ['Durum', 'Lansman Tarihi', 'AKS', 'Ürün', 'K/E/U', 'Barkod-1', 'Referans-1', 'ABC'];
    fxBasla('.srp-sheet-wrap', {
      satirlar: 'tbody tr',
      sabitSon: 'thead tr:first-child th:nth-child(4)',
      urun: function (tr) { var u = tr.querySelector('td.urun'); return u ? u.textContent : ''; },
      ac: function (td) { var i = td.querySelector('input'); if (!i) return false; i.focus(); return true; },
      anlat: function (td, tr, c) {
        if (!tr.getAttribute('data-srp-ref')) return {};
        if (c < 8) return ArconFormul.bilgi(META[c], c === 7 ? td.textContent + ' sınıfı: ürünün satış cirosundaki payına göre (Pareto)' : td.textContent);
        var kind = c < 21 ? 'psf' : 'whs';
        var K = kind.toUpperCase();
        var m = (c - 8) % 13;
        var baz = Number(tr.querySelector('td[data-' + kind + '-base]').getAttribute('data-' + kind + '-base')) || 0;
        if (!m) return ArconFormul.bilgi('2026 ' + K, 'Zamdan önceki liste fiyatı');
        var ad = AYLAR[m - 1] + ' ' + K;
        var inp = tr.querySelector('input.srp-lp[data-lp="' + kind + '"]');
        var bas = inp ? Number(inp.getAttribute('data-start')) || 0 : 1;
        var elle = inp ? Number(String(inp.value || '').replace(',', '.')) || 0 : 0;
        if (inp && m === bas) return ArconFormul.bilgi(ad, elle ? 'Lansman ayı: elle girilen ilk fiyat' : 'Lansman ayı: ilk fiyatı elle girin' + (baz ? ' (girilmezse 2026 ' + K + ': ' + fxSayi(baz) + ')' : ''));
        if (inp && m < bas) return ArconFormul.bilgi(ad, 'Lansmandan önce fiyat yok');
        if (!inp && !td.textContent && baz) return ArconFormul.bilgi(ad, 'Ürün bu yıl satışta değil: fiyat yok');
        var z = srpChain(bas, elle || baz, zam);
        var once = m === bas ? baz : z[m - 1];
        var onceAd = m === bas ? '2026 ' + K : AYLAR[m - 2] + ' ' + K;
        var f = m === zam.m1 ? zam.f1 : m === zam.m2 ? zam.f2 : 0;
        if (!f) return { ad: ad, formul: onceAd + ' ile aynı (bu ay zam yok)', sayi: '', calc: once, not: '' };
        return { ad: ad, formul: 'Yuvarla(' + onceAd + ' × (1 + %' + fxSayi((f - 1) * 100) + ' zam))', sayi: fxSayi(once) + ' × ' + f.toLocaleString('tr-TR', { maximumFractionDigits: 4 }), ham: once * f, ok: true, calc: z[m], not: '' };
      }
    });
  }

  /** ÖZET: iki tablo (T/O, UNIT) tek çubuğu paylaşır */
  function fxOzet(oz, box) {
    var AD = { sellIn: 'SELL-IN', lansman: 'LANSMAN', sellOut: 'SELL-OUT' };
    var bayiler = ozetBayiler();
    var secimler = [];
    [].forEach.call(box.querySelectorAll('table.ozet-sheet'), function (table) {
      secimler.push(ArconFormul.secim({
        wrap: box, table: table, bar: gridEl.querySelector('.fx-bar'), satirlar: 'tbody tr',
        kayma: function (tr) { return tr.hasAttribute('data-k') && !tr.querySelector('.ozet-bayi') ? 1 : 0; },
        urun: function (tr) { return tr.hasAttribute('data-k') ? [tr.getAttribute('data-a'), tr.getAttribute('data-b')].filter(Boolean).join(' · ') || 'GENEL TOPLAM' : ''; },
        secildi: function () { secimler.forEach(function (s) { if (s.table !== table) s.birak(); }); },
        anlat: function (td, tr, c) {
          var k = tr.getAttribute('data-k');
          if (!k || c < 2) return { formul: c ? '' : td.textContent.replace(/^[▸▾] /, '') };
          var l = tr.getAttribute('data-l'), a = tr.getAttribute('data-a'), b = tr.getAttribute('data-b');
          var m = c - 1;
          var ay = m > 12 ? 'Yıl toplamı' : AYLAR[m - 1];
          var ad = AD[l] + ' ' + (k === 'to' ? 'T/O' : 'adet') + ' · ' + ay;
          var A = (oz.aks || []).filter(function (x) { return x.aks === a; })[0];
          var deger = function (kok, bayi, mm) { return Number((((kok[k] || {})[bayi] || {})[l] || {})[mm]) || 0; };
          var not = l === 'sellIn' ? 'Lansman hariç, ayrı satırda' : '';
          var parca;
          if (m > 12) {
            parca = AYLAR.map(function (_x, i) { return ['', deger(a ? A : oz, b || 'TOTAL', i + 1)]; });
            return { ad: ad, formul: 'Ocak–Aralık toplamı', sayi: fxOzetArti(parca), ham: fxTop(parca.map(function (x) { return Math.round(x[1]); })), calc: fxTop(parca.map(function (x) { return x[1]; })), not: not };
          }
          if (a && b) return ArconFormul.bilgi(ad, l === 'lansman' ? 'LANSMAN ekranında ' + b + ' için ' + a + ' ürünlerinin ' + ay + ' toplamı'
            : b + ' ekranında ' + a + ' ürünlerinin ' + ay + ' ' + (l === 'sellIn' ? 'Sell In' : 'Sell Out') + ' Forecast toplamı', not);
          if (b) parca = (oz.aks || []).map(function (x) { return [x.aks, deger(x, b, m)]; });
          else parca = bayiler.map(function (x) { return [x, deger(a ? A : oz, x, m)]; });
          return { ad: ad, formul: b ? 'AKS’lerin toplamı' : 'Bayilerin toplamı', sayi: fxOzetArti(parca), ham: fxTop(parca.map(function (x) { return Math.round(x[1]); })), calc: fxTop(parca.map(function (x) { return x[1]; })), not: not };
        }
      }));
      secimler[secimler.length - 1].table = table;
    });
  }
  /** ÖZET ekranı kuruşsuz gösterir */
  function fxOzetArti(parca) { return fxArti(parca.map(function (x) { return [x[0], Math.round(x[1])]; })); }

  function fxMagaza(gruplar, rows) {
    var META = ['Ürün', 'Referans', 'Lansman Ayı', 'Min. Adet / Mağaza', 'Toplam'];
    var kolon = [];
    gruplar.forEach(function (g) { g.magazalar.forEach(function (m, i) { kolon.push({ g: g, m: m, i: i }); }); });
    var topla = function (l) { return l.reduce(function (a, b) { return a + b; }, 0); };
    var ondalik = function (v) { return v.toLocaleString('tr-TR', { maximumFractionDigits: 2 }); };
    fxBasla('.mg-wrap', {
      satirlar: 'tbody tr, tfoot tr',
      sabitSon: 'thead tr:first-child th:first-child',
      urun: function (tr) { return tr.cells[0].textContent; },
      anlat: function (td, tr, c) {
        var r = tr.parentNode.tagName === 'TBODY' ? rows[tr.sectionRowIndex] : null;
        var k = kolon[c - META.length];
        var ad = k ? (k.g.listeYok ? k.g.bayi : k.m.ad) : META[c];
        if (!r) {
          if (c < 4) return {};
          return { ad: ad, formul: nf(rows.length) + ' ürünün toplamı', sayi: '', calc: topla(rows.map(function (x) { return k ? x.dagitim[k.g.bayi][k.i] : x.toplam; })), not: '' };
        }
        if (c === 4) {
          return {
            ad: ad, formul: 'Bayilere verilen lansman adetlerinin toplamı',
            sayi: gruplar.map(function (g) { return g.bayi + ' ' + nf(topla(r.dagitim[g.bayi])); }).join(' + '),
            calc: topla(gruplar.map(function (g) { return topla(r.dagitim[g.bayi]); })),
            not: r.adet ? 'Lansman adedi ' + nf(r.adet) + ', bayilere verilen %' + ondalik(r.toplam / r.adet * 100) : ''
          };
        }
        if (!k) return ArconFormul.bilgi(ad, td.textContent);
        var pay = r.dagitim[k.g.bayi];
        var adet = topla(pay);
        if (k.g.listeYok) return { ad: ad, formul: 'Bayinin lansman adedinin tamamı (mağaza listesi yok)', sayi: '', calc: adet, not: '' };
        if (!adet) return ArconFormul.bilgi(ad, k.g.bayi + ' bu ürünü almıyor');
        var ag = k.g.magazalar.map(function (m) { return m.agirlik || 0; });
        var agTop = topla(ag);
        var n = k.g.magazalar.length;
        var ham = agTop ? adet * ag[k.i] / agTop : adet / n;
        // Tam sayıya bölününce artan adetler
        var artan = adet - topla(k.g.magazalar.map(function (_m, j) { return Math.floor(agTop ? adet * ag[j] / agTop : adet / n); }));
        return {
          ad: ad,
          formul: agTop ? k.g.bayi + ' adedi × mağaza ağırlığı ÷ ağırlık toplamı' : k.g.bayi + ' adedi ÷ mağaza sayısı',
          sayi: agTop ? nf(adet) + ' × ' + ondalik(ag[k.i]) + ' ÷ ' + ondalik(agTop) : nf(adet) + ' ÷ ' + nf(n),
          ham: ham, ok: true, calc: pay[k.i],
          not: artan ? (agTop ? 'Artan ' + nf(artan) + ' adet küsuratı en büyük mağazalara 1’er verildi' : 'Artan ' + nf(artan) + ' adet ilk ' + nf(artan) + ' mağazaya 1’er verildi') : ''
        };
      }
    });
  }

  function renderMagaza() {
    var d = state.data.magaza || { gruplar: [], rows: [] };
    var rows = d.rows.filter(matchFilter);
    var toplam = {};
    var top = 0;
    var body = rows.map(function (r) {
      top += r.toplam;
      return '<tr class="mg-row"><td class="mg-urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td><td class="mg-ref">' + esc(r.ref) + '</td><td>' + esc(AYLAR[r.ay - 1]) + '</td>' +
        '<td class="num">' + (r.minAdet ? nf(r.minAdet) : '-') + '</td><td class="num mg-top">' + nf(r.toplam) + '</td>' +
        d.gruplar.map(function (g, gi) {
          return r.dagitim[g.bayi].map(function (v, i) {
            var k = gi + '|' + i;
            toplam[k] = (toplam[k] || 0) + v;
            return '<td class="num' + (i ? '' : ' mg-sep') + '">' + (v ? nf(v) : '-') + '</td>';
          }).join('');
        }).join('') + '</tr>';
    }).join('');
    var h1 = d.gruplar.map(function (g) {
      return '<th class="mg-sep" colspan="' + g.magazalar.length + '">' + esc(g.bayi) + (g.listeYok ? '' : ' · ' + nf(g.magazalar.length) + ' mağaza') + '</th>';
    }).join('');
    var h2 = d.gruplar.map(function (g) {
      return g.magazalar.map(function (m, i) {
        return '<th class="mg-mag' + (i ? '' : ' mg-sep') + '" title="' + esc([m.kod, m.firma, m.sehir].filter(Boolean).join(' · ')) + '">' + esc(m.ad) + '</th>';
      }).join('');
    }).join('');
    var foot = d.gruplar.map(function (g, gi) {
      return g.magazalar.map(function (_m, i) { return '<td class="num' + (i ? '' : ' mg-sep') + '">' + nf(toplam[gi + '|' + i] || 0) + '</td>'; }).join('');
    }).join('');
    var bar = state.readOnly ? '' :
      '<div class="sp-bars"><div class="sp-yd-bar"><div class="sp-yd-title">Mağaza listesi yükle</div>' +
      '<label><input id="mg-file" type="file" accept=".xlsx,.xls,.csv" aria-label="Mağaza listesi dosyası"></label>' +
      '<button type="button" id="mg-btn" class="btn btn-dark">Listeyi işle</button><div class="sp-yd-info" id="mg-info"></div></div></div>';
    gridEl.innerHTML = '<div class="lansman-chrome"><div class="bayi-logo">ARCON <span class="bayi-star" aria-hidden="true">★</span></div>' + bar + '</div>' +
      (d.rows.length
        ? ArconFormul.CUBUK + '<div class="mg-wrap"><table class="mg-sheet"><thead><tr><th rowspan="2">ÜRÜN</th><th rowspan="2">REFERANS</th><th rowspan="2">LANSMAN AYI</th><th rowspan="2">MİN. ADET<br>/ MAĞAZA</th><th rowspan="2">TOPLAM</th>' + h1 + '</tr><tr>' + h2 + '</tr></thead>' +
          '<tbody>' + body + '</tbody><tfoot><tr><td>GENEL TOPLAM</td><td></td><td></td><td></td><td class="num">' + nf(top) + '</td>' + foot + '</tr></tfoot></table></div>'
        : '<p class="status">Bu yıl dağıtılacak lansman ürünü yok.</p>');
    if (rowCountEl) rowCountEl.textContent = nf(rows.length) + ' lansman ürünü · lansman ayında mağazalara giden adet';
    if (d.rows.length) fxMagaza(d.gruplar, rows);
    dosyaYukle({
      btn: 'mg-btn', file: 'mg-file', info: 'mg-info', alan: 'magaza',
      mesaj: function (b) { return { t: nf(b.magazaSayisi) + ' mağaza yüklendi' + (b.agirlikli ? ', ' + nf(b.agirlikli) + ' tanesinde ağırlık var' : ', ağırlık kolonu yok: eşit bölündü') }; }
    });
  }

  // ---- SİP. ÖZET: solda sipariş satırları, sağda aylık Euro tablosu (Excel'deki gibi) ----
  function renderSipOzet() {
    var rows = state.data.sipOzet || [];
    var kisa = AYLAR.map(function (a) { return a.slice(0, 3); });
    var ayYil = function (v) {
      var m = String(v || '').match(/^(\d{4})-(\d{2})/);
      return m ? kisa[+m[2] - 1] + '-' + m[1].slice(2) : (v || '-');
    };
    var eur = function (v) { return v ? '€ ' + Number(v).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) : '-'; };
    var shown = 0;
    var topAdet = 0;
    var topEuro = 0;
    var gorunen = rows.filter(matchFilter);
    var body = gorunen.map(function (r) {
      shown++;
      topAdet += Number(r.adet) || 0;
      topEuro += Number(r.euro) || 0;
      return '<tr><td class="so-ay">' + esc(ayYil(r.faturaAy)) + '</td><td>' + esc(ayYil(r.ocd)) + '</td><td class="so-ref">' + esc(r.ref) + '</td><td>' + esc(r.barkod) + '</td>' +
        '<td class="so-urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td><td class="so-sol">' + esc(r.sektor) + '</td><td class="so-sol">' + esc(r.sektor1) + '</td>' +
        '<td class="num so-exw">' + esc(Number(r.exwork || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })) + '</td>' +
        '<td class="num">' + (r.adet ? nf(r.adet) : '-') + '</td><td class="num">' + eur(r.euro) + '</td></tr>';
    }).join('');
    var ts = 0;
    var tp = 0;
    var hucre = function (s, p) {
      return '<td class="num">' + eur(s) + '</td><td class="num">' + eur(p) + '</td><td class="num so-ayrac">-</td><td class="num">-</td><td class="num so-ayrac">-</td><td class="num">-</td>' +
        '<td class="num so-ayrac">' + eur(s) + '</td><td class="num">' + eur(p) + '</td></tr>';
    };
    var ozet = state.summary || {};
    var yy = String(ozet.donem || '').slice(-2);
    var aylik = (state.data.sipOzetAylik || []).map(function (a, i) {
      ts += a.saleable;
      tp += a.posm;
      return '<tr><td class="so-ay">' + kisa[i] + '-' + esc(yy) + '</td>' + hucre(a.saleable, a.posm);
    }).join('');
    gridEl.innerHTML = ArconFormul.CUBUK + '<div class="so-iki"><div class="so-wrap so-wrap-liste"><table class="so-sheet"><thead><tr><th>Faturalama<br>Ayı</th><th>OCD</th><th>Referans</th><th>Barkod</th><th>Ürün Adı</th><th>Sektör</th><th>Sektör1</th><th>Exwork</th><th>Adet</th><th>Euro</th></tr></thead>' +
      '<tbody>' + body + '</tbody><tfoot><tr><td colspan="8" class="so-sol">GENEL TOPLAM</td><td class="num">' + nf(topAdet) + '</td><td class="num">' + eur(topEuro) + '</td></tr></tfoot></table></div>' +
      '<div class="so-wrap so-wrap-ay"><table class="so-sheet"><thead><tr><th>' + esc(ozet.brand || '') + '</th><th>Lansman<br>Saleable</th><th>Lansman<br>POSM</th><th class="so-ayrac">Marka<br>Saleable</th><th>Marka<br>Tester</th><th class="so-ayrac">Safety<br>Saleable</th><th>Safety<br>Tester</th><th class="so-ayrac">Toplam<br>Saleable</th><th>Toplam<br>POSM</th></tr></thead>' +
      '<tbody>' + aylik + '</tbody><tfoot><tr><td class="so-ay">Toplam</td>' + hucre(ts, tp) + '<tr><td colspan="7" class="so-sol">GENEL TOPLAM</td><td colspan="2" class="num so-ayrac">' + eur(ts + tp) + '</td></tr></tfoot></table></div></div>';
    if (rowCountEl) rowCountEl.textContent = nf(shown) + ' / ' + nf(rows.length) + ' satır · sipariş özeti';
    fxSipOzet(rows, gorunen, kisa, yy);
  }

  /** İki tablo tek formül çubuğunu paylaşır: birinde seçim yapılınca diğerininki kalkar */
  function fxSipOzet(rows, gorunen, kisa, yy) {
    var s = function (v) { return Number(v || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 }); };
    var top = function (list, k) { return list.reduce(function (t, r) { return t + (Number(r[k]) || 0); }, 0); };
    var arti = function (list) { return list.map(s).join(' + '); };
    var bar = gridEl.querySelector('.fx-bar');
    var LISTE = ['Faturalama Ayı', 'OCD', 'Referans', 'Barkod', 'Ürün Adı', 'Sektör', 'Sektör1', 'Exwork', 'Adet', 'Euro'];
    var liste = ArconFormul.secim({
      wrap: gridEl.querySelector('.so-wrap-liste'), bar: bar, satirlar: 'tbody tr, tfoot tr',
      urun: function (tr) { var u = tr.querySelector('.so-urun'); return u ? u.textContent : 'GENEL TOPLAM'; },
      secildi: function () { ay.birak(); },
      anlat: function (td, tr, c) {
        var r = tr.parentNode.tagName === 'TBODY' ? gorunen[tr.sectionRowIndex] : null;
        if (!r) return c < 8 ? {} : { ad: LISTE[c], formul: nf(gorunen.length) + ' satırın ' + LISTE[c] + ' toplamı', sayi: '', calc: top(gorunen, c === 8 ? 'adet' : 'euro'), not: '' };
        if (c === 9) return { ad: 'Euro', formul: 'Adet × Exwork', sayi: s(r.adet) + ' × ' + s(r.exwork) + ' €', calc: r.adet * r.exwork, not: '' };
        return ArconFormul.bilgi(LISTE[c], td.textContent ? td.textContent + '   (sipariş özeti dosyasından)' : 'Dosyada boş');
      }
    });
    var AYLIK = ['', 'Lansman Saleable', 'Lansman POSM', 'Marka Saleable', 'Marka Tester', 'Safety Saleable', 'Safety Tester', 'Toplam Saleable', 'Toplam POSM'];
    var aylar = state.data.sipOzetAylik || [];
    var ay = ArconFormul.secim({
      wrap: gridEl.querySelector('.so-wrap-ay'), bar: bar, satirlar: 'tbody tr, tfoot tr',
      urun: function (tr) { return tr.cells[0].textContent; },
      secildi: function () { liste.birak(); },
      anlat: function (_td, tr, c) {
        var i = tr.parentNode.tagName === 'TBODY' ? tr.sectionRowIndex : -1;
        var ts = top(aylar, 'saleable');
        var tp = top(aylar, 'posm');
        if (i < 0 && tr.sectionRowIndex === 1) return c < 7 ? {} : { ad: '', formul: 'Toplam Saleable + Toplam POSM', sayi: arti([ts, tp]), calc: ts + tp, not: '' };
        if (!c) return {};
        var ad = AYLIK[c];
        if (c >= 3 && c <= 6) return ArconFormul.bilgi(ad, 'Veri yok: Excel’de de boş');
        var k = c === 1 || c === 7 ? 'saleable' : 'posm';
        if (i < 0) return { ad: ad, formul: 'Ocak–Aralık toplamı', sayi: arti(aylar.map(function (a) { return a[k]; }).filter(Boolean)), calc: k === 'saleable' ? ts : tp, not: '' };
        var v = aylar[i][k];
        if (c > 6) return { ad: ad, formul: k === 'saleable' ? 'Lansman Saleable + Marka Saleable + Safety Saleable' : 'Lansman POSM + Marka Tester + Safety Tester', sayi: arti([v, 0, 0]), calc: v, not: '' };
        // Ayın satırları sektöre göre toplanıp gösterilir
        var sek = {};
        var n = 0;
        var on = '20' + yy + '-' + String(i + 1).padStart(2, '0');
        rows.forEach(function (r) {
          var sal = r.sektor1 === 'SALEABLE';
          if (String(r.faturaAy).slice(0, 7) !== on || (k === 'saleable') !== sal || !(sal || /POSM/.test(r.sektor1))) return;
          sek[r.sektor] = (sek[r.sektor] || 0) + r.euro;
          n++;
        });
        return {
          ad: ad, formul: 'Faturalama Ayı = ' + kisa[i] + '-' + yy + ' ve Sektör1 = ' + (k === 'saleable' ? 'SALEABLE' : 'POSM') + ' olan satırların Euro toplamı',
          sayi: Object.keys(sek).map(function (x) { return x + ' ' + s(sek[x]); }).join(' + '),
          calc: Object.keys(sek).reduce(function (t, x) { return t + sek[x]; }, 0), not: n ? n + ' satır' : 'Bu ayda satır yok'
        };
      }
    });
  }

})();
