import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useStore } from '../store';

export function ProjectsView({ archived }: { archived: boolean }) {
  const { state, openModal, flash } = useStore();
  const nav = useNavigate();
  const [root, setRoot] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { api.projectRoot().then(r => setRoot(r.root)).catch(e => setError(e.message)); }, []);
  const projects = state.projects.filter(p => Boolean(p.archived) === archived);
  return <div className="page" style={{ maxWidth: 980, gap: 22 }}>
    <h1 className="h1">Projects</h1>
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
      <button className={'btn ' + (!archived ? 'btn-primary' : 'btn-ghost')} onClick={() => nav('/projects')}>Ongoing</button>
      <button className={'btn ' + (archived ? 'btn-primary' : 'btn-ghost')} onClick={() => nav('/projects/archived')}>Archived</button>
      <button className="btn btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => openModal('project')}>+ Create project</button>
    </div>
    <section className="card">
      {!projects.length && <div className="empty">{archived ? 'No archived projects.' : 'Create your first project when you’re ready to assign work. You can talk with the CEO anytime.'}</div>}
      {projects.map(p => <button className="dash-row" key={p.id} onClick={() => nav('/projects/' + p.id)}>
        <span className="dash-row-main"><strong>{p.name}</strong><span className="dash-row-sub ellipsis">{p.purpose || p.directory}</span></span>
        {p.git && <span>Git</span>}<span>{state.board.filter(t => t.projectId === p.id).length} tasks</span>
      </button>)}
    </section>
    <label className="field">Default folder for future projects<input className="input" value={root} onChange={e => setRoot(e.target.value)} /></label>
    <div><button className="btn btn-ghost" onClick={() => { setError(''); api.setProjectRoot(root.trim()).then(() => flash('Default folder saved')).catch(e => setError(e.message)); }}>Save folder</button></div>
    {error && <p role="alert">{error}</p>}
  </div>;
}
