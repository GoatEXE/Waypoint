import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { OrgStore } from '../src/store.js';
import { KanbanBoard } from '../src/kanban.js';

test('fresh and resumed projects use stable folders and never seed General', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wp-projects-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new OrgStore(dir);
  await store.setProjectRoot(path.join(dir, 'root'));
  assert.deepEqual(await store.listProjects(), []);
  const p = await store.createProject({ name: 'Beta', purpose: 'Invite testers' });
  assert.equal(p.directory, path.join(dir, 'root', 'Beta'));
  await assert.rejects(store.createProject({ name: 'beta' }), /already exists/);
  await assert.rejects(store.createProject({ name: '../escape' }), /directory/);
  await store.updateProject(p.id, { name: 'Early access', archived: true });
  const resumed = new OrgStore(dir);
  assert.equal((await resumed.listProjects()).length, 1);
  assert.equal((await resumed.getProject(p.id)).directory, p.directory);
  const board = new KanbanBoard({ config: { dataDir: dir } });
  board.store = resumed;
  board.projects = { ensure: async () => ({ slug: 'beta' }) };
  await assert.rejects(board.hermesProject(p.id), /Restore/);
  await resumed.updateProject(p.id, { archived: false });
  assert.equal((await board.hermesProject(p.id)).slug, 'beta');
  await resumed.deleteProject(p.id);
  await fs.mkdir(path.join(p.directory, '.git'));
  const existing = await resumed.createProject({ name: 'Imported', directory: p.directory });
  assert.equal(existing.git, true);
  assert.equal(existing.directory, await fs.realpath(p.directory));
});

test('project appearance survives edits and rejects untrusted or oversized image sources', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wp-appearance-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new OrgStore(dir);
  const p = await store.createProject({ name: 'Beta', directory: dir, appearance: '#66c4b6' });
  assert.equal((await new OrgStore(dir).getProject(p.id)).appearance, '#66c4b6');
  assert.equal((await store.updateProject(p.id, { name: 'Launch' })).appearance, '#66c4b6');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  await store.setProjectRoot(dir);
  const imageProject = await store.createProject({ name: 'Operations', appearance: png });
  assert.equal((await new OrgStore(dir).getProject(imageProject.id)).appearance, png);
  await assert.rejects(store.createProject({ name: 'Invalid', appearance: 'not a color' }), /appearance/);
  await assert.rejects(fs.stat(path.join(dir, 'Invalid')), { code: 'ENOENT' });
  await store.updateProject(p.id, { appearance: png });
  for (const appearance of ['https://example.com/a.png', 'data:image/svg+xml,abc', png + 'a'.repeat(17000), {}, '#xyz']) {
    await assert.rejects(store.updateProject(p.id, { appearance }), /appearance/);
  }
  assert.equal((await new OrgStore(dir).getProject(p.id)).appearance, png);
  assert.equal((await store.updateProject(p.id, { appearance: null })).appearance, null);
});
