import { ProjectActions } from '../components/ProjectActions';
import { ProjectLabel } from '../components/ProjectAppearance';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store';

export function ProjectsView({ archived }: { archived: boolean }) {
  const { state, openModal } = useStore();
  const nav = useNavigate();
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
      {projects.map(p => <div className="project-entry" key={p.id}><button className="dash-row" onClick={() => nav('/projects/' + p.id)}>
        <span className="dash-row-main"><strong><ProjectLabel project={p} /></strong><span className="dash-row-sub ellipsis">{p.purpose || p.directory}</span></span>
        {p.git && <span>Git</span>}<span>{state.board.filter(t => t.projectId === p.id).length} tasks</span>
      </button><ProjectActions project={p} /></div>)}
    </section>
  </div>;
}
