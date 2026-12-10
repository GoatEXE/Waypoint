import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptFiles, formatSize, isImageType, MAX_ATTACHMENTS, pastedName } from '../src/attachmentsModel.ts';
import { ceoLoadSucceeded, ceoSendFailed, ceoSendStarted, ceoSendSucceeded, emptyCeoState } from '../src/ceoConversation.ts';

const file = (name: string, size = 100, type = 'text/plain') => ({ name, size, type });

test('only formats models read natively count as images', () => {
  assert.ok(isImageType('image/png'));
  assert.ok(isImageType('image/webp'));
  assert.equal(isImageType('image/svg+xml'), false);
  assert.equal(isImageType('application/pdf'), false);
});

test('files over 10 MB, empty files, and extras past the limit are refused with a reason', () => {
  const big = acceptFiles(0, [file('a.txt'), file('huge.mov', 11 * 1024 * 1024), file('empty.txt', 0)]);
  assert.deepEqual(big.accepted.map(f => f.name), ['a.txt']);
  assert.match(big.error, /huge\.mov is over 10 MB/);
  assert.match(big.error, /empty\.txt is empty/);
  const many = acceptFiles(MAX_ATTACHMENTS - 1, [file('a'), file('b'), file('c')]);
  assert.deepEqual(many.accepted.map(f => f.name), ['a']);
  assert.match(many.error, /up to 10/);
  assert.deepEqual(acceptFiles(0, [file('ok.md')]), { accepted: [file('ok.md')], error: '' });
});

test('sizes read naturally and pasted screenshots get distinct names', () => {
  assert.equal(formatSize(900), '900 B');
  assert.equal(formatSize(2048), '2 KB');
  assert.equal(formatSize(3.5 * 1024 * 1024), '3.5 MB');
  assert.equal(pastedName(file('image.png', 1, 'image/png'), 0), 'pasted-1.png');
  assert.equal(pastedName(file('', 1, 'image/jpeg'), 2), 'pasted-3.jpg');
  assert.equal(pastedName(file('diagram.png', 1, 'image/png'), 0), 'diagram.png');
});

test('attachments follow a send through pending, failure, and success', () => {
  const shot = { id: 'a1', name: 'shot.png', type: 'image/png', size: 10 };
  const sending = ceoSendStarted(emptyCeoState, '', [shot]);
  assert.equal(sending.pendingMessage, '');
  assert.deepEqual(sending.pendingAttachments, [shot]);
  const failed = ceoSendFailed(sending, 'timeout');
  assert.equal(failed.failedMessage, '');
  assert.deepEqual(failed.failedAttachments, [shot]);
  assert.deepEqual(failed.pendingAttachments, []);
  assert.deepEqual(ceoLoadSucceeded(failed, { sessionId: null, messages: [] }).failedAttachments, [shot]);
  const confirmed = ceoLoadSucceeded(failed, { sessionId: 's', messages: [
    { role: 'user', text: '', at: 't0', attachments: [shot] },
    { role: 'ceo', text: 'A screenshot.', at: 't1', status: 'confirmed' },
  ] });
  assert.equal(confirmed.failedMessage, null);
  assert.deepEqual(confirmed.failedAttachments, []);
  const done = ceoSendSucceeded(ceoSendStarted(emptyCeoState, 'hi', [shot]), { sessionId: 's', reply: 'ok', messages: [] });
  assert.deepEqual(done.pendingAttachments, []);
});
