import { useEffect, useRef, useState } from 'react';
import { ArchiveIcon, GearIcon, PencilIcon, SyncIcon, XIcon } from '@primer/octicons-react';
import { api, type Project } from '../api';
import { useStore } from '../store';
import { errorText } from '../runtimeHealth';
import { ActionMenu } from './ActionMenu';
import { defaultColor, ProjectAppearance, ProjectLabel } from './ProjectAppearance';

type Action = 'rename' | 'appearance' | 'archive';

function ProjectEditor({ project, action, close }: { project: Project; action: Action; close: () => void }) {
  const { loadProjects, loadBoard, flash } = useStore();
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(project.name);
  const [marker, setMarker] = useState(project.appearance || defaultColor(project.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const archive = project.archived ? 'Restore project' : 'Archive project';
  const title = action === 'rename' ? 'Rename project' : action === 'appearance' ? 'Project appearance' : archive;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      await api.updateProject(project.id, action === 'rename' ? { name: name.trim() } :
        action === 'appearance' ? { appearance: marker } : { archived: !project.archived });
      close();
      flash(action === 'archive' ? (project.archived ? 'Project restored' : 'Project archived') : 'Project saved');
    } catch (err) { setError(errorText(err)); }
    finally {
      await loadProjects();
      if (action === 'archive') await loadBoard();
      setBusy(false);
    }
  }
  return <dialog ref={dialog} className="modal project-editor" aria-label={title} onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <form className="stack" onSubmit={e => { e.preventDefault(); void save(); }}>
      <div className="project-editor-head">
        <h2>{title}</h2>
        <button type="button" aria-label="Close" disabled={busy} onClick={close}><XIcon /></button>
      </div>
      {action === 'rename' ? <input className="input" aria-label="Project name" required maxLength={80} value={name} onChange={e => setName(e.target.value)} /> :
        <ProjectLabel project={{ ...project, appearance: marker }} />}
      {action === 'appearance' && <ProjectAppearance marker={marker} onChange={setMarker} fallback={defaultColor(project.id)}
        busy={busy} setBusy={setBusy} setError={setError} />}
      {action === 'archive' && <div>{project.archived ? 'New work will be allowed again. Resume paused routines manually.' :
        'Active tasks and routines will pause and new work will be blocked. Files, conversations, tasks and artifacts stay available. Resume routines manually after restoring.'}</div>}
      {error && <div role="alert">{error}</div>}
      <div className="project-editor-actions">
        <button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="project-save" disabled={busy || !name.trim()}>{action === 'archive' ? archive : 'Save changes'}</button>
      </div>
    </form>
  </dialog>;
}

export function ProjectActions({ project }: { project: Project }) {
  const [action, setAction] = useState<Action | null>(null);
  return <>
    <ActionMenu className="project-menu" label={project.name + ' options'}>{close => <>
      <button className="user-menu-item" role="menuitem" onClick={() => { close(); setAction('rename'); }}><PencilIcon />Rename project</button>
      <button className="user-menu-item" role="menuitem" onClick={() => { close(); setAction('appearance'); }}><GearIcon />Project appearance</button>
      <button className="user-menu-item" role="menuitem" onClick={() => { close(); setAction('archive'); }}>{project.archived ? <><SyncIcon />Restore project</> : <><ArchiveIcon />Archive project</>}</button>
    </>}</ActionMenu>
    {action && <ProjectEditor project={project} action={action} close={() => setAction(null)} />}
  </>;
}
