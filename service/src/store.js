import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { badRequest, conflict, notFound } from './errors.js';
import { normalizeRepo } from './github.js';

import os from 'node:os';
const STORED_ID_RE = {
  project: /^project_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
};
const PROJECT_NAME_MAX = 80;
function safeId(prefix) { return `${prefix}_${randomUUID()}`; }
function assertStoredId(prefix, id) {
  const value = String(id || '');
  if (!STORED_ID_RE[prefix].test(value)) throw badRequest('invalid resource id', { prefix });
  return value;
}
function assertPlainObject(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw badRequest(`${field} must be an object`);
}
function optionalText(value, field, max) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) throw badRequest(`${field} must be at most ${max} characters`);
  return value.trim();
}
function projectName(value) {
  if (typeof value !== 'string') throw badRequest('project name must be text');
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text || text.length > PROJECT_NAME_MAX || /[\x00-\x1f\x7f]/.test(text)) throw badRequest(`project name must be 1-${PROJECT_NAME_MAX} visible characters`);
  return text;
}
export async function writeJson(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2));
  for (let attempt = 0; ; attempt += 1) {
    try { await fs.rename(tmp, filePath); return; }
    catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 10) { await fs.unlink(tmp).catch(() => {}); throw error; }
      await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
    }
  }
}
export async function readJson(filePath) {
  for (let attempt = 0; ; attempt += 1) {
    try { return JSON.parse(await fs.readFile(filePath, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return undefined;
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
    }
  }
}

export class OrgStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.queues = new Map();
  }

  async ensure() { await fs.mkdir(this.dataDir, { recursive: true }); }

  #serialize(key, fn) {
    const run = (this.queues.get(key) || Promise.resolve()).then(fn);
    const settled = run.catch(() => {});
    this.queues.set(key, settled);
    settled.then(() => { if (this.queues.get(key) === settled) this.queues.delete(key); });
    return run;
  }

  projectsPath() { return path.join(this.dataDir, 'projects.json'); }
  async projectRoot() {
    return (await readJson(path.join(this.dataDir, 'project-root.json')))?.root || path.join(os.homedir(), 'Waypoint', 'Projects');
  }
  async setProjectRoot(root) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) throw badRequest('Enter an absolute project root.');
    await fs.mkdir(root, { recursive: true });
    await writeJson(path.join(this.dataDir, 'project-root.json'), { root: path.resolve(root) });
    return { root: path.resolve(root) };
  }
  async readProjects() {
    return (await readJson(this.projectsPath()))?.projects || [];
  }
  async listProjects() {
    return [...await this.readProjects()].sort((a, b) => a.name.localeCompare(b.name));
  }
  async getProject(projectId) {
    const id = assertStoredId('project', projectId);
    const project = (await this.readProjects()).find((item) => item.id === id);
    if (!project) throw notFound('project not found', { projectId: id });
    return project;
  }
  createProject(input) {
    return this.#serialize('projects', async () => {
      assertPlainObject(input, 'body');
      const projects = await this.readProjects();
      const now = new Date().toISOString();
      const project = { id: safeId('project'), ...await this.#projectFields(input, null, projects), createdAt: now, updatedAt: now };
      await writeJson(this.projectsPath(), { projects: [...projects, project] });
      return project;
    });
  }
  updateProject(projectId, input) {
    const id = assertStoredId('project', projectId);
    return this.#serialize('projects', async () => {
      assertPlainObject(input, 'body');
      const projects = await this.readProjects();
      const current = projects.find((project) => project.id === id);
      if (!current) throw notFound('project not found', { projectId: id });
      const updated = { ...current, ...await this.#projectFields(input, current, projects), updatedAt: new Date().toISOString() };
      await writeJson(this.projectsPath(), { projects: projects.map((project) => (project.id === id ? updated : project)) });
      return updated;
    });
  }
  deleteProject(projectId) {
    const id = assertStoredId('project', projectId);
    return this.#serialize('projects', async () => {
      const projects = await this.readProjects();
      const project = projects.find((item) => item.id === id);
      if (!project) throw notFound('project not found', { projectId: id });
      await writeJson(this.projectsPath(), { projects: projects.filter((project) => project.id !== id) });
      return { deleted: true, projectId: id };
    });
  }
  async #projectFields(input, current, projects) {
    const extra = Object.keys(input).filter((key) => !['name', 'purpose', 'directory', 'repo', 'archived', 'appearance'].includes(key));
    if (extra.length) throw badRequest('unsupported project fields', { fields: extra.slice(0, 10).map((key) => key.slice(0, 64)) });
    const has = (key) => Object.hasOwn(input, key);
    const name = has('name') ? projectName(input.name) : current?.name;
    if (!name) throw badRequest('project name is required');
    if (projects.some((project) => project.id !== current?.id && project.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw conflict('a project with this name already exists', { name });
    if (has('archived') && typeof input.archived !== 'boolean') throw badRequest('Invalid archive state');
    const appearance = has('appearance') ? input.appearance : current?.appearance;
    if (appearance != null && (typeof appearance !== 'string' || appearance.length > 16384 ||
      !/^(?:#[a-fA-F0-9]{6}|data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2})$/.test(appearance))) {
      throw badRequest('Invalid project appearance');
    }
    let directory = current?.directory;
    if (!directory) {
      if (input.directory) {
        if (typeof input.directory !== 'string' || !path.isAbsolute(input.directory) || !(await fs.stat(input.directory).catch(() => null))?.isDirectory()) throw badRequest('Choose an existing directory by its absolute path.');
        directory = await fs.realpath(input.directory);
      } else {
        if (/[/\\:*?"<>|]|[. ]$/.test(name)) throw badRequest('Choose a project name that can be used as a directory.');
        const root = await this.projectRoot();
        await fs.mkdir(root, { recursive: true });
        directory = path.join(root, name);
        try { await fs.mkdir(directory); }
        catch (error) {
          if (error.code === 'EEXIST') throw conflict('That folder already exists. Choose it explicitly or use a different name.');
          throw error;
        }
      }
    }
    const git = Boolean(await fs.stat(path.join(directory, '.git')).catch(() => null));
    const purpose = has('purpose') ? optionalText(input.purpose, 'purpose', 2000) : current?.purpose || '';
    const repo = has('repo') ? (input.repo ? normalizeRepo(input.repo) : null) : current?.repo ?? null;
    return { name, purpose, directory, git, repo, ...(appearance !== undefined && { appearance }), archived: input.archived ?? current?.archived ?? false };
  }
  async projectGithubRepos() {
    return [...new Set((await this.readProjects()).filter((project) => project.repo).map((project) => project.repo))];
  }

}
