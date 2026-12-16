import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ACC } from '../model';
import { activeProject, useRoute, type View } from '../routes';
import { useStore } from '../store';
import { NavIcon, type NavIconName } from './NavIcon';
import { pendingLearning } from '../api';
import { needsYou } from '../taskQueueModel';
import { runtimeHealth } from '../runtimeHealth';
import { ceoNameOf } from '../orgModel';
import { UserMenu } from './UserMenu';

const SOON = new Set<View>(['routines']);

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

export function Sidebar() {
  const { state, openModal, loadBoard } = useStore();
  const nav = useNavigate();
  const route = useRoute();
  const activeProj = activeProject(route);
  const [expanded, expand] = useState(true);
  const ongoing = state.projects.filter(p => !p.archived);
  const attention = needsYou(state.board).length + state.pods.filter(pod => pendingLearning(pod) > 0).length;
  useEffect(() => {
    void loadBoard();
    const timer = window.setInterval(() => void loadBoard(), 30000);
    return () => window.clearInterval(timer);
  }, [loadBoard]);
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
              <div key={v} className={'sb-item' + ((route.v === v || (v === 'seats' && ['seat', 'skills'].includes(route.v)) || (v === 'pods' && route.v === 'pod')) ? ' active' : '') + (SOON.has(v) ? ' soon' : '')} title={SOON.has(v) ? 'Coming soon' : undefined} onClick={() => nav('/' + v)}>
                <div className="sb-icon"><NavIcon name={v} /></div>
                <span>{label}</span>
                {v === 'inbox' && attention > 0 && <span className="sb-count">{attention}</span>}
                {SOON.has(v) && <span className="soon-tag">Soon</span>}
              </div>
            ))}
          </div>
        ))}

        <div className="sb-section">
          <div className="sb-label-row">
            <button className="sb-label board-link" aria-expanded={expanded} onClick={() => expand(!expanded)}>{expanded ? '⌄' : '›'} PROJECTS</button>
            <AddButton onClick={() => openModal('project')} />
          </div>
          {expanded && <div className="sb-children">
            {!ongoing.length && <button className="sb-item board-link" onClick={() => openModal('project')}>+ Create project</button>}
            {ongoing.map(p => <div key={p.id} className={'sb-item' + (activeProj === p.id ? ' active' : '')} onClick={() => nav('/projects/' + p.id)}><span className="sb-name">{p.name}</span></div>)}
            <div className="sb-item" onClick={() => nav('/projects')}>View all projects</div>
            <div className="sb-item" onClick={() => nav('/projects/archived')}>Archived <span className="sb-count">{state.projects.length - ongoing.length}</span></div>
          </div>}
        </div>
      </div>

      <div className="sb-footer">
        <div><div style={{ width: 6, height: 6, borderRadius: '50%', background: hermesReady ? ACC : 'transparent', border: hermesReady ? 'none' : '1.5px solid var(--fainter)' }} />{hermesLabel}</div>
        <UserMenu />
      </div>
    </aside>
  );
}
