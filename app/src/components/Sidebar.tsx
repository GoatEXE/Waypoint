import { ProjectActions } from './ProjectActions';
import { ProjectLabel } from './ProjectAppearance';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ACC } from '../model';
import { activeProject, useRoute, type View } from '../routes';
import { useStore } from '../store';
import { NavIcon, type NavIconName } from './NavIcon';
import { api, pendingLearning } from '../api';
import { needsYou } from '../taskQueueModel';
import { runtimeHealth } from '../runtimeHealth';
import { ceoNameOf } from '../orgModel';
import { UserMenu } from './UserMenu';


const WORKSPACE: [View & NavIconName, string][] = [
  ['tasks', 'Tasks'],
  ['inbox', 'Inbox'],
  ['routines', 'Routines'],
  ['artifacts', 'Artifacts'],
];

const ORG: [View & NavIconName, string][] = [
  ['org', 'Organization'],
  ['board', 'Board'],
  ['seats', 'Seats'],
  ['pods', 'Pods'],
  ['connectors', 'Connectors'],
];

function AddButton({ onClick, disabledReason }: { onClick: () => void; disabledReason?: string }) {
  return <button className="sb-add" title={disabledReason || 'New'} disabled={Boolean(disabledReason)} onClick={onClick}>+</button>;
}

function Chevron() {
  return <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="project-chevron">
    <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

const PROJECT_LIMIT = 5;

export function Sidebar() {
  const { state, openModal, loadBoard } = useStore();
  const nav = useNavigate();
  const route = useRoute();
  const activeProj = activeProject(route);
  const [expanded, expand] = useState(true);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const archived = state.projects.filter(p => p.archived);
  const ongoing = state.projects.filter(p => !p.archived);
  const projectRow = (p: typeof ongoing[number]) => (
    <div key={p.id} className="project-entry" onContextMenu={e => {
      e.preventDefault();
      e.currentTarget.querySelector<HTMLButtonElement>('.action-trigger')?.click();
    }}>
      <button className={'sb-item' + (activeProj === p.id ? ' active' : '')} onClick={() => nav('/projects/' + p.id)}>
        <ProjectLabel project={p} />
      </button>
      <ProjectActions project={p} />
    </div>
  );
  const [alerts, setAlerts] = useState(0);
  const attention = alerts + needsYou(state.board).length + state.pods.filter(pod => pendingLearning(pod) > 0).length;
  useEffect(() => {
    const refresh = () => {
      void loadBoard();
      void api.routines().then(data => setAlerts(data.alerts.length)).catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => window.clearInterval(timer);
  }, [loadBoard, route.v]);
  const { label: hermesLabel, ready: hermesReady } = runtimeHealth(state.runtime.status, state.runtime.error, state.runtime.checked);
  return (
    <aside className="sidebar">
      <button type="button" className={'brand' + (route.v === 'dashboard' ? ' active' : '')} title="Dashboard" aria-current={route.v === 'dashboard' ? 'page' : undefined} onClick={() => nav('/')}>
        {state.org.organization?.logo ? <img className="brand-logo" src={state.org.organization.logo} alt="" /> : <div className="brand-mark" />}
        <div className="brand-name" title={state.org.organization?.name}>{state.org.organization?.name || 'Waypoint'}</div>
      </button>
      <div className="new-assign-wrap">
        <button className="new-assign" onClick={() => openModal('assignment')}>
          <span className="plus">+</span>Ask {ceoNameOf(state.org.organization)}
        </button>
      </div>

      <div className="sb-scroll">
        {([['WORKSPACE', WORKSPACE], ['ORG', ORG]] as const).map(([title, items]) => (
          <div key={title} className="sb-section">
            <div className="sb-label sb-label-pad">{title}</div>
            {items.map(([v, label]) => (
              <div key={v} className={'sb-item' + ((route.v === v || (v === 'seats' && ['seat', 'skills'].includes(route.v)) || (v === 'pods' && route.v === 'pod')) ? ' active' : '')} onClick={() => nav('/' + v)}>
                <div className="sb-icon"><NavIcon name={v} /></div>
                <span>{label}</span>
                {v === 'inbox' && attention > 0 && <span className="sb-count">{attention}</span>}
              </div>
            ))}
          </div>
        ))}

        <div className="sb-section">
          <div className="sb-label-row">
            <button className="sb-label project-toggle" aria-expanded={expanded} onClick={() => expand(!expanded)}><Chevron /> PROJECTS</button>
            <AddButton onClick={() => openModal('project')} />
          </div>
          <div className="project-list" aria-hidden={!expanded}>
            <div className="sb-children">
              {!ongoing.length && <button className="sb-item" onClick={() => openModal('project')}>+ Create project</button>}
              {ongoing.slice(0, PROJECT_LIMIT).map(projectRow)}
              {ongoing.length > PROJECT_LIMIT && <button className="sb-item" onClick={() => nav('/projects')}>View all projects</button>}
              {archived.length > 0 && <>
                <button className="sb-item" aria-expanded={archiveOpen} onClick={() => setArchiveOpen(!archiveOpen)}>
                  <Chevron /> Archived <span className="sb-count">{archived.length}</span>
                </button>
                <div className="project-list" aria-hidden={!archiveOpen}>
                  <div className="sb-children">{archived.map(projectRow)}</div>
                </div>
              </>}
            </div>
          </div>
        </div>
      </div>

      <div className="sb-footer">
        <div><div style={{ width: 6, height: 6, borderRadius: '50%', background: hermesReady ? ACC : 'transparent', border: hermesReady ? 'none' : '1.5px solid var(--fainter)' }} />{hermesLabel}</div>
        <UserMenu />
      </div>
    </aside>
  );
}
