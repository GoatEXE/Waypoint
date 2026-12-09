import { useStore, useViewport } from '../store';

export const SIDEBAR_W = 260;
export const PANE_EXIT_MS = 200;

export function paneWidth(vw: number) {
  return Math.min(640, Math.max(388, vw / 3));
}

export const PANE_DOCK_MIN = 1280;

export function useSplitCols() {
  const vw = useViewport();
  const { state } = useStore();
  const docked = state.pane.open && vw >= PANE_DOCK_MIN;
  return vw - SIDEBAR_W - (docked ? paneWidth(vw) : 0) < 860 ? 'minmax(0,1fr)' : 'minmax(0,1fr) 290px';
}
