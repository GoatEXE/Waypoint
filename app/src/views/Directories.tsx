import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, pendingLearning, type OrgSeat } from '../api';
import { useStore } from '../store';
import { SeatIcon } from '../components/SeatIcon';
import { SEAT_STATE_LABEL, seatWork } from '../seatModel';
import { ceoNameOf } from '../orgModel';

export function Directory({ pods = false }: { pods?: boolean }) {
  const { state, openModal, loadPods } = useStore();
  const nav = useNavigate();
  const [seats, setSeats] = useState<OrgSeat[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (pods) { void loadPods(); return; }
      api.orgSeats().then(r => { if (active) { setSeats(r.seats); setError(''); } })
        .catch(() => { if (active) setError('Seat directory unavailable.'); });
    };
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [pods, loadPods, state.modal]);
  const rows = pods ? state.pods.map(p => ({
    id: p.name, name: p.name, role: p.seats.map(s => s.id).join(', ') || p.purpose,
    status: p.status + (pendingLearning(p) ? ' · ' + pendingLearning(p) + ' to review' : ''),
  })) : [{ id: 'ceo', name: ceoNameOf(state.org.organization), role: 'Chief executive officer', status: state.runtime.status?.runtime.running ? 'Online' : 'Offline' },
    ...seats.map(s => ({ id: s.id, name: s.id, role: s.description, status: SEAT_STATE_LABEL[seatWork(s.id, state.board).state] }))];
  return <div className="page" style={{ maxWidth: 960, gap: 24 }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <h1 className="h1">{pods ? 'Pods' : 'Seats'}</h1>
      <button className="btn btn-primary" disabled={state.config?.dryRun} onClick={() => openModal(pods ? 'pod' : 'seat')}>{pods ? 'Create pod' : 'Hire seat'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="card">
      {rows.map(r => <button className="dash-row" key={r.id} onClick={() => nav((pods ? '/pods/' : '/seats/') + encodeURIComponent(r.id))}>
        <SeatIcon id={r.id} description={r.role} size={17} />
        <span className="dash-row-main"><span className="dash-row-title">{r.name}</span><span className="dash-row-sub">{r.role}</span></span>
        <span className="dash-row-sub">{r.status}</span>
      </button>)}
      {!rows.length && <div className="empty">Create your first pod to bring seats together.</div>}
    </div>
  </div>;
}
