import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { importWorkspace, workspacePaths } from '../dist/workspace.js';

async function fixture(t) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'wp-import-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'desktop');
  const source = path.join(base, 'test workspace');
  await mkdir(path.join(root, 'data'), { recursive: true });
  await mkdir(path.join(source, 'hermes-home', 'waypoint'), { recursive: true });
  await writeFile(path.join(source, 'organization.json'), JSON.stringify({ name: 'Example', key: 'EX' }));
  return { base, root, source };
}

test('import preserves source and backup while rotating desktop bridge state', async t => {
  const { root, source } = await fixture(t);
  const original = workspacePaths(root);
  await writeFile(path.join(original.data, 'projects.json'), 'original');
  await writeFile(path.join(source, 'bridge-token'), 'fixture');
  await writeFile(path.join(source, 'hermes-home', 'waypoint', 'bridge.json'), '{}');
  await writeFile(path.join(source, 'hermes-home', 'state.db'), Buffer.from([0, 255, 1]));
  await importWorkspace(source, root);
  const next = workspacePaths(root);
  assert.equal(next.imported, true);
  assert.deepEqual(await readFile(path.join(next.home, 'state.db')), Buffer.from([0, 255, 1]));
  assert.equal(await readFile(path.join(original.data, 'projects.json'), 'utf8'), 'original');
  for (const dir of [source, path.join(root, 'imported', 'backup')]) {
    assert.equal(await readFile(path.join(dir, 'bridge-token'), 'utf8'), 'fixture');
    assert.equal(await readFile(path.join(dir, 'hermes-home', 'waypoint', 'bridge.json'), 'utf8'), '{}');
  }
  await assert.rejects(readFile(path.join(next.data, 'bridge-token')), { code: 'ENOENT' });
  await assert.rejects(readFile(path.join(next.home, 'waypoint', 'bridge.json')), { code: 'ENOENT' });
  await assert.rejects(importWorkspace(source, root), /already has/);
});

test('active gateways, overlapping directories and configured desktops are rejected', async t => {
  const { base, source, root } = await fixture(t);
  await assert.rejects(importWorkspace(base, root), /separate/);
  await assert.rejects(importWorkspace(path.join(root, 'data'), root), /separate/);
  await writeFile(path.join(source, 'hermes-home', 'gateway.pid'), JSON.stringify({ pid: process.pid }));
  await assert.rejects(importWorkspace(source, root), /gateway/);
  await writeFile(path.join(root, 'data', 'organization.json'), '{}');
  await assert.rejects(importWorkspace(source, root), /already has/);
  assert.equal(workspacePaths(root).imported, false);
});

test('a link cannot pull unrelated files into a backup or activate a partial copy', async t => {
  const { source, root } = await fixture(t);
  await symlink(root, path.join(source, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(importWorkspace(source, root), /special file/);
  assert.deepEqual(await readdir(root), ['data']);
});

test('damaged project data cannot become the active desktop workspace', async t => {
  const { source, root } = await fixture(t);
  await writeFile(path.join(source, 'projects.json'), '{"projects": "invalid"}');
  await assert.rejects(importWorkspace(source, root), /projects file is invalid/);
  assert.deepEqual(await readdir(root), ['data']);
});
