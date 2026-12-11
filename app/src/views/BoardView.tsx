import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
        <div key={section.key} className="board-section">
          <div className="board-section-title">{section.title}</div>
          {section.messages.filter(m => !m.pass).map((m, i) => <Speech key={`${m.at}-${i}`} message={m} ceoName={ceoName} description={describe(m.seat)} />)}
          {section.key === 'responses' && passed.length > 0 && <div className="board-passed">{listText(passed)} had nothing to add.</div>}
        </div>
      ))}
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
  const selected = id || board?.meetings[0]?.id || '';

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
    const timer = window.setInterval(() => {
      void loadBoard();
      if (selected) api.boardMeeting(selected).then(setMeeting).catch(() => undefined);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [running, meeting?.status, selected, loadBoard]);

  const members = board?.members ?? [];
  const convene = async () => {
    const text = topic.trim();
    if (!text || busy) return;
    setBusy(true); setError('');
    try {
      const started = await api.conveneBoard(text);
      setTopic('');
      setMeeting(started);
      await loadBoard();
      nav('/board/' + started.id);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="page board" style={{ maxWidth: 1180, gap: 24 }}>
      <div className="page-head">
        <div className="eyebrow">BOARD</div>
        <h1 className="h1">Board</h1>
        <p className="lede">Your organization's leadership. Propose a topic and each member weighs in, then {ceoName} gives the board's answer and creates the work it decides on.</p>
      </div>

      <div className="board-members" aria-label="Board members">
        {board && !members.length && (
          <div className="empty" style={{ flex: 1 }}>No seats on the board yet. Open a seat in <button type="button" className="text-link board-link" onClick={() => nav('/org')}>Organization</button> and turn on <b>Board member</b> in its settings.</div>
        )}
        {members.map(member => (
          <button key={member} type="button" className="board-member" onClick={() => nav('/seats/' + encodeURIComponent(member))}>
            <SeatIcon id={member} description={seats.find(s => s.id === member)?.description} size={14} />
            <span className="mono">{member}</span>
          </button>
        ))}
        {members.length > 0 && <span className="board-member chair"><span className="board-chair-mark" aria-hidden="true">★</span>{ceoName} · Chair</span>}
      </div>

      <div className="card board-propose">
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
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}

      <div className="board-cols">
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
        {meeting ? <MeetingDetail meeting={meeting} seats={seats} ceoName={ceoName} /> : board?.meetings.length ? <div className="empty" role="status">Loading meeting…</div> : null}
      </div>
    </div>
  );
}
