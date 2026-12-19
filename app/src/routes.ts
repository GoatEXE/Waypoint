import { useLocation } from 'react-router-dom';

export type View =
  | 'seats' | 'pods' | 'dashboard' | 'board' | 'projects' | 'project' | 'task' | 'pod' | 'seat'
  | 'tasks' | 'org' | 'github' | 'inbox' | 'routines' | 'artifacts' | 'skills' | 'connectors' | 'settings' | 'help' | 'profile' | 'notfound';

export const seatSections = { overview: 'Overview', instructions: 'Instructions', model: 'Model', skills: 'Skills' };
export const settingsSections = { organization: 'Organization', projects: 'Projects', connectors: 'Connectors', desktop: 'Desktop' };
export type SeatSection = keyof typeof seatSections;
export type SettingsSection = keyof typeof settingsSections;

export interface Route { v: View; id?: string; agent?: string; seatSection?: SeatSection; settingsSection?: SettingsSection }

export function parseRoute(path: string): Route {
  const [a, b, c, d] = path.split('/').filter(Boolean).map(decodeURIComponent);
  if (!a) return { v: 'dashboard' };
  if (a === 'projects' && (!b || b === 'archived')) return { v: 'projects', id: b };
  if (a === 'projects' && b && !c) return { v: 'project', id: b };
  if (a === 'tasks' && !b) return { v: 'tasks' };
  if (a === 'connectors' && b === 'github' && (c === 'callback' || c === 'installed')) return { v: 'github', id: c };
  if (a === 'tasks' && b && !c) return { v: 'task', id: b };
  if (a === 'seats' && b && c === 'memory' && !d) return { v: 'seat', id: b, seatSection: 'instructions' };
  if (a === 'seats' && b && c === 'skills') return { v: 'skills', agent: b, id: d };
  if (a === 'settings' && b && !c && Object.hasOwn(settingsSections, b)) return { v: 'settings', settingsSection: b as SettingsSection };
  if (a === 'seats' && b && c && !d && Object.hasOwn(seatSections, c)) return { v: 'seat', id: b, seatSection: c as SeatSection };
  if (a === 'seats' && !b) return { v: 'seats' };
  if (a === 'pods' && !b) return { v: 'pods' };
  if (a === 'pods' && b && !c) return { v: 'pod', id: b };
  if (a === 'seats' && b && !c) return { v: 'seat', id: b };
  if (a === 'skills' && b && !c) return { v: 'skills', id: b };
  if (a === 'board' && !c) return b ? { v: 'board', id: b } : { v: 'board' };
  if (!b && ['org', 'inbox', 'routines', 'artifacts', 'skills', 'connectors', 'settings', 'help', 'profile'].includes(a)) return { v: a as View };
  return { v: 'notfound' };
}

export const useRoute = () => parseRoute(useLocation().pathname);

export function activeProject(r: Route): string | null {
  if (r.v === 'project') return r.id!;
  return null;
}
