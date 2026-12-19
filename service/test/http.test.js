import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/index.js';

async function start() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'waypoint-http-'));
  const app = await createApp({ PORT: '3081', HOST: '127.0.0.1', DATA_DIR: dataDir, WAYPOINT_CONTROL_DIR: path.join(dataDir, 'control'), LOG_LEVEL: 'error', HERMES_AUTO_START: 'false' });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => app.bridgeServer.listen(0, '127.0.0.1', resolve));
  return { ...app, base: `http://127.0.0.1:${app.server.address().port}`, bridgeBase: `http://127.0.0.1:${app.bridgeServer.address().port}` };
}
async function stop(server, bridgeServer) {
  await Promise.all([server, bridgeServer].filter(Boolean).map((s) => new Promise((resolve) => s.close(resolve))));
}

test('healthz, config, and model catalog return sanitized JSON', async () => {
  const app = await start();
  try {
    const health = await fetch(`${app.base}/healthz`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.dryRun, true);
    const config = await fetch(`${app.base}/config`).then((r) => r.json());
    assert.equal(typeof config.hermes.home, 'string');
    assert.equal(JSON.stringify(config).includes(app.config.bridge.token), false);
    const catalog = await fetch(`${app.base}/hermes/model-catalog?provider=openai-codex`).then((r) => r.json());
    assert.equal(catalog.providers.length, 1);
    assert.equal(catalog.providers[0].id, 'openai-codex');
    assert.ok(catalog.providers[0].models.length > 0);
    assert.equal(JSON.stringify(catalog).includes('sk-'), false);
    const anthropic = await fetch(`${app.base}/hermes/model-catalog?provider=anthropic`).then((r) => r.json());
    assert.ok(anthropic.providers[0].models.some((m) => m.id === 'claude-opus-5-5'));
  } finally { await stop(app.server, app.bridgeServer); }
});

test('bridge requires the CEO token', async () => {
  const app = await start();
  try {
    const denied = await fetch(`${app.bridgeBase}/bridge/tools`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool: 'health', args: {} }) });
    assert.equal(denied.status, 403);
    const ok = await fetch(`${app.bridgeBase}/bridge/tools`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${app.config.bridge.token}` }, body: JSON.stringify({ tool: 'health', args: {} }) });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).ok, true);
    app.board.list = async () => ({ tasks: [{ id: 't_1a2b3c4d', ref: 'SUN-1', title: 'Audit', body: 'long brief', status: 'done', assignee: 'explorer' }] });
    const tasks = await fetch(`${app.bridgeBase}/bridge/tools`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${app.config.bridge.token}` }, body: JSON.stringify({ tool: 'list_tasks', args: {} }) }).then((r) => r.json());
    assert.deepEqual(tasks, { tasks: [{ id: 't_1a2b3c4d', ref: 'SUN-1', title: 'Audit', status: 'done', assignee: 'explorer' }] }, 'the CEO can map refs to board ids');
  } finally { await stop(app.server, app.bridgeServer); }
});

test('CEO conversation HTTP endpoints expose only the agreed contract', async () => {
  const app = await start();
  try {
    app.hermes.ceoConversation = async () => ({ sessionId: null, messages: [] });
    app.hermes.sendCeoMessage = async (body) => ({ sessionId: 'sess_http', reply: `echo:${body.message}`, messages: [
      { role: 'user', text: body.message, at: '2026-10-06T00:00:00.000Z' },
      { role: 'ceo', text: `echo:${body.message}`, at: '2026-10-06T00:00:01.000Z' },
    ] });
    const conversation = await fetch(`${app.base}/hermes/ceo/conversation`).then((r) => r.json());
    assert.deepEqual(conversation, { sessionId: null, messages: [] });
    const turn = await fetch(`${app.base}/hermes/ceo/messages`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'hello' }),
    }).then((r) => r.json());
    assert.equal(turn.sessionId, 'sess_http');
    assert.equal(turn.reply, 'echo:hello');
    assert.deepEqual(turn.messages.map((m) => m.role), ['user', 'ceo']);
    assert.equal(Object.keys(turn).sort().join(','), 'messages,reply,sessionId');
  } finally { await stop(app.server, app.bridgeServer); }
});

test('CEO threads omit empty General and retain prior messages only in settled history', async () => {
  const app = await start();
  try {
    app.board.list = async () => ({ tasks: [
      { id: 't_aaaaaaaa', ref: 'SUN-1', title: 'Older task', status: 'running', createdAt: '2026-10-06T00:00:00.000Z' },
      { id: 't_bbbbbbbb', ref: 'SUN-2', title: 'Newer task', status: 'todo', createdAt: '2026-10-07T00:00:00.000Z' },
      { id: 't_cccccccc', ref: 'SUN-3', title: 'Archived', status: 'archived', createdAt: '2026-10-08T00:00:00.000Z' },
    ] });
    app.hermes.listCeoThreads = async () => ({ busyThreadId: 't_aaaaaaaa', threads: [
      { threadId: 'general', messageCount: 4, updatedAt: '2026-10-06T00:00:00.000Z', lastText: 'hi' },
      { threadId: 't_aaaaaaaa', messageCount: 2, updatedAt: '2999-01-01T00:00:00.000Z', lastText: 'talked' },
    ] });
    const body = await fetch(`${app.base}/hermes/ceo/threads`).then((r) => r.json());
    assert.equal(body.busyThreadId, 't_aaaaaaaa');
    assert.deepEqual(body.threads.map((t) => [t.threadId, t.title, t.ref, t.messageCount]), [['t_aaaaaaaa', 'Older task', 'SUN-1', 2], ['t_bbbbbbbb', 'Newer task', 'SUN-2', 0], ['general', 'Previous conversations', null, 4]]);
    assert.equal(body.threads.at(-1).settled, true);
    app.hermes.listCeoThreads = async () => ({ busyThreadId: null, threads: [{ threadId: 'general', messageCount: 0 }] });
    app.reads.clear();
    const empty = await fetch(`${app.base}/hermes/ceo/threads`).then(r => r.json());
    assert.equal(empty.threads.some(t => t.threadId === 'general'), false);
  } finally { await stop(app.server, app.bridgeServer); }
});
test('DELETE /hermes/ceo/threads/:id deletes a task thread', async () => {
  const app = await start();
  try {
    const seen = [];
    app.hermes.deleteCeoThread = async (id) => { seen.push(id); return { deleted: true, threadId: id }; };
    const response = await fetch(`${app.base}/hermes/ceo/threads/t_aaaaaaaa`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { deleted: true, threadId: 't_aaaaaaaa' });
    assert.deepEqual(seen, ['t_aaaaaaaa']);
  } finally { await stop(app.server, app.bridgeServer); }
});
test('Hermes skill HTTP routes expose all skills, safe detail, and toggle errors', async () => {
  const app = await start();
  try {
    const skill = { name: 'spike', description: 'Experiment safely.', category: 'software-development', source: 'builtin', enabled: false, locked: false, waypoint: false };
    const bridge = { name: 'waypoint-ceo-bridge', description: 'Bridge.', category: '', source: 'local', enabled: true, locked: true, waypoint: true };
    app.hermes.skills = async () => ({ available: true, runtime: { running: true, state: 'running' }, skills: [skill, bridge], counts: { total: 2, enabled: 1, disabled: 1, locked: 1, builtin: 1, local: 1, hub: 0 }, scope: 'ceo' });
    app.hermes.skill = async (name) => {
      if (name !== 'spike') throw Object.assign(new Error('Hermes skill not found'), { status: 404, code: 'not_found' });
      return { available: true, skill: { ...skill, overview: 'No secrets here.', files: [{ name: 'SKILL.md', size: 120 }] } };
    };
    app.hermes.setSkillEnabled = async (name, body) => {
      if (typeof body.enabled !== 'boolean') throw Object.assign(new Error('enabled must be a boolean'), { status: 400, code: 'bad_request' });
      if (name === 'waypoint-ceo-bridge' && body.enabled === false) throw Object.assign(new Error('This Hermes skill is locked and cannot be disabled from Waypoint.'), { status: 409, code: 'conflict', details: { name } });
      if (name !== 'spike') throw Object.assign(new Error('Hermes skill not found'), { status: 404, code: 'not_found', details: { name } });
      return { available: true, skill: { ...skill, enabled: Boolean(body.enabled) }, skills: [{ ...skill, enabled: Boolean(body.enabled) }, bridge], counts: { total: 2, enabled: body.enabled ? 2 : 1, disabled: body.enabled ? 0 : 1, locked: 1, builtin: 1, local: 1, hub: 0 } };
    };
    const list = await fetch(`${app.base}/hermes/skills`).then((r) => r.json());
    assert.deepEqual(list.skills.map((s) => [s.name, s.enabled, s.locked]), [['spike', false, false], ['waypoint-ceo-bridge', true, true]]);
    assert.equal(list.counts.disabled, 1);
    const detail = await fetch(`${app.base}/hermes/skills/spike`).then((r) => r.json());
    assert.deepEqual(detail.skill.files, [{ name: 'SKILL.md', size: 120 }]);
    assert.equal(JSON.stringify(detail).includes('secret-token'), false);
    const enabled = await fetch(`${app.base}/hermes/skills/spike`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
    assert.equal(enabled.status, 200);
    assert.equal((await enabled.json()).skill.enabled, true);
    const locked = await fetch(`${app.base}/hermes/skills/waypoint-ceo-bridge`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
    assert.equal(locked.status, 409);
    const unknown = await fetch(`${app.base}/hermes/skills/missing`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
    assert.equal(unknown.status, 404);
    const badBody = await fetch(`${app.base}/hermes/skills/spike`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: 'false' }) });
    assert.equal(badBody.status, 400);
  } finally { await stop(app.server, app.bridgeServer); }
});


test('slow reads answer from cache until a write clears it', async () => {
  const app = await start();
  try {
    let version = 1;
    app.board.list = async () => ({ tasks: [{ id: `t_${version}` }] });
    app.board.create = async () => { version = 2; return { id: 't_2' }; };
    const read = () => fetch(`${app.base}/tasks`).then((r) => r.json());
    assert.deepEqual(await read(), { tasks: [{ id: 't_1' }] });
    version = 3;
    assert.deepEqual(await read(), { tasks: [{ id: 't_1' }] }, 'a repeat read is served from cache');
    const created = await fetch(`${app.base}/tasks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'New', project: 'p' }) });
    assert.equal(created.status, 201);
    assert.deepEqual(await read(), { tasks: [{ id: 't_2' }] }, 'the read after a write is fresh');
  } finally { await stop(app.server, app.bridgeServer); }
});

test('CEO attachments upload as JSON and download with safe headers', async () => {
  const app = await start();
  try {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const post = (body) => fetch(`${app.base}/hermes/ceo/attachments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const created = await post({ name: 'shot.png', data: png.toString('base64') });
    assert.equal(created.status, 201);
    const image = await created.json();
    assert.equal(image.type, 'image/png');
    assert.equal(image.path, undefined);
    const served = await fetch(`${app.base}/hermes/ceo/attachments/${image.id}`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/png');
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
    assert.match(served.headers.get('content-disposition'), /^inline;/);
    assert.ok(Buffer.from(await served.arrayBuffer()).equals(png));
    const page = await (await post({ name: 'page.html', data: Buffer.from('<script>alert(1)</script>').toString('base64') })).json();
    const download = await fetch(`${app.base}/hermes/ceo/attachments/${page.id}`);
    assert.equal(download.headers.get('content-type'), 'application/octet-stream');
    assert.match(download.headers.get('content-disposition'), /^attachment;/);
    await download.arrayBuffer();
    assert.equal((await fetch(`${app.base}/hermes/ceo/attachments/nope`)).status, 404);
    const raw = await fetch(`${app.base}/hermes/ceo/attachments`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png });
    assert.equal(raw.status, 415);
  } finally { await stop(app.server, app.bridgeServer); }
});

test('named CEO conversations validate projects, link tasks and cannot be resurrected after deletion', async () => {
  const app = await start();
  try {
    const url = app.base + '/hermes/ceo/threads';
    const request = (method, path, body) => fetch(url + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    app.board.list = async () => ({ tasks: [] });
    app.board.show = async () => ({ id: 't_aaaaaaaa' });
    assert.equal((await request('POST', '', { title: ' ' })).status, 400);
    assert.ok((await request('POST', '', { title: 'Launch', projectId: 'missing' })).status >= 400);
    const chat = await (await request('POST', '', { title: 'Launch' })).json();
    assert.match(chat.threadId, /^chat_/);
    const path = '/' + chat.threadId;
    const linked = await (await request('PATCH', path, { addTask: 'SUN-1', title: 'Private beta' })).json();
    assert.deepEqual(linked.taskIds, ['t_aaaaaaaa']);
    const { threads } = await (await fetch(url)).json();
    assert.equal(threads.find(t => t.threadId === chat.threadId).title, 'Private beta');
    assert.equal((await request('DELETE', path, {})).status, 200);
    assert.equal((await request('PATCH', path, { settled: false })).status, 404);
  } finally { await stop(app.server, app.bridgeServer); }
});

test('project folder browser returns usable directories only on the control API', async t => {
  const app = await start();
  t.after(() => stop(app.server, app.bridgeServer));
  const directory = path.join(app.config.dataDir, 'picker');
  const child = path.join(directory, 'Existing project');
  await fs.mkdir(child, { recursive: true });
  await fs.writeFile(path.join(directory, 'file.txt'), '');
  const post = (base, body) => fetch(base + '/project-folders', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await post(app.bridgeBase, { directory })).status, 404);
  assert.equal((await post(app.base, { directory: 'relative' })).status, 400);
  assert.equal((await post(app.base, { directory: path.join(child, 'missing') })).status, 400);
  const listing = await (await post(app.base, { directory })).json();
  assert.deepEqual(listing.folders, ['Existing project']);
  const selected = await (await post(app.base, { directory: path.join(listing.directory, listing.folders[0]) })).json();
  assert.equal(selected.parent, directory);
  const project = await app.store.createProject({ name: 'Selected', directory: selected.directory });
  assert.equal(project.directory, await fs.realpath(child));
  await app.store.setProjectRoot(listing.directory);
  assert.equal((await app.store.createProject({ name: 'Automatic' })).directory, path.join(directory, 'Automatic'));
});

test('legacy enabled preference cannot restore developer routes', async t => {
  const app = await start();
  t.after(() => stop(app.server, app.bridgeServer));
  await fs.writeFile(path.join(app.config.dataDir, 'dev-mode.json'), '{"enabled":true}');
  for (const [method, route] of [['GET', '/dev'], ['PUT', '/dev'], ['POST', '/dev/update'], ['POST', '/dev/previews'], ['DELETE', '/dev/previews']]) {
    const res = await fetch(app.base + route, { method, headers: { 'content-type': 'application/json' } });
    assert.equal(res.status, 404);
  }
});
