export const DRY_RUN_REASON = 'Waypoint is in dry-run mode, so hiring seats, creating pods, and opening Hermes UIs are off.';
export const DRY_RUN_HOW = typeof window !== 'undefined' && window.location.protocol === 'waypoint:'
  ? 'To go live, open Settings and enable Live mode under Desktop.'
  : 'To go live, set DRY_RUN=false in service/.env and restart the service.';
