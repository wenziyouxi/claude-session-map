import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'csm-test-'));
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, '.claude');
process.env.CLAUDE_CONFIG_FILE = path.join(tmp, '.claude.json');
process.env.SESSION_MAP_DATA_DIR = path.join(tmp, 'data');

const scan = await import('../src/scan.mjs');
const PROJECTS = path.join(tmp, '.claude', 'projects');

function entry(type, cwd, content, ts, usage) {
  const o = {
    type,
    cwd,
    timestamp: ts,
    message: { role: type, content },
  };
  if (type === 'assistant') {
    o.message.model = 'test-model';
    if (usage) o.message.usage = usage;
  }
  return o;
}

async function writeSession(slug, rel, entries) {
  const file = path.join(PROJECTS, slug, rel);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, entries.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  return file;
}

const T = '2026-01-01T00:00:00.000Z';

test('subagent transcripts are not counted as sessions', async () => {
  await writeSession('D--alpha', 's1.jsonl', [
    entry('user', 'D:/alpha', 'hello', T),
    entry('assistant', 'D:/alpha', 'hi', T, { input_tokens: 10, output_tokens: 2 }),
  ]);
  await writeSession('D--alpha', 's1/subagents/agent-abc.jsonl', [
    entry('user', 'D:/alpha', 'subagent work', T),
  ]);

  const d = await scan.scanAll({ refresh: true });
  assert.equal(d.totals.sessions, 1);
  const p = d.projects.find((x) => x.path === 'D:/alpha');
  assert.ok(p, 'alpha project exists');
  assert.equal(p.sessions, 1);
});

test('session is attributed to the dominant cwd', async () => {
  await writeSession('D--beta', 's2.jsonl', [
    entry('user', 'D:/beta', 'one', T),
    entry('user', 'D:/elsewhere', 'two', T),
    entry('user', 'D:/beta', 'three', T),
    entry('user', 'D:/beta', 'four', T),
  ]);

  const d = await scan.scanAll({ refresh: true });
  assert.ok(d.projects.some((x) => x.path === 'D:/beta'));
  assert.ok(!d.projects.some((x) => x.path === 'D:/elsewhere' && x.sessions === 1));
});

test('alias maps a renamed parent directory onto children', async () => {
  await scan.saveAlias('D:/old', 'D:/new');
  await writeSession('D--old-sub', 's3.jsonl', [entry('user', 'D:/old/sub', 'renamed', T)]);

  const d = await scan.scanAll({ refresh: true });
  assert.ok(d.projects.some((x) => x.path === 'D:/new/sub'));
});

test('search includes tool results and marks the source', async () => {
  await writeSession('D--gamma', 's4.jsonl', [
    entry('assistant', 'D:/gamma', [{ type: 'text', text: 'ordinary answer' }], T),
    entry('user', 'D:/gamma', [{ type: 'tool_result', content: 'needle inside tool output' }], T),
  ]);

  const r = await scan.searchAll('needle');
  assert.ok(r.results.some((x) => x.source === 'tool'));
  assert.equal(r.results[0].cwd, 'D:/gamma');
});

test('transcript path traversal is rejected', async () => {
  await assert.rejects(() => scan.readTranscript('../outside.jsonl'));
  await assert.rejects(() => scan.readTranscript('/etc/passwd'));
});

test('system paths are classified', () => {
  assert.equal(scan.isSystemPath('C:\\'), true);
  assert.equal(scan.isSystemPath('C:\\Windows\\System32'), true);
  assert.equal(scan.isSystemPath('D:\\blog'), false);
});

after(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});
