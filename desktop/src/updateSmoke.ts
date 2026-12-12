import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NsisUpdater } from 'electron-updater';
import { configureUpdater, selectChannel } from './updates';
import { UpdateFlow } from './updateFlow';

class TestUpdater extends NsisUpdater {
  constructor(root: string) {
    super();
    Object.defineProperty(this.app, 'baseCachePath', { value: root });
    this.forceDevUpdateConfig = true;
    this.disableDifferentialDownload = true;
  }
  quitAndInstall(): never { throw new Error('The smoke test must never launch an installer'); }
}

export async function testUpdateFeed(root: string) {
  const payload = Buffer.from('Waypoint update fixture');
  const sha512 = createHash('sha512').update(payload).digest('base64');
  let valid = false;
  let version = '0.0.0';
  let manifest = '';
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/fixture.exe')) {
      response.writeHead(200, { 'content-length': payload.length });
      response.end(valid ? payload : Buffer.alloc(payload.length));
      return;
    }
    manifest = request.url || '';
    response.end(JSON.stringify({ version, files: [{ url: 'fixture.exe', size: payload.length, sha512 }], path: 'fixture.exe', sha512 }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Local feed did not start');
    const config = path.join(root, 'fixture.yml');
    await writeFile(config, 'updaterCacheDirName: update-test');
    const source = configureUpdater(new TestUpdater(root));
    source.updateConfigPath = config;
    source.setFeedURL('http://127.0.0.1:' + address.port);
    for (const channel of ['beta', 'stable'] as const) {
      selectChannel(source, channel);
      version = '0.0.0';
      const result = await source.checkForUpdates();
      const prefix = channel === 'beta' ? '/beta' : '/latest';
      if (!result || result.isUpdateAvailable || source.allowDowngrade || source.allowPrerelease !== (channel === 'beta') || !manifest.startsWith(prefix)) {
        throw new Error('Unexpected update policy for ' + channel);
      }
      for (const [candidate, allowed] of [['9999.0.0-alpha.1', false], ['9999.0.0-beta.1', channel === 'beta'], ['9999.0.0', true]] as const) {
        version = candidate;
        if ((await source.checkForUpdates())?.isUpdateAvailable !== allowed) throw new Error(channel + ' policy failed for ' + candidate);
      }
    }
    version = '9999.0.0';
    console.log('Beta and stable update selection and downgrade protection passed');
    const prompts: string[] = [];
    const test = new UpdateFlow(source, async kind => {
      prompts.push(kind);
      return kind === 'download';
    }, () => {}, () => { throw new Error('Unexpected update restart'); });
    await test.run(true);
    valid = true;
    await test.run(true);
    if (prompts.join('/') !== 'download/failed/download/install' || test.phase !== 'ready') {
      throw new Error('Unexpected update behavior: ' + prompts.join('/'));
    }
    console.log('Local feed rejected the corrupted download and staged the verified fixture without installing');
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
