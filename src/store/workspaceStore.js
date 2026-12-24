'use strict';

const fs = require('fs');
const path = require('path');

const BRANDS = [
  'LA PRAIRIE',
  'SISLEY',
  'GIVENCHY',
  'DOLCE&GABBANA',
  'HERMES',
  'CAROLINA HERRERA',
  'RABANNE',
  'SENSAI',
  'JEAN PAUL GAULTIER'
];

function workspacesDir() {
  return path.join(__dirname, '..', '..', 'data', 'workspaces');
}

function slugBrand(brand) {
  return String(brand || 'MARKA')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'MARKA';
}

function workspaceKey(brand, forecastYear) {
  const y = Number(forecastYear);
  if (!y) throw new Error('Geçersiz forecast yılı');
  return `${slugBrand(brand)}__${y}`;
}

function workspacePath(key) {
  const safe = String(key || '').replace(/[^a-zA-Z0-9-_]/g, '');
  if (!safe) throw new Error('Geçersiz workspace key');
  return path.join(workspacesDir(), `${safe}.json`);
}

function createWorkspaceStore() {
  /** @type {Map<string, object>} */
  const mem = new Map();

  function ensureDir() {
    fs.mkdirSync(workspacesDir(), { recursive: true });
  }

  function readFile(key) {
    const file = workspacePath(key);
    if (!fs.existsSync(file)) return null;
    try {
      const ws = JSON.parse(fs.readFileSync(file, 'utf8'));
      return ws && typeof ws === 'object' ? ws : null;
    } catch (_e) {
      return null;
    }
  }

  function writeFile(key, ws) {
    ensureDir();
    const tmp = workspacePath(key) + '.tmp';
    const final = workspacePath(key);
    fs.writeFileSync(tmp, JSON.stringify(ws, null, 2), 'utf8');
    fs.renameSync(tmp, final);
  }

  function get(brand, forecastYear) {
    const key = workspaceKey(brand, forecastYear);
    if (mem.has(key)) return mem.get(key);
    const ws = readFile(key);
    if (!ws) return null;
    mem.set(key, ws);
    return ws;
  }

  function getByKey(key) {
    if (!key) return null;
    if (mem.has(key)) return mem.get(key);
    const ws = readFile(key);
    if (!ws) return null;
    mem.set(key, ws);
    return ws;
  }

  function set(ws) {
    if (!ws || !ws.brand || !ws.forecastYear) throw new Error('Workspace brand/forecastYear zorunlu');
    const key = workspaceKey(ws.brand, ws.forecastYear);
    const payload = {
      key,
      brand: String(ws.brand).toUpperCase(),
      baseYear: Number(ws.baseYear) || (Number(ws.forecastYear) - 1),
      forecastYear: Number(ws.forecastYear),
      donem: ws.donem || `${Number(ws.baseYear) || Number(ws.forecastYear) - 1}/${ws.forecastYear}`,
      liveJobId: ws.liveJobId || null,
      baselineJobId: ws.baselineJobId || null,
      budget: ws.budget && ws.budget.jobId ? ws.budget : null,
      openMonth: ws.openMonth != null ? Number(ws.openMonth) : null,
      months: ws.months && typeof ws.months === 'object' ? ws.months : {},
      bayiler: Array.isArray(ws.bayiler) ? ws.bayiler : [],
      createdAt: ws.createdAt || Date.now(),
      updatedAt: Date.now()
    };
    mem.set(key, payload);
    writeFile(key, payload);
    return payload;
  }

  function upsertMonth(brand, forecastYear, month, patch) {
    const ws = get(brand, forecastYear);
    if (!ws) throw new Error('Workspace yok');
    const m = String(Number(month));
    ws.months = ws.months || {};
    ws.months[m] = Object.assign({}, ws.months[m] || {}, patch, {
      month: Number(month),
      updatedAt: Date.now()
    });
    ws.updatedAt = Date.now();
    return set(ws);
  }

  function list(forecastYear) {
    ensureDir();
    const y = forecastYear != null ? Number(forecastYear) : null;
    const out = [];
    for (const name of fs.readdirSync(workspacesDir())) {
      if (!name.endsWith('.json') || name.endsWith('.tmp')) continue;
      const key = name.slice(0, -5);
      const ws = getByKey(key);
      if (!ws) continue;
      if (y != null && Number(ws.forecastYear) !== y) continue;
      out.push(publicMeta(ws));
    }
    out.sort((a, b) => {
      if (a.forecastYear !== b.forecastYear) return b.forecastYear - a.forecastYear;
      return String(a.brand).localeCompare(String(b.brand), 'tr');
    });
    return out;
  }

  function listYears() {
    ensureDir();
    const years = new Set();
    for (const name of fs.readdirSync(workspacesDir())) {
      if (!name.endsWith('.json')) continue;
      const ws = getByKey(name.slice(0, -5));
      if (ws && ws.forecastYear) years.add(Number(ws.forecastYear));
    }
    return [...years].sort((a, b) => b - a);
  }

  function publicMeta(ws) {
    const months = {};
    const src = ws.months || {};
    for (const [k, v] of Object.entries(src)) {
      months[k] = {
        month: Number(v.month || k),
        status: v.status || 'done',
        sealedAt: v.sealedAt || v.updatedAt || null,
        snapshotJobId: v.snapshotJobId || null,
        hasSellout: !!v.hasSellout
      };
    }
    return {
      key: ws.key,
      brand: ws.brand,
      baseYear: ws.baseYear,
      forecastYear: ws.forecastYear,
      donem: ws.donem,
      liveJobId: ws.liveJobId,
      baselineJobId: ws.baselineJobId,
      budget: ws.budget || null,
      openMonth: ws.openMonth,
      months,
      bayiler: Array.isArray(ws.bayiler) ? ws.bayiler : [],
      createdAt: ws.createdAt,
      updatedAt: ws.updatedAt
    };
  }

  function findByLiveJobId(jobId) {
    if (!jobId) return null;
    ensureDir();
    for (const name of fs.readdirSync(workspacesDir())) {
      if (!name.endsWith('.json')) continue;
      const ws = getByKey(name.slice(0, -5));
      if (!ws) continue;
      if (ws.liveJobId === jobId) return ws;
      if (ws.baselineJobId === jobId) return ws;
      if (ws.budget && ws.budget.jobId === jobId) return ws;
      for (const v of Object.values(ws.months || {})) {
        if (v && v.snapshotJobId === jobId) return ws;
      }
    }
    return null;
  }

  return {
    BRANDS,
    workspaceKey,
    get,
    getByKey,
    set,
    upsertMonth,
    list,
    listYears,
    publicMeta,
    findByLiveJobId
  };
}

module.exports = { createWorkspaceStore, BRANDS, workspaceKey, slugBrand };
