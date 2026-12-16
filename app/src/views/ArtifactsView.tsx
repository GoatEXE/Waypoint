import './artifacts.css';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Artifact } from '../api';
import { useStore } from '../store';
import { WorkspaceHead } from '../components/ui';

function Preview({ item, close }: { item: Artifact; close: () => void }) {
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = '';
    async function load() {
      const response = await fetch('/api/artifacts/' + item.id, { signal: abort.signal });
      if (!response.ok) throw new Error(response.status === 413 ? 'This file exceeds the 32 MB limit.' : 'The file is no longer available.');
      const bytes = await response.arrayBuffer();
      if (abort.signal.aborted) return;
      if (item.type === 'text/plain') setText(new TextDecoder().decode(bytes.slice(0, 100000)) + (bytes.byteLength > 100000 ? '\n… Preview truncated' : ''));
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: item.type }));
      setUrl(objectUrl);
    }
    void load().catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => { abort.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [item]);
  return <section className="card output-preview">
    <div><button className="btn btn-ghost" onClick={close}>All artifacts</button></div>
    <h2>{item.name}</h2>
    <Link className="text-link" to={'/tasks/' + item.taskId}>{item.source} · {item.title}</Link>
    {error && <p role="alert">{error}</p>}
    {url ? <>
      {item.type === 'text/plain' ? <pre>{text}</pre> : item.type.startsWith('image/') ?
        <img src={url} alt={item.name} onError={() => setError('Image preview unavailable.')} /> : <p>Preview unavailable for this format.</p>}
      <a className="text-link" href={url} download={item.name}>Save file</a>
    </> : !error && <p>Loading preview…</p>}
  </section>;
}

export function ArtifactsView() {
  const { state } = useStore();
  const [items, setItems] = useState<Artifact[]>([]);
  const [project, setProject] = useState('');
  const [query, setQuery] = useState('');
  const [selected, select] = useState<Artifact | null>(null);
  const [status, setStatus] = useState('Loading outputs…');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    api.artifacts().then(r => { if (active) { setItems(r.items); setStatus(''); } })
      .catch(e => { if (active) setStatus(e.message); });
    return () => { active = false; };
  }, [revision]);
  const projects = new Map(items.map(i => [i.projectId || 'none', state.projects.find(p => p.id === i.projectId)?.name || (i.projectId ? 'Removed project · ' + i.projectId.slice(-6) : 'No project')]));
  return <div className="page outputs" style={{ maxWidth: 1040, gap: 20 }}>
    <WorkspaceHead title="Artifacts" lede="Files and reports from your seats." />
    {selected ? <Preview key={selected.id} item={selected} close={() => select(null)} /> : <>
      <div className="output-tools">
        <input type="search" aria-label="Search artifacts" placeholder="Search files, seats and tasks" value={query} onChange={e => setQuery(e.target.value)} />
        <select aria-label="Project" value={project} onChange={e => setProject(e.target.value)}>
          <option value="">All projects</option>
          {[...projects].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <button className="btn btn-ghost" onClick={() => { setStatus('Refreshing…'); refresh(revision + 1); }}>Refresh</button>
      </div>
      {status && <div role="status">{status}</div>}
      {!items.length && !status && <div className="empty">No outputs yet. When a seat hands in work, its report and published files will appear here.</div>}
      {[...projects].map(([id, name]) => {
        if (project && id !== project) return null;
        const rows = items.filter(i => (i.projectId || 'none') === id && [i.name, i.title, i.source, i.seat, name, i.type].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
        return rows.length ? <section key={id}><h3>{name}</h3><div className="list">
          {rows.map(i => <button className="output-row" key={i.id} onClick={() => select(i)}>
            <strong>{i.name}</strong><span>{i.name.split('.').pop()?.toUpperCase()} · {i.seat || 'Unassigned'} · {i.date && new Date(i.date).toLocaleDateString()}</span>
            <span>{i.source} · {i.title}</span>
          </button>)}
        </div></section> : null;
      })}
      {!!items.length && <div className="empty output-no-match">No matching outputs. Try another search or project.</div>}
    </>}
  </div>;
}
