import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { executable } from './providers';

export const hermesVersion = '1.0.2';
const commit = '750c82d8c6ea29fe0d431cd71d4baef86692eb64';
export const installers = {
  'install.ps1': '22b86db2382109b13bfd2de63e5c7c36c8e87a94dde6444f623ebd6570556ecc',
  'install.sh': '834210f073bf44b46d7831cb909287a5582de9dcad322c76e8fd7a70339faa39'
};

export interface RuntimeOptions { bin?: string; live?: boolean }

export async function readRuntime(file: string): Promise<RuntimeOptions> {
  try {
    const value = JSON.parse(await readFile(file, 'utf8'));
    return {
      bin: typeof value.bin === 'string' && path.isAbsolute(value.bin) ? value.bin : undefined,
      live: value.live === true
    };
  } catch { return {}; }
}

export async function writeRuntime(file: string, options: RuntimeOptions) {
  await writeFile(file + '.tmp', JSON.stringify(options), { mode: 0o600 });
  await rename(file + '.tmp', file);
}

export function hermesCandidates(env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform) {
  const windows = platform === 'win32';
  const p = windows ? path.win32 : path.posix;
  const paths = (env.PATH || env.Path || '').split(p.delimiter).map(dir => dir.trim().replace(/^"|"$/g, ''));
  const local = windows ? [p.join(env.LOCALAPPDATA || p.join(home, 'AppData', 'Local'), 'hermes', 'bin')]
    : [p.join(home, '.local', 'bin'), p.join(home, '.hermes', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  return [...new Set([...local, ...paths])].filter(dir => p.isAbsolute(dir) && !dir.startsWith('\\\\'))
    .map(dir => p.join(dir, windows ? 'hermes.exe' : 'hermes'));
}

export async function findHermes(env = process.env, home = os.homedir(), platform = process.platform) {
  const files = hermesCandidates(env, home, platform);
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 1800); });
  const first = async () => {
    for (const file of files) {
      if (await executable(file).catch(() => false)) return file;
    }
  };
  try { return await Promise.race([first(), deadline]); }
  finally { clearTimeout(timer); }
}

export function installerPlan(platform: NodeJS.Platform, dir: string, env: NodeJS.ProcessEnv) {
  const win = platform === 'win32';
  const name = win ? 'install.ps1' : 'install.sh';
  const file = path.join(dir, name);
  const command = win ? path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '/bin/bash';
  const args = win
    ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', file, '-NonInteractive', '-Commit', commit, '-SkipBrowser', '-SkipComputerUse']
    : [file, '--non-interactive', '--commit', commit, '--skip-browser', '--skip-computer-use'];
  const url = 'https://raw.githubusercontent.com/NousResearch/hermes-agent/' + commit + '/scripts/' + name;
  return { file, command, args, url, hash: installers[name] };
}

function runInstaller(plan: ReturnType<typeof installerPlan>, dir: string) {
  return new Promise<void>((resolve, reject) => {
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^(HERMES_|WAYPOINT_|ELECTRON_|BASH_ENV$|ENV$|NODE_OPTIONS$|PYTHONPATH$)/i.test(key)) delete env[key];
    }
    const child = spawn(plan.command, plan.args, { cwd: dir, env, windowsHide: true, stdio: 'ignore', timeout: 1200000 });
    child.once('error', () => reject(new Error('Could not launch the system installer. Use the manual guide.')));
    child.once('exit', code => {
      if (code === 0) resolve();
      else reject(new Error('Hermes installation did not finish. Check network access, Git and system permissions, or use the manual guide.'));
    });
  });
}

export async function installHermes(download = fetch, run = runInstaller, platform = process.platform) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'waypoint-hermes-'));
  try {
    const plan = installerPlan(platform, dir, process.env);
    const response = await download(plan.url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Could not download Hermes. Check your connection and try again.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== plan.hash) throw new Error('Installer verification failed. Nothing was run.');
    await writeFile(plan.file, bytes, { flag: 'wx', mode: 0o600 });
    await run(plan, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
