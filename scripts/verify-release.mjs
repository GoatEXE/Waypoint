import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { parse } from 'yaml';

const version = JSON.parse(await readFile('package.json', 'utf8')).version;
if (!/^\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(version) || (process.argv[2] && process.argv[2] !== 'v' + version)) {
  throw new Error('Expected matching stable or beta tag v' + version);
}
if (process.argv.includes('--tag-only')) process.exit(0);
const formats = {
  win32: ['latest.yml', '.exe'],
  darwin: ['latest-mac.yml', '.zip', '.dmg'],
  linux: ['latest-linux.yml', '.AppImage', '.deb', '.rpm']
};
const [manifest, ...extensions] = formats[process.platform];
const metadata = parse(await readFile(path.join('release', manifest), 'utf8'));
if (metadata.version !== version || !metadata.files?.length) throw new Error('Missing or incorrect update metadata');
const files = new Set([manifest]);
if (version.includes('-beta.')) {
  const betaManifest = manifest.replace('latest', 'beta');
  await writeFile(path.join('release', betaManifest), await readFile(path.join('release', manifest)));
  files.add(betaManifest);
}
for (const file of metadata.files) {
  if (!/^[\w.-]+$/.test(file.url) || !file.url.startsWith('Waypoint-' + version + '-')) throw new Error('Unexpected artifact name');
  const name = path.join('release', file.url);
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(name)) hash.update(chunk);
  if (file.sha512 !== hash.digest('base64') || file.size !== (await stat(name)).size) throw new Error('Size or checksum mismatch for ' + file.url);
  files.add(file.url);
}
const platform = { win32: 'win-x64', darwin: 'mac-universal', linux: 'linux-x64' }[process.platform];
for (const ext of extensions) {
  const target = process.platform === 'linux' ? (ext === '.deb' ? 'linux-amd64' : 'linux-x86_64') : platform;
  const name = 'Waypoint-' + version + '-' + target + ext;
  if (!(await stat(path.join('release', name))).size) throw new Error('Empty artifact ' + name);
  files.add(name);
}
const installable = extensions[0];
if (!metadata.files.some(file => file.url.endsWith(installable))) throw new Error('Missing update package ' + installable);
for (const name of [...files]) {
  if (await stat(path.join('release', name + '.blockmap')).catch(() => null)) files.add(name + '.blockmap');
}
const checksums = [];
for (const name of files) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path.join('release', name))) hash.update(chunk);
  checksums.push(hash.digest('hex') + '  ' + name);
}
await writeFile('release/SHA256SUMS-' + platform + '.txt', checksums.join('\n') + '\n');
console.log('Verified', ...files);
