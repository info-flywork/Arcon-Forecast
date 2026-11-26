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
    draft: { actuals: {}, forecasts: {}, lansman: {} },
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
    state.draft = { actuals: {}, forecasts: {}, lansman: {} };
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
    ensureSheetLoaded(state.tab).then(function () { render(); });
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
    var q = [];
    if (opts.year) q.push('year=' + encodeURIComponent(opts.year));
    if (opts.brand) q.push('brand=' + encodeURIComponent(opts.brand));
    window.location.href = '/' + (q.length ? ('?' + q.join('&')) : '');
  }

  function goToSonuc(jobId, extra) {
    if (!jobId) return;
    extra = extra || {};
    var q = ['job=' + encodeURIComponent(jobId)];
    if (extra.month) q.push('month=' + encodeURIComponent(extra.month));
    if (extra.brand) q.push('brand=' + encodeURIComponent(extra.brand));
    if (extra.year) q.push('year=' + encodeURIComponent(extra.year));
    if (extra.readOnly) q.push('ro=1');
    window.location.href = '/sonuc.html?' + q.join('&');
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
        if (statusEl) {
          statusEl.textContent = '';
          statusEl.classList.add('hidden');
        }
      })
      .catch(function (err) {
        if (statusEl) {
          statusEl.classList.remove('hidden');
          statusEl.textContent = err.message || String(err);
        }
      });
  }

  // ---- Hub: dönem + marka + aylar ----
  function initHub() {
    var yearEl = document.getElementById('hub-year');
    var brandTabs = document.getElementById('brand-tabs');
    var monthGrid = document.getElementById('month-grid');
    var hubEmpty = document.getElementById('hub-empty');
    var hubMonths = document.getElementById('hub-months');
    var hubMeta = document.getElementById('hub-meta');
    var hubStatus = document.getElementById('hub-status');
    var hubTitle = document.getElementById('hub-title');
    var emptyCta = document.getElementById('hub-empty-cta');
    if (!yearEl || !brandTabs || !monthGrid) return;

    var q = queryParams();
    var pref = readHubPref() || {};
    var hubState = {
      year: Number(q.get('year') || pref.year || (new Date().getFullYear() + 1)),
      brand: String(q.get('brand') || pref.brand || 'SISLEY').toUpperCase(),
      brands: [],
      years: []
    };

    function setStatus(msg) {
      if (hubStatus) hubStatus.textContent = msg || '';
    }

    function monthStatus(ws, month) {
      if (!ws) return 'empty';
      var entry = ws.months && ws.months[String(month)];
      if (entry && entry.snapshotJobId) return 'done';
      var open = ws.openMonth != null ? Number(ws.openMonth) : 0;
      if (!open && ws.liveJobId && month === 1) return 'open';
      if (open && month === open + 1) return 'open';
      if (open && month <= open) return 'done';
      if (!open && ws.baselineJobId) return 'pending';
      return 'pending';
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
          renderAll();
        });
      });
    }

    function renderMonths(ws) {
      if (hubTitle) hubTitle.textContent = 'Forecast Çalışması';
      if (!ws) {
        hubMonths.classList.add('hidden');
        hubEmpty.classList.remove('hidden');
        if (emptyCta) {
          emptyCta.href = '/uretim.html?brand=' + encodeURIComponent(hubState.brand)
            + '&donem=' + encodeURIComponent((hubState.year - 1) + '/' + hubState.year);
        }
        return;
      }
      hubEmpty.classList.add('hidden');
      hubMonths.classList.remove('hidden');
      if (hubMeta) {
        hubMeta.innerHTML = '';
        hubMeta.classList.add('hidden');
      }
      var fy = Number(ws.forecastYear) || hubState.year;
      monthGrid.innerHTML = AYLAR.map(function (name, i) {
        var m = i + 1;
        var st = monthStatus(ws, m);
        var sub = (m < 10 ? '0' : '') + m + '.' + fy;
        return '<button type="button" class="month-card status-' + st + '" data-month="' + m + '">'
          + '<span class="month-name">' + esc(name) + '</span>'
          + '<span class="month-sub">' + esc(sub) + '</span>'
          + '</button>';
      }).join('');

      // yıllık baz kartı
      monthGrid.insertAdjacentHTML('afterbegin',
        '<button type="button" class="month-card status-baseline" data-month="0">'
        + '<span class="month-name">Yıllık forecast</span></button>');

      Array.prototype.forEach.call(monthGrid.querySelectorAll('.month-card'), function (btn) {
        btn.addEventListener('click', function () {
          openMonth(ws, Number(btn.getAttribute('data-month')));
        });
      });
    }

    function openMonth(ws, month) {
      if (month === 0) {
        if (!ws.baselineJobId && !ws.liveJobId) return;
        goToSonuc(ws.baselineJobId || ws.liveJobId, {
          brand: ws.brand,
          year: ws.forecastYear,
          readOnly: true
        });
        return;
      }
      setStatus('Ay açılıyor…');
      fetch('/api/workspaces/' + encodeURIComponent(ws.brand) + '/' + ws.forecastYear + '/month/' + month)
        .then(function (r) { return r.json().then(function (body) { return { ok: r.ok, body: body }; }); })
        .then(function (res) {
          if (!res.ok || !res.body.ok) throw new Error(res.body.error || 'Ay açılamadı');
          goToSonuc(res.body.jobId, {
            month: month,
            brand: ws.brand,
            year: ws.forecastYear,
            readOnly: !!res.body.readOnly
          });
        })
        .catch(function (err) {
          setStatus(err.message || String(err));
        });
    }

    function renderAll() {
      var current = hubState.brands.find(function (b) { return b.brand === hubState.brand; });
      renderBrands();
      renderMonths(current && current.workspace);
      saveHubPref({ year: hubState.year, brand: hubState.brand });
      history.replaceState(null, '', '/?year=' + hubState.year + '&brand=' + encodeURIComponent(hubState.brand));
    }

    function load() {
      setStatus('Çalışmalar yükleniyor…');
      fetch('/api/workspaces?year=' + encodeURIComponent(hubState.year))
        .then(function (r) { return r.json(); })
        .then(function (body) {
          if (!body.ok) throw new Error(body.error || 'Yükleme hatası');
          hubState.brands = body.brands || [];
          hubState.years = body.years || [hubState.year];
          // yıl select
          var years = hubState.years.slice();
          if (years.indexOf(hubState.year) < 0) years.unshift(hubState.year);
          // 2026..2032 yedek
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
          renderAll();
        })
        .catch(function (err) {
          setStatus(err.message || String(err));
        });
    }

    yearEl.addEventListener('change', function () {
      hubState.year = Number(yearEl.value);
      saveHubPref({ year: hubState.year, brand: hubState.brand });
      load();
    });

    load();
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

  // ---- çalışma ayları (max 4) ----
  var MONTH_MAX = 4;
  var monthPanel = document.getElementById('month-panel');
  var monthSummary = document.getElementById('month-summary');

  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function ymLabel(y, m) { return y + ' - ' + pad2(m); }
  function ymValue(y, m) { return y + '-' + pad2(m); }

  function rebuildWorkMonths(keepSelected) {
    if (!monthPanel) return;
    var d = currentDonem();
    var keep = {};
    if (keepSelected) {
      selectedWorkMonths().forEach(function (v) { keep[v] = true; });
    } else {
      // varsayılan: baz yılın Kasım’ı
      keep[ymValue(d.baseYear, 11)] = true;
    }
    var html = '';
    [d.baseYear, d.forecastYear].forEach(function (y) {
      for (var m = 1; m <= 12; m++) {
        var val = ymValue(y, m);
        var checked = keep[val] ? ' checked' : '';
        html += '<label class="multi-opt"><input type="checkbox" name="workMonth" value="' + val + '"' + checked + ' /> ' +
          ymLabel(y, m) + '</label>';
      }
    });
    monthPanel.innerHTML = html;
    updateMonthSummary();
  }

  function selectedWorkMonths() {
    if (!form) return [];
    return Array.prototype.slice.call(form.querySelectorAll('input[name="workMonth"]:checked')).map(function (el) {
      return el.value;
    }).sort();
  }

  function updateMonthSummary() {
    var vals = selectedWorkMonths();
    if (!vals.length) monthSummary.textContent = 'Ay seçin';
    else if (vals.length <= 2) {
      monthSummary.textContent = vals.map(function (v) {
        var p = v.split('-');
        return ymLabel(p[0], Number(p[1]));
      }).join(', ');
    } else monthSummary.textContent = vals.length + ' ay seçili';

    var atMax = vals.length >= MONTH_MAX;
    Array.prototype.forEach.call(form.querySelectorAll('input[name="workMonth"]'), function (el) {
      var lab = el.parentNode;
      if (!el.checked && atMax) {
        el.disabled = true;
        lab.classList.add('disabled');
      } else {
        el.disabled = false;
        lab.classList.remove('disabled');
      }
    });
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
          rebuildWorkMonths(false);
          updateFileYearLabels();
        }
      }
    })();
    rebuildWorkMonths(false);
    updateFileYearLabels();

    if (donemSelect) {
      donemSelect.addEventListener('change', function () {
        rebuildWorkMonths(false);
        updateFileYearLabels();
      });
    }
    if (donemNext) {
      donemNext.addEventListener('click', function () {
        var d = currentDonem();
        var next = (d.baseYear + 1) + '/' + (d.forecastYear + 1);
        ensureDonemOption(next);
        donemSelect.value = next;
        rebuildWorkMonths(false);
        updateFileYearLabels();
      });
    }

    var monthDd = wireMultiDd('month-multi', 'month-trigger', 'month-panel', 'month-summary', updateMonthSummary);
    if (monthPanel) {
      monthPanel.addEventListener('change', function (e) {
        if (!e.target || e.target.name !== 'workMonth') return;
        if (e.target.checked && selectedWorkMonths().length > MONTH_MAX) {
          e.target.checked = false;
        }
        updateMonthSummary();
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
      var months = selectedWorkMonths();
      if (!months.length) {
        statusEl.textContent = 'En az bir çalışma ayı seçin';
        if (monthDd.setOpen) monthDd.setOpen(true);
        return;
      }
      if (months.length > MONTH_MAX) {
        statusEl.textContent = 'En fazla ' + MONTH_MAX + ' ay seçebilirsiniz';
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
        statusEl.textContent = 'Hazır — çalışma hub’ına geçiliyor…';
        goToHub({ brand: brand, year: year });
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

    // Marka+yıl varsa workspace’ten doğru job’u çöz (eski tek-bayili URL’leri düzelt)
    if (qBrand && qYear && !qMonth && !qRo) {
      fetch('/api/workspaces/' + encodeURIComponent(qBrand) + '/' + qYear)
        .then(function (r) { return r.json(); })
        .then(function (body) {
          var ws = body && body.workspace;
          var prefer = (ws && (ws.liveJobId || ws.baselineJobId)) || qJob || (saved && saved.jobId) || '';
          loadJobIntoViewer(prefer, { viewMonth: qMonth, readOnly: qRo || undefined });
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
      var file = selloutFile && selloutFile.files && selloutFile.files[0];
      if (!file) {
        if (selloutStatus) selloutStatus.textContent = 'SELL OUT dosyası seçin';
        return;
      }
      var fd = new FormData();
      fd.append('sellout', file);
      fd.append('month', String(selloutMonth && selloutMonth.value ? selloutMonth.value : asOfMonth()));
      fd.append('year', String(selloutYear && selloutYear.value ? selloutYear.value : ''));
      fd.append('kind', 'SO');
      btnSellout.disabled = true;
      if (selloutStatus) selloutStatus.textContent = 'Sell-out işleniyor…';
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
        statusEl.textContent = 'Sell-out işlendi — Excel yenilendi';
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
    return { actuals: actuals, forecasts: forecasts, lansman: lansman };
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
      ['Çalışma ayları', (s.workMonths && s.workMonths.length)
        ? s.workMonths.map(function (v) {
            var p = String(v).split('-');
            return p[0] + ' - ' + p[1];
          }).join(', ')
        : (s.asOfMonth ? AYLAR[s.asOfMonth - 1] : '-')],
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
    if (!tabsEl) return;
    tabsEl.className = 'tabs tabs-sheet';
    tabsEl.innerHTML = tabList().map(function (t) {
      return '<button class="tab tab-sheet' + (t === state.tab ? ' active' : '') +
        '" data-tab="' + esc(t) + '">' + esc(t) +
        '<span class="tab-caret" aria-hidden="true"></span></button>';
    }).join('');
  }
  tabsEl.addEventListener('click', function (e) {
    var b = e.target.closest('button.tab');
    if (!b) return;
    if (state.editing) flushDomEditsToDraft();
    state.tab = b.getAttribute('data-tab');
    renderTabs();
    ensureSheetLoaded(state.tab).then(function () { render(); });
  });

  function ensureSheetLoaded(tab) {
    if (!state.jobId || !gridEl) return Promise.resolve();
    if (!state.sheetHtml) state.sheetHtml = {};
    if (state.sheetHtml[tab]) {
      gridEl.innerHTML = state.sheetHtml[tab];
      return Promise.resolve();
    }
    gridEl.innerHTML = '<p class="status">Sheet yükleniyor… (Excel şablonu)</p>';
    return fetch('/api/jobs/' + encodeURIComponent(state.jobId) + '/sheet-html/' + encodeURIComponent(tab))
      .then(function (r) { return r.json(); })
      .then(function (body) {
        if (!body.ok) throw new Error(body.error || 'Sheet yüklenemedi');
        state.sheetHtml[tab] = body.html;
        gridEl.innerHTML = body.html;
      })
      .catch(function (err) {
        gridEl.innerHTML = '<p class="status">' + esc(err.message || String(err)) + '</p>';
      });
  }

  gridEl.addEventListener('change', function (e) {
    if (!state.editing) return;
    if (e.target && e.target.classList && e.target.classList.contains('cell-edit')) flushDomEditsToDraft();
  });
  gridEl.addEventListener('input', function (e) {
    if (!state.editing) return;
    if (e.target && e.target.classList && e.target.classList.contains('cell-edit')) flushDomEditsToDraft();
  });

  // ---- render dispatch (Excel şablon HTML) ----
  function render() {
    if (!gridEl) return;
    if (state.sheetHtml && state.sheetHtml[state.tab]) {
      gridEl.innerHTML = state.sheetHtml[state.tab];
      return;
    }
    ensureSheetLoaded(state.tab);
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

  // ---- bayi / TOTAL sheet (Excel şablon UI) ----
  function renderBayi(bayi) {
    var rows = (state.data.bayiForecasts[bayi] || []);
    var metric = state.metric || 'soF';
    var actualKey = metric.indexOf('si') === 0 ? 'siA' : 'soA';
    var forecastKey = metric.indexOf('si') === 0 ? 'siF' : 'soF';
    var fy = (state.summary && state.summary.donem)
      ? Number(String(state.summary.donem).split('/')[1])
      : 2027;
    var by = fy - 1;
    var asOf = asOfMonth();
    var shown = 0;
    var body = '';
    var lastLine = null;
    var stripe = 0;

    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      if (r.grey && !state.showGrey) return;
      var sum = 0;
      for (var m = 1; m <= 12; m++) sum += (r.months[m] || {})[forecastKey] || 0;
      if (state.onlyNonzero && sum === 0 && !r.grey) return;

      var line = String(r.commLine || r.hier || 'DİĞER').trim() || 'DİĞER';
      if (line !== lastLine) {
        lastLine = line;
        body += '<tr class="bayi-group"><td colspan="14">' + esc(line) + '</td></tr>';
        stripe = 0;
      }

      shown++;
      var rowCls = 'bayi-row' + (r.grey ? ' grey-sku' : '');
      stripe += 1;

      var monthCells = '';
      for (var mi = 1; mi <= 12; mi++) {
        var mon = r.months[mi] || {};
        var a = mon[actualKey] || 0;
        var f = mon[forecastKey] || 0;
        monthCells +=
          '<td class="num bayi-a">' + (a ? nf(a) : '') + '</td>' +
          '<td class="num bayi-f">' + (f ? nf(f) : '') + '</td>' +
          '<td class="num bayi-i">' + (r.index ? nf(r.index) : '') + '</td>';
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
        '<td class="num idx">' + nf(r.index) + '</td>' +
        monthCells +
        '</tr>';
    });

    var monthHeads = '';
    AYLAR.forEach(function (a) {
      monthHeads +=
        '<th class="bayi-mh" colspan="3">' + esc(a) + '</th>';
    });
    var monthSub = '';
    AYLAR.forEach(function () {
      monthSub +=
        '<th class="bayi-sub">Act ' + by + '</th>' +
        '<th class="bayi-sub">Fc ' + fy + '</th>' +
        '<th class="bayi-sub">Idx</th>';
    });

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
          '<div class="bayi-badge">' + esc(String(by)) + ' v ' + esc(String(by - 1)) + ' Adet</div>' +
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
        '<th rowspan="2">DURUM</th>' +
        '<th rowspan="2">LANSMAN TARİHİ</th>' +
        '<th rowspan="2">AKS</th>' +
        '<th rowspan="2">COMM LINE</th>' +
        '<th rowspan="2" class="urun">ÜRÜN</th>' +
        '<th rowspan="2">K/E/U</th>' +
        '<th rowspan="2">BARKOD-1</th>' +
        '<th rowspan="2">REFERANS-1</th>' +
        '<th rowspan="2">BAYİ DURUM</th>' +
        '<th rowspan="2">ABC</th>' +
        '<th rowspan="2">Index</th>' +
        monthHeads +
      '</tr>' +
      '<tr>' + monthSub + '</tr>' +
      '</thead>' +
      '<tbody>' + body + '</tbody>' +
      '</table></div>';

    gridEl.innerHTML = header + table;
  }

  // ---- SRP,WHS ----
  function renderPricing() {
    var rows = state.data.pricing || [];
    var shown = 0;
    var body = '';
    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      if (r.grey && !state.showGrey) return;
      shown++;
      var psfCells = '';
      var whsCells = '';
      for (var m = 1; m <= 12; m++) {
        var pv = (r.psf && r.psf[m]) || 0;
        var wv = (r.whs && r.whs[m]) || 0;
        psfCells += '<td class="num' + (pv ? '' : ' zero') + '">' + (pv ? nf(pv) : '') + '</td>';
        whsCells += '<td class="num' + (wv ? '' : ' zero') + '">' + (wv ? nf(wv) : '') + '</td>';
      }
      body += '<tr class="' + (r.grey ? 'grey-sku' : '') + ' grp"><td class="ref" rowspan="2">' + esc(r.ref) + '</td>' +
        '<td class="urun" rowspan="2" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        '<td>PSF</td><td class="num">' + nf(r.psf2026) + '</td>' + psfCells + '</tr>' +
        '<tr class="' + (r.grey ? 'grey-sku' : '') + '"><td>WHS</td><td class="num">' + nf(r.whs2026) + '</td>' + whsCells + '</tr>';
    });
    var monthTh = AYLAR.map(function (a) { return '<th class="num">' + a.slice(0, 3) + '</th>'; }).join('');
    var head = '<tr><th class="ref">Referans</th><th class="urun">Ürün</th><th>Tür</th><th class="num">2026</th>' + monthTh + '</tr>';
    gridEl.innerHTML = '<table class="grid-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    if (rowCountEl) rowCountEl.textContent = nf(shown) + ' / ' + nf(rows.length) + ' ürün · PSF / WHS';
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

    function buildBlock(kindLabel, src) {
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
            var v = Math.round(Number(series[m]) || 0);
            sum += v;
            cells += '<td class="ozet-num">' + (v ? nf(v) : '–') + '</td>';
          }
          body += '<tr class="' + bandCls + (i === 0 ? ' ozet-grp' : '') + '">' +
            (i === 0
              ? '<td class="ozet-bayi" rowspan="3">' + esc(bayi) + '</td>'
              : '') +
            '<td class="ozet-tur">' + lp[1] + '</td>' +
            cells +
            '<td class="ozet-num ozet-tot">' + (sum ? nf(sum) : '–') + '</td></tr>';
        });
      });
      return '<table class="ozet-sheet">' +
        '<thead><tr>' +
        '<th class="ozet-kind">' + esc(kindLabel) + '</th>' +
        '<th class="ozet-tur-h"></th>' +
        monthTh +
        '</tr></thead><tbody>' + body + '</tbody></table>';
    }

    gridEl.innerHTML =
      '<div class="ozet-wrap">' +
      buildBlock('T/O', oz.to || {}) +
      buildBlock('UNIT', oz.unit || {}) +
      '</div>';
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
      var tarihCell;
      if (state.editing) {
        tarihCell = cellInput({
          kind: 'lansman',
          field: 'tarih',
          ref: r.ref,
          value: draftValue('lansman', null, r.ref, null, 'tarih', r.tarih || ''),
          extraClass: ''
        }).replace('type="number" min="0" step="1"', 'type="text" placeholder="YYYY-MM-DD"');
      } else {
        tarihCell = '<td class="num">' + esc(r.tarih || (r.ay ? AYLAR[r.ay - 1] : '-')) + '</td>';
      }
      body += '<tr><td class="ref">' + esc(r.ref) + '</td><td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) + '</td>' +
        tarihCell +
        '<td class="num">' + (r.ay ? AYLAR[r.ay - 1] : '-') + '</td>' +
        '<td class="num">' + nf(r.adet) + '</td>' +
        '<td class="num tot">' + nf(r.dagitilan) + '</td>' +
        '<td class="num zero">' + nf(r.depo) + '</td>' +
        bayiler.map(function (b) { var v = (r.byBayi || {})[b] || 0; return '<td class="num' + (v ? '' : ' zero') + '">' + (v ? nf(v) : '') + '</td>'; }).join('') + '</tr>';
    });
    var head = '<tr><th class="ref">Referans</th><th class="urun">Ürün</th><th class="num' + (state.editing ? ' edit-col' : '') + '">Tarih</th><th class="num">Lansman ayı</th><th class="num">İlk giriş</th><th class="num">Dağıtılan %80</th><th class="num">Depo %20</th>' +
      bayiler.map(function (b) { return '<th class="num">' + esc(b) + '</th>'; }).join('') + '</tr>';
    gridEl.innerHTML = '<table class="grid-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    if (rowCountEl) rowCountEl.textContent = nf(shown) + ' lansman ürünü · ilk ay %80 dağıtım, %20 depo' +
      (state.editing ? ' · tarih düzenlenebilir' : '');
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
    if (rowCountEl) rowCountEl.textContent = nf(shown) + ' ürün · aylık sipariş adedi (hücre üstüne gelince ihtiyaç/depo/karşılama)';
  }

  // ---- SİP. ÖZET (POSM / sipariş özeti) ----
  function renderSipOzet() {
    var rows = state.data.sipOzet || [];
    var body = '';
    var shown = 0;
    rows.forEach(function (r) {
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
