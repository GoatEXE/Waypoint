import { createApp } from './index.js';
import { listenControl } from './controlChannel.js';

const port = process.parentPort;
const context = await createApp(process.env, { desktop: true, wrapBridge });
const { config, server, bridgeServer, portal, hermes, reads } = context;

function wrapBridge(bridge, { config, github }) {
  const origin = 'http://127.0.0.1:' + config.port;
  return async (req, res) => {
    if (req.method !== 'GET' || req.headers.host !== new URL(origin).host) return bridge(req, res);
    const url = URL.parse(req.url, origin);
    if (!url) { res.writeHead(400); return res.end(); }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const setup = github.pendingSetup;
    if (setup && setup.expires > Date.now() && url.pathname === '/connectors/github/start/' + setup.state) {
      github.pendingSetup = null;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; form-action https://github.com; frame-ancestors 'none'");
      const manifest = JSON.stringify(setup.manifest).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
      return res.end(`<form method="post" action="${setup.url}"><input type="hidden" name="manifest" value="${manifest}"><button>Continue to GitHub</button></form><script>document.forms[0].submit()</script>`);
    }
    if (url.pathname === '/connectors/github/installed') {
      return res.end('GitHub installation updated. Return to Waypoint.');
    }
    if (url.pathname !== '/connectors/github/callback') return bridge(req, res);
    try {
      const result = await github.completeManifest({ code: url.searchParams.get('code'), state: url.searchParams.get('state') });
      port.postMessage({ type: 'github' });
      res.writeHead(303, { location: result.installUrl });
      res.end();
    } catch {
      res.writeHead(400);
      res.end('GitHub setup failed or expired. Restart setup in Waypoint.');
    }
  };
}

await new Promise((resolve, reject) => {
  bridgeServer.once('error', reject);
  bridgeServer.listen(config.port, config.host, resolve);
});
await listenControl(server, config.control);
reads.start();
const startup = config.hermes.autoStart && context.reconcile();
const close = (listener) => new Promise(resolve => {
  listener.close(resolve);
  listener.closeAllConnections();
});
port.once('message', async () => {
  reads.stop();
  await Promise.all([close(server), close(bridgeServer), startup]);
  await portal.close('shutdown');
  if (hermes.gatewayStartedHere) await hermes.stop();
  process.exit(0);
});
port.postMessage({ type: 'ready', socketPath: config.control.socketPath });
