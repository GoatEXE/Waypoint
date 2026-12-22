import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { lifecycleLog } from '../dist/lifecycle.js';

test('exit diagnostics retain only process metadata and rotate locally', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'waypoint-log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'lifecycle.jsonl');
  const record = lifecycleLog(dir);
  writeFileSync(file, Buffer.alloc(256 * 1024));
  record('renderer-gone', { code: 1, reason: 'crashed', message: 'private draft' });
  record('service-exit', { code: 0, quitting: true });
  assert.equal(readFileSync(file + '.1').length, 256 * 1024);
  const lines = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(lines.map(({ time, pid, ...details }) => details), [
    { event: 'renderer-gone', code: 1, reason: 'crashed' },
    { event: 'service-exit', code: 0, quitting: true }
  ]);
  assert.doesNotThrow(() => lifecycleLog(file)('before-quit'));
});
