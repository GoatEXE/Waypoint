export const PORTAL_LOADING_TITLE = 'Opening Hermes UI';
export const PORTAL_LOADING_TEXT = 'Starting the Hermes UI. This can take a few seconds.';

export function showPortalLoading(win: Window | null) {
  if (!win) return false;
  try {
    const doc = win.document;
    doc.title = PORTAL_LOADING_TITLE;
    doc.documentElement.style.colorScheme = 'light dark';
    const message = doc.createElement('p');
    message.textContent = PORTAL_LOADING_TEXT;
    message.setAttribute('style', 'font: 15px system-ui, sans-serif; opacity: 0.75; margin: 40vh 16px 0; text-align: center;');
    doc.body?.replaceChildren(message);
    return true;
  } catch {
    return false;
  }
}
