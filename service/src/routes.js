import { createHash, timingSafeEqual } from 'node:crypto';
import { publicConfig } from './config.js';
import { ATTACHMENT_UPLOAD_MAX_BYTES, isImageAttachment } from './attachments.js';
import { badRequest, forbidden, payloadTooLarge, toErrorResponse, unsupportedMediaType } from './errors.js';
import { projectFolders } from './projectFolders.js';
import { preview } from './routines.js';
import { ArtifactLibrary } from './artifacts.js';
import { cacheableRead } from './readCache.js';


const NOT_FOUND = { status: 404, body: { error: { code: 'not_found', message: 'Route not found' } } };

export function createHandler(ctx) {
  const artifacts = ctx.config?.hermes && new ArtifactLibrary(ctx.config, ctx.board);
  return createJsonHandler(ctx.logger, (request, url) => {
    assertMutationSafety(request);
    if (artifacts && request.method === 'GET') {
      if (url.pathname === '/artifacts') return artifacts.list().then(items => ({ body: { items } }));
      const output = url.pathname.match(/^\/artifacts\/([a-f0-9]{64})$/);
      if (output) return artifacts.read(output[1]).then(raw => ({ raw, headers: {
        'content-type': 'application/octet-stream', 'content-disposition': 'attachment',
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox",
      } }));
    }
    const { reads } = ctx;
    if (!reads) return route(request, url, ctx);
    if (cacheableRead(request.method, url)) {
      const read = { method: 'GET', url: request.url, headers: request.headers };
      return reads.get(url.pathname + url.search, () => route(read, url, ctx));
    }
    return request.method === 'GET' ? route(request, url, ctx) : afterClearing(reads, () => route(request, url, ctx));
  });
}

export function createBridgeHandler(ctx) {
  return createJsonHandler(ctx.logger, async (request, url) => {
    if (request.method !== 'POST' || url.pathname !== '/bridge/tools') return NOT_FOUND;
    assertMutationSafety(request);
    const run = async () => ({ body: await bridgeTool(request, ctx) });
    return ctx.reads ? afterClearing(ctx.reads, run) : run();
  });
}

async function afterClearing(reads, run) {
  reads.clear();
  try { return await run(); } finally { reads.clear(); }
}

function createJsonHandler(logger, dispatch) {
  return async function handler(request, response) {
    const started = Date.now();
    try {
      const url = new URL(request.url, 'http://waypoint.local');
      const result = await dispatch(request, url);
      if (result.raw) {
        response.writeHead(result.status || 200, result.headers);
        response.end(result.raw);
      } else sendJson(response, result.status || 200, result.body);
      logger.info('request', { method: request.method, path: url.pathname, status: result.status || 200, ms: Date.now() - started });
    } catch (error) {
      const { status, payload } = toErrorResponse(error);
      sendJson(response, status, payload);
      logger.warn('request_error', { method: request.method, url: request.url, status, code: payload.error.code, ms: Date.now() - started });
    }
  };
}

async function route(request, url, { routines, config, store, organization, users, profileData, hermes, board, pods, github, portal, orgSeats, seatFeedback, boardroom, projectSync, logger, desktop }) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/routines' && method === 'GET') return { body: await routines.list() };
  if (pathname === '/routines/preview' && method === 'POST') return { body: preview(await readBody(request)) };
  if (pathname === '/routines' && method === 'POST') return { status: 201, body: await routines.save(await readBody(request)) };
  const routine = pathname.match(/^\/routines\/([a-f0-9-]+)$/);
  if (routine && method === 'PUT') return { body: await routines.save(await readBody(request), { id: routine[1] }) };
  if (routine && method === 'POST') return { body: await routines.action(routine[1], (await readBody(request)).action) };
  if (boardroom && pathname.startsWith('/board')) {
    if (method === 'GET' && pathname === '/board') return { body: await boardroom.describe() };
    if (method === 'POST' && pathname === '/board/meetings') return { status: 202, body: await boardroom.convene(await readBody(request), 'user') };
    const meetingMatch = pathname.match(/^\/board\/meetings\/([^/]+)$/);
    if (method === 'GET' && meetingMatch) return { body: await boardroom.meeting(decodeRouteParam(meetingMatch[1])) };
  }
  const feedbackMatch = pathname.match(/^\/seats\/([^/]+)\/feedback$/);
  if (feedbackMatch && seatFeedback) {
    const seat = decodeRouteParam(feedbackMatch[1]);
    if (method === 'GET') return { body: await seatFeedback.conversation(seat, url.searchParams.get('task') || '') };
    if (method === 'POST') {
      const body = await readBody(request);
      return { body: await seatFeedback.send(seat, body?.task || '', { message: body?.message, rating: body?.rating }) };
    }
  }
  const profileMatch = pathname.match(/^\/org\/seats\/([^/]+)$/);
  if (profileMatch && orgSeats) {
    const seat = decodeRouteParam(profileMatch[1]);
    if (method === 'GET') return { body: await orgSeats.profile(seat) };
    if (method === 'PATCH' && config.dryRun) throw forbidden('Seat settings are read-only in dry run.');
    if (method === 'PATCH') return { body: await orgSeats.updateProfile(seat, await readBody(request)) };
  }
  if (pathname === '/org/seats' && orgSeats) {
    if (method === 'GET') {
      void projectSync?.mirror({ ifStaleMs: 60000 });
      return { body: await orgSeats.list() };
    }
    if (method === 'POST') {
      const hired = await orgSeats.hire(await readBody(request));
      void projectSync?.mirror();
      return { status: 201, body: hired };
    }
  }
  if (pathname === '/hermes-portal' && portal) {
    if (method === 'GET') return { body: portal.status() };
    if (method === 'DELETE') return { body: await portal.close() };
    if (method === 'POST') {
      const body = await readBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => key !== 'target')) throw badRequest('body must be { target }');
      return { body: await portal.open(body.target) };
    }
  }
  if (pathname.startsWith('/github') && github) {
    if (method === 'GET' && pathname === '/github') return { body: await github.status({ fresh: url.searchParams.get('fresh') === '1' }) };
    if (method === 'POST' && pathname === '/github/manifest') {
      const body = await readBody(request);
      const origin = desktop ? `http://127.0.0.1:${config.port}` : body.origin;
      const setup = github.manifest({ origin, owner: body.owner, orgName: (await organization.get())?.name });
      if (!desktop) return { body: setup };
      github.pendingSetup = { ...setup, expires: Date.now() + 60000 };
      return { body: { url: `${origin}/connectors/github/start/${setup.state}` } };
    }
    if (method === 'POST' && pathname === '/github/complete') return { body: await github.completeManifest(await readBody(request)) };
    if (method === 'DELETE' && pathname === '/github') return { body: await github.disconnect() };
  }
  if (method === 'GET' && pathname === '/healthz') return { body: { ok: true, service: config.serviceName, dryRun: config.dryRun, uptimeSeconds: Math.round(process.uptime()) } };
  if (method === 'GET' && pathname === '/config') return { body: publicConfig(config) };
  if (method === 'GET' && pathname === '/organization') return { body: await organization.describe() };
  if (method === 'PUT' && pathname === '/organization') {
    const { organization: saved, identityChanged } = await organization.update(await readBody(request));
    if (identityChanged) void hermes.refreshCeoIdentity().catch((error) => logger.warn('ceo_identity_refresh_failed', { message: error.message }));
    return { body: { configured: true, organization: saved } };
  }
  if (users && method === 'GET' && pathname === '/user') return { body: await users.describe() };
  if (profileData && method === 'GET' && pathname === '/user/usage') return { body: await profileData.usage({ tzOffsetMinutes: url.searchParams.get('tz') ?? 0 }) };
  if (profileData && method === 'GET' && pathname === '/user/memory') return { body: await profileData.userMemory() };
  if (profileData && method === 'PUT' && pathname === '/user/memory') return { body: await profileData.saveUserMemory(await readBody(request)) };
  if (users && method === 'PUT' && pathname === '/user') {
    const saved = await users.update(await readBody(request));
    const seeded = await hermes.seedUserProfile?.().catch((error) => { logger.warn('user_seed_failed', { message: error.message }); return null; });
    return { body: { configured: true, user: seeded || saved } };
  }

  if (method === 'GET' && pathname === '/hermes/status') return { body: await hermes.status({ nativeAuth: url.searchParams.get('nativeAuth') === 'fresh' ? 'fresh' : 'cached' }) };
  const skillSeat = url.searchParams.get('seat') ?? 'ceo';
  if (pathname === '/hermes/skills' || pathname.startsWith('/hermes/skills/')) {
    if (skillSeat !== 'ceo' && !(await orgSeats.list()).seats.some(s => s.id === skillSeat)) throw forbidden('Unknown seat');
    if (method === 'PATCH' && config.dryRun) throw forbidden('Skill instructions are read-only in dry run.');
    if (method === 'PUT' && config.dryRun && skillSeat !== 'ceo') throw forbidden('Skills are read-only in dry run.');
  }
  if (method === 'GET' && pathname === '/hermes/skills') return { body: await hermes.skills(skillSeat) };
  let match = pathname.match(/^\/hermes\/skills\/(.+)$/);
  if (method === 'GET' && match) return { body: await hermes.skill(decodeRouteParam(match[1]), skillSeat) };
  if (method === 'PATCH' && match) return { body: await hermes.updateSkillInstructions(decodeRouteParam(match[1]), await readBody(request, 8 * 1024 * 1024), skillSeat) };
  if (method === 'PUT' && match) return { body: await hermes.setSkillEnabled(decodeRouteParam(match[1]), await readBody(request), skillSeat) };
  if (method === 'GET' && pathname === '/hermes/ceo/conversation') return { body: await hermes.ceoConversation(url.searchParams.get('threadId') || undefined) };
  if (method === 'GET' && pathname === '/hermes/ceo/threads') return { body: await ceoThreads(board, hermes) };
  const ceoThreadMatch = pathname.match(/^\/hermes\/ceo\/threads\/([^/]+)$/);
  const createChat = method === 'POST' && pathname === '/hermes/ceo/threads';
  if (createChat || (method === 'PATCH' && ceoThreadMatch)) {
    const input = await readBody(request);
    assertFields(input, ['title', 'projectId', 'settled', 'addTask', 'removeTask']);
    if ('projectId' in input && input.projectId !== null) {
      const project = await store.getProject(input.projectId);
      if (project.archived) throw badRequest('Choose an ongoing project.');
    }
    if ('addTask' in input) {
      if (typeof input.addTask !== 'string' || !input.addTask) throw badRequest('Choose a task.');
      input.addTask = (await board.show(input.addTask)).id;
    }
    const id = createChat ? null : decodeRouteParam(ceoThreadMatch[1]);
    return { status: createChat ? 201 : 200, body: await hermes.updateCeoThread(id, input) };
  }
  const stopMatch = pathname.match(/^\/hermes\/ceo\/threads\/([^/]+)\/stop$/);
  if (method === 'POST' && stopMatch) return { body: hermes.stopCeoThread(decodeRouteParam(stopMatch[1])) };
  if (method === 'DELETE' && ceoThreadMatch) return { body: await hermes.deleteCeoThread(decodeRouteParam(ceoThreadMatch[1])) };
  if (method === 'POST' && pathname === '/hermes/ceo/attachments') return { status: 201, body: await hermes.saveAttachment(await readBody(request, ATTACHMENT_UPLOAD_MAX_BYTES)) };
  const attachmentMatch = pathname.match(/^\/hermes\/ceo\/attachments\/([^/]+)$/);
  if (method === 'GET' && attachmentMatch) return attachmentResponse(await hermes.readAttachment(decodeRouteParam(attachmentMatch[1])));
  if (method === 'POST' && pathname === '/hermes/ceo/messages') {
    const body = await readBody(request);
    const threadId = body?.threadId || undefined;
    const context = threadId ? await taskThreadContext(board, threadId) : '';
    return { body: await hermes.sendCeoMessage({ message: body?.message, attachments: body?.attachments, threadId, context }) };
  }
  if (method === 'GET' && pathname === '/hermes/model-catalog') return { body: await hermes.modelCatalog(url.searchParams.get('provider') || '', { refresh: ['1', 'true'].includes(url.searchParams.get('refresh')) }) };
  if (method === 'POST' && pathname === '/hermes/lifecycle') return { body: await hermes.lifecycle((await readBody(request)).action) };
  if (method === 'PUT' && pathname === '/hermes/model') return { body: await hermes.saveModel(await readBody(request)) };
  match = pathname.match(/^\/hermes\/providers\/([^/]+)\/api-key$/);
  if (method === 'PUT' && match) return { body: await hermes.saveApiKey(match[1], await readBody(request)) };
  match = pathname.match(/^\/hermes\/providers\/([^/]+)\/login$/);
  if (method === 'POST' && match) return { status: 202, body: await hermes.startLogin(match[1], await readBody(request)) };
  match = pathname.match(/^\/hermes\/providers\/([^/]+)\/login\/([^/]+)$/);
  if (method === 'GET' && match) return { body: hermes.getLogin(match[1], match[2]) };
  if (method === 'DELETE' && match) return { body: hermes.cancelLogin(match[1], match[2]) };
  match = pathname.match(/^\/hermes\/providers\/([^/]+)\/login\/([^/]+)\/code$/);
  if (method === 'POST' && match) return { body: hermes.submitLoginCode(match[1], match[2], await readBody(request)) };

  if (method === 'GET' && pathname === '/tasks') return { body: await board.list() };
  if (method === 'POST' && pathname === '/tasks') return { status: 201, body: await board.create({ ...await readBody(request), createdBy: 'user' }) };
  match = pathname.match(/^\/tasks\/([^/]+)$/);
  if (method === 'GET' && match) return { body: await board.show(decodeRouteParam(match[1])) };
  match = pathname.match(/^\/tasks\/([^/]+)\/activity$/);
  if (method === 'GET' && match) return { body: await board.activity(decodeRouteParam(match[1])) };
  match = pathname.match(/^\/tasks\/([^/]+)\/comments$/);
  if (method === 'POST' && match) return { body: await board.comment(decodeRouteParam(match[1]), await readBody(request)) };
  match = pathname.match(/^\/tasks\/([^/]+)\/actions$/);
  if (method === 'POST' && match) return { body: await board.act(decodeRouteParam(match[1]), await readBody(request)) };

  if (method === 'GET' && pathname === '/pods') return { body: await pods.list() };
  if (method === 'POST' && pathname === '/pods') return { status: 201, body: await pods.create(await readBody(request)) };
  match = pathname.match(/^\/pods\/([^/]+)$/);
  if (method === 'GET' && match) return { body: await pods.show(decodeRouteParam(match[1])) };
  if (method === 'PATCH' && match) return { body: await pods.setLead(decodeRouteParam(match[1]), await readBody(request)) };
  match = pathname.match(/^\/pods\/([^/]+)\/conversation$/);
  if (method === 'GET' && match) return { body: await pods.conversation(decodeRouteParam(match[1])) };
  match = pathname.match(/^\/pods\/([^/]+)\/close$/);
  if (method === 'POST' && match) return { body: await pods.close(decodeRouteParam(match[1])) };
  match = pathname.match(/^\/pods\/([^/]+)\/learning$/);
  if (method === 'POST' && match) return { body: await pods.learning(decodeRouteParam(match[1])) };
  match = pathname.match(/^\/pods\/([^/]+)\/learning\/([0-9a-f]{16})$/);
  if (method === 'POST' && match) return { body: await pods.decide(decodeRouteParam(match[1]), match[2], await readBody(request)) };

  if (!desktop && method === 'POST' && pathname === '/project-folders') return { body: await projectFolders((await readBody(request)).directory) };
  if (method === 'GET' && pathname === '/project-root') return { body: { root: await store.projectRoot() } };
  if (method === 'PUT' && pathname === '/project-root') return { body: await store.setProjectRoot((await readBody(request)).root) };
  if (method === 'GET' && pathname === '/projects') return { body: { projects: await store.listProjects() } };
  if (method === 'POST' && pathname === '/projects') {
    const project = await store.createProject(await readBody(request));
    projectSync?.sync(project);
    return { status: 201, body: project };
  }
  match = pathname.match(/^\/projects\/([^/]+)$/);
  if (method === 'GET' && match) return { body: await store.getProject(decodeRouteParam(match[1])) };
  if (method === 'DELETE' && match) {
    const id = decodeRouteParam(match[1]);
    await routines?.pauseProject(id);
    return { body: await store.deleteProject(id) };
  }
  if (method === 'PATCH' && match) {
    const patch = await readBody(request);
    const id = decodeRouteParam(match[1]);
    const project = await store.updateProject(id, patch);
    if (patch.archived) {
      await routines?.pauseProject(id);
      const tasks = (await board.list()).tasks.filter(t => t.projectId === id && ['triage', 'todo', 'ready', 'running'].includes(t.status));
      const results = await Promise.allSettled(tasks.map(t => board.act(t.id, { action: 'block', reason: 'Project archived' })));
      if (results.some(r => r.status === 'rejected')) throw badRequest('Project archived. Some tasks could not be paused. Review active work and retry archive.');
    } else if (!project.archived && Object.keys(patch).some(key => key !== 'appearance')) projectSync?.sync(project);
    return { body: project };
  }
  return NOT_FOUND;
}

async function bridgeTool(request, { config, store, hermes, github, board, pods, boardroom, projectSync, routines }) {
  const body = await readBody(request);
  const tool = String(body.tool || '');
  const args = body.args || {};
  if (!bearerMatches(request.headers.authorization, config.bridge.token)) throw forbidden('Waypoint bridge token is required');
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw badRequest('args must be an object');
  let result;
  try { result = await ceoControlTool(tool, args, { config, store, github, board, pods, boardroom, projectSync, routines }); }
  catch (error) {
    if (tool !== 'health') hermes.recordCeoAction?.(tool, String(error.message || 'failed'), 'error');
    throw error;
  }
  if (!['health', 'github_token'].includes(tool)) hermes.recordCeoAction?.(tool, actionSummary(tool, args, result));
  return result;
}

async function ceoControlTool(tool, args, { config, store, github, board, pods, boardroom, projectSync, routines }) {
  if (tool === 'health') return { ok: true, service: config.serviceName };
  if (tool === 'propose_routine') return routines.save(args, { proposal: true });
  if (tool === 'list_board' && boardroom) { assertFields(args, []); return boardroom.describe(); }
  if (tool === 'convene_board' && boardroom) {
    const meeting = await boardroom.convene(args, 'ceo');
    return { meetingId: meeting.id, members: meeting.members, status: meeting.status };
  }
  if (tool === 'board_meeting' && boardroom) { assertFields(args, ['meetingId']); return boardroom.meeting(String(args.meetingId || '')); }
  if (tool === 'list_pods') { assertFields(args, []); return pods.list(); }
  if (tool === 'create_pod') return pods.create(args);
  if (tool === 'close_pod') { assertFields(args, ['pod']); return pods.close(String(args.pod || '')); }
  if (tool === 'set_pod_lead') { assertFields(args, ['pod', 'lead']); return pods.setLead(String(args.pod || ''), { lead: args.lead ?? null }); }
  if (tool === 'list_tasks') {
    assertFields(args, []);
    const { tasks } = await board.list();
    return { tasks: tasks.map(({ id, ref, board: slug, title, status, assignee }) => ({ id, ref, board: slug, title, status, assignee })) };
  }
  if (tool === 'github_token') return githubToken(args, { store, github });
  if (tool === 'list_projects') {
    const projects = (await store.listProjects()).filter(p => !p.archived);
    const slugs = projectSync ? await projectSync.slugs() : {};
    for (const project of projects) if (!slugs[project.id]) projectSync?.sync(project);
    return { projects: projects.map(({ appearance, ...project }) => ({ ...project, hermesProject: slugs[project.id] || null })) };
  }
  if (tool === 'create_project') {
    assertFields(args, ['name', 'purpose', 'repo']);
    const existing = (await store.listProjects()).find(p => p.name.toLowerCase() === String(args.name).trim().toLowerCase());
    if (existing && !existing.archived) {
      const { appearance, ...project } = existing;
      return project;
    }
    const project = await store.createProject(args);
    projectSync?.sync(project);
    return project;
  }
  throw badRequest('unsupported bridge tool', { tool });
}

async function githubToken(args, { store, github }) {
  if (!github) throw forbidden('GitHub access is unavailable');
  assertFields(args, ['repo']);
  const allowed = await store.projectGithubRepos();
  if (!allowed.length) throw forbidden('No Waypoint project has a GitHub repository yet.');
  const wanted = String(args.repo || '').trim().replace(/\.git$/i, '').toLowerCase();
  if (!wanted && allowed.length > 1) throw badRequest(`Name the repository (for example gh -R ${allowed[0]} ...). Available: ${allowed.join(', ')}`, { allowed });
  const repo = wanted ? allowed.find((item) => item.toLowerCase() === wanted) : allowed[0];
  if (!repo) throw forbidden(`No GitHub access to ${wanted.slice(0, 100)}. Available: ${allowed.join(', ')}`, { allowed });
  const { token, expiresAt } = await github.repoToken(repo);
  return { repo, token, expiresAt };
}

async function ceoThreads(board, hermes) {
  const { threads, busyThreadId } = await hermes.listCeoThreads();
  const byId = new Map(threads.map((thread) => [thread.threadId, thread]));
  const general = byId.get('general');
  const tasks = (await board.list().catch(() => ({ tasks: [] }))).tasks.filter((task) => task.status !== 'archived');
  const taskThreads = tasks.map((task) => {
    const thread = byId.get(task.id);
    return { working: thread?.working, lastRole: thread?.lastRole, projectId: task.projectId, threadId: task.id, title: task.title, ref: task.ref, status: task.status, messageCount: thread?.messageCount || 0, updatedAt: thread?.updatedAt || task.createdAt, lastText: thread?.lastText || '' };
  }).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const known = new Set(tasks.map(task => task.id));
  const saved = threads.filter(t => t.threadId !== 'general' && !known.has(t.threadId))
    .map(t => ({ title: 'Task ' + t.threadId, ref: null, status: null, ...t }));
  const history = general?.messageCount ? [{ ...general, title: 'Previous conversations', settled: true, ref: null, status: null }] : [];
  return { busyThreadId, threads: [...taskThreads, ...saved, ...history] };
}

async function taskThreadContext(board, threadId) {
  if (threadId === 'general' || String(threadId).startsWith('chat_')) return '';
  const task = await board.show(threadId).catch((error) => { throw error.status === 404 ? badRequest('threadId does not match a board task') : error; });
  return [
    `This conversation is about board task ${task.ref || task.id} (${task.id}): ${task.title}`,
    task.body ? `Description: ${task.body.slice(0, 2000)}` : '',
    `Status: ${task.status}. Assignee: ${task.assignee || 'none'}.`,
    'Use "hermes kanban show" and the other kanban commands with this task id. Keep this conversation focused on this task.',
  ].filter(Boolean).join('\n');
}

function actionSummary(tool, args = {}, result = {}) {
  const value = (v) => String(v ?? '').slice(0, 120);
  if (tool === 'create_project') return value(result.name || args.name);
  if (tool === 'list_projects') return `${result.projects?.length ?? 0} projects`;
  if (tool === 'list_tasks') return `${result.tasks?.length ?? 0} tasks`;
  if (tool === 'create_pod' || tool === 'close_pod') return value(result.name);
  if (tool === 'set_pod_lead') return `${value(result.name)} ${value(result.lead || 'no lead')}`;
  if (tool === 'convene_board') return value(args.topic);
  return '';
}

function assertFields(args, allowed) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw badRequest('body must be an object');
  const extra = Object.keys(args).filter((key) => !allowed.includes(key));
  if (extra.length) throw badRequest('unsupported fields', { fields: extra.slice(0, 10).map((key) => key.slice(0, 64)) });
}

function bearerMatches(header, token) {
  const digest = (value) => createHash('sha256').update(String(value)).digest();
  return timingSafeEqual(digest(header || ''), digest(`Bearer ${token}`));
}

function assertMutationSafety(request) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return;
  const contentType = request.headers['content-type'] || '';
  if (!String(contentType).toLowerCase().startsWith('application/json')) {
    throw unsupportedMediaType('Mutation requests must use application/json');
  }
  const origin = request.headers.origin;
  if (!origin) return;
  let parsedOrigin;
  try { parsedOrigin = new URL(origin); }
  catch { throw forbidden('Foreign Origin is not allowed for local mutation requests'); }
  const host = String(request.headers.host || '');
  const devOrigins = new Set(['127.0.0.1:5173', 'localhost:5173']);
  if (parsedOrigin.host !== host && !devOrigins.has(parsedOrigin.host)) {
    throw forbidden('Foreign Origin is not allowed for local mutation requests');
  }
}

function decodeRouteParam(value) {
  try { return decodeURIComponent(value); }
  catch { throw badRequest('Route parameter is not valid percent-encoding'); }
}

function attachmentResponse({ attachment, bytes }) {
  const image = isImageAttachment(attachment);
  const disposition = `${image ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(attachment.name)}`;
  return { status: 200, raw: bytes, headers: {
    'content-type': image ? attachment.type : 'application/octet-stream',
    'content-length': String(bytes.length),
    'content-disposition': disposition,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'private, max-age=31536000, immutable',
  } };
}

async function readBody(request, maxBytes = Infinity) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw payloadTooLarge('Request body is too large.', { maxBytes });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw badRequest('Request body must be valid JSON'); }
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}
