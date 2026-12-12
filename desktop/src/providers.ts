import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

type Tool = 'codex' | 'claude';

export function candidates(tool: Tool, platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string) {
  const win = platform === 'win32';
  const paths = win ? path.win32 : path.posix;
  const bin = (...parts: string[]) => paths.join(home, ...parts);
  const dirs = (env.PATH || env.Path || '').split(paths.delimiter).map(dir => dir.trim().replace(/^"|"$/g, ''));
  dirs.push(bin('.local', 'bin'), bin('.npm-global', 'bin'), bin('.volta', 'bin'), bin('.bun', 'bin'), bin('.claude', 'local'));
  if (win) {
    dirs.push(paths.join(env.APPDATA || bin('AppData', 'Roaming'), 'npm'), bin('scoop', 'shims'),
      paths.join(env.LOCALAPPDATA || bin('AppData', 'Local'), 'Microsoft', 'WinGet', 'Links'));
  } else {
    dirs.push('/usr/local/bin', '/usr/bin', '/opt/homebrew/bin', bin('.asdf', 'shims'));
    if (platform === 'darwin' && tool === 'codex') {
      dirs.push('/Applications/Codex.app/Contents/Resources', bin('Applications', 'Codex.app', 'Contents', 'Resources'));
    }
  }
  const names = win ? [tool + '.exe', tool + '.cmd', tool + '.bat', tool + '.ps1'] : [tool];
  return [...new Set(dirs.filter(dir => paths.isAbsolute(dir) && !(win && dir.startsWith('\\\\'))))]
    .flatMap(dir => names.map(name => paths.join(dir, name)));
}

export async function executable(file: string) {
  const info = await stat(file);
  if (!info.isFile() || !info.size) return false;
  await access(file, constants.X_OK);
  return true;
}

export async function detectProviders(env = process.env, home = os.homedir(), platform = process.platform, probe = executable, timeout = 1200) {
  const found = { codex: false, claude: false };
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, timeout); });
  const checks = (['codex', 'claude'] as const).map(async tool => {
    const files = candidates(tool, platform, env, home);
    const worker = async () => {
      while (!found[tool] && files.length && timer) {
        const file = files.shift()!;
        if (await probe(file).catch(() => false)) found[tool] = true;
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
  });
  await Promise.race([Promise.all(checks), deadline]);
  clearTimeout(timer);
  timer = undefined;
  return { ...found };
}
