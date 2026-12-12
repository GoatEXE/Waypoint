import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findHermes, hermesCandidates, installerPlan, installHermes, readRuntime, writeRuntime } from '../dist/hermesSetup.js';

test('Hermes discovery checks native installs and ignores relative PATH entries', () => {
  assert.deepEqual(hermesCandidates({ Path: '.;D:\\My Tools;relative' }, 'C:\\Test', 'win32'),
    ['C:\\Test\\AppData\\Local\\hermes\\bin\\hermes.exe', 'D:\\My Tools\\hermes.exe']);
  for (const os of ['darwin', 'linux']) {
    const files = hermesCandidates({ PATH: ':/custom:relative' }, '/test', os);
    assert.equal(files[0], '/test/.local/bin/hermes');
    assert.ok(files.includes('/custom/hermes'));
    assert.ok(files.every(file => file.startsWith('/')));
  }
});

test('discovery uses executable metadata and saved live mode requires an explicit boolean', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wp-runtime-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = path.join(dir, process.platform === 'win32' ? 'hermes.exe' : 'hermes');
  await writeFile(bin, 'fixture', { mode: 0o700 });
  assert.equal(await findHermes({ PATH: dir }, dir), bin);
  const file = path.join(dir, 'runtime-settings.json');
  assert.deepEqual(await readRuntime(file), {});
  await writeRuntime(file, { bin, live: true });
  assert.deepEqual(await readRuntime(file), { bin, live: true });
  await writeRuntime(file, { bin: './untrusted', live: 'true' });
  assert.deepEqual(await readRuntime(file), { bin: undefined, live: false });
});

test('all installers pin the same source revision and reject unverified downloads before execution', async () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    const plan = installerPlan(platform, os.tmpdir(), {});
    const sha = plan.url.match(/\/([a-f0-9]{40})\/scripts\//)[1];
    assert.ok(plan.args.includes(sha));
    assert.ok(plan.url.endsWith(platform === 'win32' ? '.ps1' : '.sh'));
    const run = async () => assert.fail('installer executed');
    await assert.rejects(installHermes(async () => new Response('modified'), run, platform), /verification failed/);
    await assert.rejects(installHermes(async () => new Response(null, { status: 404 }), run, platform), /download Hermes/);
  }
});
