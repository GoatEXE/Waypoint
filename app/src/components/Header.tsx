import { useNavigate } from 'react-router-dom';
import type { BoardTask, Project } from '../api';
import { useRoute, type Route } from '../routes';
import { useStore } from '../store';
import { PaneGlyph } from './ui';
import { DryRunBadge } from './DryRunBanner';

interface Crumb { label: string; to: string; mono?: boolean }

const WS: Partial<Record<Route['v'], string>> = { routines: 'Routines', artifacts: 'Artifacts', settings: 'Settings', help: 'Help', profile: 'Profile' };
const ORG: Partial<Record<Route['v'], string>> = { org: 'Organization', seats: 'Seats', pods: 'Pods', board: 'Board', skills: 'Skills' };

export function crumbsFor(r: Route, projects: Project[], board: BoardTask[]): Crumb[] {
  const m: Crumb = { label: 'Projects', to: '/projects' };
  const taskCrumbs = (key: string): Crumb[] => {
    const t = board.find(x => x.ref === key || x.id === key);
    const project = projects.find(p => p.id === t?.projectId);
    return [project ? { label: project.name, to: '/projects/' + project.id } : m, { label: 'Tasks', to: '/tasks' }, { label: t?.ref || key, to: '/tasks/' + encodeURIComponent(key), mono: true }];
  };
  switch (r.v) {
    case 'dashboard': return [{ label: 'Dashboard', to: '/' }];
    case 'projects': return [m];
    case 'project': return [m, { label: projects.find(p => p.id === r.id)?.name || 'Project', to: '/projects/' + r.id }];
    case 'task': return taskCrumbs(r.id!);
    case 'skills':
      if (r.agent) return [{ label: 'Seats', to: '/seats' }, { label: r.agent, to: '/seats/' + encodeURIComponent(r.agent), mono: true }, { label: 'Skills', to: '/seats/' + encodeURIComponent(r.agent) + '/skills' }];
      return [];
    case 'seat': return [{ label: 'Seats', to: '/seats' }, { label: r.id!, to: '/seats/' + r.id, mono: true }];
    case 'pod': return [{ label: 'Pods', to: '/pods' }, { label: r.id!, to: '/pods/' + r.id, mono: true }];
    case 'inbox': return [{ label: 'Workspace', to: '/inbox' }, { label: 'Inbox', to: '/inbox' }];
    case 'board': return [{ label: 'Org', to: '/org' }, { label: 'Board', to: '/board' }, ...(r.id ? [{ label: 'Meeting', to: '/board/' + r.id }] : [])];
    default:
      if (ORG[r.v]) return [{ label: 'Org', to: '/org' }, { label: ORG[r.v]!, to: '/' + r.v }]; return WS[r.v] ? [{ label: 'Workspace', to: '/inbox' }, { label: WS[r.v]!, to: '/' + r.v }] : [m];
  }
}

export function Header() {
  const { state, setPane } = useStore();
  const nav = useNavigate();
  const route = useRoute();
  const paneLabel = state.pane.open ? 'Hide conversations, tasks and inbox' : 'Show conversations, tasks and inbox';
  const crumbs = crumbsFor(route, state.projects, state.board);
  return (
    <header className="topbar">
      <nav className="crumbs">
        {crumbs.map((c, i) => (
          <div key={i} className="crumb">
            {i > 0 && <span className="crumb-sep">/</span>}
            <span className={'crumb-link' + (i === crumbs.length - 1 ? ' current' : '') + (c.mono ? ' mono' : '')} onClick={() => nav(c.to)}>{c.label}</span>
          </div>
        ))}
      </nav>
      <DryRunBadge />
      <button className={'pane-toggle' + (state.pane.open ? ' on' : '')} id="pane-toggle" title={paneLabel} aria-label={paneLabel} aria-expanded={state.pane.open} onClick={() => setPane({ open: !state.pane.open })}>
        <PaneGlyph w={18} h={15} bar={5} r={3} bw={1.5} />
      </button>
    </header>
  );
}
