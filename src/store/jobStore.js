'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 gün

function jobsDir() {
  return path.join(__dirname, '..', '..', 'data', 'jobs');
}

function jobPath(id) {
  const safe = String(id || '').replace(/[^a-zA-Z0-9-_]/g, '');
  if (!safe) throw new Error('Geçersiz job id');
  return path.join(jobsDir(), `${safe}.json`);
}

/**
 * Disk tabanlı job store (restart sonrası ayakta kalır).
 */
function createJobStore(opts = {}) {
  const ttlMs = opts.ttlMs != null ? opts.ttlMs : DEFAULT_TTL_MS;
  /** @type {Map<string, object>} */
  const mem = new Map();

  function ensureDir() {
    fs.mkdirSync(jobsDir(), { recursive: true });
  }

  function isExpired(job, now = Date.now()) {
    if (job && job.permanent) return false;
    const t = Number(job && job.createdAt) || 0;
    return !t || now - t > ttlMs;
  }

  function readFile(id) {
    const file = jobPath(id);
    if (!fs.existsSync(file)) return null;
    try {
      const job = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!job || typeof job !== 'object') return null;
      if (isExpired(job)) {
        try { fs.unlinkSync(file); } catch (_e) { /* ignore */ }
        return null;
      }
      if (typeof opts.onLoad === 'function') {
        try { opts.onLoad(job); } catch (e) { console.error('job onLoad', id, e.message); }
      }
      return job;
    } catch (_e) {
      return null;
    }
  }

  function writeFile(id, job) {
    ensureDir();
    const tmp = jobPath(id) + '.tmp';
    const final = jobPath(id);
    fs.writeFileSync(tmp, JSON.stringify(job), 'utf8');
    fs.renameSync(tmp, final);
  }

  function removeFile(id) {
    const file = jobPath(id);
    if (fs.existsSync(file)) {
      try { fs.unlinkSync(file); } catch (_e) { /* ignore */ }
    }
  }

  function loadAll() {
    // Boot’ta tüm job’ları RAM’e basma (dosyalar büyük olabilir); süresi dolmuşları temizle.
    ensureDir();
    let loaded = 0;
    let removed = 0;
    for (const name of fs.readdirSync(jobsDir())) {
      if (!name.endsWith('.json') || name.endsWith('.tmp.json') || name.endsWith('.tmp')) continue;
      const id = name.slice(0, -5);
      const file = jobPath(id);
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (isExpired(raw)) {
          removeFile(id);
          removed += 1;
        } else {
          loaded += 1; // diskte hazır; get() ile lazım olunca yüklenir
        }
      } catch (_e) {
        removeFile(id);
        removed += 1;
      }
    }
    return { loaded, removed };
  }

  function get(id) {
    if (!id) return null;
    if (mem.has(id)) {
      const job = mem.get(id);
      if (isExpired(job)) {
        mem.delete(id);
        removeFile(id);
        return null;
      }
      return job;
    }
    const job = readFile(id);
    if (!job) return null;
    mem.set(id, job);
    return job;
  }

  function set(id, job) {
    const payload = {
      result: job.result,
      inputs: job.inputs || {},
      createdAt: job.createdAt || Date.now(),
      updatedAt: Date.now(),
      lastDownloadUrl: job.lastDownloadUrl || null,
      permanent: !!job.permanent,
      meta: job.meta || null,
      readOnly: !!job.readOnly
    };
    mem.set(id, payload);
    writeFile(id, payload);
    return payload;
  }

  function touch(id, patch = {}) {
    const job = get(id);
    if (!job) return null;
    Object.assign(job, patch);
    job.updatedAt = Date.now();
    if (patch.createdAt == null) job.createdAt = Date.now(); // TTL uzat
    mem.set(id, job);
    writeFile(id, job);
    return job;
  }

  function prune() {
    const now = Date.now();
    let n = 0;
    for (const [id, job] of [...mem.entries()]) {
      if (isExpired(job, now)) {
        mem.delete(id);
        removeFile(id);
        n += 1;
      }
    }
    // disk orphan’ları
    try {
      ensureDir();
      for (const name of fs.readdirSync(jobsDir())) {
        if (!name.endsWith('.json')) continue;
        const id = name.slice(0, -5);
        if (mem.has(id)) continue;
        // Yakın zamanda yazılmış dosyanın süresi dolmuş olamaz: okuma, RAM'e alma
        if (now - fs.statSync(path.join(jobsDir(), name)).mtimeMs < ttlMs) continue;
        if (!readFile(id)) n += 1; // readFile süresi dolmuşu siler
      }
    } catch (_e) { /* ignore */ }
    return n;
  }

  function size() {
    return mem.size;
  }

  return { loadAll, get, set, touch, prune, size, ttlMs };
}

module.exports = { createJobStore, DEFAULT_TTL_MS };
