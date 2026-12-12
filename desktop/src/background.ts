import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export type Channel = 'stable' | 'beta';
export interface Preferences {
  channel?: Channel;
  background: boolean;
  minimize: boolean;
  notifications: boolean;
}

export function readPreferences(file: string, platform = process.platform): Preferences {
  const defaults: Preferences = { background: platform !== 'linux', minimize: false, notifications: false };
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    for (const key of ['background', 'minimize', 'notifications'] as const) {
      if (typeof saved?.[key] === 'boolean') defaults[key] = saved[key];
    }
    if (saved?.channel === 'stable' || saved?.channel === 'beta') defaults.channel = saved.channel;
    else if (saved?.channel !== undefined) defaults.channel = 'stable';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Could not load desktop preferences.');
  }
  return defaults;
}

export function initialChannel(version: string, saved?: Channel): Channel {
  return saved ?? (/-beta\.\d+$/.test(version) ? 'beta' : 'stable');
}

export function savePreferences(file: string, value: Preferences) {
  writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600 });
  renameSync(file + '.tmp', file);
}

export interface Task { id: string; board: string; status: string }
export interface Pod { slug: string; learning?: { items: { decision?: string }[] } }
export interface Activity { running: number; inbox: Set<string> }

export function activity(tasks: Task[], pods: Pod[]): Activity {
  const inbox = new Set<string>();
  let running = 0;
  for (const task of tasks) {
    if (task.status === 'running') running++;
    if (task.status === 'review' || task.status === 'blocked') inbox.add(JSON.stringify([task.board, task.id, task.status]));
  }
  for (const pod of pods) {
    if (pod.learning?.items.some(item => !item.decision)) inbox.add('pod:' + pod.slug);
  }
  return { running, inbox };
}

export function newAttention(previous: Activity | undefined, next: Activity) {
  return previous ? [...next.inbox].filter(key => !previous.inbox.has(key)).length : 0;
}
