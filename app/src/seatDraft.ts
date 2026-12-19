import type { AgentFile, SeatProfile } from './api';
import type { SeatSection } from './routes';

type Draft = Omit<SeatProfile, 'id' | 'limits'>;

function changes(saved: Draft, draft: Draft): Partial<Draft> {
  const out: Partial<Draft> = {};
  if (draft.description.trim() !== saved.description) out.description = draft.description.trim();
  if (Boolean(draft.board) !== Boolean(saved.board)) out.board = Boolean(draft.board);
  if (draft.agents !== saved.agents) out.agents = draft.agents;
  if (draft.soul !== saved.soul) out.soul = draft.soul;
  if (draft.memory !== saved.memory) out.memory = draft.memory;
  if (draft.user !== saved.user) out.user = draft.user;
  if (draft.model.provider !== saved.model.provider || draft.model.default !== saved.model.default) out.model = draft.model;
  return out;
}

const fields: Record<Exclude<SeatSection, 'skills' | 'instructions'>, (keyof Draft)[]> = {
  overview: ['description', 'board'],
  model: ['model'],
};

export function sectionEdits(saved: Draft, draft: Draft, section: Exclude<SeatSection, 'skills'>, file: AgentFile = 'soul') {
  const selected: (keyof Draft)[] = section === 'instructions' ? [file] : fields[section];
  const edits = changes(saved, draft);
  const patch: Partial<Draft> = {};
  const otherEdits: Partial<Draft> = {};
  for (const key of Object.keys(edits) as (keyof Draft)[]) {
    if (selected.includes(key)) Object.assign(patch, { [key]: edits[key] });
    else Object.assign(otherEdits, { [key]: draft[key] });
  }
  return { patch, otherEdits };
}
