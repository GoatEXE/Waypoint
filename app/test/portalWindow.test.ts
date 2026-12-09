import test from 'node:test';
import assert from 'node:assert/strict';
import { PORTAL_LOADING_TEXT, PORTAL_LOADING_TITLE, showPortalLoading } from '../src/portalWindow.ts';

test('the Hermes UI window shows a loading message instead of a blank page', () => {
  const children: unknown[] = [];
  const message = { textContent: '', style: '', setAttribute(name: string, value: string) { if (name === 'style') this.style = value; } };
  const doc = {
    title: '',
    documentElement: { style: { colorScheme: '' } },
    createElement: () => message,
    body: { replaceChildren: (...nodes: unknown[]) => { children.splice(0, children.length, ...nodes); } },
  };
  assert.equal(showPortalLoading({ document: doc } as unknown as Window), true);
  assert.equal(doc.title, PORTAL_LOADING_TITLE);
  assert.equal(message.textContent, PORTAL_LOADING_TEXT);
  assert.deepEqual(children, [message]);
});

test('a blocked or foreign window is left alone', () => {
  assert.equal(showPortalLoading(null), false);
  const foreign = { get document(): Document { throw new Error('blocked'); } };
  assert.equal(showPortalLoading(foreign as unknown as Window), false);
});
