import path from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { cp, lstat, mkdtemp, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';

export function workspacePaths(root: string) {
  const imported = path.join(root, 'imported');
  const base = existsSync(imported) ? imported : root;
  const data = path.join(base, 'data');
  return { data, home: path.join(base, 'hermes-home'), imported: base !== root };
}

function contains(parent: string, child: string) {
  const rel = path.relative(parent, child);
  return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}

async function assertStopped(source: string) {
  const pidFile = path.join(source, 'hermes-home', 'gateway.pid');
  const record = await lstat(pidFile).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!record) return;
  if (!record.isFile()) throw new Error('The gateway PID record must be a regular file.');
  let pid: number;
  try {
    const info = JSON.parse(await readFile(pidFile, 'utf8'));
    pid = Number(info?.pid ?? info);
    if (Number.isSafeInteger(pid) && pid > 0) process.kill(pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return;
  }
  throw new Error('Stop the original Hermes gateway before importing. Waypoint could not confirm that it is offline.');
}

async function validateRecords(root: string) {
  for (const name of ['organization.json', 'projects.json', 'user.json']) {
    const file = path.join(root, name);
    if (name !== 'organization.json' && !existsSync(file)) continue;
    let record;
    try {
      record = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      throw new Error('Cannot read the workspace record ' + name);
    }
    if (name === 'projects.json') {
      if (!Array.isArray(record?.projects) || record.projects.some((p: unknown) => !p || typeof p !== 'object')) {
        throw new Error('The selected projects file is invalid.');
      }
    } else if (typeof record?.name !== 'string' || !record.name.trim() || (name === 'organization.json' && !/^[A-Z][A-Z0-9]{1,5}$/.test(record.key))) {
      throw new Error('Invalid workspace record ' + name);
    }
  }
}

async function snapshot(root: string) {
  const hash = createHash('sha256');
  async function visit(dir: string) {
    for (const name of (await readdir(dir)).sort()) {
      const file = path.join(dir, name);
      const stat = await lstat(file);
      if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) {
        throw new Error('Import requires regular files and folders. A link or special file was found at ' + path.relative(root, file));
      }
      hash.update(JSON.stringify([path.relative(root, file), stat.isFile() ? stat.size : null]));
      if (stat.isDirectory()) await visit(file);
      else for await (const chunk of createReadStream(file)) hash.update(chunk);
    }
  }
  await visit(root);
  return hash.digest('hex');
}

export async function importWorkspace(folder: string, root: string) {
  const source = await realpath(folder);
  const target = await realpath(root);
  if (contains(source, target) || contains(target, source)) throw new Error('Choose a separate browser workspace outside the desktop data folder.');
  const current = workspacePaths(target);
  if (current.imported || existsSync(path.join(current.data, 'organization.json'))) throw new Error('This desktop already has a workspace.');
  const orgFile = path.join(source, 'organization.json');
  const home = path.join(source, 'hermes-home');
  if (!(await lstat(orgFile).catch(() => null))?.isFile() || !(await lstat(home).catch(() => null))?.isDirectory()) {
    throw new Error('Choose the service/runtime/pod folder containing organization.json and hermes-home.');
  }
  await assertStopped(source);
  const stage = await mkdtemp(path.join(target, '.import-'));
  const backup = path.join(stage, 'backup');
  const data = path.join(stage, 'data');
  const activeHome = path.join(stage, 'hermes-home');
  try {
    const before = await snapshot(source);
    await validateRecords(source);
    await cp(source, backup, { recursive: true, force: false, errorOnExist: true });
    if (await snapshot(backup) !== before || await snapshot(source) !== before) throw new Error('The source changed during import. Stop the browser service and try again.');
    await assertStopped(source);
    await cp(backup, data, { recursive: true, force: false, errorOnExist: true });
    if (await snapshot(data) !== before) throw new Error('The imported copy did not match the backup.');
    await rename(path.join(data, 'hermes-home'), activeHome);
    await rm(path.join(data, 'bridge-token'), { force: true });
    for (const file of ['gateway.pid', 'gateway.lock', 'gateway_state.json', 'waypoint/bridge.json']) {
      await rm(path.join(activeHome, file), { force: true });
    }
    await rename(stage, path.join(target, 'imported'));
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
}
