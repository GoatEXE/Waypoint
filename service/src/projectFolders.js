import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { badRequest } from './errors.js';

export async function projectFolders(directory = os.homedir()) {
  if (process.platform === 'win32' && directory === '') {
    const drives = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(letter => letter + ':\\');
    const available = await Promise.all(drives.map(drive => fs.stat(drive).then(() => drive, () => null)));
    return { directory: '', parent: null, folders: available.filter(Boolean) };
  }
  if (typeof directory !== 'string' || !path.isAbsolute(directory) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(directory))) {
    throw badRequest('Choose a local folder.');
  }
  const current = path.resolve(directory);
  const parent = path.dirname(current);
  const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => {
    throw badRequest('Cannot open this folder. Choose another folder or check its permissions.');
  });
  return {
    directory: current,
    parent: parent !== current ? parent : process.platform === 'win32' ? '' : null,
    folders: entries.filter(entry => entry.isDirectory()).map(entry => entry.name).sort((a, b) => a.localeCompare(b)),
  };
}
