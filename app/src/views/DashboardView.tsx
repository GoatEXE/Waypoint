import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, recent, type OrgSeat } from '../api';
import { OnDot } from '../components/ui';
import { SeatIcon } from '../components/SeatIcon';
import { useStore } from '../store';
import { SEAT_STATE_LABEL, seatWork } from '../seatModel';
import { needsYou, statusLabel, taskLabel } from '../taskQueueModel';
import { lastActivity, recentBoardTasks, seatRoster, statusTiles, timeAgo } from '../dashboardModel';
import { errorText } from '../runtimeHealth';

export function DashboardView() {
  const { state, loadBoard, openModal } = useStore();
  const nav = useNavigate();
  const [seats, setSeats] = useState<OrgSeat[] | null>(() => recent(api.orgSeats)?.seats ?? null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      try { const result = await api.orgSeats(); if (active) { setSeats(result.seats); setError(''); } }
      catch (e) { if (active) setError(errorText(e)); }
    };
    void load();
    void loadBoard();
    const timer = window.setInterval(() => void load(), 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [loadBoard]);

  const board = state.board;
  const roster = seatRoster(seats || [], id => seatWork(id, board));
  const tiles = statusTiles(board);
  const tasks = recentBoardTasks(board);
  const waiting = needsYou(board).length;
  const working = roster.filter(r => r.work.state === 'running').length;
  const org = state.org.organization;

  return (
    <div className="page dash" style={{ maxWidth: 1180, gap: 28 }}>
      <div className="page-head">
        <div className="eyebrow">DASHBOARD</div>
        <h1 className="h1">{org?.name || 'Organization'}</h1>
        <p className="lede">
          {seats ? `${seats.length} seat${seats.length === 1 ? '' : 's'} · ${working} working` : 'Loading seats…'}
          {waiting > 0 && <> · <button type="button" className="text-link dash-needs" onClick={() => nav('/inbox')}>{waiting} need{waiting === 1 ? 's' : ''} you</button></>}
        </p>
      </div>

      <div className="dash-tiles">
        {tiles.map(tile => (
          <button key={tile.key} type="button" className="dash-tile" data-tile={tile.key} onClick={() => nav(tile.key === 'blocked' || tile.key === 'review' ? '/inbox' : '/tasks')}>
            <span className="dash-tile-count">{tile.count}</span>
            <span className="dash-tile-label"><span className="dash-tile-dot" />{tile.label}</span>
          </button>
        ))}
      </div>

      <div className="dash-cols">
        <section className="card dash-card">
          <div className="dash-card-head"><span>Seats</span><button type="button" className="text-link" onClick={() => nav('/org')}>Organization →</button></div>
          {error && <div className="dash-empty" role="alert">{error}</div>}
          {!seats && !error && <div className="dash-empty" role="status">Loading seats…</div>}
          {seats && !seats.length && (
            <div className="dash-empty">No seats yet. <button type="button" className="text-link" onClick={() => openModal('seat')}>Hire a seat</button></div>
          )}
          {roster.map(({ seat, work }) => (
            <button key={seat.id} type="button" className="dash-row" onClick={() => nav('/seats/' + encodeURIComponent(seat.id))}>
              <SeatIcon id={seat.id} description={seat.description} size={15} />
              <span className="dash-row-main">
                <span className="dash-row-title mono">{seat.id}</span>
                <span className="dash-row-sub ellipsis">{work.current ? `${taskLabel(work.current)} · ${work.current.title}` : seat.description || seat.model}</span>
              </span>
              <span className="dash-state" data-state={work.state}><OnDot on={work.state === 'running'} />{SEAT_STATE_LABEL[work.state]}</span>
            </button>
          ))}
        </section>

        <section className="card dash-card">
          <div className="dash-card-head"><span>Recent tasks</span><button type="button" className="text-link" onClick={() => nav('/tasks')}>All tasks →</button></div>
          {!tasks.length && <div className="dash-empty">No tasks yet. Ask the CEO to start one.</div>}
          {tasks.map(task => (
            <button key={task.id} type="button" className="dash-row" onClick={() => nav('/tasks/' + encodeURIComponent(taskLabel(task)))}>
              <span className="dash-row-main">
                <span className="dash-row-title ellipsis"><span className="mono dash-ref">{taskLabel(task)}</span>{task.title}</span>
                <span className="dash-row-sub ellipsis">{[task.assignee, timeAgo(lastActivity(task))].filter(Boolean).join(' · ') || 'Unassigned'}</span>
              </span>
              <span className="task-pill status" data-status={task.status}>{statusLabel(task.status)}</span>
            </button>
          ))}
        </section>
      </div>
    </div>
  );
}
