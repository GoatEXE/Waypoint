import { useMemo, type ReactNode } from 'react';
import { parseMarkdown, type Block, type Inline } from '../markdown';
import { TaskRefText } from './TaskRefText';

function inlines(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, i) => {
    switch (node.t) {
      case 'text': return <TaskRefText key={i} text={node.v} />;
      case 'code': return <code key={i}>{node.v}</code>;
      case 'strong': return <strong key={i}>{inlines(node.c)}</strong>;
      case 'em': return <em key={i}>{inlines(node.c)}</em>;
      case 'del': return <del key={i}>{inlines(node.c)}</del>;
      case 'link': return <a key={i} className="text-link" href={node.href} target="_blank" rel="noreferrer">{inlines(node.c)}</a>;
    }
  });
}

function blocks(nodes: Block[]): ReactNode[] {
  return nodes.map((node, i) => {
    switch (node.t) {
      case 'p': return <p key={i}>{inlines(node.c)}</p>;
      case 'h': return <p key={i} className={`md-h md-h${Math.min(node.level, 3)}`}>{inlines(node.c)}</p>;
      case 'code': return <pre key={i}><code>{node.v}</code></pre>;
      case 'quote': return <blockquote key={i}>{blocks(node.c)}</blockquote>;
      case 'hr': return <hr key={i} />;
      case 'list': {
        const items = node.items.map((item, j) => (
          <li key={j} className={item.checked === null ? undefined : 'md-task'}>
            {item.checked !== null && <input type="checkbox" checked={item.checked} disabled readOnly />}
            {blocks(item.c)}
          </li>
        ));
        return node.ordered ? <ol key={i} start={node.start}>{items}</ol> : <ul key={i}>{items}</ul>;
      }
      case 'table': return (
        <div key={i} className="md-table">
          <table>
            <thead><tr>{node.head.map((cell, j) => <th key={j} style={{ textAlign: node.align[j] ?? undefined }}>{inlines(cell)}</th>)}</tr></thead>
            <tbody>{node.rows.map((row, r) => <tr key={r}>{row.map((cell, j) => <td key={j} style={{ textAlign: node.align[j] ?? undefined }}>{inlines(cell)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    }
  });
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const parsed = useMemo(() => parseMarkdown(text), [text]);
  return <div className={className ? `md ${className}` : 'md'}>{blocks(parsed)}</div>;
}
