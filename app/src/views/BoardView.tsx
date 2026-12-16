import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, recent, type BoardMeeting, type BoardMessage, type BoardState, type OrgSeat } from '../api';
import { SeatIcon } from '../components/SeatIcon';
import { Markdown } from '../components/Markdown';
import { ActivityBlock, ActivityList } from '../components/Activity';
import { useStore } from '../store';
import { ceoNameOf } from '../orgModel';
import { errorText } from '../runtimeHealth';
import { timeAgo } from '../dashboardModel';
import { MEETING_STATUS_LABEL, listText, liveLabel, meetingSections, passedMembers, startedByLabel } from '../boardModel';

function Speech({ message, ceoName, description }: { message: BoardMessage; ceoName: string; description?: string }) {
  const who = message.role === 'ceo' ? ceoName : message.seat || '';
  return (
    <article className={'board-speech' + (message.role === 'ceo' ? ' chair' : '')}>
      <header className="board-speech-head">
        {message.role === 'ceo' ? <span className="board-chair-mark" aria-hidden="true">★</span> : <SeatIcon id={who} description={description} size={14} />}
        <span className={message.role === 'ceo' ? '' : 'mono'}>{who}</span>
        {message.role === 'ceo' && <span className="board-speech-tag">Chair</span>}
        <span className="board-speech-time">{timeAgo(message.at)}</span>
      </header>
      {message.failed
        ? <div className="board-speech-failed">Didn't respond{message.error ? `: ${message.error}` : '.'}</div>
        : <Markdown className="board-speech-body" text={message.text} />}
      {message.items && message.items.length > 0 && <ActivityBlock items={message.items} />}
    </article>
  );
}

function MeetingDetail({ meeting, seats, ceoName }: { meeting: BoardMeeting; seats: OrgSeat[]; ceoName: string }) {
  const { state } = useStore();
  const references = new Set(meeting.messages.filter(m => m.role === 'ceo').flatMap(m => m.text.match(/\b[\w]+-\d+\b|\bt_\w+\b/g) ?? []));
  const tasks = state.board.filter(task => references.has(task.ref || task.id));
  const describe = (id?: string) => seats.find(s => s.id === id)?.description;
  const passed = passedMembers(meeting.messages);
  return (
    <section className="board-meeting" aria-label="Meeting">
      <div className="board-meeting-head">
        <div className="board-meeting-meta">
          <span className="task-pill status board-status" data-meeting={meeting.status}>{MEETING_STATUS_LABEL[meeting.status]}</span>
          <span>{startedByLabel(meeting.startedBy, ceoName)}</span>
          <span>·</span>
          <span>{new Date(meeting.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
        </div>
        <Markdown className="board-topic" text={meeting.topic} />
      </div>
      {meetingSections(meeting.messages).map(section => (
        <div key={section.key} className="board-section" data-section={section.key}>
          <div className="board-section-title">{section.title}</div>
          {section.messages.filter(m => !m.pass).map((m, i) => <Speech key={`${m.at}-${i}`} message={m} ceoName={ceoName} description={describe(m.seat)} />)}
          {section.key === 'responses' && passed.length > 0 && <div className="board-passed">{listText(passed)} had nothing to add.</div>}
        </div>
      ))}
      {tasks.map(task => <Link className="text-link" key={task.id} to={'/tasks/' + task.id}>{task.ref || task.id} · {task.title}</Link>)}
      {meeting.status === 'running' && (
        <div className="board-live" role="status">
          <span className="board-live-dot" />
          <span>{liveLabel(meeting.live, ceoName) || 'Starting the meeting…'}</span>
          {meeting.live && meeting.live.items.length > 0 && <ActivityList items={meeting.live.items} />}
        </div>
      )}
      {meeting.status === 'failed' && <div className="form-error" role="alert">The meeting stopped: {meeting.error || 'no answer from the chair.'}</div>}
      {meeting.status === 'interrupted' && <div className="form-error" role="alert">Waypoint restarted during this meeting, so it didn't finish. Propose the topic again to rerun it.</div>}
    </section>
  );
}

export function BoardView({ id }: { id?: string }) {
  const { state } = useStore();
  const nav = useNavigate();
  const ceoName = ceoNameOf(state.org.organization);
  const [board, setBoard] = useState<BoardState | null>(() => recent(api.board) ?? null);
  const [seats, setSeats] = useState<OrgSeat[]>(() => recent(api.orgSeats)?.seats ?? []);
  const [meeting, setMeeting] = useState<BoardMeeting | null>(null);
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [proposing, setProposing] = useState(false);
  const [lastMeeting, setLastMeeting] = useState(id);
  const selected = id || lastMeeting || board?.meetings[0]?.id || '';
  const detail = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    if (id) setLastMeeting(id);
    const node = detail.current;
    if (!node || meeting?.id !== selected) return;
    node.scrollTop = positions.current.get(selected) ?? 0;
  }, [id, selected, meeting?.id]);

  const loadBoard = useCallback(async () => {
    try { setBoard(await api.board()); }
    catch (e) { setError(errorText(e)); }
  }, []);

  useEffect(() => {
    void loadBoard();
    api.orgSeats().then(r => setSeats(r.seats)).catch(() => undefined);
  }, [loadBoard]);

  useEffect(() => {
    if (!selected) { setMeeting(null); return; }
    let active = true;
    const load = () => api.boardMeeting(selected).then(m => { if (active) setMeeting(m); }).catch(e => { if (active) setError(errorText(e)); });
    void load();
    return () => { active = false; };
  }, [selected]);

  const running = Boolean(board?.current);
  useEffect(() => {
    if (!running && meeting?.status !== 'running') return;
    let active = true;
    const timer = window.setInterval(() => {
      void loadBoard();
      if (selected) api.boardMeeting(selected).then(m => { if (active) setMeeting(m); }).catch(() => undefined);
    }, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [running, meeting?.status, selected, loadBoard]);

  const members = board?.members ?? [];
  const convene = async () => {
    const text = topic.trim();
    if (!text || busy) return;
    setBusy(true); setError('');
    try {
      const started = await api.conveneBoard(text);
      setTopic('');
      setProposing(false);
      setMeeting(started);
      await loadBoard();
      nav('/board/' + started.id);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="page board" style={{ maxWidth: 1180, gap: 24 }}>
      <div className="board-toolbar">
        <h1 className="h1">Board</h1>
        {members.length > 0 && (!!selected || proposing) && <button className="btn btn-primary" aria-expanded={proposing} onClick={() => setProposing(!proposing)}>{proposing ? 'Hide proposal' : '+ Propose topic'}</button>}
      </div>

      {members.length > 0 && <div className="board-members" aria-label="Board members">
        {members.map(member => (
          <button key={member} type="button" className="board-member" onClick={() => nav('/seats/' + encodeURIComponent(member))}>
            <SeatIcon id={member} description={seats.find(s => s.id === member)?.description} size={14} />
            <span className="mono">{member}</span>
          </button>
        ))}
        {members.length > 0 && <span className="board-member chair"><span className="board-chair-mark" aria-hidden="true">★</span>{ceoName} · Chair</span>}
      </div>}
      {board && !members.length && <div className="card board-welcome">
        <h2>Choose your board members</h2>
        <p>Open a seat in Organization and enable Board member to invite it to discussions.</p>
        <Link to="/org" className="text-link">Open Organization</Link>
      </div>}
      {board && !selected && members.length > 0 && !proposing && <div className="card board-welcome">
        <h2>No meetings yet</h2>
        <p>Propose a question. Members share their views, then {ceoName} records a decision and creates follow-up tasks.</p>
        <button className="btn btn-primary" onClick={() => setProposing(true)}>Propose a topic</button>
      </div>}

      {proposing && members.length > 0 && <div className="card board-propose">
        <textarea
          className="board-propose-input"
          rows={3}
          value={topic}
          maxLength={4000}
          placeholder={members.length ? 'What should the board decide? Give it the context it needs.' : 'Appoint board members first.'}
          disabled={!members.length || busy}
          onChange={e => setTopic(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void convene(); } }}
        />
        <div className="board-propose-foot">
          <span>{running ? 'The board is in session. You can propose the next topic when it finishes.' : `You can also ask ${ceoName} to take something to the board.`}</span>
          <button type="button" className="btn btn-primary" disabled={!topic.trim() || !members.length || busy || running} onClick={() => void convene()}>{busy ? 'Convening…' : 'Convene the board'}</button>
        </div>
      </div>}
      {error && <div className="form-error" role="alert">{error}</div>}

      {selected && <div className={'board-cols' + (id ? ' reading' : '')}>
        <nav className="card board-history" aria-label="Meetings">
          <div className="dash-card-head"><span>Meetings</span></div>
          {board && !board.meetings.length && <div className="dash-empty">No meetings yet.</div>}
          {board?.meetings.map(m => (
            <button key={m.id} type="button" className={'dash-row board-history-row' + (m.id === selected ? ' active' : '')} aria-current={m.id === selected ? 'true' : undefined} onClick={() => nav('/board/' + m.id)}>
              <span className="dash-row-main">
                <span className="dash-row-title board-clamp">{m.topic}</span>
                <span className="dash-row-sub ellipsis">{MEETING_STATUS_LABEL[m.status]} · {timeAgo(m.createdAt)}</span>
              </span>
            </button>
          ))}
        </nav>
        <div className="board-detail" ref={detail} onScroll={e => {
          if (meeting?.id === selected && e.currentTarget.clientHeight) positions.current.set(selected, e.currentTarget.scrollTop);
        }}>
          <div className="board-toolbar">
            <button className="btn btn-ghost board-back" onClick={() => nav('/board')}>← All meetings</button>
            {meeting?.id === selected && meeting.messages.some(m => m.role === 'ceo') &&
              <button className="btn btn-ghost board-decision" onClick={() => detail.current?.querySelector('[data-section="decision"]')?.scrollIntoView({ block: 'nearest' })}>Decision ↓</button>}
          </div>
          {meeting?.id === selected ? <MeetingDetail meeting={meeting} seats={seats} ceoName={ceoName} /> : !error && <div role="status">Loading meeting…</div>}
        </div>
      </div>}
    </div>
  );
}
