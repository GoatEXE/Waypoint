import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Cron } from 'croner';
import cronstrue from 'cronstrue';
import { readJson, writeJson } from './store.js';
import { badRequest, conflict, notFound } from './errors.js';

function field(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw badRequest('Fill in all routine fields within their limits.');
  return value.trim();
}

export function preview({ cron, zone }, now = new Date()) {
  cron = field(cron, 120);
  zone = field(zone, 80);
  try {
    if (cron.split(/\s+/).length !== 5 || !/^[\d*/,\s-]+$/.test(cron)) throw Error();
    new Intl.DateTimeFormat('en', { timeZone: zone });
    const schedule = new Cron(cron, { timezone: zone, paused: true });
    const next = schedule.nextRuns(3, now).map(d => d.toISOString());
    if (next.length !== 3) throw Error();
    return { summary: cronstrue.toString(cron), next };
  } catch { throw badRequest('Use a valid five-field numeric cron schedule and a named time zone.'); }
}

export class Routines {
  constructor({ config, board, store, orgSeats, hermes, logger }) {
    Object.assign(this, { config, board, store, orgSeats, hermes, logger });
    this.file = path.join(config.dataDir, 'routines.json');
    this.queue = Promise.resolve();
  }

  start() {
    if (this.config.dryRun || this.timer) return;
    const poll = restart => {
      if (this.polling) return;
      this.polling = this.tick(new Date(), restart).catch(() => this.logger.warn('routine_poll_failed', {})).finally(() => { this.polling = null; });
    };
    poll(true);
    this.timer = setInterval(() => poll(false), 15000);
    this.timer.unref();
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  async list() {
    const data = await readJson(this.file) || { routines: [], alerts: [] };
    return { ...data, available: !this.config.dryRun && Boolean(this.timer), dryRun: this.config.dryRun };
  }

  change(fn) {
    const run = this.queue.then(async () => {
      const { routines, alerts } = await this.list();
      const data = { routines, alerts };
      const before = JSON.stringify(data);
      const save = () => writeJson(this.file, data);
      const result = await fn(data, save);
      if (JSON.stringify(data) !== before) await save();
      return result;
    });
    this.queue = run.catch(() => {});
    return run;
  }

  save(input, { id, proposal = false, now = new Date() } = {}) {
    if (this.config.dryRun) throw conflict('Scheduling is disabled in dry run.');
    return this.change(async ({ routines }) => {
      const existing = routines.find(r => r.id === id && !r.deleted);
      if (id && !existing) throw notFound('Routine not found.');
      const values = {};
      for (const [key, max] of Object.entries({ name: 120, instructions: 4000, owner: 40, project: 80, cron: 120, zone: 80 })) values[key] = field(input?.[key], max);
      const { summary, next } = preview(values, now);
      if ((await this.store.getProject(values.project)).archived) throw conflict('Choose an ongoing project.');
      if (values.owner !== 'ceo' && !(await this.orgSeats.list()).seats.some(s => s.id === values.owner)) throw badRequest('Choose an available seat.');
      const r = existing || { id: randomUUID(), runs: [] };
      const paused = proposal || input.paused === true;
      Object.assign(r, values, { summary, paused, proposal, next: paused ? null : next[0] });
      if (!existing) routines.unshift(r);
      return r;
    });
  }

  pauseProject(id) {
    return this.change(({ routines }) => {
      for (const r of routines) if (r.project === id) { r.paused = true; r.next = null; }
    });
  }

  action(id, action, now = new Date()) {
    if (this.config.dryRun) throw conflict('Scheduling is disabled in dry run.');
    return this.change(async ({ routines, alerts }) => {
      if (action === 'dismiss') {
        const index = alerts.findIndex(a => a.id === id);
        if (index >= 0) alerts.splice(index, 1);
        return { ok: true };
      }
      const r = routines.find(r => r.id === id && !r.deleted);
      if (!r) throw notFound('Routine not found.');
      if (!['pause', 'resume', 'delete'].includes(action)) throw badRequest('Unsupported routine action.');
      if (action === 'resume') {
        if ((await this.store.getProject(r.project)).archived) throw conflict('Restore the project first.');
        if (r.owner !== 'ceo' && !(await this.orgSeats.list()).seats.some(s => s.id === r.owner)) throw conflict('Choose an available seat first.');
        r.proposal = false;
      }
      r.deleted = action === 'delete';
      r.paused = action !== 'resume';
      r.next = r.paused ? null : preview(r, now).next[0];
      return r;
    });
  }

  tick(now, restart = false) {
    if (this.config.dryRun) return Promise.resolve();
    return this.change(async ({ routines, alerts }, save) => {
      if (!routines.length) return;
      const live = routines.some(r => r.runs.some(run => run.status === 'running'));
      const tasks = live ? await this.board.list().then(r => r.tasks).catch(() => null) : [];
      const due = routines.some(r => r.next && Date.parse(r.next) <= now.getTime());
      const checkOwners = due || !this.checked || now - this.checked >= 60000;
      const owners = checkOwners && routines.some(r => !r.paused && r.owner !== 'ceo')
        ? await this.orgSeats.list().then(r => r.seats).catch(() => null) : null;
      if (checkOwners) this.checked = now;
      for (const r of routines) {
        const alert = message => alerts.unshift({ id: randomUUID(), routineId: r.id, name: r.name, message, at: now.toISOString() });
        for (const run of r.runs.filter(x => x.status === 'running')) {
          if (!tasks) continue;
          let task = tasks.find(t => run.taskId ? t.id === run.taskId : t.body?.includes(run.marker));
          if (!task && run.taskId && this.board.show) {
            task = await this.board.show(run.taskId).catch(error => error.status === 404 ? { id: run.taskId, status: 'archived' } : null);
          }
          if (!task) {
            if (!run.taskId && now - Date.parse(run.at) > 120000) {
              run.status = 'failed';
              run.reason = 'Interrupted while creating work. Check the task list before rescheduling.';
              alert(run.reason);
            }
            continue;
          }
          run.taskId = task.id;
          if (task.status === 'done') run.status = 'completed';
          else if (task.status === 'archived') run.status = 'cancelled';
          else if (task.status === 'failed' || (task.status === 'blocked' && task.lastError)) {
            run.status = 'failed';
            run.reason = task.lastError || 'The task failed.';
            alert(run.reason);
          }
        }
        if (r.paused || r.deleted || !r.next) continue;
        if (owners && r.owner !== 'ceo' && !owners.some(s => s.id === r.owner)) {
          r.paused = true;
          r.next = null;
          alert('Seat removed. Choose a new owner to resume.');
          continue;
        }
        if (Date.parse(r.next) > now.getTime()) continue;
        const at = r.next;
        r.next = preview(r, now).next[0];
        const skip = reason => r.runs.unshift({ at, zone: r.zone, status: 'skipped', reason });
        if (restart || now - Date.parse(at) >= 60000) { skip('Service was offline. Missed work was not queued.'); continue; }
        if (r.runs.some(x => x.status === 'running')) { skip('Previous run is still active.'); continue; }
        const project = await this.store.getProject(r.project).catch(() => null);
        if (!project || project.archived) { r.paused = true; r.next = null; skip('Project unavailable.'); continue; }
        const seat = owners?.find(s => s.id === r.owner);
        if ((r.owner !== 'ceo' && (!seat || seat.available === false)) || !(await this.hermes.inspect({ allowMissing: true }).catch(() => null))?.state?.running) {
          skip('Owner or runtime temporarily unavailable.');
          continue;
        }
        const run = { at, zone: r.zone, status: 'running', marker: 'Routine occurrence ' + randomUUID() };
        r.runs.unshift(run);
        await save();
        try {
          const task = await this.board.create({ title: r.name, body: r.instructions + '\n\n' + run.marker, project: r.project, assignee: r.owner === 'ceo' ? 'default' : r.owner, createdBy: 'ceo' });
          run.taskId = task.id;
        } catch (error) {
          run.status = 'failed';
          run.reason = error.message || 'Task creation failed.';
          alert(run.reason);
        }
        await save();
      }
    });
  }
}
