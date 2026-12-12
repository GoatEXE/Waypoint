import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UpdateFlow } from '../dist/updateFlow.js';

function setup(answers = []) {
  const calls = [];
  const source = {
    async checkForUpdates() {
      calls.push('check');
      return { isUpdateAvailable: true, updateInfo: { version: '1.2.3' } };
    },
    async downloadUpdate() { calls.push('downloaded'); },
    quitAndInstall() { calls.push('installed'); }
  };
  let install;
  const flow = new UpdateFlow(source, async kind => {
    calls.push(kind);
    return answers.shift() ?? false;
  }, () => {}, action => {
    install = action;
    calls.push('shutdown');
    return true;
  });
  return { flow, source, calls, install: () => install() };
}

test('Later preserves the offer and installation waits for shutdown', async () => {
  const { flow, calls, install } = setup([false, true, false, true]);
  await flow.run(false);
  await flow.run(false);
  assert.deepEqual(calls, ['check', 'download']);
  assert.match(flow.label, /1\.2\.3/);
  await flow.run(true);
  assert.equal(flow.phase, 'ready');
  await flow.run(false);
  await flow.run(true);
  assert.deepEqual(calls, ['check', 'download', 'download', 'downloaded', 'install', 'install', 'shutdown']);
  install();
  assert.equal(calls.at(-1), 'installed');
});

test('background failures stay quiet, manual failures and missing releases are distinguishable', async () => {
  const { flow, source, calls } = setup();
  source.checkForUpdates = async () => { throw new Error('offline'); };
  await flow.run(false);
  await flow.run(true);
  source.checkForUpdates = async () => { throw new Error('No published versions on GitHub'); };
  await flow.run(true);
  source.checkForUpdates = async () => ({ isUpdateAvailable: false });
  await flow.run(false);
  await flow.run(true);
  assert.deepEqual(calls, ['failed', 'unpublished', 'current']);
});

test('an interrupted or corrupt download never starts the installer and can be retried', async () => {
  const { flow, source, calls } = setup([true, false, true, true]);
  const download = source.downloadUpdate;
  source.downloadUpdate = async () => { throw new Error('corrupt'); };
  await flow.run(false);
  assert.deepEqual(calls, ['check', 'download', 'failed']);
  assert.equal(flow.phase, 'idle');
  source.downloadUpdate = download;
  await flow.run(true);
  assert.equal(flow.phase, 'installing');
});

test('channel changes invalidate offers and staged updates, and cannot race checks', async () => {
  for (const answers of [[false], [true, false]]) {
    const { flow, source, calls } = setup(answers);
    const check = flow.run(true);
    assert.throws(() => flow.reset(), /Finish/);
    await check;
    assert.ok(['available', 'ready'].includes(flow.phase));
    flow.reset();
    assert.equal(flow.phase, 'idle');
    assert.equal(flow.version, '');
    source.checkForUpdates = async () => ({ isUpdateAvailable: false });
    await flow.run(true);
    assert.equal(calls.at(-1), 'current');
    assert.ok(!calls.includes('shutdown'));
  }
});

test('concurrent checks coalesce and quitting suppresses pending prompts', async () => {
  const { flow, calls } = setup([true, true]);
  const first = flow.run(false);
  const second = flow.run(true);
  flow.stop();
  await Promise.all([first, second]);
  assert.deepEqual(calls, ['check']);
});
