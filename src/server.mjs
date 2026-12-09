import http from 'node:http';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import {
  scanAll,
  readTranscript,
  searchAll,
  saveAlias,
  removeAlias,
  listAliases,
  DATA_DIR,
} from './scan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MAX_BODY = 32 * 1024;
const VERSION = '0.2.0';
const LOCK_FILE = path.join(DATA_DIR, 'server.lock');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

let boundPort = 0;
let data = null;
let dataAt = 0;
let scanPromise = null;
let knownPaths = new Set();
let scanState = {
  running: false,
  phase: 'idle',
  filesDone: 0,
  filesTotal: 0,
  bytesDone: 0,
  bytesTotal: 0,
  startedAt: null,
  finishedAt: null,
  error: null,
};

function normPath(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function emptyTotals() {
  return {
    projects: 0,
    sessions: 0,
    messages: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    bytes: 0,
    mixedSessions: 0,
    parseErrors: 0,
    lastActive: null,
  };
}

function updateKnown(d) {
  knownPaths = new Set();
  for (const p of d.projects) {
    if (p.path) knownPaths.add(normPath(p.path));
    for (const old of p.relinkedFrom || []) knownPaths.add(normPath(old));
  }
  for (const p of d.knownProjects) if (p.path) knownPaths.add(normPath(p.path));
}

function startScan(force = false) {
  if (scanPromise) return scanPromise;
  scanState = {
    running: true,
    phase: 'walk',
    filesDone: 0,
    filesTotal: 0,
    bytesDone: 0,
    bytesTotal: 0,
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
  };
  scanPromise = scanAll({
    refresh: force,
    onProgress: (p) => Object.assign(scanState, p),
  })
    .then((d) => {
      data = d;
      dataAt = Date.now();
      updateKnown(d);
      scanState = { ...scanState, running: false, phase: 'done', finishedAt: Date.now() };
    })
    .catch((e) => {
      scanState = {
        ...scanState,
        running: false,
        phase: 'error',
        error: String(e?.message || e),
        finishedAt: Date.now(),
      };
    })
    .finally(() => {
      scanPromise = null;
    });
  return scanPromise;
}

function summaryPayload() {
  if (data) return { ...data, scanning: !!scanPromise, progress: scanState };
  return {
    scanning: true,
    progress: scanState,
    generatedAt: null,
    platform: process.platform,
    totals: emptyTotals(),
    projects: [],
    knownProjects: [],
    knownCount: 0,
    aliases: {},
  };
}

function json(res, status, obj) {
  if (res.writableEnded) return;
  let body;
  try {
    body = JSON.stringify(obj);
  } catch {
    body = '{"error":"serialize failed"}';
  }
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function text(res, status, body, type = 'text/plain; charset=utf-8') {
  if (res.writableEnded) return;
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (c) => {
      total += c.length;
      if (total > MAX_BODY) {
        reject(new Error('请求体过大'));
        req.destroy();
      } else {
        chunks.push(c);
      }
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function serveStatic(res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return text(res, 400, 'bad path');
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return text(res, 404, 'not found');
  let buf;
  try {
    buf = await fsp.readFile(file);
  } catch {
    return text(res, 404, 'not found');
  }
  const ext = path.extname(file).toLowerCase();
  const headers = {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
  };
  if (ext === '.html') {
    headers['content-security-policy'] =
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'";
  }
  res.writeHead(200, headers);
  res.end(buf);
}

function hostAllowed(req) {
  const host = String(req.headers.host || '').toLowerCase();
  if (!host) return true;
  if (!boundPort) return true;
  return (
    host === '127.0.0.1:' + boundPort ||
    host === 'localhost:' + boundPort ||
    host === '[::1]:' + boundPort
  );
}

function requireLocalPost(req, res) {
  if (req.headers['x-session-map'] !== '1') {
    json(res, 403, { error: '缺少本地请求头' });
    return false;
  }
  return true;
}

async function handleApi(req, res, u) {
  const p = u.pathname;

  if (p === '/api/health' && req.method === 'GET') {
    return json(res, 200, { ok: true, version: VERSION, scanning: !!scanPromise });
  }

  if (p === '/api/summary' && req.method === 'GET') {
    const force = u.searchParams.get('refresh') === '1';
    const rescan = u.searchParams.get('rescan') === '1';
    if (force || rescan) {
      dataAt = 0;
      if (!scanPromise) startScan(force);
    } else if (!data || Date.now() - dataAt > 15000) {
      if (!scanPromise) startScan(false);
    }
    return json(res, 200, summaryPayload());
  }

  if (p === '/api/transcript' && req.method === 'GET') {
    const file = u.searchParams.get('file');
    const offset = u.searchParams.get('offset');
    const limit = u.searchParams.get('limit');
    try {
      const t = await readTranscript(file, { offset, limit });
      return json(res, 200, t);
    } catch (e) {
      return json(res, 400, { error: e?.message || String(e) });
    }
  }

  if (p === '/api/search' && req.method === 'GET') {
    const q = u.searchParams.get('q') || '';
    const limit = u.searchParams.get('limit');
    try {
      const r = await searchAll(q, { limit: Number(limit) || 200 });
      return json(res, 200, { query: q, ...r });
    } catch (e) {
      return json(res, 500, { error: e?.message || String(e) });
    }
  }

  if (p === '/api/aliases' && req.method === 'GET') {
    return json(res, 200, { aliases: await listAliases() });
  }

  if (p === '/api/relink' && req.method === 'POST') {
    if (!requireLocalPost(req, res)) return;
    if (!data) return json(res, 503, { error: '扫描中，请稍后再试' });
    let body;
    try {
      body = JSON.parse((await readBody(req)) || '{}');
    } catch {
      return json(res, 400, { error: '无效请求' });
    }
    const from = String(body?.from || '');
    const to = String(body?.to || '').trim();
    if (!from || !to) return json(res, 400, { error: '缺少路径' });
    if (!knownPaths.has(normPath(from))) return json(res, 403, { error: '未知的旧路径' });
    let st;
    try {
      st = fs.statSync(to);
    } catch {
      return json(res, 400, { error: '新路径不存在' });
    }
    if (!st.isDirectory()) return json(res, 400, { error: '新路径不是文件夹' });
    await saveAlias(from, to);
    dataAt = 0;
    if (scanPromise) await scanPromise.catch(() => {});
    startScan(false);
    return json(res, 200, { ok: true, from, to, scanning: true });
  }

  if (p === '/api/relink' && req.method === 'DELETE') {
    if (!requireLocalPost(req, res)) return;
    let body;
    try {
      body = JSON.parse((await readBody(req)) || '{}');
    } catch {
      return json(res, 400, { error: '无效请求' });
    }
    const from = String(body?.from || '');
    if (!from) return json(res, 400, { error: '缺少路径' });
    await removeAlias(from);
    dataAt = 0;
    if (scanPromise) await scanPromise.catch(() => {});
    startScan(false);
    return json(res, 200, { ok: true, scanning: true });
  }

  if (p === '/api/open' && req.method === 'POST') {
    if (!requireLocalPost(req, res)) return;
    let body;
    try {
      body = JSON.parse((await readBody(req)) || '{}');
    } catch {
      return json(res, 400, { error: '无效请求' });
    }
    const target = String(body?.path || '');
    if (!target || !knownPaths.has(normPath(target))) {
      return json(res, 403, { error: '未知目录' });
    }
    if (!fs.existsSync(target)) {
      return json(res, 404, { error: '目录已不存在' });
    }
    try {
      if (process.platform === 'win32') {
        spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref();
      } else if (process.platform === 'darwin') {
        spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
      }
      return json(res, 200, { ok: true });
    } catch (e) {
      return json(res, 500, { error: e?.message || String(e) });
    }
  }

  return json(res, 404, { error: 'not found' });
}

async function handle(req, res) {
  try {
    if (!hostAllowed(req)) return json(res, 403, { error: 'host not allowed' });
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (u.pathname.startsWith('/api/')) return await handleApi(req, res, u);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(res, 405, { error: 'method not allowed' });
    }
    return await serveStatic(res, u.pathname);
  } catch (e) {
    console.error('[session-map]', e);
    json(res, 500, { error: e?.message || String(e) });
  }
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (e) => {
      server.off('listening', onListening);
      reject(e);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    /* ignore */
  }
}

async function probeExisting(port) {
  try {
    const r = await fetch('http://127.0.0.1:' + port + '/api/health', {
      signal: AbortSignal.timeout(700),
    });
    if (!r.ok) return false;
    const j = await r.json();
    return !!j && j.ok === true && j.version === VERSION;
  } catch {
    return false;
  }
}

async function acquireLock(requestedPort) {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      const fh = await fsp.open(LOCK_FILE, 'wx');
      await fh.writeFile(
        JSON.stringify({ pid: process.pid, port: requestedPort, startedAt: new Date().toISOString() })
      );
      await fh.close();
      return { fresh: true };
    } catch (e) {
      if (e?.code !== 'EEXIST') throw e;
      let lock = null;
      try {
        lock = JSON.parse(await fsp.readFile(LOCK_FILE, 'utf8'));
      } catch {
        /* stale */
      }
      if (lock?.port && (await probeExisting(lock.port))) {
        return { reused: true, port: lock.port };
      }
      if (lock?.pid) {
        try {
          process.kill(lock.pid, 0);
          await new Promise((r) => setTimeout(r, 600));
          if (lock?.port && (await probeExisting(lock.port))) {
            return { reused: true, port: lock.port };
          }
          return { reused: true, port: lock.port || requestedPort };
        } catch {
          /* dead pid */
        }
      }
      try {
        await fsp.unlink(LOCK_FILE);
      } catch {
        /* ignore */
      }
    }
  }
  return { fresh: true };
}

async function writeLock(port) {
  try {
    await fsp.writeFile(
      LOCK_FILE,
      JSON.stringify({ pid: process.pid, port, startedAt: new Date().toISOString() })
    );
  } catch {
    /* ignore */
  }
}

function releaseLockSync() {
  try {
    const lock = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
    if (lock.pid === process.pid) fs.unlinkSync(LOCK_FILE);
  } catch {
    /* ignore */
  }
}

export async function startServer({ port = 8788, noOpen = false, refresh = false } = {}) {
  if (await probeExisting(port)) {
    const url = 'http://127.0.0.1:' + port;
    if (!noOpen) openBrowser(url);
    return { server: null, port, url, reused: true };
  }

  const lock = await acquireLock(port);
  if (lock.reused) {
    const url = 'http://127.0.0.1:' + lock.port;
    if (!noOpen) openBrowser(url);
    return { server: null, port: lock.port, url, reused: true };
  }

  const server = http.createServer(handle);
  let actual = port;
  let lastError = null;
  for (let i = 0; i < 25; i++) {
    try {
      await listen(server, actual);
      lastError = null;
      break;
    } catch (e) {
      lastError = e;
      if (e?.code === 'EADDRINUSE') {
        actual++;
        continue;
      }
      releaseLockSync();
      throw e;
    }
  }
  if (lastError) {
    releaseLockSync();
    throw lastError;
  }

  boundPort = actual;
  await writeLock(actual);
  startScan(refresh);

  process.once('exit', releaseLockSync);
  process.once('SIGINT', () => {
    releaseLockSync();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    releaseLockSync();
    process.exit(0);
  });

  const url = 'http://127.0.0.1:' + actual;
  if (!noOpen) openBrowser(url);

  return { server, port: actual, url, reused: false };
}
