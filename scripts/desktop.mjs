import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { once } from 'node:events';
import path from 'node:path';

const smoke = process.argv.includes('--smoke');
const executable = process.argv[3];
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

async function launch() {
  const child = spawn(executable || (await import('electron')).default, executable ? [] : ['.'], { env, stdio: 'inherit' });
  const timeout = smoke && setTimeout(() => child.kill(), 60000);
  try {
    const [code] = await once(child, 'exit');
    if (code !== 0) throw new Error('Waypoint exited with code ' + code);
    if (smoke) {
      const released = createServer().listen(Number(env.PORT), '127.0.0.1');
      await once(released, 'listening');
      released.close();
      await once(released, 'close');
    }
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

if (!smoke) await launch();
else {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  env.PORT = String(probe.address().port);
  probe.close();
  await once(probe, 'close');
  const root = await mkdtemp(path.join(tmpdir(), 'wp-'));
  const legacy = path.join(root, 'imported', 'data');
  try {
    env.WAYPOINT_SMOKE_DIR = root;
    delete env.HERMES_BIN;
    delete env.HERMES_PYTHON;
    delete env.DRY_RUN;
    env.HERMES_AUTO_START = 'false';
    env.LOG_LEVEL = 'error';
    await writeFile(path.join(root, 'desktop.json'), JSON.stringify({ background: false }));
    await launch();
    await mkdir(legacy, { recursive: true });
    await mkdir(path.join(root, 'imported', 'hermes-home'));
    await writeFile(path.join(legacy, 'organization.json'), JSON.stringify({ name: 'Imported Workspace', key: 'IMP', ceoName: 'CEO' }));
    env.HERMES_BIN = path.join(root, 'missing-hermes');
    env.HERMES_PYTHON = path.join(root, 'missing-python');
    env.DRY_RUN = 'true';
    await launch();
    if (process.platform === 'win32') {
      env.WAYPOINT_SMOKE_RESTORE = '1';
      await launch();
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
}
