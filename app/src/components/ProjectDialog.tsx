import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type Project } from '../api';
import { useStore } from '../store';
import { FolderPicker } from './FolderPicker';

function ProjectForm({ onCreated, cancel }: { onCreated: (p: Project) => void; cancel: () => void }) {
  const { loadProjects } = useStore();
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [directory, setDirectory] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="stack" style={{ gap: 14 }} onSubmit={async e => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      const p = await api.createProject({ name: name.trim(), purpose: purpose.trim(), directory });
      await loadProjects();
      onCreated(p);
    } catch (err) { setError(String(err)); setBusy(false); }
  }}>
    <h2>Create project</h2>
    <label className="field">Name<input autoFocus required maxLength={80} className="input" value={name} onChange={e => setName(e.target.value)} /></label>
    <label className="field">Purpose<textarea className="input" rows={3} value={purpose} onChange={e => setPurpose(e.target.value)} /></label>
    <FolderPicker label="Existing directory (optional)" value={directory} onChange={setDirectory} optional disabled={busy} />
    {directory && <p className="field-hint">Use this folder in place. No files will be copied.</p>}
    {error && <div role="alert">{error}</div>}
    <div style={{ display: 'flex', gap: 8 }}><button type="button" className="btn btn-ghost" disabled={busy} onClick={cancel}>Cancel</button><button className="btn btn-primary" disabled={busy || !name.trim()}>Create project</button></div>
  </form>;
}

export function ProjectDialog() {
  const { closeModal } = useStore();
  const nav = useNavigate();
  return <div className="scrim"><div className="modal" role="dialog" aria-modal="true" aria-label="Create project" style={{ padding: 22, maxHeight: '90vh', overflowY: 'auto' }}>
    <ProjectForm cancel={closeModal} onCreated={p => { closeModal(); nav('/projects/' + p.id); }} />
  </div></div>;
}
