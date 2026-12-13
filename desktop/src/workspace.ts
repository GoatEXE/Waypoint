import path from 'node:path';
import { existsSync } from 'node:fs';

export function workspacePaths(root: string) {
  const imported = path.join(root, 'imported');
  const base = existsSync(imported) ? imported : root;
  const data = path.join(base, 'data');
  return { data, home: path.join(base, 'hermes-home'), imported: base !== root };
}
