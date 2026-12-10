import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AttachmentStore, attachmentPrompt, normalizeStoredAttachments, safeFileName, sniffImageType } from '../src/attachments.js';
import { HermesRuntime } from '../src/hermes.js';
import { IMAGE_LAUNCHER } from '../src/hermesHost.js';
import { loadConfig } from '../src/config.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const tempDir = (prefix) => fs.mkdtemp(path.join(os.tmpdir(), prefix));

test('image types come from the file bytes, not the name', () => {
  assert.equal(sniffImageType(PNG), 'image/png');
  assert.equal(sniffImageType(JPEG), 'image/jpeg');
  assert.equal(sniffImageType(Buffer.from('GIF89a....')), 'image/gif');
  assert.equal(sniffImageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.equal(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), '');
});

test('file names are cleaned and images keep a matching extension', () => {
  assert.equal(safeFileName('..\\..\\evil/notes.txt'), 'notes.txt');
  assert.equal(safeFileName('a<b>:c?.md'), 'abc.md');
  assert.equal(safeFileName('', 'image/png'), 'image.png');
  assert.equal(safeFileName('photo.jpeg', 'image/jpeg'), 'photo.jpeg');
  assert.equal(safeFileName('screenshot', 'image/png'), 'screenshot.png');
  assert.equal(safeFileName('.env'), 'env');
  assert.ok(safeFileName(`${'x'.repeat(300)}.pdf`).endsWith('.pdf'));
});

test('attachments save, read back, and resolve by id', async () => {
  const store = new AttachmentStore(await tempDir('waypoint-attach-'));
  const image = await store.save({ name: 'Screen Shot.png', data: b64(PNG) });
  assert.deepEqual({ name: image.name, type: image.type, size: image.size }, { name: 'Screen Shot.png', type: 'image/png', size: PNG.length });
  const file = await store.save({ name: 'notes.svg', data: b64(Buffer.from('<svg/>')) });
  assert.equal(file.type, 'application/octet-stream');
  const read = await store.read(image.id);
  assert.ok(read.bytes.equals(PNG));
  assert.ok(path.isAbsolute(read.attachment.path));
  const resolved = await store.resolve([image.id, file.id, image.id]);
  assert.deepEqual(resolved.map((item) => item.id), [image.id, file.id]);
  assert.deepEqual(await store.resolve(undefined), []);
});

test('attachments reject bad input', async () => {
  const store = new AttachmentStore(await tempDir('waypoint-attach-'));
  await assert.rejects(store.save({ name: 'a.txt', data: '' }), /required/);
  await assert.rejects(store.save({ name: 'a.txt', data: 'not base64!' }), /base64/);
  await assert.rejects(store.save({ name: 'a.bin', data: b64(Buffer.alloc(10 * 1024 * 1024 + 1)) }), /10 MB/);
  await assert.rejects(store.read('../../etc/passwd'), /not found/);
  await assert.rejects(store.read('00000000-0000-4000-8000-000000000000'), /not found/);
  await assert.rejects(store.resolve(['00000000-0000-4000-8000-000000000000']), /missing/);
  await assert.rejects(store.resolve(Array.from({ length: 11 }, (_, i) => String(i))), /up to 10/);
  await assert.rejects(store.resolve('abc'), /list/);
});

test('the prompt lists non-image files by path and leaves images to Hermes', () => {
  const image = { id: 'a', name: 'shot.png', type: 'image/png', size: 2048, path: '/h/a/shot.png' };
  const doc = { id: 'b', name: 'spec.pdf', type: 'application/octet-stream', size: 3 * 1024 * 1024, path: '/h/b/spec.pdf' };
  assert.equal(attachmentPrompt('Look at this', [image]), 'Look at this');
  assert.equal(attachmentPrompt('', [image, image]), 'Please look at these images.');
  assert.equal(attachmentPrompt('Review', [image, doc]), 'Review\n\nAttached files, saved on this machine:\n- spec.pdf (3.0 MB): /h/b/spec.pdf');
  assert.match(attachmentPrompt('', [doc]), /^Please look at the attached files\./);
});

test('stored attachment lists keep only known fields', () => {
  const id = '11111111-2222-4333-8444-555555555555';
  assert.deepEqual(normalizeStoredAttachments([{ id, name: 'x.png', type: 'image/png', size: 5, path: '/secret' }, { id: 'bad' }, null]), [{ id, name: 'x.png', type: 'image/png', size: 5 }]);
  assert.deepEqual(normalizeStoredAttachments('nope'), []);
});

test('the image launcher adds Waypoint images to the ones Hermes collects', () => {
  assert.match(IMAGE_LAUNCHER, /WAYPOINT_CEO_IMAGES/);
  assert.match(IMAGE_LAUNCHER, /_collect_query_images = waypoint_collect_images/);
  assert.match(IMAGE_LAUNCHER, /runpy\.run_module\('hermes_cli\.main'/);
  assert.doesNotMatch(IMAGE_LAUNCHER, /#/);
});

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.stdout = new EventEmitter();
    this.stderr = new EventEmitter();
    this.stdinText = '';
    this.stdin = new Writable({ write: (chunk, _enc, done) => { this.stdinText += chunk; done(); } });
  }
  kill() {}
}

function readyRunner() {
  return async (command, args) => {
    if (command === 'python' && String(args.at(-1)).includes('get_running_pid')) return { code: 0, stdout: '\n4242\n', stderr: '' };
    if (command === 'python' && String(args.at(-1)).includes("'model':")) return { code: 0, stdout: JSON.stringify({ model: { configured: true, provider: 'openai-codex', default: 'gpt-6-sol', api_mode: 'codex_responses' }, auth: {} }), stderr: '' };
    if (command === 'python') return { code: 0, stdout: '{"ok":true}\n', stderr: '' };
    if (command === 'hermes' && args.includes('auth') && args.includes('status')) return { code: 0, stdout: 'authenticated and ready', stderr: '' };
    return { code: 0, stdout: 'ok', stderr: '' };
  };
}

test('a CEO turn sends every image natively and lists other files by path', async () => {
  const dir = await tempDir('waypoint-ceo-attach-');
  const cfg = loadConfig({ HERMES_PYTHON: 'python', DATA_DIR: dir, HERMES_CEO_TURN_TIMEOUT_SECONDS: '5' }, process.cwd());
  const spawns = [];
  const child = new FakeChild();
  const hermes = new HermesRuntime(cfg, undefined, readyRunner(), (command, args, options) => { spawns.push({ command, args, options }); return child; });
  assert.ok(hermes.attachments.dir.startsWith(cfg.hermes.home));
  const one = await hermes.saveAttachment({ name: 'one.png', data: b64(PNG) });
  const two = await hermes.saveAttachment({ name: 'two.jpg', data: b64(JPEG) });
  const doc = await hermes.saveAttachment({ name: 'spec.txt', data: b64(Buffer.from('hello')) });
  const turn = hermes.sendCeoMessage({ message: '', attachments: [one.id, two.id, doc.id] });
  for (let i = 0; i < 50 && !spawns.length; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  const [spawn] = spawns;
  assert.equal(spawn.command, 'python');
  assert.ok(spawn.args[spawn.args.indexOf('-c') + 1].includes('WAYPOINT_CEO_IMAGES'));
  assert.ok(spawn.args.includes('chat'));
  const images = JSON.parse(spawn.options.env.WAYPOINT_CEO_IMAGES);
  assert.deepEqual(images.map((p) => path.basename(p)), ['one.png', 'two.jpg']);
  assert.match(child.stdinText, /^Please look at the attached files\.\n\nAttached files, saved on this machine:\n- spec\.txt \(5 B\): .*spec\.txt$/);
  const during = await hermes.ceoConversation();
  assert.deepEqual(during.messages[0].attachments.map((a) => a.name), ['one.png', 'two.jpg', 'spec.txt']);
  assert.equal(during.messages[0].attachments[0].path, undefined);
  child.stdout.emit('data', '{"type":"result","session_id":"sess_img","text":"Two screenshots and a note."}\n');
  child.emit('close', 0);
  const result = await turn;
  assert.equal(result.messages[0].text, '');
  assert.equal(result.messages[0].attachments.length, 3);
  const stored = JSON.parse(await fs.readFile(path.join(dir, 'hermes-ceo-conversation.json'), 'utf8'));
  assert.equal(stored.messages[0].attachments.length, 3);
});

test('a CEO turn without attachments still runs plain hermes and needs text', async () => {
  const dir = await tempDir('waypoint-ceo-attach-');
  const cfg = loadConfig({ HERMES_PYTHON: 'python', DATA_DIR: dir, HERMES_CEO_TURN_TIMEOUT_SECONDS: '5' }, process.cwd());
  const spawns = [];
  const child = new FakeChild();
  const hermes = new HermesRuntime(cfg, undefined, readyRunner(), (command, args, options) => { spawns.push({ command, args, options }); return child; });
  await assert.rejects(hermes.sendCeoMessage({ message: '  ' }), /message is required/);
  const turn = hermes.sendCeoMessage({ message: 'hi' });
  for (let i = 0; i < 50 && !spawns.length; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(spawns[0].command, 'hermes');
  assert.equal(spawns[0].options.env.WAYPOINT_CEO_IMAGES, undefined);
  child.stdout.emit('data', '{"type":"result","session_id":"sess_plain","text":"Hello."}\n');
  child.emit('close', 0);
  assert.equal((await turn).messages[0].attachments, undefined);
});
