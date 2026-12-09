export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'del'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] };

export type Align = 'left' | 'center' | 'right' | null;

export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'quote'; c: Block[] }
  | { t: 'list'; ordered: boolean; start: number; items: { checked: boolean | null; c: Block[] }[] }
  | { t: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { t: 'hr' };

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const TASK_BOX = /^\[([ xX])\]\s+/;

const indentOf = (line: string) => line.match(/^\s*/)![0].replace(/\t/g, '    ').length;
const blank = (line: string) => !line.trim();

function tableCells(line: string): string[] {
  let body = line.trim();
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === '\\' && body[i + 1] === '|') { current += '|'; i += 1; }
    else if (body[i] === '|') { cells.push(current.trim()); current = ''; }
    else current += body[i];
  }
  cells.push(current.trim());
  return cells;
}

function isTableStart(lines: string[], i: number) {
  const next = lines[i + 1];
  return lines[i].includes('|') && next !== undefined && next.includes('-') && TABLE_RULE.test(next) && tableCells(next).length === tableCells(lines[i]).length;
}

function startsBlock(lines: string[], i: number) {
  const line = lines[i];
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line) || isTableStart(lines, i);
}

export function parseMarkdown(text: string): Block[] {
  return parseBlocks(text.replace(/\r\n?/g, '\n').split('\n'));
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (blank(line)) { i += 1; continue; }
    const fence = line.match(FENCE);
    if (fence) {
      const marker = fence[1];
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i].trim().startsWith(marker[0].repeat(marker.length)) && !lines[i].trim().slice(marker.length).trim())) { body.push(lines[i]); i += 1; }
      i += 1;
      blocks.push({ t: 'code', lang: fence[2], v: body.join('\n') });
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) { blocks.push({ t: 'h', level: heading[1].length, c: parseInline(heading[2]) }); i += 1; continue; }
    if (RULE.test(line)) { blocks.push({ t: 'hr' }); i += 1; continue; }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) { body.push(lines[i].replace(QUOTE, '')); i += 1; }
      blocks.push({ t: 'quote', c: parseBlocks(body) });
      continue;
    }
    if (isTableStart(lines, i)) {
      const head = tableCells(line);
      const align = tableCells(lines[i + 1]).map((cell): Align => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : cell.startsWith(':') ? 'left' : null);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && !blank(lines[i]) && lines[i].includes('|')) {
        const cells = tableCells(lines[i]);
        rows.push(head.map((_, col) => parseInline(cells[col] ?? '')));
        i += 1;
      }
      blocks.push({ t: 'table', align, head: head.map(cell => parseInline(cell)), rows });
      continue;
    }
    const item = line.match(ITEM);
    if (item) { i = parseList(lines, i, blocks); continue; }
    const para: string[] = [];
    while (i < lines.length && !blank(lines[i]) && (para.length === 0 || !startsBlock(lines, i))) { para.push(lines[i]); i += 1; }
    blocks.push({ t: 'p', c: parseInline(para.join('\n')) });
  }
  return blocks;
}

function parseList(lines: string[], start: number, blocks: Block[]): number {
  const first = lines[start].match(ITEM)!;
  const base = indentOf(first[1]);
  const ordered = /\d/.test(first[2]);
  const items: { checked: boolean | null; c: Block[] }[] = [];
  let i = start;
  while (i < lines.length) {
    const match = lines[i].match(ITEM);
    if (!match || indentOf(match[1]) !== base || /\d/.test(match[2]) !== ordered) break;
    const contentIndent = base + match[2].length + 1;
    let firstText = match[3];
    let checked: boolean | null = null;
    const box = firstText.match(TASK_BOX);
    if (box) { checked = box[1] !== ' '; firstText = firstText.slice(box[0].length); }
    const body = [firstText];
    i += 1;
    while (i < lines.length) {
      const next = lines[i];
      if (blank(next)) {
        const after = lines.slice(i + 1).find(l => !blank(l));
        if (after !== undefined && indentOf(after) > base) { body.push(''); i += 1; continue; }
        break;
      }
      if (indentOf(next) > base) { body.push(next.slice(Math.min(indentOf(next), contentIndent))); i += 1; continue; }
      if (ITEM.test(next) || startsBlock(lines, i)) break;
      body.push(next.trim());
      i += 1;
    }
    items.push({ checked, c: parseBlocks(body) });
    while (i < lines.length && blank(lines[i])) {
      const after = lines.slice(i).find(l => !blank(l));
      const m = after?.match(ITEM);
      if (m && indentOf(m[1]) === base && /\d/.test(m[2]) === ordered) i += 1;
      else break;
    }
  }
  blocks.push({ t: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, items });
  return i;
}

const SAFE_HREF = /^(https?:|mailto:)/i;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let buffer = '';
  const flush = () => { if (buffer) { out.push({ t: 'text', v: buffer }); buffer = ''; } };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length && /[\\`*_~[\]()#|>-]/.test(text[i + 1])) { buffer += text[i + 1]; i += 2; continue; }
    if (ch === '`') {
      const run = text.slice(i).match(/^`+/)![0];
      const close = text.indexOf(run, i + run.length);
      if (close !== -1) {
        flush();
        out.push({ t: 'code', v: text.slice(i + run.length, close).replace(/^ (.*) $/s, '$1') });
        i = close + run.length;
        continue;
      }
    }
    if (ch === '[') {
      const link = text.slice(i).match(/^\[([^\]\n]+)\]\(\s*<?([^\s)>]+)>?\s*\)/);
      if (link && SAFE_HREF.test(link[2])) {
        flush();
        out.push({ t: 'link', href: link[2], c: parseInline(link[1]) });
        i += link[0].length;
        continue;
      }
    }
    if ((ch === '*' || ch === '_') && text[i + 1] === ch) {
      const close = findClose(text, i + 2, ch + ch);
      if (close !== -1 && (ch === '*' || boundary(text, i, close + 2))) {
        flush();
        out.push({ t: 'strong', c: parseInline(text.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
    }
    if (ch === '~' && text[i + 1] === '~') {
      const close = findClose(text, i + 2, '~~');
      if (close !== -1) {
        flush();
        out.push({ t: 'del', c: parseInline(text.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
    }
    if ((ch === '*' || ch === '_') && text[i + 1] !== ch && text[i + 1] && !/\s/.test(text[i + 1])) {
      const close = findClose(text, i + 1, ch);
      if (close !== -1 && !/\s/.test(text[close - 1]) && (ch === '*' || boundary(text, i, close + 1))) {
        flush();
        out.push({ t: 'em', c: parseInline(text.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
    }
    buffer += ch;
    i += 1;
  }
  flush();
  return out;
}

function findClose(text: string, from: number, marker: string): number {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === '\\') { i += 1; continue; }
    if (text[i] === '`') {
      const run = text.slice(i).match(/^`+/)![0];
      const close = text.indexOf(run, i + run.length);
      if (close !== -1) { i = close + run.length - 1; continue; }
    }
    if (text[i] === '\n' && text[i + 1] === '\n') return -1;
    if (text.startsWith(marker, i) && i > from && (marker.length > 1 || text[i + 1] !== marker)) return i;
  }
  return -1;
}

function boundary(text: string, open: number, end: number) {
  const before = text[open - 1];
  const after = text[end];
  return (!before || !/\w/.test(before)) && (!after || !/\w/.test(after));
}
