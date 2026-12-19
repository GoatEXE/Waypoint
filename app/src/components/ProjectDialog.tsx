import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { XIcon } from '@primer/octicons-react';
import { api } from '../api';
import { useStore } from '../store';
import { initialProjectColor, ProjectAppearance, ProjectMarker } from './ProjectAppearance';
import { FolderPicker } from './FolderPicker';

export function ProjectDialog() {
  const { loadProjects, closeModal } = useStore();
  const nav = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [appearance, setAppearance] = useState(initialProjectColor);
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [directory, setDirectory] = useState('');
  const [root, setRoot] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    api.projectRoot().then(result => setRoot(result.root)).catch(() => setRoot(''));
    return () => el.close();
  }, []);

  async function create() {
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      const project = await api.createProject({ name: name.trim(), purpose: purpose.trim(), directory, appearance });
      await loadProjects();
      closeModal();
      nav('/projects/' + project.id);
    } catch (err) { setError(String(err)); setBusy(false); }
  }

  return <dialog ref={dialog} className="modal project-editor project-create" aria-label="Create project" onCancel={e => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    if (!busy) closeModal();
  }}>
    <form className="project-form" onSubmit={e => { e.preventDefault(); void create(); }}>
      <div className="project-editor-head">
        <h2>Create project</h2>
        <button type="button" aria-label="Close" disabled={busy} onClick={closeModal}><XIcon /></button>
      </div>
      <label className="field"><span className="field-label">Name</span>
        <span className="project-name-input">
          <ProjectMarker marker={appearance} />
          <input autoFocus required maxLength={80} placeholder="Project name" value={name} onChange={e => setName(e.target.value)} />
        </span>
      </label>
      <label className="field"><span className="field-label">Purpose</span>
        <textarea className="input" rows={3} maxLength={2000} placeholder="What is this project for?" value={purpose} onChange={e => setPurpose(e.target.value)} />
      </label>
      <ProjectAppearance creating marker={appearance} onChange={setAppearance} busy={busy} setBusy={setBusy} setError={setError} />
      <FolderPicker label="Folder" value={directory} defaultFolder={root}
        placeholder={root === undefined ? 'Loading folder…' : 'Default folder unavailable'}
        onChange={setDirectory} disabled={busy} />
      {directory && <button type="button" className="project-reset" disabled={busy} onClick={() => setDirectory('')}>Use default</button>}
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="project-editor-actions">
        <button type="button" disabled={busy} onClick={closeModal}>Cancel</button>
        <button className="project-save" disabled={busy || !name.trim()}>Create project</button>
      </div>
    </form>
  </dialog>;
}
