(function () {
  'use strict';

  var AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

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
    tab: 'ÖZET',
    metric: 'soF',
    filter: '',
    onlyNonzero: true
  };

  function clearDraft() {
    state.draft = { actuals: {}, forecasts: {}, lansman: {} };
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
    if (show) fillSelloutControls();
  }

  function setEditMode(on) {
    if (!on) clearDraft();
    else clearDraft();
    state.editing = !!on;
    if (btnEdit) btnEdit.classList.toggle('hidden', state.editing);
    if (btnSaveEdits) btnSaveEdits.classList.toggle('hidden', !state.editing);
    if (btnCancelEdits) btnCancelEdits.classList.toggle('hidden', !state.editing);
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

  seedDonemOptions();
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
    resultEl.classList.add('hidden');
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

      state.data = payload.data || {};
      if (!state.data.bayiForecasts) state.data.bayiForecasts = {};
      state.summary = payload.summary;
      state.jobId = payload.jobId || null;
      state.snapshot = null;
      state.loadedSheets = { 'ÖZET': true };
      state.tab = 'ÖZET';
      downloadEl.href = payload.downloadUrl;
      downloadEl.setAttribute('download', '');
      setEditMode(false);
      showSelloutBar(true);
      if (selloutStatus) selloutStatus.textContent = '';

      renderSummary();
      renderTabs();
      render();
      resultEl.classList.remove('hidden');
      if (pageEl) pageEl.classList.add('result-wide');
      statusEl.textContent = 'Önizleme hazır — Excel’i indirebilirsiniz';
      resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      statusEl.textContent = err.message || String(err);
    } finally {
      clearInterval(tick);
      btn.disabled = false;
    }
  });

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
        state.data = body.data || {};
        if (!state.data.bayiForecasts) state.data.bayiForecasts = {};
        state.summary = body.summary;
        state.snapshot = null;
        state.loadedSheets = { 'ÖZET': true };
        clearDraft();
        downloadEl.href = body.downloadUrl;
        fillSelloutControls();
        renderSummary();
        renderTabs();
        ensureSheetLoaded(state.tab).then(function () { render(); });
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
        var radio = metricToggle.querySelector('input[value="soF"]');
        if (radio) radio.checked = true;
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
        state.data = body.data || {};
        if (!state.data.bayiForecasts) state.data.bayiForecasts = {};
        state.summary = body.summary;
        state.snapshot = null;
        state.loadedSheets = { 'ÖZET': true };
        downloadEl.href = body.downloadUrl;
        setEditMode(false);
        renderSummary();
        renderTabs();
        ensureSheetLoaded(state.tab).then(function () { render(); });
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
  metricToggle.addEventListener('change', function (e) {
    if (e.target.name === 'metric') {
      if (state.editing && e.target.value !== 'soF' && e.target.value !== 'siF') {
        statusEl.textContent = 'Düzenlemede yalnızca SO/SI Adet kullanılabilir';
        var keep = metricToggle.querySelector('input[value="' + state.metric + '"]');
        if (keep) keep.checked = true;
        return;
      }
      state.metric = e.target.value;
      render();
    }
  });
  filterEl.addEventListener('input', function () { state.filter = filterEl.value.trim().toLocaleLowerCase('tr'); render(); });
  onlyNonzeroEl.addEventListener('change', function () { state.onlyNonzero = onlyNonzeroEl.checked; render(); });

  // ---- summary ----
  function renderSummary() {
    var s = state.summary || {};
    var chips = [
      ['Marka', s.brand],
      ['Dönem', s.donem || '-'],
      ['Katalog SKU', nf(s.catalog)],
      ['Bayi', (s.bayiler || []).length],
      ['Lansman SKU', nf(s.lansmanSku)],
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
    if (state.editing) flushDomEditsToDraft();
    state.tab = b.getAttribute('data-tab');
    renderTabs();
    ensureSheetLoaded(state.tab).then(function () { render(); });
  });

  function ensureSheetLoaded(tab) {
    if (!state.jobId || !state.data) return Promise.resolve();
    if (!state.loadedSheets) state.loadedSheets = {};
    if (tab === 'ÖZET') return Promise.resolve();
    if (state.loadedSheets[tab]) return Promise.resolve();

    var isBayi = (state.data.bayiler || []).indexOf(tab) >= 0;
    if (isBayi && state.data.bayiForecasts && state.data.bayiForecasts[tab] && state.data.bayiForecasts[tab].length) {
      state.loadedSheets[tab] = true;
      return Promise.resolve();
    }
    if (tab === 'LANSMAN' && state.data.lansman) {
      state.loadedSheets[tab] = true;
      return Promise.resolve();
    }
    if (tab === 'SİPARİŞ' && state.data.siparis) {
      state.loadedSheets[tab] = true;
      return Promise.resolve();
    }

    rowCountEl.textContent = 'Sheet yükleniyor…';
    return fetch('/api/jobs/' + encodeURIComponent(state.jobId) + '/sheet/' + encodeURIComponent(tab))
      .then(function (r) { return r.json(); })
      .then(function (body) {
        if (!body.ok) throw new Error(body.error || 'Sheet yüklenemedi');
        if (!state.data.bayiForecasts) state.data.bayiForecasts = {};
        if (body.rows) state.data.bayiForecasts[tab] = body.rows;
        if (body.lansman) state.data.lansman = body.lansman;
        if (body.siparis) state.data.siparis = body.siparis;
        if (body.ozet) state.data.ozet = body.ozet;
        state.loadedSheets[tab] = true;
      })
      .catch(function (err) {
        rowCountEl.textContent = err.message || String(err);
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

  // ---- render dispatch ----
  function render() {
    if (!state.data) return;
    if (state.editing) flushDomEditsToDraft();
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

  // ---- bayi grid ----
  function renderBayi(bayi) {
    var rows = (state.data.bayiForecasts[bayi] || []);
    var metric = state.metric;
    var ciro = isCiro(metric);
    var keys = editMetricKeys();
    var cur = asOfMonth();
    var fcMonths = forecastMonths();
    var fcSet = {};
    fcMonths.forEach(function (m) { fcSet[m] = true; });
    var totals = new Array(13).fill(0);
    var shown = 0;
    var body = '';
    rows.forEach(function (r) {
      if (!matchFilter(r)) return;
      var vals = [];
      var sum = 0;
      for (var m = 1; m <= 12; m++) {
        var displayKey = metric;
        if (state.editing && keys.canEdit && m === cur) displayKey = keys.actualKey;
        var v = (r.months[m] || {})[displayKey] || 0;
        vals.push(v);
        sum += v;
      }
      if (state.onlyNonzero && sum === 0) return;
      shown++;
      for (var i = 0; i < 12; i++) totals[i] += vals[i];
      totals[12] += sum;

      var cells = '';
      for (var mi = 1; mi <= 12; mi++) {
        var mon = r.months[mi] || {};
        if (state.editing && keys.canEdit && mi === cur) {
          cells += cellInput({
            kind: 'actual',
            field: keys.actualKey,
            bayi: bayi,
            ref: r.ref,
            month: mi,
            value: draftValue('actual', bayi, r.ref, mi, keys.actualKey, mon[keys.actualKey] || 0),
            extraClass: 'current-actual'
          });
        } else if (state.editing && keys.canEdit && fcSet[mi]) {
          cells += cellInput({
            kind: 'forecast',
            field: keys.forecastKey,
            bayi: bayi,
            ref: r.ref,
            month: mi,
            value: draftValue('forecast', bayi, r.ref, mi, keys.forecastKey, mon[keys.forecastKey] || 0)
          });
        } else {
          var vv = vals[mi - 1];
          cells += '<td class="num' + (vv ? '' : ' zero') + '">' + (vv ? nf(vv) : '') + '</td>';
        }
      }

      body += '<tr><td class="ref">' + esc(r.ref) + '</td><td class="urun" title="' + esc(r.urun) + '">' + esc(r.urun) +
        '</td><td class="abc abc-' + esc(r.abc || '-') + '">' + esc(r.abc || '-') + '</td>' +
        '<td class="num idx">' + nf(r.index) + '</td>' +
        cells +
        '<td class="num tot">' + nf(sum) + '</td></tr>';
    });
    var foot = '<tr class="foot"><td colspan="4">TOPLAM (' + nf(shown) + ' ürün)</td>' +
      totals.slice(0, 12).map(function (v) { return '<td class="num">' + nf(v) + '</td>'; }).join('') +
      '<td class="num tot">' + nf(totals[12]) + '</td></tr>';
    var head = '<tr><th class="ref">Referans</th><th class="urun">Ürün</th><th>ABC</th><th class="num">Index</th>' +
      monthHead(fcMonths, cur) + '<th class="num">Toplam</th></tr>';
    gridEl.innerHTML = '<table class="grid-table"><thead>' + head + '</thead><tbody>' + body + '</tbody><tfoot>' + foot + '</tfoot></table>';
    var hint = '';
    if (state.editing && keys.canEdit) {
      hint = ' · ' + AYLAR[cur - 1] + ' gerçekleşen + sonraki ' + fcMonths.length + ' ay forecast';
    }
    rowCountEl.textContent = nf(shown) + ' / ' + nf(rows.length) + ' ürün · ' +
      (ciro ? '₺ ciro' : 'adet') + ' · ' + (metric[0] === 's' && metric[1] === 'o' ? 'SELL-OUT' : 'SELL-IN') + hint;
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
    rowCountEl.textContent = nf(shown) + ' lansman ürünü · ilk ay %80 dağıtım, %20 depo' +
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
    rowCountEl.textContent = nf(shown) + ' ürün · aylık sipariş adedi (hücre üstüne gelince ihtiyaç/depo/karşılama)';
  }
})();
