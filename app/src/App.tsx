import { useEffect, useRef, useState } from 'react';
import { Directory } from './views/Directories';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { parseRoute } from './routes';
import { useStore } from './store';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { DryRunBanner } from './components/DryRunBanner';
import { RuntimeBanner } from './components/RuntimeBanner';
import { RightPane } from './components/RightPane';
import { Modal } from './components/Modal';
import { ProjectsView } from './views/ProjectsView';
import { DashboardView } from './views/DashboardView';
import { BoardView } from './views/BoardView';
import { ProjectView } from './views/ProjectView';
import { TaskView } from './views/TaskView';
import { ArtifactsView, RoutinesView } from './views/WorkspaceViews';
import { MessageInboxView } from './views/MessageInboxView';
import { SettingsView } from './views/SettingsView';
import { TasksView } from './views/TasksView';
import { ProjectDialog } from './components/ProjectDialog';
import { PodDialog } from './components/PodDialog';
import { PodView } from './views/PodView';
import { SeatView } from './views/SeatView';
import { HelpView } from './views/HelpView';
import { ProfileView } from './views/ProfileView';
import { OrgChartView } from './views/OrgChartView';
import { GitHubCallbackView } from './views/GitHubCallbackView';
import { OrgSetupView, UserSetupView } from './views/OrgSetupView';

function View() {
  const location = useLocation();
  const r = parseRoute(location.pathname);
  switch (r.v) {
    case 'dashboard': return <DashboardView />;
    case 'board': return <BoardView id={r.id} />;
    case 'projects': return <ProjectsView archived={r.id === 'archived'} />;
    case 'project': return <ProjectView id={r.id!} />;
    case 'tasks': return <TasksView />;
    case 'org': return <OrgChartView />;
    case 'github': return <GitHubCallbackView step={r.id!} />;
    case 'task': return <TaskView id={r.id!} />;
    case 'pod': return <PodView name={r.id!} />;
    case 'seats': return <Directory />;
    case 'pods': return <Directory pods />;
    case 'seat': return <SeatView id={r.id!} section={r.seatSection ?? 'overview'} />;
    case 'inbox': return <MessageInboxView />;
    case 'routines': return <RoutinesView />;
    case 'artifacts': return <ArtifactsView />;
    case 'skills': return r.agent ? <SeatView id={r.agent} section="skills" skill={r.id} /> : <Navigate replace to={'/seats/ceo/skills' + (r.id ? '/' + encodeURIComponent(r.id) : '')} />;
    case 'connectors': return <Navigate replace to={'/settings/connectors' + location.search + location.hash} />;
    case 'settings': return <SettingsView section={r.settingsSection ?? 'organization'} />;
    case 'help': return <HelpView />;
    case 'profile': return <ProfileView />;
    default: return (
      <div className="page" style={{ maxWidth: 920, gap: 12 }}>
        <div className="eyebrow">NOT FOUND</div>
        <h1 className="h1">Nothing lives at this address</h1>
      </div>
    );
  }
}

export function App() {
  const navigate = useNavigate();
  useEffect(() => {
    const open = (event: Event) => navigate((event as CustomEvent<string>).detail);
    window.addEventListener('waypoint:navigate', open);
    return () => window.removeEventListener('waypoint:navigate', open);
  }, [navigate]);
  const { state } = useStore();
  const { pathname: route } = useLocation();
  const pathname = route.startsWith('/board/') ? '/board' : route;
  const viewKey = pathname.match(/^\/seats\/[^/]+|^\/settings(?=\/|$)/)?.[0] ?? pathname;
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => { mainRef.current?.scrollTo(0, 0); }, [pathname]);
  const paneShown = usePresence(state.pane.open);

  if (!state.org.loaded || !state.user.loaded) return null;
  if (!state.org.configured && !state.org.error) return <OrgSetupView />;
  if (!state.user.configured && !state.user.error && !state.org.error) return <UserSetupView />;

  return (
    <div className="app">
      <Sidebar />
      <div className="main-col">
        <Header />
        <DryRunBanner />
        <RuntimeBanner />
        <main ref={mainRef} className="main-scroll">

          <div key={viewKey} className="route-enter"><View /></div>
        </main>
      </div>
      {paneShown && <RightPane closing={!state.pane.open} />}
      {state.modal === 'project' ? <ProjectDialog /> : state.modal === 'pod' ? <PodDialog /> : state.modal && <Modal kind={state.modal} />}
      {state.toast && (
        <div className="toast" role="status"><div style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--acc)' }} />{state.toast}</div>
      )}
    </div>
  );
}

function usePresence(open: boolean) {
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) { setShown(true); return; }
    const transitions = document.querySelector('.pane.closing')?.getAnimations() ?? [];
    if (!transitions.length) { setShown(false); return; }
    let cancelled = false;
    void Promise.allSettled(transitions.map(t => t.finished)).then(() => {
      if (!cancelled) setShown(false);
    });
    return () => { cancelled = true; };
  }, [open]);
  return open || shown;
}
