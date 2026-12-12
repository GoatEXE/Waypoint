import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { activity, initialChannel, newAttention, readPreferences, savePreferences } from '../dist/background.js';

test('installer defaults respect explicit channel choices across upgrades', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'wp-channel-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'desktop.json');
  assert.equal(initialChannel('1.0.0'), 'stable');
  assert.equal(initialChannel('1.0.0-beta.3'), 'beta');
  assert.equal(initialChannel('1.0.0-alpha.1'), 'stable');
  for (const channel of ['stable', 'beta']) {
    savePreferences(file, { ...readPreferences(file), channel });
    for (const version of ['1.0.0-beta.3', '1.0.0']) assert.equal(initialChannel(version, readPreferences(file).channel), channel);
  }
  await writeFile(file, '{"channel":"invalid"}');
  assert.equal(readPreferences(file).channel, 'stable');
});

test('desktop defaults depend on tray availability and notifications are opt-in', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'wp-options-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'desktop.json');
  assert.equal(readPreferences(file, 'linux').background, false);
  for (const platform of ['darwin', 'win32']) {
    assert.deepEqual(readPreferences(file, platform), { background: true, minimize: false, notifications: false });
  }
  await writeFile(file, '{"background":"yes","notifications":1,"minimize":true}');
  assert.deepEqual(readPreferences(file, 'linux'), { background: false, notifications: false, minimize: true });
  const changed = { background: false, minimize: true, notifications: true };
  savePreferences(file, changed);
  assert.deepEqual(readPreferences(file), changed);
});

const task = (id, status, board = 'default') => ({ id, status, board });
test('tray counts running work and matches the inbox for tasks and pod reviews', () => {
  const result = activity([
    task('one', 'running'), task('two', 'review'), task('two', 'blocked', 'pod-a'),
    task('three', 'done'), task('four', 'todo')
  ], [
    { slug: 'a', learning: { items: [{}, {}] } },
    { slug: 'b', learning: { items: [{ decision: 'keep' }] } }, { slug: 'c' }
  ]);
  assert.equal(result.running, 1);
  assert.equal(result.inbox.size, 3);
});

test('notifications skip startup, repeats and removals but catch equal-count changes', () => {
  const first = activity([task('one', 'review')], []);
  const second = activity([task('two', 'blocked')], []);
  assert.equal(newAttention(undefined, first), 0);
  assert.equal(newAttention(first, first), 0);
  assert.equal(newAttention(first, activity([], [])), 0);
  assert.equal(newAttention(first, second), 1);
  assert.equal(newAttention(second, activity([task('two', 'review'), task('three', 'blocked')], [])), 2);
});
