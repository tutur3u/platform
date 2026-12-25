import type { Database } from 'bun:sqlite';
import { cleanIcon, readSetting } from '../db/store';
import { LumenError } from '../errors';
import type { Catalog, Directory } from './catalog';
import { WORKSPACE_COLORS, type WorkspaceColor, type WorkspaceLook } from './looks';
import type { ProjectNotes } from './notes';
import { sampleProjects } from '../samples/projects';

const LOOKS = 'projects.looks';
const START = 'projects.start';

/** What a person chose for the list: the icon and color of a workspace, and the project that opens with Lumen. */
export class ProjectChoices {
  constructor(private readonly db: Database, private readonly catalog: Catalog, private readonly notes: ProjectNotes) {}

  private looks(): Record<string, WorkspaceLook> {
    try {
      const saved: unknown = JSON.parse(readSetting(this.db, LOOKS) ?? '{}');
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Record<string, WorkspaceLook> : {};
    } catch {
      return {};
    }
  }

  private store(key: string, value: string | undefined) {
    if (value === undefined) this.db.query('DELETE FROM meta WHERE key = ?').run(`setting.${key}`);
    else this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${key}`, value);
  }

  /** The list with both choices. */
  add(list: Directory): Directory {
    const looks = this.looks();
    const samples = sampleProjects(this.db);
    return { ...list, start: this.start(), ...this.leads(), workspaces: list.workspaces.map((item) => {
      const { icon, color } = looks[item.id] ?? {};
      return { ...item, projects: item.projects.map((project) => ({ ...project, ...(samples[project.id] && { sample: samples[project.id]!.pack, ...(samples[project.id]!.unfinished && { unfinished: true as const }) }) })), ...(typeof icon === 'string' && { icon }), ...(WORKSPACE_COLORS.includes(color!) && { color }) };
    }) };
  }

  look(id: string, input: Record<string, unknown>) {
    const icon = cleanIcon(input.icon ?? null);
    const color = input.color ?? null;
    if (color !== null && !WORKSPACE_COLORS.includes(color as WorkspaceColor)) throw new LumenError('invalid_request');
    this.db.transaction(() => {
      if (!this.catalog.list().workspaces.some((item) => item.id === id)) throw new LumenError('workspace_missing', 404);
      const { [id]: _, ...others } = this.looks();
      const next = icon || color ? { ...others, [id]: { ...(icon && { icon }), ...(color !== null && { color: color as WorkspaceColor }) } } : others;
      this.store(LOOKS, Object.keys(next).length ? JSON.stringify(next) : undefined);
    }).immediate();
  }

  private projects() {
    return this.catalog.list().workspaces.flatMap((item) => item.projects.map((project) => project.id));
  }

  /** The choice, or nothing for the first project. One that is deleted counts again once it is back. */
  private start(): string | undefined {
    const saved = readSetting(this.db, START);
    return saved === 'last' || (saved !== null && saved !== this.catalog.root && this.projects().includes(saved)) ? saved : undefined;
  }

  setStart(project: unknown) {
    if (project !== 'last' && !this.projects().includes(project as string)) throw new LumenError('workspace_missing', 404);
    this.store(START, project === this.catalog.root ? undefined : project as string);
  }

  /** The project that opens with Lumen. One whose folder or database is missing would only show an error. */
  opens(): string {
    return this.leads().opens;
  }

  /** What opens with Lumen, and the project that should have, when that one cannot open now. */
  private leads(): Pick<Directory, 'missed'> & { opens: string } {
    const { root } = this.catalog;
    const start = this.start();
    const chosen = start !== undefined && start !== 'last' ? [{ id: start, used: Infinity }] : [];
    const [first, ...others] = [...chosen, ...(start === 'last' || this.catalog.firstDeleted() ? this.notes.recent() : [])];
    if (!first) return { opens: root };
    const why = this.catalog.notReady(first.id);
    if (!why) return { opens: first.id };
    const opens = others.find(({ id }) => id !== first.id && this.catalog.ready(id))?.id ?? root;
    // Nobody misses a project that was neither chosen nor ever open.
    return { opens, ...(first.used && { missed: { id: first.id, why } }) };
  }
}
