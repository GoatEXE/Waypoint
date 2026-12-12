import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { candidates, detectProviders, executable } from '../dist/providers.js';

test('PATH and common desktop installs work independently on each platform', async () => {
  const cases = [
    ['win32', 'C:\\Users\\Test', { Path: 'C:\\Custom Bin' }, ['C:\\Custom Bin\\claude.exe', 'C:\\Users\\Test\\AppData\\Roaming\\npm\\codex.cmd']],
    ['darwin', '/Users/test', {}, ['/Applications/Codex.app/Contents/Resources/codex', '/opt/homebrew/bin/claude']],
    ['linux', '/home/test', { PATH: '/custom/bin' }, ['/custom/bin/codex', '/home/test/.local/bin/claude']]
  ];
  for (const [platform, home, env, files] of cases) {
    for (const codex of [false, true]) for (const claude of [false, true]) {
      const probe = async file => files.includes(file) && (file.includes('codex') ? codex : claude);
      assert.deepEqual(await detectProviders(env, home, platform, probe), { codex, claude });
    }
  }
  assert.ok(candidates('claude', 'linux', { PATH: '.:relative:/bin' }, '/home/test').every(file => path.isAbsolute(file)));
});

test('blocked checks time out without losing results from the other provider', async () => {
  const probe = async file => file.endsWith('codex') ? new Promise(() => {}) : true;
  assert.deepEqual(await detectProviders({}, '/home/test', 'linux', probe, 15), { codex: false, claude: true });
});

test('discovery only checks executable metadata and sees newly installed tools on retry', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'wp-detect-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bin = path.join(home, '.local', 'bin');
  const marker = path.join(home, 'executed');
  const suffix = process.platform === 'win32' ? '.cmd' : '';
  await mkdir(path.join(bin, 'claude' + suffix), { recursive: true });
  const codex = path.join(bin, 'codex' + suffix);
  await writeFile(codex, '');
  const detect = () => detectProviders({}, home, process.platform, async file => {
    if (!file.startsWith(bin + path.sep)) return false;
    return executable(file);
  });
  assert.deepEqual(await detect(), { codex: false, claude: false });
  await rm(codex);
  await writeFile(codex, suffix ? 'echo ran > "' + marker + '"' : '#!/bin/sh\ntouch "' + marker + '"', { mode: 0o755 });
  assert.deepEqual(await detect(), { codex: true, claude: false });
  await assert.rejects(access(marker), { code: 'ENOENT' });
});
