import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrafts } from '../src/ceoDrafts.ts';

function fixture() {
  const disk = new Map<string, string>();
  let writes = 0;
  let flushes = 0;
  const open = (directory = '/one') => {
    const drafts = createDrafts(() => ({
      getItem: key => disk.get(key) ?? null,
      setItem: (key, text) => { disk.set(key, text); writes++; },
      removeItem: key => { disk.delete(key); },
    }), () => { flushes++; });
    drafts.setWorkspace(directory);
    return drafts;
  };
  return { open, disk, writes: () => writes, flushes: () => flushes };
}

test('continuous typing is saved in bounded batches and restored without submitting', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { open, writes, flushes } = fixture();
  const drafts = open();
  drafts.write('chat', 'first');
  t.mock.timers.tick(499);
  drafts.write('chat', '  unfinished\nsecond line ');
  assert.equal(writes(), 0);
  assert.equal(flushes(), 0);
  t.mock.timers.tick(1);
  assert.equal(writes(), 1);
  assert.equal(open().read('chat'), '  unfinished\nsecond line ');
  t.mock.timers.tick(2000);
  drafts.flush();
  assert.equal(flushes(), 1);
  assert.equal(writes(), 1);
});

test('flush before switching or closing keeps threads and workspace histories separate', () => {
  const { open } = fixture();
  const drafts = open();
  drafts.write('a', 'first');
  drafts.flush();
  drafts.write('b', 'second');
  drafts.setWorkspace('/two');
  assert.equal(drafts.read('a'), '');
  drafts.write('a', 'other');
  drafts.flush();
  assert.equal(open().read('a'), 'first');
  assert.equal(open().read('b'), 'second');
  assert.equal(open('/two').read('a'), 'other');
});

test('manual clearing and conversation deletion cannot be undone by a pending timer', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { open, disk } = fixture();
  const drafts = open();
  drafts.write('a', 'old');
  drafts.flush();
  drafts.write('a', 'new');
  drafts.write('a', '');
  t.mock.timers.tick(1000);
  assert.equal(disk.size, 0);
});

test('send persists immediately, retains on failure and clears on confirmation', async () => {
  const { open, disk } = fixture();
  const drafts = open();
  drafts.write('a', 'pending');
  await drafts.send('a', async () => {
    assert.equal(open().read('a'), 'pending');
    return { ok: false };
  });
  assert.equal(open().read('a'), 'pending');
  await drafts.send('a', async () => ({ ok: true }));
  assert.equal(drafts.read('a'), '');
  assert.equal(disk.size, 0);
});

test('a late response preserves newer edits', async () => {
  const { open } = fixture();
  const drafts = open();
  drafts.write('a', 'sending');
  const sent = drafts.send('a', async () => ({ ok: true }));
  drafts.write('a', 'new');
  await sent;
  drafts.flush();
  assert.equal(open().read('a'), 'new');
});

test('edits before config loads stay in memory until a workspace is known', () => {
  const { open, disk } = fixture();
  const drafts = open('');
  drafts.write('a', 'early');
  drafts.flush();
  assert.equal(disk.size, 0);
  drafts.setWorkspace('/one');
  assert.equal(open().read('a'), 'early');
});
