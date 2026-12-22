import { appendFileSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';

type Event = 'started' | 'quit-menu' | 'quit-update' | 'quit-runtime' | 'quit-last-window'
  | 'before-quit' | 'quit-blocked' | 'service-exit' | 'service-timeout' | 'renderer-gone'
  | 'child-gone' | 'main-exception' | 'failure' | 'session-end' | 'window-hidden';

interface Details {
  code?: number;
  type?: Electron.Details['type'];
  reason?: Electron.RenderProcessGoneDetails['reason'] | Electron.Details['reason'];
  quitting?: boolean;
}

export function lifecycleLog(directory: string) {
  const file = path.join(directory, 'lifecycle.jsonl');
  return (event: Event, { code, type, reason, quitting }: Details = {}) => {
    try {
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) >= 256 * 1024) renameSync(file, file + '.1');
      const line = { time: new Date().toISOString(), pid: process.pid, event, code, type, reason, quitting };
      appendFileSync(file, JSON.stringify(line) + '\n', { mode: 0o600 });
    } catch {}
  };
}
