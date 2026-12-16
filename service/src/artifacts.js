import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { notFound, payloadTooLarge } from './errors.js';

const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.txt': 'text/plain', '.md': 'text/plain', '.csv': 'text/plain', '.json': 'text/plain' };
const missing = () => notFound('This output is missing or no longer available.');
const idFor = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

async function directory(home, task) {
  if (typeof task.assignee !== 'string' || !/^t_[\w-]+$/.test(task.id) || !/^[a-z][a-z0-9-]*$/.test(task.assignee)) throw missing();
  let dir = await fs.realpath(home);
  const profile = ['ceo', 'default'].includes(task.assignee) ? [] : ['profiles', task.assignee];
  for (const part of [...profile, 'waypoint', 'outputs', task.id]) {
    dir = path.join(dir, part);
    if (!(await fs.lstat(dir)).isDirectory() || await fs.realpath(dir) !== dir) throw missing();
  }
  return dir;
}

export class ArtifactLibrary {
  constructor(config, board) {
    this.file = path.join(config.dataDir, 'artifacts.json');
    this.home = config.hermes.home;
    this.board = board;
  }

  async index() {
    try { return JSON.parse(await fs.readFile(this.file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  }

  list() {
    this.pending ??= this.refresh().finally(() => { this.pending = null; });
    return this.pending;
  }

  async refresh() {
    const records = await this.index();
    const { tasks } = await this.board.list();
    let changed = false;
    for (const task of tasks) {
      if (!['done', 'review'].includes(task.status)) continue;
      const base = { taskId: task.id, source: task.ref || task.id, title: task.title, projectId: task.projectId, seat: task.assignee, date: task.completedAt || task.startedAt || task.createdAt };
      const add = (key, name, summary) => {
        const id = idFor(task.board, task.id, key);
        const item = { id, ...base, name, type: types[path.extname(name).toLowerCase()] || 'application/octet-stream', summary };
        if (JSON.stringify(records[id]) !== JSON.stringify(item)) { records[id] = item; changed = true; }
      };
      const report = records[idFor(task.board, task.id, 'summary')];
      if (!report || report.date !== base.date || report.seat !== base.seat) {
        const detail = await this.board.run(['show', task.id], { board: task.board }).catch(() => null);
        if (detail?.latest_summary) add('summary', base.source + '-report.txt', detail.latest_summary);
      }
      const dir = await directory(this.home, task).catch(() => null);
      if (!dir) continue;
      for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.isFile() && !/^[.]|[\\/:]/.test(entry.name)) add('file:' + entry.name, entry.name);
      }
    }
    if (changed) {
      await fs.writeFile(this.file + '.tmp', JSON.stringify(records), { mode: 0o600 });
      await fs.rename(this.file + '.tmp', this.file);
    }
    return Object.values(records).map(({ summary, ...rest }) => rest).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }

  async read(id) {
    const item = (await this.index())[id];
    if (!item || item.id !== id) throw missing();
    if (item.summary) return Buffer.from(item.summary);
    const dir = await directory(this.home, { id: item.taskId, assignee: item.seat }).catch(() => null);
    if (!dir || /^[.]|[\\/:]/.test(item.name)) throw missing();
    const file = path.join(dir, item.name);
    const info = await fs.lstat(file).catch(() => null);
    if (!info?.isFile() || info.nlink !== 1) throw missing();
    const handle = await fs.open(file, 'r').catch(() => null);
    if (!handle) throw missing();
    try {
      const actual = await handle.stat();
      if (actual.ino !== info.ino || actual.dev !== info.dev || actual.nlink !== 1 || await fs.realpath(file) !== file) throw missing();
      if (actual.size > 32 * 1024 * 1024) throw payloadTooLarge('This output exceeds the 32 MB download limit.');
      return await handle.readFile();
    } finally { await handle.close(); }
  }
}
