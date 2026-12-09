const $ = (sel) => document.querySelector(sel);

const els = {
  subtitle: $('#subtitle'),
  stats: $('#stats'),
  tree: $('#tree'),
  search: $('#searchInput'),
  refresh: $('#refreshBtn'),
  hideSystem: $('#hideSystem'),
  lostOnly: $('#lostOnly'),
  showEmpty: $('#showEmpty'),
  empty: $('#emptyState'),
  project: $('#projectView'),
  transcript: $('#transcriptView'),
  searchView: $('#searchView'),
  panel: $('#panel'),
  toast: $('#toast'),
  scanBanner: $('#scanBanner'),
  scanText: $('#scanText'),
  scanFill: $('#scanFill'),
  relinkDialog: $('#relinkDialog'),
  relinkForm: $('#relinkForm'),
  relinkInput: $('#relinkInput'),
  relinkOld: $('#relinkOld'),
  relinkSuggestions: $('#relinkSuggestions'),
  relinkOk: $('#relinkOk'),
  relinkCancel: $('#relinkCancel'),
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const state = {
  summary: null,
  project: null,
  selectedPath: null,
  transcript: null,
  search: null,
  returnTo: null,
  pollTimer: null,
  restored: false,
  platform: 'win32',
};

/* ---------------- API ---------------- */

async function api(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(await errorText(r));
  return r.json();
}

async function apiPost(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-session-map': '1' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(await errorText(r));
  return r.json();
}

async function apiDelete(url, body) {
  const r = await fetch(url, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json', 'x-session-map': '1' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(await errorText(r));
  return r.json();
}

async function errorText(r) {
  let msg = 'HTTP ' + r.status;
  try {
    const j = await r.json();
    msg = j.error || msg;
  } catch {
    /* ignore */
  }
  return msg;
}

/* ---------------- summary / scan ---------------- */

async function loadSummary() {
  try {
    const d = await api('/api/summary');
    state.summary = d;
    if (d.platform) state.platform = d.platform;
    renderSubtitle();
    renderScanBanner(d);
    renderStats();
    renderTree();
    if (d.scanning) {
      schedulePoll();
    } else {
      clearPoll();
      maybeRestore();
    }
  } catch (e) {
    els.subtitle.textContent = '读取失败';
    els.tree.innerHTML = `<div class="loading">读取失败：${esc(e.message)}</div>`;
  }
}

function schedulePoll() {
  clearTimeout(state.pollTimer);
  state.pollTimer = setTimeout(loadSummary, 800);
}

function clearPoll() {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
}

function renderSubtitle() {
  const t = state.summary?.totals;
  if (!t) return;
  const scan = state.summary.scanning ? ' · 扫描中' : '';
  els.subtitle.textContent = `${t.projects} 个文件夹 · ${t.sessions} 个会话${scan} · ~/.claude/projects`;
}

function renderScanBanner(d) {
  const p = d.progress || {};
  if (!d.scanning) {
    if (p.error) {
      els.scanBanner.hidden = false;
      els.scanText.textContent = '扫描失败：' + p.error;
      els.scanFill.style.width = '100%';
    } else {
      els.scanBanner.hidden = true;
    }
    return;
  }
  els.scanBanner.hidden = false;
  const total = p.filesTotal || 0;
  const done = p.filesDone || 0;
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  if (p.phase === 'error' || p.error) {
    els.scanText.textContent = '扫描失败：' + (p.error || '未知错误');
    els.scanFill.style.width = '100%';
  } else if (p.phase === 'walk' || !total) {
    els.scanText.textContent = '正在查找会话文件…';
    els.scanFill.style.width = '4%';
  } else {
    els.scanText.textContent = `正在扫描 ${done}/${total} 个文件（${pct}%）`;
    els.scanFill.style.width = Math.max(4, pct) + '%';
  }
}

async function waitForScan({ render = true } = {}) {
  for (let i = 0; i < 120; i++) {
    const d = await api('/api/summary');
    state.summary = d;
    if (d.platform) state.platform = d.platform;
    if (render) {
      renderSubtitle();
      renderScanBanner(d);
      renderStats();
      renderTree();
    }
    if (!d.scanning) {
      clearPoll();
      return d;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  if (state.summary?.scanning) schedulePoll();
  return state.summary;
}

/* ---------------- URL ---------------- */

function setUrl(params) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) if (v) u.set(k, v);
  const qs = u.toString();
  try {
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : ''));
  } catch {
    /* ignore */
  }
}

function maybeRestore() {
  if (state.restored) return;
  state.restored = true;
  const params = new URLSearchParams(location.search);
  const file = params.get('file');
  const path = params.get('path');
  const q = params.get('q');
  if (file) {
    showTranscript(file, 'project');
    return;
  }
  if (path) {
    const p = findProject(path);
    if (p) {
      selectProject(p, { updateUrl: false });
      return;
    }
  }
  if (q) {
    els.search.value = q;
    runSearch(q);
  }
}

function pathKey(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function findProject(path) {
  const key = pathKey(path);
  return state.summary?.projects?.find((p) => p.path && pathKey(p.path) === key);
}

/* ---------------- stats ---------------- */

function renderStats() {
  const t = state.summary?.totals;
  if (!t) return;
  const sub1 = t.mixedSessions ? `${t.mixedSessions} 个会话跨目录` : '出现过对话的目录';
  const sub2 = t.parseErrors ? `${t.parseErrors} 行格式异常` : 'JSONL 转录文件';
  const cards = [
    ['文件夹', t.projects, sub1],
    ['会话', fmtNum(t.sessions), sub2],
    ['消息', fmtNum(t.messages), 'user + assistant'],
    ['Token', fmtTokens(t.tokens.total), '输入 + 输出（含缓存）'],
    ['占用', fmtBytes(t.bytes), '转录文件大小'],
    ['最近活动', fmtRelative(t.lastActive), fmtDate(t.lastActive)],
  ];
  els.stats.innerHTML = cards
    .map(
      ([label, value, sub]) =>
        `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-sub">${sub}</div></div>`
    )
    .join('');
}

/* ---------------- tree ---------------- */

function currentItems() {
  if (!state.summary) return [];
  let items = [...state.summary.projects];
  if (els.lostOnly.checked) items = items.filter((p) => p.exists === false);
  if (els.hideSystem.checked) items = items.filter((p) => !p.system);

  if (els.showEmpty.checked) {
    let known = [...(state.summary.knownProjects || [])];
    if (els.lostOnly.checked) known = known.filter((p) => p.exists === false);
    if (els.hideSystem.checked) known = known.filter((p) => !p.system);
    items = items.concat(
      known.map((p) => ({
        ...p,
        sessions: 0,
        sessionList: [],
        messages: 0,
        bytes: 0,
        tokens: { total: 0 },
        lastActive: null,
        mixedSessions: 0,
        parseErrors: 0,
      }))
    );
  }
  return items;
}

function buildTree(items) {
  const root = { name: '', children: new Map(), projects: [], count: 0 };
  for (const p of items) {
    const raw = String(p.path || p.slug || '').replace(/\\/g, '/');
    const parts = raw.split('/').filter(Boolean);
    if (!parts.length) continue;
    let node = root;
    for (const seg of parts) {
      if (!node.children.has(seg)) {
        node.children.set(seg, { name: seg, children: new Map(), projects: [], count: 0 });
      }
      node = node.children.get(seg);
    }
    node.projects.push(p);
  }
  (function aggregate(n) {
    let c = n.projects.length;
    for (const ch of n.children.values()) c += aggregate(ch);
    n.count = c;
    return c;
  })(root);
  return root;
}

function renderTree() {
  if (!state.summary) return;
  const items = currentItems();
  const root = buildTree(items);
  els.tree.innerHTML = '';
  if (!root.children.size) {
    els.tree.innerHTML = `<div class="loading">${state.summary?.scanning ? '正在扫描…' : '没有匹配的目录'}</div>`;
    return;
  }
  renderNode(root, els.tree, 0);
}

function renderNode(node, container, depth) {
  for (const p of node.projects) {
    const btn = document.createElement('button');
    btn.className = 'tree-leaf';
    if (p.exists === false) btn.classList.add('missing');
    if (p.system) btn.classList.add('system');
    if (state.selectedPath && p.path && pathKey(state.selectedPath) === pathKey(p.path)) {
      btn.classList.add('active');
    }
    btn.title = p.path || p.slug || '';
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = recencyColor(p.lastActive);
    const name = document.createElement('span');
    name.className = 'tname';
    name.textContent = p.name || basename(p.path || p.slug);
    const count = document.createElement('span');
    count.className = 'tcount';
    count.textContent = p.sessions ?? 0;
    btn.append(dot, name, count);
    btn.addEventListener('click', () => selectProject(p));
    container.appendChild(btn);
  }

  const children = [...node.children.values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
  );
  for (const child of children) {
    const det = document.createElement('details');
    det.open = depth < 2;
    const summary = document.createElement('summary');
    const name = document.createElement('span');
    name.className = 'tname';
    name.textContent = child.name;
    const count = document.createElement('span');
    count.className = 'tcount';
    count.textContent = child.count;
    summary.append(name, count);
    det.appendChild(summary);
    const box = document.createElement('div');
    box.className = 'tree-children';
    renderNode(child, box, depth + 1);
    det.appendChild(box);
    container.appendChild(det);
  }
}

/* ---------------- project ---------------- */

function selectProject(p, opts = {}) {
  state.project = p;
  state.selectedPath = p.path;
  els.empty.hidden = true;
  els.transcript.hidden = true;
  els.searchView.hidden = true;
  els.project.hidden = false;
  renderTree();
  renderProject(p);
  if (p.path && opts.updateUrl !== false) setUrl({ path: p.path });
}

function renderProject(p) {
  const pathText = p.path || p.name || p.slug;
  const sessions = p.sessionList || [];
  const pills = [];
  if (p.exists === false) pills.push('<span class="pill bad">目录已不存在</span>');
  else if (p.exists === true) pills.push('<span class="pill ok">目录存在</span>');
  if (p.relinkedFrom?.length) pills.push('<span class="pill ok">已重新关联</span>');
  if (p.system) pills.push('<span class="pill">系统目录</span>');

  const relinkedNote = p.relinkedFrom?.length
    ? `<div class="old-path">原路径：${p.relinkedFrom.map(esc).join('，')}</div>`
    : '';
  const mixedNote =
    p.mixedSessions > 0
      ? `<div class="old-path">${p.mixedSessions} 个会话中途切换过目录，已按出现次数最多的目录归属。</div>`
      : '';
  const parseNote =
    p.parseErrors > 0
      ? `<div class="old-path">有 ${p.parseErrors} 行无法解析，可能来自更新的 Claude Code 格式。</div>`
      : '';

  const rows = sessions
    .map((s) => {
      const model = s.models?.[0] ? `<span class="model">${esc(s.models[0])}</span>` : '';
      const git = s.gitBranch ? `<span class="model">${esc(s.gitBranch)}</span>` : '';
      const mixed = s.mixedCwd ? '<span class="warn">多目录</span>' : '';
      const bad = s.parseErrors ? `<span class="warn">${s.parseErrors} 行异常</span>` : '';
      return `<div class="session-row" data-file="${escAttr(s.file)}" data-session="${escAttr(s.sessionId)}" data-path="${escAttr(p.path || '')}">
        <div class="s-main">
          <div class="s-title">${esc(s.preview || '（无预览）')}</div>
          <div class="s-meta">
            <span>${fmtDate(s.lastTs || s.mtimeMs)}</span>
            <span>${fmtNum(s.messages)} 条记录</span>
            <span>${fmtTokens(s.tokens?.total || 0)} tokens</span>
            <span>${fmtBytes(s.size)}</span>
            ${model}${git}${mixed}${bad}
          </div>
        </div>
        <div class="s-actions">
          <button class="btn small" data-act="view">查看对话</button>
          ${resumeButtons(p.path, s.sessionId, true)}
        </div>
      </div>`;
    })
    .join('');

  const actions = [`<button class="btn" data-act="open" ${p.exists === false || !p.path ? 'disabled' : ''}>打开文件夹</button>`];
  if (p.exists === false) actions.push('<button class="btn" data-act="relink">重新关联…</button>');
  if (p.relinkedFrom?.length) actions.push('<button class="btn ghost" data-act="unrelink">解除关联</button>');
  actions.push(`<button class="btn ghost" data-act="copy-path" ${p.path ? '' : 'disabled'}>复制路径</button>`);

  els.project.innerHTML = `
    <div class="project-head">
      <div class="t-info">
        <div class="crumb">${esc(p.slug || '')}</div>
        <h2>${esc(pathText)}</h2>
        <div class="meta-line">
          ${pills.join('')}
          <span>${p.sessions} 个会话</span>
          <span>${fmtNum(p.messages || 0)} 条消息</span>
          <span>${fmtTokens(p.tokens?.total || 0)} tokens</span>
          <span>${fmtBytes(p.bytes || 0)}</span>
          <span>最近 ${fmtRelative(p.lastActive)}</span>
        </div>
        ${relinkedNote}${mixedNote}${parseNote}
      </div>
      <div class="actions">${actions.join('')}</div>
    </div>
    <div class="session-list">
      ${rows || '<div class="loading">这个目录没有会话记录</div>'}
    </div>`;
}

function showProjectView() {
  if (!state.project) return resetView();
  els.empty.hidden = true;
  els.transcript.hidden = true;
  els.searchView.hidden = true;
  els.project.hidden = false;
  renderProject(state.project);
  if (state.project.path) setUrl({ path: state.project.path });
}

/* ---------------- transcript ---------------- */

async function showTranscript(file, origin = 'project') {
  state.returnTo = origin;
  els.empty.hidden = true;
  els.project.hidden = true;
  els.searchView.hidden = true;
  els.transcript.hidden = false;
  els.transcript.innerHTML = '<div class="loading">读取对话…</div>';
  try {
    const t = await api('/api/transcript?file=' + encodeURIComponent(file) + '&limit=200');
    state.transcript = { file, t, loaded: t.messages.length };
    renderTranscript();
    setUrl({ file });
  } catch (e) {
    els.transcript.innerHTML = `<div class="loading">读取失败：${esc(e.message)}</div>`;
  }
}

function renderTranscript() {
  const { file, t, loaded } = state.transcript;
  const pathText = t.cwd || state.project?.path || '';
  const messages = t.messages.map(renderMessage).join('');
  const more =
    loaded < t.total
      ? `<div class="more-wrap"><button class="btn" data-act="more">加载更多（${loaded} / ${t.total}）</button></div>`
      : '';
  const summary = t.summary ? ' · ' + t.summary : '';
  const mixed = t.mixedCwd ? ' · 多目录会话' : '';

  els.transcript.innerHTML = `
    <div class="transcript-head">
      <div class="t-info">
        <h2>${esc(pathText || file)}</h2>
        <p>${esc(t.sessionId)} · ${t.total} 条可读消息${t.firstTs ? ' · ' + fmtDate(t.firstTs) : ''}${esc(summary)}${mixed}</p>
      </div>
      <div class="actions">
        <button class="btn ghost" data-act="back">← 返回</button>
        ${resumeButtons(pathText, t.sessionId, false)}
        <button class="btn ghost" data-act="copy-file">复制文件路径</button>
      </div>
    </div>
    <div class="messages">
      ${messages || '<div class="loading">没有可显示的消息</div>'}
    </div>
    ${more}`;
}

function renderMessage(m) {
  const roleLabel = m.role === 'user' ? '用户' : 'Claude';
  const tools = (m.tools || [])
    .map(
      (t) =>
        `<span class="tool-chip"><b>${esc(t.name)}</b>${t.detail ? `<span>${esc(t.detail)}</span>` : ''}</span>`
    )
    .join('');
  return `<article class="msg ${m.role}${m.sidechain ? ' sidechain' : ''}">
    <div class="msg-head">
      <span class="msg-role">${roleLabel}</span>
      ${m.ts ? `<span class="msg-time">${fmtDate(m.ts)}</span>` : ''}
      ${m.model ? `<span class="msg-model">${esc(m.model)}</span>` : ''}
      ${m.sidechain ? '<span class="msg-time">sidechain</span>' : ''}
    </div>
    ${m.text ? `<div class="msg-text">${esc(m.text)}</div>` : ''}
    ${tools ? `<div class="msg-tools">${tools}</div>` : ''}
  </article>`;
}

async function loadMore() {
  if (!state.transcript) return;
  const { file, t, loaded } = state.transcript;
  try {
    const next = await api(
      `/api/transcript?file=${encodeURIComponent(file)}&offset=${loaded}&limit=200`
    );
    t.messages.push(...next.messages);
    state.transcript.loaded += next.messages.length;
    renderTranscript();
  } catch (e) {
    toast('加载失败：' + e.message);
  }
}

/* ---------------- search ---------------- */

let searchTimer = null;

function onSearchInput() {
  clearTimeout(searchTimer);
  const q = els.search.value.trim();
  if (!q) {
    if (state.search) resetView();
    return;
  }
  if (q.length < 2) return;
  searchTimer = setTimeout(() => runSearch(q), 350);
}

async function runSearch(q) {
  els.empty.hidden = true;
  els.project.hidden = true;
  els.transcript.hidden = true;
  els.searchView.hidden = false;
  els.searchView.innerHTML = '<div class="loading">搜索中…</div>';
  try {
    const d = await api('/api/search?q=' + encodeURIComponent(q) + '&limit=200');
    state.search = { q, data: d };
    renderSearchView();
    setUrl({ q });
  } catch (e) {
    els.searchView.innerHTML = `<div class="loading">搜索失败：${esc(e.message)}</div>`;
  }
}

function renderSearchView() {
  if (!state.search) return resetView();
  const { q, data } = state.search;
  els.empty.hidden = true;
  els.project.hidden = true;
  els.transcript.hidden = true;
  els.searchView.hidden = false;
  const rows = data.results
    .map(
      (r) => `<button class="hit" data-act="open-hit" data-file="${escAttr(r.file)}">
        <div class="hit-path">${esc(r.cwd || r.file)}</div>
        <div class="hit-meta">${r.role === 'user' ? '用户' : 'Claude'}${r.ts ? ' · ' + fmtDate(r.ts) : ''} · ${esc(r.sessionId)}${r.source === 'tool' ? ' · 工具结果' : ''}</div>
        <div class="hit-snippet">${highlight(r.snippet, q)}</div>
      </button>`
    )
    .join('');
  const scope = `扫描 ${data.scannedFiles}/${data.totalFiles} 个文件 · ${(data.tookMs / 1000).toFixed(1)}s`;
  const note = data.truncated ? ' · 结果达到上限或超时，可能不完整' : '';
  els.searchView.innerHTML = `
    <div class="search-head">
      <h2>搜索“${esc(q)}”</h2>
      <p>${data.results.length ? `找到 ${data.results.length} 条结果` : '没有找到匹配内容'} · ${scope}${note}</p>
    </div>
    <div class="search-list">${rows || '<div class="loading">换个关键词试试</div>'}</div>`;
  setUrl({ q });
}

function resetView() {
  state.selectedPath = null;
  state.project = null;
  state.search = null;
  state.transcript = null;
  els.searchView.hidden = true;
  els.project.hidden = true;
  els.transcript.hidden = true;
  els.empty.hidden = false;
  renderTree();
  setUrl({});
}

/* ---------------- actions ---------------- */

async function onPanelClick(e) {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  const row = btn.closest('.session-row');

  if (act === 'open') {
    if (!state.project?.path) return;
    try {
      await apiPost('/api/open', { path: state.project.path });
      toast('已在资源管理器打开');
    } catch (err) {
      toast(err.message);
    }
  } else if (act === 'copy-path') {
    copy(state.project?.path || '');
  } else if (act === 'view') {
    showTranscript(row.dataset.file, 'project');
  } else if (act === 'resume') {
    copyResume(btn.dataset.shell, btn.dataset.path, btn.dataset.session);
  } else if (act === 'relink') {
    openRelinkDialog();
  } else if (act === 'unrelink') {
    const from = state.project?.relinkedFrom?.[0];
    if (!from) return;
    try {
      await apiDelete('/api/relink', { from });
      const d = await waitForScan();
      const restored = d.projects.find((p) => p.path && pathKey(p.path) === pathKey(from));
      if (restored) selectProject(restored);
      else resetView();
      toast('已解除关联');
    } catch (err) {
      toast(err.message);
    }
  } else if (act === 'back') {
    if (state.returnTo === 'search' && state.search) renderSearchView();
    else showProjectView();
  } else if (act === 'more') {
    loadMore();
  } else if (act === 'copy-file') {
    copy(state.transcript?.file || '');
  } else if (act === 'open-hit') {
    showTranscript(btn.dataset.file, 'search');
  }
}

function resumeButtons(path, sessionId, small) {
  if (!path || !UUID_RE.test(sessionId || '')) {
    return '<span class="resume-disabled" title="子代理或非标准会话，无法 resume">resume 不可用</span>';
  }
  const shells =
    state.platform === 'win32'
      ? [
          ['cmd', 'cmd'],
          ['pwsh', 'PowerShell'],
        ]
      : [['sh', 'shell']];
  const cls = small ? 'btn small ghost' : 'btn ghost';
  return `<span class="resume-group"><span class="resume-label">resume</span>${shells
    .map(
      ([sh, label]) =>
        `<button class="${cls}" data-act="resume" data-shell="${sh}" data-path="${escAttr(path)}" data-session="${escAttr(sessionId)}" title="复制 ${label} 的 resume 命令">${label}</button>`
    )
    .join('')}</span>`;
}

function resumeCommand(shell, path, sessionId) {
  if (shell === 'pwsh') {
    return `Set-Location -LiteralPath '${String(path).replace(/'/g, "''")}'; claude --resume ${sessionId}`;
  }
  if (shell === 'cmd') {
    return `cd /d "${path}" && claude --resume ${sessionId}`;
  }
  return `cd "${path}" && claude --resume ${sessionId}`;
}

function copyResume(shell, path, sessionId) {
  if (!path || !sessionId) {
    toast('缺少路径或会话 ID');
    return;
  }
  copy(resumeCommand(shell, path, sessionId));
}

/* ---------------- relink ---------------- */

function openRelinkDialog() {
  const p = state.project;
  if (!p) return;
  const from = p.path || p.relinkedFrom?.[0];
  if (!from) return;
  els.relinkOld.textContent = '旧路径：' + from;
  els.relinkInput.value = parentDir(from);

  const suggestions = new Set();
  for (const x of state.summary?.projects || []) if (x.path && x.exists !== false) suggestions.add(x.path);
  for (const x of state.summary?.knownProjects || []) if (x.path && x.exists) suggestions.add(x.path);
  const parent = parentDir(from);
  if (parent) suggestions.add(parent);
  els.relinkSuggestions.innerHTML = [...suggestions]
    .sort()
    .map((x) => `<option value="${escAttr(x)}"></option>`)
    .join('');

  els.relinkDialog.showModal();
  setTimeout(() => els.relinkInput.focus(), 30);
}

async function submitRelink() {
  const p = state.project;
  const from = p?.path || p?.relinkedFrom?.[0];
  const to = els.relinkInput.value.trim();
  if (!from || !to) {
    toast('请输入新路径');
    return false;
  }
  try {
    await apiPost('/api/relink', { from, to });
    els.relinkDialog.close();
    const d = await waitForScan();
    const target =
      d.projects.find((x) => x.path && pathKey(x.path) === pathKey(to)) ||
      d.projects.find((x) => (x.relinkedFrom || []).some((old) => old.toLowerCase() === from.toLowerCase()));
    if (target) selectProject(target);
    else resetView();
    toast('已重新关联');
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  }
}

/* ---------------- toast / format ---------------- */

async function copy(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制：' + String(text).slice(0, 90));
  } catch {
    toast('复制失败，请手动复制');
  }
}

let toastTimer = null;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2600);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function escAttr(s) {
  return esc(s).replace(/`/g, '&#96;');
}

function escRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlight(text, q) {
  const escaped = esc(text);
  const pattern = escRegExp(esc(q));
  if (!pattern) return escaped;
  try {
    return escaped.replace(new RegExp('(' + pattern + ')', 'gi'), '<mark>$1</mark>');
  } catch {
    return escaped;
  }
}

function fmtNum(n) {
  return new Intl.NumberFormat('zh-CN').format(Number(n) || 0);
}

function fmtTokens(n) {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(n);
}

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + ' GB';
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
  return n + ' B';
}

function fmtDate(v) {
  if (!v) return '—';
  const d = typeof v === 'number' ? new Date(v) : new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtRelative(v) {
  if (!v) return '—';
  const d = typeof v === 'number' ? new Date(v) : new Date(v);
  const diff = Date.now() - d.getTime();
  if (Number.isNaN(diff)) return '—';
  if (diff < 60e3) return '刚刚';
  if (diff < 3600e3) return Math.floor(diff / 60e3) + ' 分钟前';
  if (diff < 86400e3) return Math.floor(diff / 3600e3) + ' 小时前';
  if (diff < 7 * 86400e3) return Math.floor(diff / 86400e3) + ' 天前';
  return d.toLocaleDateString('zh-CN');
}

function recencyColor(iso) {
  if (!iso) return 'var(--faint)';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 'var(--faint)';
  const days = (Date.now() - t) / 86400e3;
  if (days <= 7) return 'var(--green)';
  if (days <= 30) return 'var(--amber)';
  return 'var(--faint)';
}

function basename(p) {
  const s = String(p || '').replace(/[\\/]+$/, '');
  const parts = s.split(/[\\/]/);
  return parts[parts.length - 1] || s;
}

function parentDir(p) {
  const s = String(p || '').replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  return i > 0 ? s.slice(0, i) : s;
}

/* ---------------- init ---------------- */

async function refresh() {
  els.refresh.disabled = true;
  try {
    await api('/api/summary?rescan=1');
    await waitForScan();
    if (state.project?.path) {
      const updated = findProject(state.project.path);
      if (updated) {
        state.project = updated;
        if (!els.project.hidden) renderProject(updated);
      }
    }
    toast('已刷新');
  } catch (e) {
    toast('刷新失败：' + e.message);
  } finally {
    els.refresh.disabled = false;
  }
}

els.refresh.addEventListener('click', refresh);
els.search.addEventListener('input', onSearchInput);
els.panel.addEventListener('click', onPanelClick);
els.hideSystem.addEventListener('change', renderTree);
els.lostOnly.addEventListener('change', renderTree);
els.showEmpty.addEventListener('change', renderTree);
els.relinkCancel.addEventListener('click', () => els.relinkDialog.close());
els.relinkOk.addEventListener('click', (e) => {
  e.preventDefault();
  submitRelink();
});
els.relinkForm.addEventListener('submit', (e) => {
  e.preventDefault();
  submitRelink();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!els.transcript.hidden) {
      if (state.returnTo === 'search' && state.search) renderSearchView();
      else showProjectView();
    } else if (!els.searchView.hidden) {
      els.search.value = '';
      resetView();
    }
  }
});

loadSummary();
