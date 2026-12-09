import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

export const CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
export const PROJECTS_DIR = path.join(CLAUDE_HOME, 'projects');
export const CONFIG_FILE =
  process.env.CLAUDE_CONFIG_FILE || path.join(os.homedir(), '.claude.json');
export const DATA_DIR =
  process.env.SESSION_MAP_DATA_DIR || path.join(os.homedir(), '.claude-session-map');

const CACHE_FILE = path.join(DATA_DIR, 'cache.json');
const ALIAS_FILE = path.join(DATA_DIR, 'aliases.json');
const CACHE_VERSION = 2;

const IS_WINDOWS = process.platform === 'win32';
const CASE_INSENSITIVE = IS_WINDOWS || process.platform === 'darwin';

const fileCache = new Map();
let cacheLoaded = false;
let aliases = null;

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function normalizeKey(p) {
  let s = String(p || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
  return CASE_INSENSITIVE ? s.toLowerCase() : s;
}

export function encodePath(p) {
  return String(p).replace(/[^A-Za-z0-9]/g, '-');
}

export function contentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n');
  }
  return '';
}

function searchableText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const b of content) {
    if (!b) continue;
    if (b.type === 'text' && typeof b.text === 'string') {
      parts.push(b.text);
    } else if (b.type === 'tool_result') {
      if (typeof b.content === 'string') parts.push(b.content);
      else if (Array.isArray(b.content)) {
        for (const x of b.content) {
          if (x && x.type === 'text' && typeof x.text === 'string') parts.push(x.text);
        }
      }
    }
  }
  return parts.join('\n');
}

export function isNoiseUserText(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return (
    s.startsWith('<task-notification>') ||
    s.startsWith('<tool-use-id>') ||
    s.startsWith('<output-file>') ||
    s.startsWith('<persisted-output>') ||
    s.startsWith('<local-command-stdout>') ||
    s.startsWith('<system-reminder>') ||
    s.startsWith('<user-prompt-submit-hook>') ||
    s.startsWith('<command-name>') ||
    s.startsWith('<command-message>') ||
    s.startsWith('Caveat:') ||
    s.startsWith('[Request interrupted')
  );
}

export function isSystemPath(p) {
  const s = String(p || '').replace(/\//g, '\\');
  if (/^[A-Za-z]:\\?$/.test(s)) return true;
  return /\\(Windows|Program Files( \(x86\))?|ProgramData|AppData|Steam|SteamLibrary|node_modules|\$Recycle\.Bin|System Volume Information)(\\|$)/i.test(
    s
  );
}

function baseName(p) {
  const n = String(p).replace(/[\\/]+$/, '');
  const parts = n.split(/[\\/]/);
  return parts[parts.length - 1] || n;
}

async function atomicWriteJson(file, obj) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  await fsp.writeFile(tmp, JSON.stringify(obj, null, 2), 'utf8');
  await fsp.rename(tmp, file);
}

/* ---------------- cache ---------------- */

async function loadCache() {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    const d = JSON.parse(await fsp.readFile(CACHE_FILE, 'utf8'));
    if (d && d.version === CACHE_VERSION && d.files) {
      for (const [k, v] of Object.entries(d.files)) {
        if (v && v.summary) fileCache.set(k, v);
      }
    }
  } catch {
    /* no cache */
  }
}

async function saveCache() {
  try {
    const files = {};
    for (const [k, v] of fileCache) files[k] = v;
    await atomicWriteJson(CACHE_FILE, { version: CACHE_VERSION, files });
  } catch {
    /* cache is best-effort */
  }
}

/* ---------------- aliases ---------------- */

async function loadAliases() {
  if (aliases) return aliases;
  aliases = new Map();
  try {
    const d = JSON.parse(await fsp.readFile(ALIAS_FILE, 'utf8'));
    if (d && typeof d === 'object') {
      for (const [k, v] of Object.entries(d)) {
        if (k && typeof v === 'string' && v) aliases.set(normalizeKey(k), v);
      }
    }
  } catch {
    /* no aliases */
  }
  return aliases;
}

async function writeAliases() {
  const obj = {};
  for (const [k, v] of aliases) obj[k] = v;
  await atomicWriteJson(ALIAS_FILE, obj);
}

export async function saveAlias(from, to) {
  await loadAliases();
  aliases.set(normalizeKey(from), String(to));
  await writeAliases();
}

export async function removeAlias(from) {
  await loadAliases();
  const key = normalizeKey(from);
  aliases.delete(key);
  await writeAliases();
}

export async function listAliases() {
  await loadAliases();
  const obj = {};
  for (const [k, v] of aliases) obj[k] = v;
  return obj;
}

function resolveAlias(p) {
  let cur = p;
  for (let i = 0; i < 8; i++) {
    const key = normalizeKey(cur);
    if (aliases.has(key)) {
      cur = aliases.get(key);
      continue;
    }
    let bestKey = null;
    let bestTarget = null;
    for (const [k, v] of aliases) {
      if (key.startsWith(k + '/') && (!bestKey || k.length > bestKey.length)) {
        bestKey = k;
        bestTarget = v;
      }
    }
    if (!bestKey) break;
    const normalized = String(cur).replace(/\\/g, '/');
    const rest = normalized.slice(bestKey.length); // starts with "/"
    const sep = String(cur).includes('\\') ? '\\' : '/';
    const base = String(bestTarget).replace(/[\\/]+$/, '');
    cur = base + rest.replace(/\//g, sep);
  }
  return cur;
}

/* ---------------- files ---------------- */

async function listSessionFiles() {
  let dirs;
  try {
    dirs = await fsp.readdir(PROJECTS_DIR, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const dir = path.join(PROJECTS_DIR, d.name);
    let files;
    try {
      files = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const f of files) {
      // Only direct session files. Nested subagents/tool-results are not sessions.
      if (f.isFile() && f.name.endsWith('.jsonl')) out.push(path.join(dir, f.name));
    }
  }
  return out;
}

function dominantCwd(counts, lastTs, fallback) {
  let best = fallback;
  let bestCount = -1;
  let bestTs = '';
  for (const [cwd, count] of counts) {
    const ts = lastTs.get(cwd) || '';
    if (count > bestCount || (count === bestCount && ts > bestTs)) {
      best = cwd;
      bestCount = count;
      bestTs = ts;
    }
  }
  return best;
}

async function summarizeFile(file, refresh = false) {
  const st = await fsp.stat(file);
  const cached = fileCache.get(file);
  if (!refresh && cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached.summary;
  }

  const summary = {
    file,
    rel: path.relative(PROJECTS_DIR, file).split(path.sep).join('/'),
    name: path.basename(file),
    sessionId: path.basename(file, '.jsonl'),
    size: st.size,
    mtimeMs: st.mtimeMs,
    cwd: null,
    cwds: [],
    mixedCwd: false,
    firstTs: null,
    lastTs: null,
    user: 0,
    assistant: 0,
    messages: 0,
    preview: '',
    summaryText: '',
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    models: [],
    gitBranch: null,
    version: null,
    parseErrors: 0,
  };

  const models = new Set();
  const cwdCounts = new Map();
  const cwdLastTs = new Map();
  let firstCwd = null;
  let rl;
  try {
    rl = readline.createInterface({
      input: fs.createReadStream(file, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      if (!line || line.length < 2) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        summary.parseErrors++;
        continue;
      }
      if (typeof o.cwd === 'string' && o.cwd) {
        if (!firstCwd) firstCwd = o.cwd;
        cwdCounts.set(o.cwd, (cwdCounts.get(o.cwd) || 0) + 1);
        if (o.timestamp) cwdLastTs.set(o.cwd, o.timestamp);
      }
      if (typeof o.version === 'string' && !summary.version) summary.version = o.version;
      if (typeof o.gitBranch === 'string' && !summary.gitBranch) summary.gitBranch = o.gitBranch;
      if (o.timestamp) {
        if (!summary.firstTs || o.timestamp < summary.firstTs) summary.firstTs = o.timestamp;
        if (!summary.lastTs || o.timestamp > summary.lastTs) summary.lastTs = o.timestamp;
      }
      if (o.type === 'summary' && o.summary && !summary.summaryText) {
        summary.summaryText = String(o.summary).slice(0, 300);
      }
      if (o.type !== 'user' && o.type !== 'assistant') continue;
      const msg = o.message || {};
      const role = msg.role || o.type;
      summary.messages++;
      if (role === 'user') summary.user++;
      else if (role === 'assistant') summary.assistant++;
      if (msg.model) models.add(String(msg.model));
      if (role === 'assistant' && msg.usage) {
        const u = msg.usage;
        const input =
          num(u.input_tokens || u.prompt_tokens) +
          num(u.cache_creation_input_tokens) +
          num(u.cache_read_input_tokens);
        const output = num(u.output_tokens || u.completion_tokens);
        summary.tokens.input += input;
        summary.tokens.output += output;
        summary.tokens.cacheRead += num(u.cache_read_input_tokens);
        summary.tokens.cacheWrite += num(u.cache_creation_input_tokens);
      }
      if (role === 'user' && !summary.preview && !o.isMeta) {
        const t = contentText(msg.content).replace(/\s+/g, ' ').trim();
        if (t && !isNoiseUserText(t)) summary.preview = t.slice(0, 140);
      }
    }
  } catch {
    /* unreadable file */
  } finally {
    try {
      rl?.close();
    } catch {
      /* ignore */
    }
  }

  summary.cwd = dominantCwd(cwdCounts, cwdLastTs, firstCwd);
  summary.cwds = [...cwdCounts.keys()];
  summary.mixedCwd = cwdCounts.size > 1;
  summary.tokens.total = summary.tokens.input + summary.tokens.output;
  summary.models = [...models];

  fileCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, summary });
  return summary;
}

async function readConfigProjects() {
  try {
    const d = JSON.parse(await fsp.readFile(CONFIG_FILE, 'utf8'));
    const projects =
      d.projects && typeof d.projects === 'object' ? Object.keys(d.projects) : [];
    const bySlug = new Map();
    for (const p of projects) bySlug.set(encodePath(p), p);
    return { projects, bySlug };
  } catch {
    return { projects: [], bySlug: new Map() };
  }
}

function sessionSortValue(s) {
  const t = s.lastTs ? Date.parse(s.lastTs) : NaN;
  return Number.isFinite(t) ? t : s.mtimeMs;
}

/* ---------------- scan ---------------- */

export async function scanAll({ refresh = false, onProgress = null } = {}) {
  await loadCache();
  await loadAliases();

  const files = await listSessionFiles();
  const config = await readConfigProjects();

  const fileSet = new Set(files);
  for (const k of [...fileCache.keys()]) if (!fileSet.has(k)) fileCache.delete(k);

  const summaries = [];
  let done = 0;
  let bytesDone = 0;
  const totalBytes = await Promise.all(
    files.map(async (f) => {
      try {
        return (await fsp.stat(f)).size;
      } catch {
        return 0;
      }
    })
  ).then((arr) => arr.reduce((a, b) => a + b, 0));

  for (const f of files) {
    try {
      summaries.push(await summarizeFile(f, refresh));
    } catch {
      /* skip */
    }
    done++;
    try {
      bytesDone += (await fsp.stat(f)).size;
    } catch {
      /* ignore */
    }
    if (onProgress) {
      onProgress({
        phase: 'scan',
        filesDone: done,
        filesTotal: files.length,
        bytesDone,
        bytesTotal: totalBytes,
      });
    }
  }

  const groups = new Map();
  for (const s of summaries) {
    const slug = s.rel.split('/')[0] || '';
    const original = s.cwd || config.bySlug.get(slug) || null;
    const p = original ? resolveAlias(original) : null;
    const key = p ? normalizeKey(p) : 'slug:' + slug;
    let g = groups.get(key);
    if (!g) {
      g = { path: p, slug, sessions: [], originalPaths: new Set() };
      groups.set(key, g);
    } else if (!g.path && p) {
      g.path = p;
    }
    if (original && p && normalizeKey(original) !== normalizeKey(p)) {
      g.originalPaths.add(original);
    }
    g.sessions.push(s);
  }

  const projects = [];
  for (const g of groups.values()) {
    const sessions = g.sessions.sort((a, b) => sessionSortValue(b) - sessionSortValue(a));
    const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
    let messages = 0;
    let user = 0;
    let assistant = 0;
    let bytes = 0;
    let mixedSessions = 0;
    let parseErrors = 0;
    let lastActive = null;
    let firstActive = null;
    const models = new Set();

    for (const s of sessions) {
      messages += s.messages;
      user += s.user;
      assistant += s.assistant;
      bytes += s.size;
      if (s.mixedCwd) mixedSessions++;
      parseErrors += s.parseErrors || 0;
      tokens.input += s.tokens.input;
      tokens.output += s.tokens.output;
      tokens.cacheRead += s.tokens.cacheRead;
      tokens.cacheWrite += s.tokens.cacheWrite;
      for (const m of s.models || []) models.add(m);
      if (s.lastTs && (!lastActive || s.lastTs > lastActive)) lastActive = s.lastTs;
      if (s.firstTs && (!firstActive || s.firstTs < firstActive)) firstActive = s.firstTs;
    }
    tokens.total = tokens.input + tokens.output;

    const fallbackTime = new Date(Math.max(...sessions.map((s) => s.mtimeMs))).toISOString();
    projects.push({
      key: g.path ? normalizeKey(g.path) : 'slug:' + g.slug,
      path: g.path,
      slug: g.slug,
      name: g.path ? baseName(g.path) : '未知路径 · ' + g.slug,
      exists: g.path ? fs.existsSync(g.path) : null,
      system: g.path ? isSystemPath(g.path) : false,
      sessions: sessions.length,
      mixedSessions,
      parseErrors,
      messages,
      user,
      assistant,
      bytes,
      tokens,
      models: [...models],
      lastActive: lastActive || fallbackTime,
      firstActive: firstActive || fallbackTime,
      relinkedFrom: [...g.originalPaths],
      preview: sessions.find((s) => s.summaryText)?.summaryText || sessions[0]?.preview || '',
      sessionList: sessions.map((s) => ({
        file: s.rel,
        sessionId: s.sessionId,
        size: s.size,
        mtimeMs: s.mtimeMs,
        firstTs: s.firstTs,
        lastTs: s.lastTs,
        messages: s.messages,
        user: s.user,
        assistant: s.assistant,
        tokens: s.tokens,
        preview: s.preview || s.summaryText,
        models: s.models,
        gitBranch: s.gitBranch,
        version: s.version,
        mixedCwd: s.mixedCwd,
        parseErrors: s.parseErrors,
      })),
    });
  }

  projects.sort((a, b) => {
    const ta = Date.parse(a.lastActive) || 0;
    const tb = Date.parse(b.lastActive) || 0;
    return tb - ta;
  });

  const represented = new Set(projects.filter((p) => p.path).map((p) => normalizeKey(p.path)));
  const knownList = [];
  const seenKnown = new Set();
  for (const raw of config.projects) {
    const p = resolveAlias(raw);
    const k = normalizeKey(p);
    if (represented.has(k) || seenKnown.has(k)) continue;
    seenKnown.add(k);
    knownList.push({
      path: p,
      name: baseName(p),
      exists: fs.existsSync(p),
      system: isSystemPath(p),
      sessions: 0,
    });
  }
  const knownProjects = knownList.sort((a, b) => a.path.localeCompare(b.path));

  const totals = {
    projects: projects.length,
    sessions: projects.reduce((n, p) => n + p.sessions, 0),
    messages: projects.reduce((n, p) => n + p.messages, 0),
    tokens: projects.reduce(
      (n, p) => ({
        input: n.input + p.tokens.input,
        output: n.output + p.tokens.output,
        cacheRead: n.cacheRead + p.tokens.cacheRead,
        cacheWrite: n.cacheWrite + p.tokens.cacheWrite,
        total: n.total + p.tokens.total,
      }),
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
    ),
    bytes: projects.reduce((n, p) => n + p.bytes, 0),
    mixedSessions: projects.reduce((n, p) => n + p.mixedSessions, 0),
    parseErrors: projects.reduce((n, p) => n + p.parseErrors, 0),
    lastActive: projects.reduce((t, p) => (!t || p.lastActive > t ? p.lastActive : t), null),
  };

  await saveCache();

  return {
    generatedAt: new Date().toISOString(),
    platform: process.platform,
    claudeDir: CLAUDE_HOME,
    projectsDir: PROJECTS_DIR,
    totals,
    projects,
    knownProjects,
    knownCount: config.projects.length,
    aliases: Object.fromEntries(aliases),
  };
}

/* ---------------- transcript ---------------- */

export function resolveProjectFile(rel) {
  if (typeof rel !== 'string' || !rel) throw new Error('缺少文件参数');
  const base = path.resolve(PROJECTS_DIR);
  const abs = path.resolve(base, rel);
  if (abs !== base && !abs.startsWith(base + path.sep)) throw new Error('非法文件路径');
  if (!abs.endsWith('.jsonl')) throw new Error('只支持 .jsonl 文件');
  return abs;
}

export async function readTranscript(rel, { offset = 0, limit = 200 } = {}) {
  await loadAliases();
  const abs = resolveProjectFile(rel);
  offset = Math.max(0, Number(offset) || 0);
  limit = Math.min(500, Math.max(1, Number(limit) || 200));

  const out = {
    file: path.relative(PROJECTS_DIR, abs).split(path.sep).join('/'),
    sessionId: path.basename(abs, '.jsonl'),
    cwd: null,
    cwds: [],
    mixedCwd: false,
    summary: '',
    firstTs: null,
    lastTs: null,
    total: 0,
    messages: [],
  };

  const cwdCounts = new Map();
  const cwdLastTs = new Map();
  let firstCwd = null;
  let rl;
  let index = 0;
  try {
    rl = readline.createInterface({
      input: fs.createReadStream(abs, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      if (!line) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof o.cwd === 'string' && o.cwd) {
        if (!firstCwd) firstCwd = o.cwd;
        cwdCounts.set(o.cwd, (cwdCounts.get(o.cwd) || 0) + 1);
        if (o.timestamp) cwdLastTs.set(o.cwd, o.timestamp);
      }
      if (o.type === 'summary' && o.summary && !out.summary) out.summary = String(o.summary).slice(0, 500);
      if (o.timestamp) {
        if (!out.firstTs || o.timestamp < out.firstTs) out.firstTs = o.timestamp;
        if (!out.lastTs || o.timestamp > out.lastTs) out.lastTs = o.timestamp;
      }
      if (o.type !== 'user' && o.type !== 'assistant') continue;
      if (o.isMeta) continue;

      const msg = o.message || {};
      const role = msg.role || o.type;
      const text = contentText(msg.content).trim();
      const tools = [];
      if (Array.isArray(msg.content)) {
        for (const b of msg.content) {
          if (b && b.type === 'tool_use') {
            const input = b.input || {};
            const detail =
              input.file_path ||
              input.path ||
              input.command ||
              input.pattern ||
              input.description ||
              input.query ||
              input.url ||
              '';
            tools.push({ name: b.name || 'tool', detail: String(detail).slice(0, 160) });
          }
        }
      }
      if (!text && tools.length === 0) continue;
      if (role === 'user' && tools.length === 0 && isNoiseUserText(text)) continue;

      if (index >= offset && index < offset + limit) {
        out.messages.push({
          role,
          ts: o.timestamp || null,
          model: msg.model || null,
          text,
          tools,
          sidechain: !!(o.isSidechain || o.isSideChain),
        });
      }
      index++;
    }
  } finally {
    try {
      rl?.close();
    } catch {
      /* ignore */
    }
  }
  out.total = index;
  out.cwd = dominantCwd(cwdCounts, cwdLastTs, firstCwd);
  out.cwds = [...cwdCounts.keys()];
  out.mixedCwd = cwdCounts.size > 1;
  if (out.cwd) out.cwd = resolveAlias(out.cwd);
  return out;
}

/* ---------------- search ---------------- */

export async function searchAll(query, { limit = 200, timeBudgetMs = 20000 } = {}) {
  const started = Date.now();
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) {
    return {
      results: [],
      scannedFiles: 0,
      totalFiles: 0,
      scannedBytes: 0,
      truncated: false,
      tookMs: 0,
    };
  }
  await loadCache();
  await loadAliases();
  limit = Math.min(300, Math.max(1, Number(limit) || 200));
  const perFileLimit = 5;

  const rawFiles = await listSessionFiles();
  const files = [];
  for (const f of rawFiles) {
    try {
      const st = await fsp.stat(f);
      files.push({ file: f, size: st.size, mtimeMs: st.mtimeMs });
    } catch {
      /* skip */
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const results = [];
  let scannedFiles = 0;
  let scannedBytes = 0;
  let truncated = false;
  const deadline = started + timeBudgetMs;

  for (const { file, size } of files) {
    if (results.length >= limit || Date.now() > deadline) {
      truncated = true;
      break;
    }
    scannedFiles++;
    scannedBytes += size;
    const rel = path.relative(PROJECTS_DIR, file).split(path.sep).join('/');
    let cwd = fileCache.get(file)?.summary?.cwd || null;
    let fileHits = 0;
    let rl;
    try {
      rl = readline.createInterface({
        input: fs.createReadStream(file, { encoding: 'utf8' }),
        crlfDelay: Infinity,
      });
      for await (const line of rl) {
        if (results.length >= limit || Date.now() > deadline) {
          truncated = true;
          break;
        }
        if (!line.toLowerCase().includes(q)) continue;
        let o;
        try {
          o = JSON.parse(line);
        } catch {
          continue;
        }
        if (!cwd && o.cwd) cwd = o.cwd;
        if (o.type !== 'user' && o.type !== 'assistant') continue;
        if (o.isMeta) continue;
        const msg = o.message || {};
        const full = searchableText(msg.content);
        if (!full) continue;
        if (isNoiseUserText(full)) continue;
        const idx = full.toLowerCase().indexOf(q);
        if (idx < 0) continue;
        const messageText = contentText(msg.content);
        const start = Math.max(0, idx - 60);
        const end = Math.min(full.length, idx + q.length + 90);
        results.push({
          file: rel,
          sessionId: path.basename(file, '.jsonl'),
          cwd: cwd ? resolveAlias(cwd) : null,
          ts: o.timestamp || null,
          role: msg.role || o.type,
          source: messageText.toLowerCase().includes(q) ? 'message' : 'tool',
          snippet: full.slice(start, end).replace(/\s+/g, ' ').trim(),
        });
        fileHits++;
        if (fileHits >= perFileLimit) break;
      }
    } catch {
      /* skip file */
    } finally {
      try {
        rl?.close();
      } catch {
        /* ignore */
      }
    }
  }

  results.sort((a, b) => {
    const bySource = (a.source === 'tool' ? 1 : 0) - (b.source === 'tool' ? 1 : 0);
    if (bySource) return bySource;
    return (Date.parse(b.ts) || 0) - (Date.parse(a.ts) || 0);
  });

  return {
    results,
    scannedFiles,
    totalFiles: files.length,
    scannedBytes,
    truncated,
    tookMs: Date.now() - started,
  };
}
