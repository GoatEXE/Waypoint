import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInline, parseMarkdown } from '../src/markdown.ts';

test('inline markup: bold, italic, code, strike, and links', () => {
  assert.deepEqual(parseInline('a **b** *c* `d` ~~e~~ [f](https://x.dev)'), [
    { t: 'text', v: 'a ' }, { t: 'strong', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' ' },
    { t: 'em', c: [{ t: 'text', v: 'c' }] }, { t: 'text', v: ' ' }, { t: 'code', v: 'd' }, { t: 'text', v: ' ' },
    { t: 'del', c: [{ t: 'text', v: 'e' }] }, { t: 'text', v: ' ' },
    { t: 'link', href: 'https://x.dev', c: [{ t: 'text', v: 'f' }] },
  ]);
});

test('inline markup leaves ordinary punctuation alone', () => {
  assert.deepEqual(parseInline('snake_case_name and 2 * 3 * 4'), [{ t: 'text', v: 'snake_case_name and 2 * 3 * 4' }]);
  assert.deepEqual(parseInline('`**not bold**`'), [{ t: 'code', v: '**not bold**' }]);
  assert.deepEqual(parseInline('\\*literal\\*'), [{ t: 'text', v: '*literal*' }]);
});

test('only web and mail links become links', () => {
  assert.deepEqual(parseInline('[x](javascript:alert(1))'), [{ t: 'text', v: '[x](javascript:alert(1))' }]);
});

test('blocks: headings, paragraphs, rules, quotes, and fenced code', () => {
  const blocks = parseMarkdown('# Title\n\nline one\nline two\n\n---\n\n> quoted\n\n```js\nconst a = 1;\n\n**raw**\n```');
  assert.deepEqual(blocks.map(b => b.t), ['h', 'p', 'hr', 'quote', 'code']);
  assert.deepEqual(blocks[1], { t: 'p', c: [{ t: 'text', v: 'line one\nline two' }] });
  assert.deepEqual(blocks[4], { t: 'code', lang: 'js', v: 'const a = 1;\n\n**raw**' });
});

test('lists: bullets, numbers, nesting, task boxes, and loose items', () => {
  const [list] = parseMarkdown('- one\n  - nested\n- [x] done\n\n- after blank');
  assert.equal(list.t, 'list');
  if (list.t !== 'list') return;
  assert.equal(list.items.length, 3);
  assert.equal(list.items[0].c[1].t, 'list');
  assert.equal(list.items[1].checked, true);
  const [numbered] = parseMarkdown('3. three\n4. four');
  assert.ok(numbered.t === 'list' && numbered.ordered && numbered.start === 3 && numbered.items.length === 2);
});

test('tables keep alignment and pad short rows', () => {
  const [table] = parseMarkdown('| Seat | Role |\n|:---|---:|\n| dev | Builds |\n| reviewer |');
  assert.equal(table.t, 'table');
  if (table.t !== 'table') return;
  assert.deepEqual(table.align, ['left', 'right']);
  assert.equal(table.rows.length, 2);
  assert.deepEqual(table.rows[1][1], []);
});

test('older plain-text replies stay one readable paragraph', () => {
  const text = "Proposed team:\n\n  dev        Full-stack engineer.\n  reviewer   Code reviewer.";
  assert.deepEqual(parseMarkdown(text), [
    { t: 'p', c: [{ t: 'text', v: 'Proposed team:' }] },
    { t: 'p', c: [{ t: 'text', v: '  dev        Full-stack engineer.\n  reviewer   Code reviewer.' }] },
  ]);
});
