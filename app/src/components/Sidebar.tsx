import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ACC } from '../model';
import { activeProject, useRoute, type View } from '../routes';
import { useStore } from '../store';
import { NavIcon, type NavIconName } from './NavIcon';
import { pendingLearning } from '../api';
import { needsYou } from '../taskQueueModel';
import { runtimeHealth } from '../runtimeHealth';
import { missionPath, moveMission, routeMission, SIDEBAR_MISSION_LIMIT, sidebarMissionLabel, visibleMissions } from '../missionsModel';
import type { Mission, Project } from '../api';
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
  const { state, set, openModal, loadBoard, reorderMissions } = useStore();
  const nav = useNavigate();
  const route = useRoute();
  const activeProj = activeProject(route);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; place: 'before' | 'after' } | null>(null);
  const attention = needsYou(state.board).length + state.pods.filter(pod => pendingLearning(pod) > 0).length;
  useEffect(() => {
    void loadBoard();
    const timer = window.setInterval(() => void loadBoard(), 30000);
    return () => window.clearInterval(timer);
  }, [loadBoard]);
  const { label: hermesLabel, ready: hermesReady } = runtimeHealth(state.runtime.status, state.runtime.error, state.runtime.checked);
  const missionLabel = sidebarMissionLabel(state.missions);
  const missions = state.missions.status === 'ready' ? state.missions.missions : [];
  const activeMissionId = routeMission(state.missions, route, state.projects, state.board)?.id ?? null;
  const { shown: shownMissions, hidden: hiddenMissions } = visibleMissions(missions, state.missionsExpanded, activeMissionId);
  const unfiled = state.projects.filter(p => !p.missionId || !state.missions.missions.some(m => m.id === p.missionId));
  const unfiledGeneral = unfiled.filter(p => p.general);
  const unfiledProjects = unfiled.filter(p => !p.general);
  const isOpen = (key: string, fallback: boolean) => state.missionOpen[key] ?? fallback;
  const toggle = (key: string, fallback: boolean) => set(s => ({ missionOpen: { ...s.missionOpen, [key]: !(s.missionOpen[key] ?? fallback) } }));
  const projectRows = (projects: Project[]) => projects.map(p => (
    <div key={p.id} className={'sb-item' + (activeProj === p.id ? ' active' : '')} onClick={() => nav('/projects/' + p.id)}>
      <span className="sb-name">{p.name}</span>
    </div>
  ));
  const missionRow = (m: Mission) => {
    const projects = state.projects.filter(p => p.missionId === m.id);
    const open = isOpen(m.id, m.id === activeMissionId);
    const canDrag = missions.length > 1;
    const dropClass = dropAt?.id === m.id && dragId && dragId !== m.id ? ' drop-' + dropAt.place : '';
    return (
      <div
        key={m.id}
        className={'sb-mission-group' + (dragId === m.id ? ' dragging' : '') + dropClass}
        onDragOver={e => {
          if (!dragId) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const box = e.currentTarget.getBoundingClientRect();
          const place = e.clientY < box.top + Math.min(box.height, 32) / 2 ? 'before' : 'after';
          if (dropAt?.id !== m.id || dropAt.place !== place) setDropAt({ id: m.id, place });
        }}
        onDrop={e => {
          e.preventDefault();
          if (dragId && dropAt) {
            const next = moveMission(missions, dragId, dropAt.id, dropAt.place);
            if (next !== missions && next.some((x, i) => x.id !== missions[i].id)) void reorderMissions(next);
          }
          setDragId(null);
          setDropAt(null);
        }}
      >
        <div
          className={'sb-mission' + (route.v === 'mission' && m.id === activeMissionId ? ' active' : '') + (canDrag ? ' draggable' : '')}
          draggable={canDrag}
          title={canDrag ? 'Drag to reorder' : undefined}
          onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', m.title); setDragId(m.id); }}
          onDragEnd={() => { setDragId(null); setDropAt(null); }}
        >
          <button className="sb-caret" title={open ? 'Hide projects' : 'Show projects'} aria-expanded={open} onClick={() => toggle(m.id, m.id === activeMissionId)}>
            <span style={{ transform: `rotate(${open ? 90 : 0}deg)` }}>▸</span>
          </button>
          <div className="sb-mission-link" onClick={() => nav(missionPath(m.id))}>
            <div className="diamond" />
            <span className="ellipsis" style={{ fontWeight: 500 }} title={m.title}>{m.title}</span>
            {projects.length > 0 && <span className="sb-meta">{projects.length}</span>}
          </div>
        </div>
        {open && (
          <div className="sb-children">
            {projectRows(projects)}
            {!projects.length && <div className="sb-item sb-empty">No projects</div>}
          </div>
        )}
      </div>
    );
  };
  const unfiledOpen = isOpen('unfiled', false);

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
          <div className="sb-label-row"><span className="sb-label">{missions.length > 1 ? 'MISSIONS' : 'MISSION'}</span><AddButton onClick={() => openModal('mission')} /></div>
          {!missions.length && (
            <div className={'sb-mission' + (route.v === 'mission' ? ' active' : '')}>
              <div className="sb-mission-link" style={{ paddingLeft: 8 }} onClick={() => nav('/missions')}>
                <div className="diamond" />
                <span className="ellipsis" style={{ fontWeight: 500 }} title={missionLabel}>{missionLabel}</span>
              </div>
            </div>
          )}
          {shownMissions.map(missionRow)}
          {(hiddenMissions > 0 || state.missionsExpanded) && missions.length > SIDEBAR_MISSION_LIMIT && (
            <button className="sb-more" aria-expanded={state.missionsExpanded} onClick={() => set(s => ({ missionsExpanded: !s.missionsExpanded }))}>
              {state.missionsExpanded ? 'Show less' : `Show ${hiddenMissions} more`}
            </button>
          )}
          {unfiledGeneral.length > 0 && <div className="sb-standalone">{projectRows(unfiledGeneral)}</div>}
          {unfiledProjects.length > 0 && (
            <div className="sb-mission-group">
              <div className="sb-mission">
                <button className="sb-caret" title={unfiledOpen ? 'Hide projects' : 'Show projects'} aria-expanded={unfiledOpen} onClick={() => toggle('unfiled', false)}>
                  <span style={{ transform: `rotate(${unfiledOpen ? 90 : 0}deg)` }}>▸</span>
                </button>
                <div className="sb-mission-link sb-unfiled" onClick={() => toggle('unfiled', false)}>
                  <span className="ellipsis">Not in a mission</span>
                  <span className="sb-meta">{unfiledProjects.length}</span>
                </div>
              </div>
              {unfiledOpen && <div className="sb-children">{projectRows(unfiledProjects)}</div>}
            </div>
          )}
        </div>

      </div>

      <div className="sb-footer">
        <div><div style={{ width: 6, height: 6, borderRadius: '50%', background: hermesReady ? ACC : 'transparent', border: hermesReady ? 'none' : '1.5px solid var(--fainter)' }} />{hermesLabel}</div>
        <UserMenu />
      </div>
    </aside>
  );
}
