import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { workspacePaths } from '../dist/workspace.js';

test('existing imported workspaces keep their data and Hermes home', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'wp-paths-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const imported of [false, true]) {
    const base = imported ? path.join(root, 'imported') : root;
    if (imported) await mkdir(base);
    assert.deepEqual(workspacePaths(root), {
      data: path.join(base, 'data'), home: path.join(base, 'hermes-home'), imported
    });
  }
});
