import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, recent, type OrgSeat } from '../api';
import { SeatIcon } from '../components/SeatIcon';
import { CeoSettings } from './CeoSettings';
import { HermesPortalLink } from '../components/HermesPortalLink';
import { SectionLayout } from '../components/SectionLayout';
import { seatSections, type SeatSection } from '../routes';
import { SkillsView } from './SkillsView';
import { SeatProfileEditor } from '../components/SeatProfileEditor';
import { SEAT_STATE_LABEL, seatWork } from '../seatModel';
import { useStore } from '../store';

export function SeatView({ id, section, skill }: { id: string; section: SeatSection; skill?: string }) {
  const { state, loadBoard } = useStore();
  const [seats, setSeats] = useState<OrgSeat[] | null>(() => recent(api.orgSeats)?.seats ?? null);
  const seat = seats?.find(s => s.id === id);
  const work = seatWork(id, state.board);

  useEffect(() => {
    let active = true;
    const load = () => { void loadBoard(); api.orgSeats().then(r => { if (active) setSeats(r.seats); }).catch(() => { if (active) setSeats([]); }); };
    load();
    const timer = window.setInterval(load, 10000);
    return () => { active = false; window.clearInterval(timer); };
  }, [id, loadBoard]);

  if (id !== 'ceo' && seats && !seat) return <div className="page" style={{ maxWidth: 920, gap: 12 }}><Link className="text-link" to="/seats">← Back</Link><div className="eyebrow">SEAT</div><h1 className="h1">Seat not found</h1><p className="lede">No seat is named <span className="mono">{id}</span>.</p></div>;

  return (
    <SectionLayout title={id} subtitle={SEAT_STATE_LABEL[work.state]} icon={<SeatIcon id={id} description={seat?.description} size={18} />}
      base={'/seats/' + encodeURIComponent(id)} sections={seatSections} active={section}>
      <div hidden={section === 'skills'}>
        <div className="page">
          <h1 className="h1">{seatSections[section]}</h1>
          {section === 'overview' && seat && id !== 'ceo' && <HermesPortalLink target={id} />}
          {id === 'ceo' && <CeoSettings section={section} />}
          <SeatProfileEditor id={id} section={section} />
        </div>
      </div>
      {section === 'skills' && <SkillsView agent={id} name={skill} />}
    </SectionLayout>
  );
}
