import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serve, home, externalLink } from '../dist/protocol.js';
import { resolveControlChannel, listenControl } from '../../service/src/controlChannel.js';

test('only web links and the configured Hermes portal can leave the window', () => {
  assert.ok(externalLink('https://github.com/apps', '3081'));
  assert.ok(externalLink('http://127.0.0.1:3081/', '3081'));
  for (const url of ['file:///tmp/test', 'javascript:alert(1)', 'http://127.0.0.1:3080/', 'http://127.0.0.1:3081@other.com', 'about:blank', 'waypoint://app/']) {
    assert.equal(externalLink(url, '3081'), false);
  }
});

test('only bundled resources and SPA routes are served', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'wp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, 'index.html'), 'app');
  await writeFile(path.join(dir, 'private.json'), 'private');
  for (const route of ['tasks/123', 'private.json', 'assets/..%2fprivate.json']) {
    const response = await serve(new Request(home + route), dir, '');
    assert.equal(await response.text(), 'app');
    assert.match(response.headers.get('content-security-policy'), /script-src 'self';/);
  }
  for (const url of ['waypoint://other/api/config', home + 'api/dev/update', home + 'api//other']) {
    assert.equal((await serve(new Request(url), dir, '')).status, 403);
  }
  assert.equal((await serve(new Request(home + 'api/user', { method: 'PUT', body: 'test' }), dir, '')).status, 415);
});

test('private API forwards JSON and binary responses without browser credentials', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'wp-'));
  const channel = resolveControlChannel({ WAYPOINT_CONTROL_DIR: dir });
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/test?q=1');
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.authorization, undefined);
    assert.equal(Buffer.concat(chunks).toString(), '{"ok":true}');
    res.writeHead(201, { 'content-type': 'image/png', 'set-cookie': 'test=1' });
    res.end(Buffer.from([0, 255]));
  });
  await listenControl(server, channel);
  t.after(async () => {
    server.close();
    await once(server, 'close');
    await rm(dir, { recursive: true, force: true });
  });
  const response = await serve(new Request(home + 'api/test?q=1', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: 'private', authorization: 'private' }, body: '{"ok":true}'
  }), dir, channel.socketPath);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [0, 255]);
});
