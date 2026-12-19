import { badRequest, conflict, lifecycleError, notFound, runtimeFailure } from './errors.js';

const SEAT_ID_RE = /^[a-z][a-z0-9-]{1,30}$/;
const RESERVED = new Set(['default', 'ceo', 'hermes']);
const DESCRIPTION_MAX = 200;
const SEATS_TTL_MS = 2000;

export const SEAT_SKILL = `---
name: waypoint-seat
description: How work moves through the user's approval in this Waypoint organization. Use when you finish a kanban task.
---

# Finishing a task

Publish final deliverables by copying only the files intended for the user directly into $HERMES_HOME/waypoint/outputs/<task-id>/ in your seat profile. Use the task ID (t_...), create the folder when needed, and use regular files only. Exclude secrets and working files. The summary also appears as a text report.

Review is the user's approval gate, and you own the handoff into it.

1. If something should happen once the user approves (filing issues, implementing a fix, reviewing a PR), create that follow-up now with kanban_create: parent it on your task and assign the seat whose role fits it ("hermes profile list" shows the seats and their roles). It waits until your task is approved. Write its body so that seat can start without asking you. Never assign work outside a seat's role. If no seat fits, do not create the follow-up or hand in yet: use kanban_block with a question for the user that names the work and the role it needs.
2. Hand your task in with kanban_request_review. The summary is what the user reads, so write it for a person, not a log:
   - Lead with the answer or outcome in one or two plain sentences. Use a short list only for several separate findings. Leave out commit hashes, file counts, and process details unless the user asked for them.
   - "To test:" gives steps the user can do themselves, in the app or on GitHub (for example "Archive any task; it should ask first."). Give shell commands only when there is no other way to check. If there is nothing to try, leave this out.
   - "On approval:" says what happens next and who does it. Leave it out when nothing follows.
   - If the task has a repository completion contract (kanban_show lists completion_contract as OWNER/REPO or a PR URL), open the pull request first and pass metadata {"published_pr": "<full PR URL>"} on kanban_request_review. Approval verifies that exact PR, so a hand-in without it is sent back to you.

If a peer should check your work before the user sees it, create a review task for that seat with kanban_create, make your task wait on it with kanban_link (the review task is the parent), and end your run with kanban_block using kind "dependency". Your task resumes when the review is done, with the reviewer's result in your context; address it, then hand in as above.

Complete a task directly only when it says no approval is needed. If you need a decision before you can finish, use kanban_block with the question.
`;

const TEXT_MAX = 20000;
const MODEL_ID_RE = /^[A-Za-z0-9._:/-]{1,120}$/;
const SEAT_PROVIDERS = { 'openai-codex': 'codex_responses', anthropic: 'anthropic_messages', 'openai-api': 'codex_responses' };
const FILES = { soul: 'SOUL.md', memory: 'memories/MEMORY.md', user: 'memories/USER.md', agents: 'AGENTS.md' };
const DEFAULT_LIMITS = { soul: TEXT_MAX, memory: 2200, user: 1375, agents: TEXT_MAX };

export const SEAT_PROFILE_SCRIPT = String.raw`
import json, os, sys, tempfile
from pathlib import Path
import hermes_yaml as yaml
p = json.loads(sys.stdin.read() or '{}')
# macOS temp directories can start with /var, an alias for /private/var.
root = Path(os.environ['HERMES_HOME']).absolute()
root = root.parent.resolve() / root.name
home = root if p['id'] == 'ceo' else root / 'profiles' / p['id']
if not home.is_dir():
    print(json.dumps({'ok': False, 'error': 'not_found'})); sys.exit(0)
if home.resolve() != home:
    raise ValueError('Invalid profile directory')
try:
    with (home / 'config.yaml').open(encoding='utf-8') as handle:
        config = yaml.safe_load(handle) or {}
except FileNotFoundError:
    config = {}
model = config.get('model') or {}
memory = config.get('memory') or {}
limits = p['limits']
def budget(value, fallback):
    try:
        n = int(value)
        return min(n, p['max']) if n > 0 else fallback
    except (TypeError, ValueError):
        return fallback
for key in ('memory', 'user'):
    limits[key] = budget(memory.get(key + '_char_limit'), limits[key])
for key in ('soul', 'agents'):
    limits[key] = budget(config.get('context_file_max_chars'), limits[key])
out = {'ok': True, 'limits': limits}
paths = {key: home / rel for key, rel in p['files'].items()}
for key, path in paths.items():
    if path.resolve() != path:
        raise ValueError('Invalid profile file')
    if key in p['write'] and len(p['write'][key]) > limits[key]:
        print(json.dumps({'ok': False, 'error': 'limit', 'key': key, 'max': limits[key]})); sys.exit(0)
for key, path in paths.items():
    if key in p['write']:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, mode='w', encoding='utf-8', delete=False) as handle:
            handle.write(p['write'][key])
        os.replace(handle.name, path)
    try:
        out[key] = path.read_text(encoding='utf-8')
    except FileNotFoundError:
        out[key] = ''
out['model'] = {'provider': str(model.get('provider') or ''), 'default': str(model.get('default') or '')}
print(json.dumps(out, ensure_ascii=False))
`;

export const LIST_SEATS_SCRIPT = String.raw`
import json, os, sys
import hermes_yaml as yaml
skill = json.loads(sys.stdin.read() or '{}').get('skill', '')
root = os.path.join(os.environ['HERMES_HOME'], 'profiles')
def sync_skill(home):
    folder = os.path.join(home, 'skills', 'waypoint-seat')
    path = os.path.join(folder, 'SKILL.md')
    try:
        if open(path, encoding='utf-8').read() == skill:
            return
    except OSError:
        pass
    os.makedirs(folder, exist_ok=True)
    with open(path, 'w', encoding='utf-8') as handle:
        handle.write(skill)
def load(path):
    try:
        data = yaml.safe_load(open(path, encoding='utf-8'))
        return data if isinstance(data, dict) else {}
    except (OSError, yaml.YAMLError):
        return {}
def text(value):
    return value.strip() if isinstance(value, str) else ''
seats = []
for name in sorted(os.listdir(root)) if os.path.isdir(root) else []:
    home = os.path.join(root, name)
    if not any(os.path.isfile(os.path.join(home, name)) for name in ('config.yaml', 'profile.yaml')):
        continue
    if skill:
        sync_skill(home)
    settings = load(os.path.join(home, 'config.yaml'))
    model = settings.get('model') if isinstance(settings.get('model'), dict) else {}
    skills = settings.get('skills') if isinstance(settings.get('skills'), dict) else {}
    auto_load = [entry for entry in skills.get('auto_load') if isinstance(entry, str)] if isinstance(skills.get('auto_load'), list) else []
    seats.append({'id': name, 'description': text(load(os.path.join(home, 'profile.yaml')).get('description')), 'model': text(model.get('default')), 'provider': text(model.get('provider')), 'autoLoad': auto_load})
print(json.dumps({'seats': seats}))
`;

export const WRITE_SOUL_SCRIPT = String.raw`
import json, os, sys
p = json.loads(sys.stdin.read())
path = os.path.join(os.environ['HERMES_HOME'], 'profiles', p['id'], 'SOUL.md')
with open(path, 'w', encoding='utf-8') as handle:
    handle.write(p['soul'])
os.chmod(path, 0o600)
print(json.dumps({'ok': True}))
`;

export class OrgSeats {
  constructor({ config, hermes }) {
    this.config = config;
    this.hermes = hermes;
    this.excluded = async () => new Set();
    this.board = null;
    this.seatsRead = null;
  }

  invalidate() {
    this.seatsRead = null;
  }

  readSeats() {
    if (this.seatsRead && (!this.seatsRead.at || Date.now() - this.seatsRead.at < SEATS_TTL_MS)) return this.seatsRead.promise;
    const entry = { at: 0, promise: null };
    entry.promise = this.#readSeats().then((seats) => {
      if (this.seatsRead === entry) entry.at = Date.now();
      return seats;
    }, (error) => {
      if (this.seatsRead === entry) this.seatsRead = null;
      throw error;
    });
    this.seatsRead = entry;
    return entry.promise;
  }

  async list() {
    const [seats, excluded, members] = await Promise.all([this.readSeats(), this.excluded(), this.board ? this.board.memberIds() : []]);
    const board = new Set(members);
    return { seats: seats.filter((seat) => !excluded.has(seat.id)).map((seat) => ({ ...seat, board: board.has(seat.id) })) };
  }

  async #readSeats() {
    const result = await this.hermes.execPython(LIST_SEATS_SCRIPT, JSON.stringify({ skill: SEAT_SKILL }), { timeoutMs: 20000, outputLimitBytes: 256 * 1024 });
    const parsed = JSON.parse(String(result.stdout).trim().split('\n').pop());
    const seats = (parsed.seats || []).filter((seat) => SEAT_ID_RE.test(seat.id));
    for (const seat of seats) {
      const autoLoad = Array.isArray(seat.autoLoad) ? seat.autoLoad : [];
      if (!autoLoad.includes('waypoint-seat')) await this.#hermes(['-p', seat.id, 'config', 'set', 'skills.auto_load', JSON.stringify([...autoLoad, 'waypoint-seat'])]);
    }
    return seats.map(({ autoLoad, ...seat }) => seat);
  }

  async #profile(id, write = {}) {
    if (!SEAT_ID_RE.test(String(id || ''))) throw badRequest('seat must be a seat id');
    const result = await this.hermes.execPython(SEAT_PROFILE_SCRIPT, JSON.stringify({ id, files: FILES, limits: DEFAULT_LIMITS, max: TEXT_MAX, write }), { timeoutMs: 20000, outputLimitBytes: 512 * 1024 });
    const parsed = JSON.parse(String(result.stdout).trim().split('\n').pop());
    if (parsed.error === 'limit') throw badRequest(FILES[parsed.key] + ' exceeds its budget of ' + parsed.max + ' characters.');
    if (!parsed.ok) throw notFound('seat not found', { seat: id });
    return parsed;
  }

  async profile(id) {
    const [files, seats] = await Promise.all([this.#profile(id), id === 'ceo' ? { seats: [] } : this.list()]);
    const seat = seats.seats.find((item) => item.id === id);
    return { id, description: seat?.description || '', board: Boolean(seat?.board), soul: files.soul, memory: files.memory, user: files.user, agents: files.agents ?? '', limits: files.limits ?? DEFAULT_LIMITS, model: files.model };
  }

  async updateProfile(id, input = {}) {
    if (RESERVED.has(id)) throw conflict('Use CEO settings to edit this profile.');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('body must be an object');
    const extra = Object.keys(input).filter((key) => !['description', ...Object.keys(FILES), 'model', 'board'].includes(key));
    if (extra.length) throw badRequest('unsupported seat fields', { fields: extra.slice(0, 10) });
    if (!SEAT_ID_RE.test(String(id || ''))) throw badRequest('seat must be a seat id');
    if ('board' in input && typeof input.board !== 'boolean') throw badRequest('board must be true or false');
    const write = {};
    for (const key of Object.keys(FILES)) {
      if (!(key in input)) continue;
      if (typeof input[key] !== 'string' || Array.from(input[key]).length > TEXT_MAX) throw badRequest(`${key} must be text of at most ${TEXT_MAX} characters`);
      write[key] = input[key];
    }
    if ('description' in input) {
      const description = typeof input.description === 'string' ? input.description.trim().replace(/\s+/g, ' ') : '';
      if (!description || description.length > DESCRIPTION_MAX) throw badRequest(`description must be 1-${DESCRIPTION_MAX} characters`);
      await this.#hermes(['profile', 'describe', id, '--text', description]);
    }
    if ('model' in input) {
      const provider = String(input.model?.provider || '');
      const model = String(input.model?.default || '').trim();
      if (!SEAT_PROVIDERS[provider]) throw badRequest('model provider is not supported');
      if (!MODEL_ID_RE.test(model)) throw badRequest('model id has an invalid shape');
      await this.#hermes(['-p', id, 'config', 'set', 'model.provider', provider]);
      await this.#hermes(['-p', id, 'config', 'set', 'model.default', model]);
      await this.#hermes(['-p', id, 'config', 'set', 'model.api_mode', SEAT_PROVIDERS[provider]]);
    }
    if (Object.keys(write).length) await this.#profile(id, write);
    if ('board' in input && this.board) {
      if (!(await this.list()).seats.some((seat) => seat.id === id)) throw notFound('seat not found', { seat: id });
      await this.board.setMember(id, input.board);
    }
    this.invalidate();
    return this.profile(id);
  }

  async hire(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((key) => !['id', 'description', 'cloneFrom'].includes(key))) throw badRequest('body must be { id, description, cloneFrom? }');
    const id = String(input.id || '').trim();
    if (!SEAT_ID_RE.test(id) || RESERVED.has(id)) throw badRequest('seat id must be 2-31 lowercase letters, digits, or dashes, starting with a letter');
    const description = typeof input.description === 'string' ? input.description.trim().replace(/\s+/g, ' ') : '';
    if (!description || description.length > DESCRIPTION_MAX) throw badRequest(`description must be 1-${DESCRIPTION_MAX} characters`);
    const cloneFrom = input.cloneFrom ? String(input.cloneFrom) : '';
    if (this.config.dryRun) throw conflict('Waypoint is in dry-run mode; seats cannot be hired.');
    const { seats } = await this.list();
    if (seats.some((seat) => seat.id === id)) throw conflict('a seat with this id already exists', { id });
    if (cloneFrom && !seats.some((seat) => seat.id === cloneFrom)) throw badRequest('cloneFrom must be an existing seat', { cloneFrom });
    await this.#hermes(['profile', 'create', id, '--no-alias', ...(cloneFrom ? ['--clone-from', cloneFrom] : [])]);
    if (!cloneFrom) {
      const ceo = await this.hermes.status().catch(() => null);
      if (ceo?.model?.provider) await this.#hermes(['-p', id, 'config', 'set', 'model.provider', ceo.model.provider]);
      if (ceo?.model?.default) await this.#hermes(['-p', id, 'config', 'set', 'model.default', ceo.model.default]);
      await this.hermes.execPython(WRITE_SOUL_SCRIPT, JSON.stringify({ id, soul: `# ${id}\n\nYou are the ${id} seat in this organization. ${description}\n\nWork comes to you as tasks on the organization's kanban board. Keep your discussion on the task thread so the team can follow it.\n` }));
    }
    await this.#hermes(['profile', 'describe', id, '--text', description]);
    this.invalidate();
    return { seat: (await this.list()).seats.find((seat) => seat.id === id) || { id, description } };
  }

  async #hermes(args) {
    const result = await this.hermes.runHermes(args, { timeoutMs: 60000, outputLimitBytes: 16 * 1024 });
    if (result.code !== 0) throw runtimeFailure(result) || lifecycleError(`hermes ${args.filter((arg) => !arg.includes(' ')).slice(0, 3).join(' ')} failed`, { code: result.code });
    return result;
  }
}
