import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { OrgStore } from './store.js';
import { HermesRuntime } from './hermes.js';
import { OrganizationStore } from './organization.js';
import { UserStore } from './user.js';
import { ProfileData } from './profileData.js';
import { GitHubConnector } from './github.js';
import { HermesPortal } from './hermesPortal.js';
import { OrgSeats } from './orgSeats.js';
import { KanbanBoard } from './kanban.js';
import { Pods } from './pods.js';
import { SeatFeedback } from './seatFeedback.js';
import { Board } from './board.js';
import { Routines } from './routines.js';
import { ProjectSync } from './projectSync.js';
import { DevMode } from './devMode.js';
import { createBridgeHandler, createHandler } from './routes.js';
import { ReadCache } from './readCache.js';
import { listenControl } from './controlChannel.js';

export async function createApp(env = process.env, { desktop = false, wrapBridge = handler => handler } = {}) {
  const config = loadConfig(env, process.cwd());
  const logger = createLogger({ serviceName: config.serviceName, level: config.logLevel });
  const store = new OrgStore(config.dataDir);
  await store.ensure();
  const organization = new OrganizationStore(config.dataDir);
  const hermes = new HermesRuntime(config, logger);
  hermes.organization = organization;
  const users = new UserStore(config.dataDir);
  hermes.users = users;
  const profileData = new ProfileData({ hermes });
  const github = new GitHubConnector({ config });
  const portal = new HermesPortal({ config, hermes, logger });
  const orgSeats = new OrgSeats({ config, hermes });
  const board = new KanbanBoard({ config, hermes, organization });
  const pods = new Pods({ config, hermes, board, orgSeats });
  orgSeats.excluded = () => pods.seatIds();
  const seatFeedback = new SeatFeedback({ config, hermes, board });
  const boardroom = new Board({ config, hermes, orgSeats, organization });
  orgSeats.board = boardroom;
  const projectSync = new ProjectSync({ config, hermes, store, logger });
  const devMode = desktop ? null : new DevMode({ config, logger });
  board.projects = projectSync;
  board.store = store;
  board.github = github;
  const reconcile = () => hermes.reconcileStartup()
      .then((result) => { logger.info('hermes_reconciled', { action: result.action, executed: result.executed, state: result.status?.state, running: result.status?.running }); if (result.status?.running) { void projectSync.syncAll(); void portal.warm('ceo'); } })
      .catch((error) => logger.warn('hermes_reconcile_skipped', { message: error.message }));
  if (!desktop && config.hermes.autoStart) void reconcile();

  const reads = new ReadCache({ logger });
  const routines = new Routines({ config, board, store, orgSeats, hermes, logger });
  const context = { routines, config, store, organization, users, profileData, hermes, board, pods, github, portal, orgSeats, seatFeedback, boardroom, projectSync, devMode, logger, reads, desktop };
  const server = http.createServer(createHandler(context));
  server.on('listening', () => routines.start());
  server.on('close', () => routines.stop());
  const bridgeServer = http.createServer(wrapBridge(createBridgeHandler(context), context));
  return { ...context, server, bridgeServer, reconcile };
}

export async function main() {
  const { server, bridgeServer, config, logger, portal, devMode, reads } = await createApp();

  await new Promise((resolve, reject) => {
    bridgeServer.once('error', reject);
    bridgeServer.listen(config.port, config.host, resolve);
  });
  await listenControl(server, config.control);
  reads.start();
  logger.info('service_started', { bridge: { host: config.host, port: config.port }, control: { transport: config.control.transport, path: config.control.socketPath }, dryRun: config.dryRun });
  const shutdown = (signal) => {
    logger.info('shutdown_started', { signal });
    devMode.close();
    reads.stop();
    const close = (s) => new Promise((resolve) => s.close((error) => resolve(error)));
    Promise.all([close(server), close(bridgeServer), portal.close('shutdown').then(() => null, (error) => error)]).then((errors) => {
      const error = errors.find(Boolean);
      if (error) logger.error('shutdown_error', { message: error.message });
      logger.info('shutdown_complete');
      process.exit(error ? 1 : 0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    console.error(JSON.stringify({ level: 'error', event: 'startup_failed', message: error.message }));
    process.exit(1);
  });
}
