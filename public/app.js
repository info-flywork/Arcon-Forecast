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
    if (!opts.keepTab) state.tab = 'ÖZET';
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

  function updateSonucChrome(payload) {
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
    }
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
      indexes.push({
        bayi: d.bayi,
        ref: d.ref,
        index: d.value === '' ? null : Number(d.value)
      });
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
   */
  function recalcBayiRowLocal(row, indexVal, bayi) {
    if (!row) return;
    var diger = isDigerName(bayi);
    var ytdEnd = Number((state.summary && state.summary.ytdEndMonth) || 12);
    var durum = String(row.durum || '').trim().toLocaleUpperCase('tr-TR');
    var isAktif = durum === 'AKTİF' || durum === 'AKTIF';
    var isL = durum === 'L' || durum === 'LANSMAN' || !!row.lansman;
    var cleared = indexVal == null || indexVal === '';
    var idx = cleared ? 0 : Number(indexVal);
    if (!cleared && !Number.isFinite(idx)) return;
    if (cleared) {
      row.indexOverride = null;
      row.index = null;
    } else {
      row.indexOverride = idx;
      row.index = idx;
    }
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
      var soA = Number(mon.soA) || 0;
      var siA = Number(mon.siA) || 0;
      // DİĞER: SO yok → SI forecast = ROUND(SI actual × index/100); diğer bayiler: SI = SO
      var soF = (!diger && isAktif) ? Math.round((soA * idx) / 100) : 0;
      var siF = diger
        ? (isAktif ? Math.round((siA * idx) / 100) : 0)
        : (isL ? 0 : soF);
      mon.soF = soF;
      mon.siF = siF;
      mon.soFc = Math.round(soF * soPrice * 100) / 100;
      mon.siFc = Math.round(siF * siPrice * 100) / 100;
      if (m <= ytdEnd) {
        soFYtd += soF;
        siFYtd += siF;
        soFcYtd += mon.soFc;
        siFcYtd += mon.siFc;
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

  function moneyLocal(x) {
    var n = Number(x);
    if (!n) return '';
    return n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /**
   * Excel video: P=300 yazılınca SO UNIT / SO T/O / SI UNIT / SI T/O
   * tüm YTD+12 ay Forecast hücreleri + blok Index (Fc/Act×100) güncellenir.
   */
  function patchBayiRowForecastDom(bayi, ref, indexVal) {
    if (!gridEl) return;
    var inp = null;
    var inputs = gridEl.querySelectorAll('input.cell-edit[data-kind="index"]');
    for (var ii = 0; ii < inputs.length; ii++) {
      if (inputs[ii].getAttribute('data-ref') === String(ref) &&
          inputs[ii].getAttribute('data-bayi') === String(bayi)) {
        inp = inputs[ii];
        break;
      }
    }
    var tr = inp && inp.closest('tr');
    if (!tr) return;
    var row = findBayiRowLocal(bayi, ref);
    if (!row) return;
    var hasIdx = indexVal != null && indexVal !== '' && Number.isFinite(Number(indexVal));
    var tdIdx = inp.parentNode;
    if (tdIdx) tdIdx.classList.toggle('bayi-idx-empty', !hasIdx);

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
  }

  function applyIndexLocalAndRefresh(bayi, ref, rawValue, keepFocus) {
    var row = findBayiRowLocal(bayi, ref);
    if (!row) return;
    state.draft.indexes[draftIndexKey(bayi, ref)] = {
      bayi: bayi, ref: ref, value: rawValue == null ? '' : String(rawValue)
    };
    if (rawValue === '' || rawValue == null) {
      row.indexOverride = null;
    } else {
      recalcBayiRowLocal(row, rawValue, bayi);
    }
    // Tam tablo redraw yok → sayfa başına zıplamaz
    patchBayiRowForecastDom(bayi, ref, rawValue);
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
  var indexPersistQueued = null; // busy iken son değer kaybolmasın (50→250 yarışı)

  function persistIndexToServer(bayi, ref, rawValue) {
    if (!state.jobId || state.readOnly) return Promise.resolve();
    if (!bayi || !ref) return Promise.resolve();
    var indexVal = rawValue === '' || rawValue == null ? null : Number(rawValue);
    if (indexVal != null && !Number.isFinite(indexVal)) return Promise.resolve();

    // Önceki istek bitmeden yeni rakam gelirse kuyruğa al (yazarken 50 kalıp 250’nin düşmesi)
    if (indexApplyBusy) {
      indexPersistQueued = { bayi: bayi, ref: ref, rawValue: rawValue };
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
      body: JSON.stringify({ indexes: [{ bayi: bayi, ref: ref, index: indexVal }] })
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
        delete state.draft.indexes[draftIndexKey(bayi, ref)];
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
          var row = findBayiRowLocal(bayi, ref);
          // Sunucu cevabı otoritedir (DİĞER SI, TOTAL karması dahil) — yerel yeniden hesap yok,
          // sadece input senkronu için indexOverride set edilir
          if (row && indexVal != null) {
            row.indexOverride = indexVal;
          }
          patchBayiRowForecastDom(bayi, ref, indexVal);
          var inpEl = null;
          var inps = gridEl.querySelectorAll('input.cell-edit[data-kind="index"]');
          for (var i = 0; i < inps.length; i++) {
            if (inps[i].getAttribute('data-ref') === String(ref) &&
                inps[i].getAttribute('data-bayi') === String(bayi)) {
              inpEl = inps[i];
              break;
            }
          }
          if (inpEl) inpEl.value = indexVal == null ? '' : String(indexVal);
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
        if (indexPersistQueued) {
          var q = indexPersistQueued;
          indexPersistQueued = null;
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
        var src = a.source === 'cached' ? 'kilitli' : (a.source === 'forced' ? 'zorla yenilendi' : 'yenilendi');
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
    return ['ÖZET', 'TOTAL'].concat(ordered, ['LANSMAN', 'SRP,WHS', 'SİPARİŞ', 'SİP. ÖZET']);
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
    if (tab === 'SRP,WHS') return state.data.pricing == null;
    if (tab === 'SİPARİŞ') return state.data.siparis == null;
    if (tab === 'SİP. ÖZET') return state.data.sipOzet == null;
    return !(state.data.bayiForecasts && state.data.bayiForecasts[tab]);
  }

  function applySheetPayload(tab, body) {
    if (!state.data.bayiForecasts) state.data.bayiForecasts = {};
    if (tab === 'LANSMAN' && body.lansman) state.data.lansman = body.lansman;
    else if (tab === 'SRP,WHS' && body.pricing) state.data.pricing = body.pricing;
    else if (tab === 'SİPARİŞ' && body.siparis) state.data.siparis = body.siparis;
    else if (tab === 'SİP. ÖZET' && body.sipOzet) state.data.sipOzet = body.sipOzet;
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
  function renderBayi(bayi) {
    var rows = (state.data.bayiForecasts[bayi] || []);
    var fy = (state.summary && state.summary.donem)
      ? Number(String(state.summary.donem).split('/')[1])
      : 2027;
    var by = fy - 1;
    var prior = by - 1;
    var asOf = asOfMonth();
    var ytdEnd = Number((state.summary && state.summary.ytdEndMonth) || 12);
    var ytdRange = 'Oca–' + AYLAR[Math.max(0, ytdEnd - 1)].slice(0, 3) + ' ' + by + ' vs ' + prior;
    var shown = 0;
    var body = '';
    var lastLine = null;
    var metaCols = 12;
    var block = 5; // Act26 | Fc27 | Idx | Act27 | Idx
    var sectionCols = 13 * block; // YTD + 12 ay
    var sections = [
      { label: 'SELL OUT UNIT', a: 'soA', f: 'soF', af: 'soAf', cls: 'bayi-sec-so-unit', cell: '', money: false },
      { label: 'SELL OUT T/O', a: 'soAc', f: 'soFc', af: null, cls: 'bayi-sec-so-to', cell: 'bayi-to', money: true },
      { label: 'SELL IN UNIT', a: 'siA', f: 'siF', af: 'siAf', cls: 'bayi-sec-si-unit', cell: 'bayi-si', money: false },
      { label: 'SELL IN T/O', a: 'siAc', f: 'siFc', af: null, cls: 'bayi-sec-si-to', cell: 'bayi-si-to', money: true }
    ];
    var totalCols = metaCols + sectionCols * sections.length;

    function money(x) {
      var n = Number(x);
      if (!n) return '';
      return n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    function idxFyCell(forecast, actualFy) {
      if (!forecast) return '-';
      if (!actualFy) return '';
      return nf(Math.round((Number(actualFy) || 0) / forecast * 100));
    }
    function fiveBlock(vals, cellClass, asMoney) {
      var cls = cellClass ? (' ' + cellClass) : '';
      var fmt = asMoney ? money : nf;
      var a = vals.a || 0;
      var f = vals.f || 0;
      var af = vals.af || 0;
      // Excel: blok Index = Forecast/Actual×100 (Forecast Index P sütunu ayrı)
      return '<td class="num bayi-a' + cls + '">' + (a ? fmt(a) : '') + '</td>' +
        '<td class="num bayi-f' + cls + '">' + (f ? fmt(f) : '') + '</td>' +
        '<td class="num bayi-i' + cls + '">' + esc(periodIndexTxt(f, a)) + '</td>' +
        '<td class="num bayi-af' + cls + '">' + (af ? fmt(af) : '') + '</td>' +
        '<td class="num bayi-i' + cls + '">' + esc(idxFyCell(f, af)) + '</td>';
    }
    function sectionCells(r, ytd, fcIdx, sec) {
      var html = fiveBlock({
        a: ytd[sec.a],
        f: ytd[sec.f],
        af: sec.af ? ytd[sec.af] : 0,
        grey: r.grey
      }, sec.cell, sec.money);
      for (var mi = 1; mi <= 12; mi++) {
        var mon = r.months[mi] || {};
        html += fiveBlock({
          a: mon[sec.a],
          f: mon[sec.f],
          af: sec.af ? mon[sec.af] : 0,
          grey: r.grey
        }, sec.cell, sec.money);
      }
      return html;
    }
    function periodHeads(extraClass) {
      var html = '<th class="bayi-mh ' + (extraClass || '') + '" colspan="5">YTD</th>';
      AYLAR.forEach(function (a) {
        html += '<th class="bayi-mh ' + (extraClass || '') + '" colspan="5">' + esc(a) + '</th>';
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

    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      if (r.grey && !state.showGrey) return;
      // Excel birebir: sıfır forecast’li AKTİF/L satırları da listelenir (onlyNonzero uygulanmaz)

      // Excel: DELİST bloğunda turuncu COMM LINE satırı yok — sadece AKTİF/L grupları
      var line = String(r.commLine || r.hier || 'DİĞER').trim() || 'DİĞER';
      if (!r.grey && line !== lastLine) {
        lastLine = line;
        body += '<tr class="bayi-group"><td colspan="' + totalCols + '">' + esc(line) + '</td></tr>';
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
        dataCells += sectionCells(r, ytd, fcIdx, sec);
      });

      var canEditIndex = !state.readOnly && !r.grey;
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

      body += '<tr class="' + rowCls + '">' +
        '<td class="bayi-durum">' + esc(r.durum || '') + '</td>' +
        '<td class="bayi-meta">' + esc(r.lansmanTarihi || '') + '</td>' +
        '<td class="bayi-meta">' + esc(r.aks || '') + '</td>' +
        '<td class="bayi-meta">' + esc(r.commLine || '') + '</td>' +
        '<td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        '<td class="bayi-meta">' + esc(r.cinsiyet || '') + '</td>' +
        '<td class="bayi-meta">' + esc(r.barkod1 || '') + '</td>' +
        '<td class="ref">' + esc(r.ref) + '</td>' +
        '<td class="bayi-meta">' + esc(r.bayiDurum || '') + '</td>' +
        '<td class="abc abc-' + esc(r.abc || '-') + '">' + esc(r.abc || '-') + '</td>' +
        '<td class="num idx bayi-idx-ytd" title="' + esc(ytdRange) + '">' + nf(r.indexYtd != null ? r.indexYtd : r.index) + '</td>' +
        idxCell +
        dataCells +
        '</tr>';
    });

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
          '<div class="bayi-badge">' + esc(ytdRange) + ' Adet</div>' +
          '<div class="bayi-ay">' +
            '<span>Ay Seçimi</span>' +
            '<strong>' + esc(String(asOf)) + '</strong>' +
          '</div>' +
        '</div>' +
      '</div>';

    var table =
      '<div class="bayi-sheet-wrap">' +
      '<table class="bayi-sheet">' +
      '<thead>' +
      '<tr>' +
        '<th rowspan="3">DURUM</th>' +
        '<th rowspan="3">LANSMAN TARİHİ</th>' +
        '<th rowspan="3">AKS</th>' +
        '<th rowspan="3">COMM LINE</th>' +
        '<th rowspan="3" class="urun">ÜRÜN</th>' +
        '<th rowspan="3">K/E/U</th>' +
        '<th rowspan="3">BARKOD-1</th>' +
        '<th rowspan="3">REFERANS-1</th>' +
        '<th rowspan="3">BAYİ DURUM</th>' +
        '<th rowspan="3">ABC</th>' +
        '<th rowspan="3" class="bayi-idx-ytd-h">' + esc(ytdRange) + '<br>Adet</th>' +
        '<th rowspan="3" class="bayi-idx-fc-h" title="Excel: ROUND(Actual × Index / 100)">Forecast<br>Index</th>' +
        secHeads +
      '</tr>' +
      '<tr>' + monthHeadRow + '</tr>' +
      '<tr>' + monthSubRow + '</tr>' +
      '</thead>' +
      '<tbody>' + body + '</tbody>' +
      '</table></div>';

    gridEl.innerHTML = header + table;
    if (state._indexFocus && state._indexFocus.bayi === bayi) {
      var focus = state._indexFocus;
      var focusInp = gridEl.querySelector(
        'input.cell-edit[data-kind="index"][data-ref="' + focus.ref.replace(/"/g, '\\"') + '"]'
      );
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
    var priceCols = 1 + 12 + 1 + 12 + 3; // PSF2026+12 | WHS2026+12 | TSF/AX/AY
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
      for (var m = 1; m <= 12; m++) {
        var pv = (r.psf && r.psf[m]) || 0;
        var wv = (r.whs && r.whs[m]) || 0;
        psfCells += '<td class="num srp-psf' + monthCls(m) + '">' + (pv ? money(pv) : '') + '</td>';
        whsCells += '<td class="num srp-whs' + monthCls(m) + '">' + (wv ? money(wv) : '') + '</td>';
      }
      body += '<tr class="' + rowCls + '">' +
        '<td class="srp-durum">' + esc(r.durum || (r.grey ? 'DELİST' : 'AKTİF')) + '</td>' +
        '<td class="srp-meta">' + esc(r.lansmanTarihi || '') + '</td>' +
        '<td class="srp-meta">' + esc(r.aks || '') + '</td>' +
        '<td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        '<td class="srp-meta">' + esc(r.cinsiyet || '') + '</td>' +
        '<td class="srp-meta">' + esc(r.barkod1 || '') + '</td>' +
        '<td class="ref">' + esc(r.ref) + '</td>' +
        '<td class="abc abc-' + esc(r.abc || '-') + '">' + esc(r.abc || '-') + '</td>' +
        '<td class="num srp-base">' + money(r.psf2026) + '</td>' +
        psfCells +
        '<td class="num srp-base srp-whs">' + money(r.whs2026) + '</td>' +
        whsCells +
        '<td class="num srp-tsf">' + money(r.tsf) + '</td>' +
        '<td class="num srp-tsf">' + money(r.psfKdvSiz) + '</td>' +
        '<td class="num srp-tsf">' + money(r.psfKdvDahil) + '</td>' +
        '</tr>';
    });

    var psfMonthTh = SRP_AY.map(function (a, i) {
      return '<th class="srp-m' + monthCls(i + 1) + '">' + monthHeadLabel(a, i + 1) + '</th>';
    }).join('');
    var whsMonthTh = SRP_AY.map(function (a, i) {
      return '<th class="srp-m srp-whs-h' + monthCls(i + 1) + '">' + monthHeadLabel(a, i + 1) + '</th>';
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
      '</div>';

    var chrome =
      '<div class="srp-chrome">' +
        '<div class="srp-chrome-left">' +
          '<div class="bayi-logo">ARCON <span class="bayi-star" aria-hidden="true">★</span></div>' +
        '</div>' +
        zamEditor +
        '<div class="srp-note">*Bu sayfada yapılan değişiklikler diğer sayfalara otomatik aktarılır.</div>' +
      '</div>';

    var table =
      '<div class="srp-sheet-wrap">' +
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
        '<th class="srp-sec srp-sec-tsf" colspan="3">TSF / PSF</th>' +
      '</tr>' +
      '<tr>' +
        '<th class="srp-base-h">2026 PSF</th>' + psfMonthTh +
        '<th class="srp-base-h srp-whs-h">2026 WHS</th>' + whsMonthTh +
        '<th>TSF</th><th>PSF (kdv siz)</th><th>PSF</th>' +
      '</tr>' +
      '</thead>' +
      '<tbody>' + body + '</tbody>' +
      '</table></div>';

    gridEl.innerHTML = chrome + table;
    wireSrpZamEditor();
    if (rowCountEl) {
      rowCountEl.textContent = nf(shown) + ' / ' + nf(rows.length) +
        ' ürün · SRP,WHS · zam: ' + SRP_AY[zam1 - 1] + ' ' + zamFactorLabel(zam1Factor) +
        ', ' + SRP_AY[zam2 - 1] + ' ' + zamFactorLabel(zam2Factor);
    }
  }

  // Üretim sonrası zam revizesi (marka bazında ay/oran değişebilir — tahmin)
  function wireSrpZamEditor() {
    var box = gridEl && gridEl.querySelector('.srp-zam-editor');
    if (!box) return;
    var btn = box.querySelector('[data-zam-apply]');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var m1 = Number(box.querySelector('[data-zam="m1"]').value) || 2;
      var m2 = Number(box.querySelector('[data-zam="m2"]').value) || 7;
      var p1 = Number(String(box.querySelector('[data-zam="p1"]').value).replace(',', '.'));
      var p2 = Number(String(box.querySelector('[data-zam="p2"]').value).replace(',', '.'));
      var f1 = 1 + (Number.isFinite(p1) ? p1 : 0) / 100;
      var f2 = 1 + (Number.isFinite(p2) ? p2 : 0) / 100;
      var old = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Uygulanıyor…';
      fetch('/api/jobs/' + encodeURIComponent(state.jobId) + '/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zam: { zam1: { month: m1, factor: f1 }, zam2: { month: m2, factor: f2 } } })
      })
        .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
        .then(function (res) {
          if (!res.ok || !res.body.ok) throw new Error((res.body && res.body.error) || 'Zam uygulanamadı');
          if (res.body.summary) state.summary = res.body.summary;
          if (res.body.downloadUrl && downloadEl) downloadEl.href = res.body.downloadUrl;
          // Fiyat + ciro değişti → tüm sheet cache’lerini düş, yeniden yükle
          state.data.pricing = null;
          state.loadedSheets = {};
          if (state.data && state.data.bayiForecasts) state.data.bayiForecasts = {};
          if (res.body.data && res.body.data.ozet) state.data.ozet = res.body.data.ozet;
          render();
        })
        .catch(function (e) {
          if (statusEl) { statusEl.classList.remove('hidden'); statusEl.textContent = e.message; }
        })
        .then(function () { btn.disabled = false; btn.textContent = old; });
    });
  }

  // ---- ÖZET (şablon birebir: T/O + UNIT) ----
  function renderOzet() {
    var oz = state.data.ozet || {};
    var preferred = ['BEYMEN', 'COMMUNITE', 'SEVİL', 'SEPHORA', 'DİĞER', 'BOYNER'];
    var selected = state.data.bayiler || [];
    var keys = preferred.filter(function (b) { return selected.indexOf(b) >= 0; });
    selected.forEach(function (b) {
      if (keys.indexOf(b) < 0) keys.push(b);
    });
    keys.push('TOTAL');
    var labels = [['sellIn', 'SELL-IN'], ['lansman', 'LANSMAN'], ['sellOut', 'SELL-OUT']];
    var monthTh = AYLAR.map(function (a) {
      return '<th class="ozet-m">' + esc(a) + '</th>';
    }).join('') + '<th class="ozet-m">TOPLAM</th>';

    function buildBlock(kindLabel, src, asMoney) {
      var body = '';
      var band = 0;
      keys.forEach(function (bayi) {
        var b = (src && src[bayi]) || null;
        var isTotal = bayi === 'TOTAL';
        var bandCls = isTotal ? 'ozet-total' : (band % 2 === 0 ? 'ozet-band-a' : 'ozet-band-b');
        if (!isTotal) band += 1;
        labels.forEach(function (lp, i) {
          var series = b && b[lp[0]] ? b[lp[0]] : {};
          var sum = 0;
          var cells = '';
          for (var m = 1; m <= 12; m++) {
            var v = Number(series[m]) || 0;
            sum += v;
            var shown = asMoney
              ? (v ? v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '–')
              : (Math.round(v) ? nf(Math.round(v)) : '–');
            cells += '<td class="ozet-num">' + shown + '</td>';
          }
          var totShown = asMoney
            ? (sum ? sum.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '–')
            : (Math.round(sum) ? nf(Math.round(sum)) : '–');
          body += '<tr class="' + bandCls + (i === 0 ? ' ozet-grp' : '') + '">' +
            (i === 0
              ? '<td class="ozet-bayi" rowspan="3">' + esc(bayi) + '</td>'
              : '') +
            '<td class="ozet-tur">' + lp[1] + '</td>' +
            cells +
            '<td class="ozet-num ozet-tot">' + totShown + '</td></tr>';
        });
      });
      return '<table class="ozet-sheet">' +
        '<thead><tr>' +
        '<th class="ozet-kind">' + esc(kindLabel) + (asMoney ? ' ₺' : '') + '</th>' +
        '<th class="ozet-tur-h"></th>' +
        monthTh +
        '</tr></thead><tbody>' + body + '</tbody></table>';
    }

    gridEl.innerHTML =
      '<div class="ozet-wrap">' +
      buildBlock('T/O', oz.to || {}, true) +
      buildBlock('UNIT', oz.unit || {}, false) +
      '</div>';
  }

  // ---- LANSMAN (Excel: meta + Lansman Adet/%80 + TOTAL/bayi SI UNIT+T/O aylık) ----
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
    var planCols = 2; // Lansman Adet + %80
    var monthCols = 12;
    var blocks = [{ key: 'TOTAL', label: 'TOTAL', unit: true, to: true }];
    bayiler.forEach(function (b) {
      blocks.push({ key: b, label: b, unit: true, to: true });
    });
    var dataCols = planCols + blocks.length * monthCols * 2;
    var totalCols = metaCols + dataCols;
    var nL = 0;
    var nAktif = 0;
    var nGrey = 0;

    function money(x) {
      var n = Number(x);
      if (!n) return '';
      return n.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    }
    function monthCells(map, asMoney) {
      var html = '';
      for (var m = 1; m <= 12; m++) {
        var v = (map && map[m]) || 0;
        html += '<td class="num' + (asMoney ? ' lansman-to' : '') + '">' +
          (v ? (asMoney ? money(v) : nf(v)) : '-') + '</td>';
      }
      return html;
    }
    function monthHeads() {
      return AY_KISA.map(function (a) {
        return '<th class="lansman-mh">' + a + '</th>';
      }).join('');
    }

    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      if (r.grey && !state.showGrey) return;
      // Excel: turuncu ayırıcı satır (COMM LINE değişince); DELİST bloğunda yok
      var line = String(r.commLine || r.hier || 'DİĞER').trim() || 'DİĞER';
      if (!r.grey && line !== lastLine) {
        lastLine = line;
        body += '<tr class="lansman-group"><td colspan="' + totalCols + '"></td></tr>';
      }
      shown++;
      if (r.grey) nGrey++;
      else if (r.lansman) nL++;
      else nAktif++;

      var tarihVal = r.tarih || (r.ay ? AYLAR[r.ay - 1] : '');
      var tarihCell;
      if (state.editing && r.lansman && !r.grey) {
        tarihCell = cellInput({
          kind: 'lansman',
          field: 'tarih',
          ref: r.ref,
          value: draftValue('lansman', null, r.ref, null, 'tarih', tarihVal),
          extraClass: ''
        }).replace('type="number" min="0" step="1"', 'type="text" placeholder="YYYY-MM-DD"');
      } else {
        tarihCell = '<td class="lansman-meta">' + esc(tarihVal || '') + '</td>';
      }

      var durum = r.durum || (r.grey ? 'DELİST' : (r.lansman ? 'L' : 'AKTİF'));
      var rowCls = 'lansman-row' +
        (r.grey ? ' grey-sku' : '') +
        (r.lansman && !r.grey ? ' lansman-l' : '');
      var pct80 = r.dagitilan || (r.adet ? Math.round(r.adet * (r.ratio != null ? r.ratio : 0.8)) : 0);

      var dataHtml =
        '<td class="num lansman-adet">' + (r.adet ? nf(r.adet) : '') + '</td>' +
        '<td class="num lansman-pct">' + (pct80 ? nf(pct80) : '') + '</td>' +
        monthCells(r.totalUnit, false) +
        monthCells(r.totalTo, true);

      bayiler.forEach(function (b) {
        dataHtml += monthCells((r.byBayiMonth || {})[b], false);
        dataHtml += monthCells((r.byBayiMonthTo || {})[b], true);
      });

      body += '<tr class="' + rowCls + '">' +
        '<td class="lansman-durum">' + esc(durum) + '</td>' +
        tarihCell +
        '<td class="lansman-meta">' + esc(r.aks || '') + '</td>' +
        '<td class="lansman-meta lansman-comm">' + esc(r.commLine || '') + '</td>' +
        '<td class="lansman-meta">' + esc(r.hier || '') + '</td>' +
        '<td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        '<td class="lansman-meta">' + esc(r.cinsiyet || '') + '</td>' +
        '<td class="lansman-meta">' + esc(r.barkod1 || '') + '</td>' +
        '<td class="ref">' + esc(r.ref) + '</td>' +
        '<td class="lansman-meta">' + esc(r.barkod2 || '') + '</td>' +
        '<td class="lansman-meta">' + esc(r.referans2 || '') + '</td>' +
        dataHtml +
        '</tr>';
    });

    var secHeads = '';
    var monthHeadRow = '';
    blocks.forEach(function (blk, i) {
      var cls = i === 0 ? 'lansman-sec-total' : (i % 2 ? 'lansman-sec-a' : 'lansman-sec-b');
      secHeads +=
        '<th class="lansman-sec ' + cls + '" colspan="' + monthCols + '">SELL IN UNIT @ ' + fy + '</th>' +
        '<th class="lansman-sec lansman-sec-to" colspan="' + monthCols + '">SELL IN T/O @ ' + fy + '</th>';
      monthHeadRow += monthHeads() + monthHeads();
    });
    var bayiNameRow = blocks.map(function (blk) {
      return '<th class="lansman-bayi-h" colspan="' + (monthCols * 2) + '">' + esc(blk.label) + '</th>';
    }).join('');

    var chrome =
      '<div class="lansman-chrome">' +
        '<div class="bayi-logo">ARCON <span class="bayi-star" aria-hidden="true">★</span></div>' +
        '<div class="lansman-hint">lansmanlarda SI çalışırken bu sheet’te; SO ise bayi sheet’lerinde çalışılacak</div>' +
      '</div>';

    var table =
      '<div class="lansman-sheet-wrap">' +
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
        bayiNameRow +
      '</tr>' +
      '<tr>' + secHeads + '</tr>' +
      '<tr>' + monthHeadRow + '</tr>' +
      '</thead>' +
      '<tbody>' + body + '</tbody>' +
      '</table></div>';

    gridEl.innerHTML = chrome + table;
    if (rowCountEl) {
      rowCountEl.textContent = nf(shown) + ' ürün · AKTİF ' + nf(nAktif) +
        ' · L ' + nf(nL) + ' (yeşil) · DELİST ' + nf(nGrey) +
        ' · SI UNIT + T/O aylık' +
        (state.editing ? ' · L tarihi düzenlenebilir' : '');
    }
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
          var gelen = (x.o.gelen != null) ? x.o.gelen : ((x.o.depo || 0) + (x.o.yoldaki || 0) + (x.o.siparis || 0));
          var giden = (x.o.giden != null) ? x.o.giden : x.o.ihtiyac;
          var t = 'ihtiyaç ' + nf(x.o.ihtiyac) + ' · depo ' + nf(x.o.depo) + ' · yoldaki ' + nf(x.o.yoldaki) +
            ' · gelen ' + nf(gelen) + ' · giden ' + nf(giden) + ' · karşılama %' + nf(x.o.karsilama);
          return '<td class="num' + (x.v ? '' : ' zero') + '" title="' + esc(t) + '">' + (x.v ? nf(x.v) : '') + '</td>';
        }).join('') +
        '<td class="num tot">' + nf(sum) + '</td></tr>';
    });
    var head = '<tr><th class="ref">Referans</th><th class="urun">Ürün</th>' + monthHead() + '<th class="num">Toplam</th></tr>';
    gridEl.innerHTML = '<table class="grid-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    if (rowCountEl) rowCountEl.textContent = nf(shown) + ' ürün · aylık sipariş adedi (hücre üstüne gelince ihtiyaç/depo/karşılama)';
  }

  // ---- SİP. ÖZET (POSM / sipariş özeti) ----
  function renderSipOzet() {
    var rows = state.data.sipOzet || [];
    var body = '';
    var shown = 0;
    rows.forEach(function (r) {
      // Eski job'larda sızabilen mükerrer başlık satırını ele (yeni üretimlerde zaten temiz)
      var refL = String(r.ref || '').trim().toLocaleLowerCase('tr');
      var urunL = String(r.urun || '').trim().toLocaleLowerCase('tr');
      if (refL === 'referans' || urunL === 'ürün adı' || urunL === 'urun adi') return;
      if (!matchFilter({ ref: r.ref, urun: r.urun })) return;
      if (state.onlyNonzero && !(r.adet || r.euro)) return;
      shown++;
      body += '<tr><td class="num">' + esc(r.faturaAy || '-') + '</td>' +
        '<td class="num">' + esc(r.ocd || '-') + '</td>' +
        '<td class="ref">' + esc(r.ref) + '</td>' +
        '<td class="num">' + esc(r.barkod || '') + '</td>' +
        '<td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        '<td>' + esc(r.sektor || '') + '</td>' +
        '<td>' + esc(r.sektor1 || '') + '</td>' +
        '<td class="num">' + (r.exwork ? nf(r.exwork) : '') + '</td>' +
        '<td class="num">' + (r.adet ? nf(r.adet) : '') + '</td>' +
        '<td class="num tot">' + (r.euro ? nf(r.euro) : '') + '</td></tr>';
    });
    var head = '<tr><th class="num">Faturalama</th><th class="num">OCD</th><th class="ref">Referans</th><th class="num">Barkod</th><th class="urun">Ürün</th><th>Sektör</th><th>Sektör1</th><th class="num">Exwork</th><th class="num">Adet</th><th class="num">Euro</th></tr>';
    gridEl.innerHTML = '<table class="grid-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    if (rowCountEl) rowCountEl.textContent = nf(shown) + ' / ' + nf(rows.length) + ' satır · sipariş özeti';
  }

})();
