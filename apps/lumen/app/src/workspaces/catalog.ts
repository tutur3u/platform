import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { refuseMissingProject } from '../db/missing';
import { readSetting } from '../db/store';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { projectMade } from '../shared/settings';
import type { WorkspaceLook } from './looks';

export const WORKSPACE_MIGRATION = `
  CREATE TABLE local_workspaces (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    remote_id TEXT UNIQUE, created_at INTEGER NOT NULL
  );
  CREATE TABLE local_projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE,
    workspace_id TEXT NOT NULL REFERENCES local_workspaces(id),
    remote_id TEXT, created_at INTEGER NOT NULL,
    UNIQUE(workspace_id, name), UNIQUE(workspace_id, remote_id)
  );
`;

/** Kept until a start of Lumen has seen that this list is new, whichever program made it. It can stand for one that was lost. */
export const NEW_LIST = 'projects.new';

/** The order a person chose, as IDs of workspaces and projects. What is not in it follows in the order it was made. */
const ORDER = 'projects.order';
/** Says that the first project was deleted. Its folder is Lumen's own, so nothing in it moves or goes: it is only not shown. */
const FIRST = 'projects.first';
export interface FirstDeleted { id: string; name: string; workspaceId: string; workspace: string; deletedAt: number }
/** `name` and `workspace` are the names at the delete, `lent` the ones their rows got when someone else wanted those. */
interface Mark extends FirstDeleted { workspaceToo: boolean; lent: { project?: string; workspace?: string } }

export interface LocalProject { id: string; name: string; workspaceId: string; records?: number; used?: number; /** The pack of made-up files it was made from. */ sample?: string; /** Lumen was closed before the files of the pack were in it. */ unfinished?: true }
export interface Workspace extends WorkspaceLook { id: string; name: string; projects: LocalProject[] }
/** Why a project cannot open now: its folder or its database is not there, or neither can be looked at for the moment. */
export type NotReady = 'folder' | 'database' | 'unreadable';
export interface Directory {
  root: string; workspaces: Workspace[]; current: string;
  /** What opens with Lumen: 'last' or a project, or nothing for the first one. */
  start?: string;
  /** The project that this leads to now. */
  opens?: string;
  /** The project that would open with Lumen but cannot now. `opens` is another one then. */
  missed?: { id: string; why: NotReady };
}

function nameOf(value: unknown) {
  if (typeof value !== 'string') throw new LumenError('invalid_request');
  const name = value.trim().normalize('NFC');
  if (!name || name.length > 72 || /[\p{Cc}\p{Cf}]/u.test(name) || name !== redactStoredText(name)) {
    throw new LumenError('workspace_invalid_name');
  }
  return name;
}

/** The name itself, or with a number when it is taken. */
export function freeName(rows: { name: string }[], name: string) {
  const taken = new Set(rows.map((row) => row.name.toLowerCase()));
  for (let n = 1; ; n++) {
    const next = n === 1 ? name : `${name.slice(0, 66)} ${n}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/** Use only application-generated IDs on disk. Names can change without moving any files. */
export class Catalog {
  constructor(private readonly db: Database, private readonly home: string) {
    this.db.transaction(() => {
      if (db.query('SELECT 1 FROM local_workspaces LIMIT 1').get()) return;
      const id = randomUUID();
      db.query('INSERT INTO local_workspaces (id,name,created_at) VALUES (?,?,?)').run(id, 'Personal', Date.now());
      db.query('INSERT INTO local_projects (id,name,workspace_id,created_at) VALUES (?,?,?,?)')
        .run(randomUUID(), 'General', id, Date.now());
      db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${NEW_LIST}`, 'true');
    }).immediate();
  }

  get root(): string {
    return (this.db.query('SELECT id FROM local_projects ORDER BY rowid LIMIT 1').get() as { id: string }).id;
  }

  list(current = this.root): Directory {
    const rows = this.db.query('SELECT id, name FROM local_workspaces ORDER BY rowid').all() as { id: string; name: string }[];
    const projects = this.db.query('SELECT id, name, workspace_id AS workspaceId FROM local_projects ORDER BY rowid').all() as LocalProject[];
    const first = this.hidden();
    const shown = projects.filter((item) => item.id !== first?.id);
    // Deleting the last project of a workspace takes the workspace with it. One that was only left empty stays.
    const listed = rows.filter((row) => !first?.workspaceToo || row.id !== first.workspaceId || shown.some((item) => item.workspaceId === row.id));
    const order = new Map(this.order().map((id, at) => [id, at]));
    const place = ({ id }: { id: string }) => order.get(id) ?? order.size;
    // Sorting keeps rows with the same place in the order they were made.
    const sorted = <Row extends { id: string }>(items: Row[]) => items.sort((a, b) => place(a) - place(b));
    return { root: this.root, workspaces: sorted(listed).map((row) => ({ ...row, projects: sorted(shown.filter((item) => item.workspaceId === row.id)) })), current };
  }

  /**
   * The first project while it is deleted. It counts as shown when the mark cannot be read, looks wrong, or no other
   * project can be opened: then there would be nothing else to show.
   */
  firstDeleted(): FirstDeleted | undefined {
    const mark = this.hidden();
    if (!mark) return;
    const { id, workspaceId, deletedAt, lent } = mark;
    const now = this.names(id);
    // An older Lumen shows this project and can rename it. Then the new name is the right one.
    return { id, workspaceId, deletedAt, name: now.project === lent.project ? mark.name : now.project, workspace: now.workspace === lent.workspace ? mark.workspace : now.workspace };
  }

  private names(id: string) {
    return this.db.query('SELECT p.name AS project, w.name AS workspace, w.id AS workspaceId FROM local_projects p JOIN local_workspaces w ON w.id = p.workspace_id WHERE p.id = ?')
      .get(id) as { project: string; workspace: string; workspaceId: string };
  }

  private hidden(): Mark | undefined {
    const text = readSetting(this.db, FIRST);
    if (text === null) return;
    let mark: Partial<Record<keyof Mark, unknown>> | null;
    try { mark = JSON.parse(text) as typeof mark; } catch { return; }
    const { root } = this;
    if (mark?.id !== root || typeof mark.deletedAt !== 'number' || !(mark.deletedAt > 0) || typeof mark.name !== 'string' || typeof mark.workspace !== 'string') return;
    const others = this.db.query('SELECT id, workspace_id AS workspaceId FROM local_projects WHERE id != ?').all(root) as { id: string; workspaceId: string }[];
    if (!others.some(({ id }) => this.opens(id))) return;
    const { workspaceId, ...now } = this.names(root);
    // The first marks said nothing about the workspace or lent names. Then an empty workspace went too, and every other name is lent.
    const first = typeof mark.workspaceToo !== 'boolean';
    return { id: root, name: mark.name, workspaceId, workspace: mark.workspace, deletedAt: mark.deletedAt,
      workspaceToo: first || mark.workspaceToo === true, lent: first ? now : { ...mark.lent as Mark['lent'] | undefined } };
  }

  private mark(mark: Mark) {
    this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${FIRST}`, JSON.stringify(mark));
  }

  /**
   * Once a person sees the first project again and works with it or the list, it stays, even when another project can be
   * opened later. So a mark that does not count goes. While it counts, nothing happens here.
   */
  keepFirst() {
    if (readSetting(this.db, FIRST) !== null && !this.hidden()) this.db.query('DELETE FROM meta WHERE key = ?').run(`setting.${FIRST}`);
  }

  /** Whether the folder of a project is where it should be. */
  opens(id: string) {
    try { return Boolean(this.folder(id)); } catch { return false; }
  }

  /** Whether Lumen can start with a project: its database is there too, or it was never opened. Another one leads to the rest of the list. */
  ready(id: string) {
    return !this.notReady(id);
  }

  /** What keeps Lumen from starting with a project, or nothing. */
  notReady(id: string): NotReady | undefined {
    try {
      const folder = this.folder(id);
      if (id !== this.root) refuseMissingProject(this.db, folder);
    } catch (error) {
      const code = error instanceof LumenError ? error.code : undefined;
      return code === 'project_database_missing' ? 'database' : code === 'workspace_missing' ? 'folder' : 'unreadable';
    }
  }

  /** Marks the first project as deleted. The caller holds the transaction and undoes it when nothing else could be shown. */
  hideFirst(deletedAt = Date.now()) {
    const { workspaces, root } = this.list();
    const workspace = workspaces.find((item) => item.projects.some((project) => project.id === root));
    const project = workspace?.projects.find((item) => item.id === root);
    if (!workspace || !project) throw new LumenError('workspace_missing', 404);
    this.mark({ id: root, name: project.name, workspaceId: workspace.id, workspace: workspace.name, deletedAt, workspaceToo: false, lent: {} });
    if (!this.firstDeleted()) throw new LumenError('workspace_last', 409);
  }

  /** After a delete in the workspace of the first project: with nothing left in it, it leaves the list like any other. */
  dropWorkspace(id: string) {
    const first = this.hidden();
    if (first?.workspaceId === id && !this.list().workspaces.find((item) => item.id === id)?.projects.length) this.mark({ ...first, workspaceToo: true });
  }

  /** Shows the first project again, under its old name when that was lent out and is free again. */
  showFirst(): LocalProject {
    return this.db.transaction(() => {
      const first = this.hidden();
      if (!first) throw new LumenError('workspace_missing', 404);
      const now = this.names(first.id);
      const back = (table: 'local_projects' | 'local_workspaces', id: string, name: string, taken: { name: string }[]) => {
        if (!taken.some((row) => row.name.toLowerCase() === name.toLowerCase())) this.db.query(`UPDATE ${table} SET name = ? WHERE id = ?`).run(name, id);
      };
      const { workspaces } = this.list();
      const listed = workspaces.find((item) => item.id === first.workspaceId);
      // A workspace that stayed in the list keeps the name it has there now.
      if (!listed && now.workspace === first.lent.workspace) back('local_workspaces', first.workspaceId, first.workspace, workspaces);
      if (now.project === first.lent.project) back('local_projects', first.id, first.name, listed?.projects ?? []);
      this.db.query('DELETE FROM meta WHERE key = ?').run(`setting.${FIRST}`);
      return this.list().workspaces.flatMap((item) => item.projects).find((item) => item.id === first.id)!;
    }).immediate();
  }

  /** The deleted first project keeps its rows, whose names nobody sees. When someone wants such a name, the row gives it up. */
  private vacate(name: string, workspaceId?: string) {
    const first = this.hidden();
    if (!first || (workspaceId !== undefined && workspaceId !== first.workspaceId)) return;
    if (workspaceId === undefined && this.list().workspaces.some((item) => item.id === first.workspaceId)) return;
    const [table, id, others] = workspaceId === undefined
      ? ['local_workspaces', first.workspaceId, this.db.query('SELECT name FROM local_workspaces WHERE id != ?').all(first.workspaceId)] as const
      : ['local_projects', first.id, this.db.query('SELECT name FROM local_projects WHERE workspace_id = ? AND id != ?').all(workspaceId, first.id)] as const;
    const { name: now } = this.db.query(`SELECT name FROM ${table} WHERE id = ?`).get(id) as { name: string };
    if (now.toLowerCase() !== name.toLowerCase()) return;
    const lent = freeName([...others as { name: string }[], { name }], now);
    this.db.query(`UPDATE ${table} SET name = ? WHERE id = ?`).run(lent, id);
    // A name that a person gave it since, through an older Lumen, is the one to bring back.
    const project = workspaceId !== undefined;
    const given = now === first.lent[project ? 'project' : 'workspace'] ? {} : project ? { name: now } : { workspace: now };
    this.mark({ ...first, ...given, lent: { ...first.lent, [project ? 'project' : 'workspace']: lent } });
  }

  private order(): string[] {
    try {
      const saved: unknown = JSON.parse(readSetting(this.db, ORDER) ?? '[]');
      return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  }

  /** Puts a workspace or project before another one, or last. A project can go to another workspace; no file moves. */
  move(id: string, input: Record<string, unknown>) {
    const { before = null, workspaceId } = input;
    if ((before !== null && typeof before !== 'string') || (workspaceId !== undefined && typeof workspaceId !== 'string') || before === id) throw new LumenError('invalid_request');
    this.db.transaction(() => {
      this.keepFirst();
      const { workspaces } = this.list();
      const put = <Row extends { id: string }>(rows: Row[], row: Row) => {
        const others = rows.filter((item) => item.id !== id);
        const at = before === null ? others.length : others.findIndex((item) => item.id === before);
        if (at < 0) throw new LumenError('workspace_missing', 404);
        return others.toSpliced(at, 0, row);
      };
      const workspace = workspaces.find((item) => item.id === id);
      let next = workspaces;
      if (workspace) {
        if (workspaceId !== undefined) throw new LumenError('invalid_request');
        next = put(workspaces, workspace);
      } else {
        const project = workspaces.flatMap((item) => item.projects).find((item) => item.id === id);
        const target = workspaces.find((item) => item.id === (workspaceId ?? project?.workspaceId));
        if (!project || !target) throw new LumenError('workspace_missing', 404);
        if (target.id !== project.workspaceId) {
          this.checkName(target.projects, project.name);
          this.vacate(project.name, target.id);
          this.db.query('UPDATE local_projects SET workspace_id = ? WHERE id = ?').run(target.id, id);
        }
        next = workspaces.map((item) => ({ ...item, projects: item === target ? put(item.projects, project) : item.projects.filter((other) => other.id !== id) }));
      }
      this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
        .run(`setting.${ORDER}`, JSON.stringify(next.flatMap((item) => [item.id, ...item.projects.map((project) => project.id)])));
    }).immediate();
  }

  folder(id: string, create = false) {
    if (!/^[0-9a-f-]{36}$/.test(id) || !this.db.query('SELECT 1 FROM local_projects WHERE id = ?').get(id)) {
      throw new LumenError('workspace_missing', 404);
    }
    if (id === this.root) return this.home;
    let folder = realpathSync(this.home);
    for (const part of ['projects', id]) {
      folder = join(folder, part);
      if (create) {
        try { mkdirSync(folder, { mode: 0o700 }); }
        catch (error) {
          if (part !== 'projects' || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      }
      const info = lstatSync(folder, { throwIfNoEntry: false });
      if (!info?.isDirectory() || info.isSymbolicLink()) throw new LumenError('workspace_missing', 409);
    }
    return folder;
  }

  create(input: Record<string, unknown>) {
    const name = nameOf(input.name);
    const newWorkspace = input.workspaceId === undefined;
    const workspaceId = newWorkspace ? randomUUID() : input.workspaceId;
    if (typeof workspaceId !== 'string') throw new LumenError('invalid_request');
    const project = newWorkspace ? nameOf(input.project) : name;
    return this.db.transaction(() => {
      this.keepFirst();
      const { workspaces } = this.list();
      if (workspaces.reduce((n, ws) => n + ws.projects.length, 0) >= 128) throw new LumenError('limit_reached');
      if (newWorkspace) {
        this.checkName(workspaces, name);
        this.vacate(name);
        this.db.query('INSERT INTO local_workspaces (id,name,created_at) VALUES (?,?,?)').run(workspaceId, name, Date.now());
      } else {
        const ws = workspaces.find((item) => item.id === workspaceId);
        if (!ws) throw new LumenError('workspace_missing', 404);
        this.checkName(ws.projects, project);
        this.vacate(project, workspaceId);
      }
      const id = randomUUID();
      this.db.query('INSERT INTO local_projects (id,name,workspace_id,created_at) VALUES (?,?,?,?)')
        .run(id, project, workspaceId, Date.now());
      this.folder(id, true);
      projectMade(this.db, id);
      return { id, name: project, workspaceId };
    }).immediate();
  }

  /** Puts a deleted project back under its own ID, in its workspace or a new one with the same name. */
  readd(item: { id: string; name: string; workspaceId: string; workspace: string }): LocalProject {
    return this.db.transaction(() => {
      this.keepFirst();
      const { workspaces } = this.list();
      if (workspaces.reduce((n, ws) => n + ws.projects.length, 0) >= 128) throw new LumenError('limit_reached');
      const workspace = workspaces.find((ws) => ws.id === item.workspaceId);
      // Its workspace can still be there for the deleted first project alone. It shows again with the project that comes back.
      if (!workspace && !this.db.query('SELECT 1 FROM local_workspaces WHERE id = ?').get(item.workspaceId)) {
        const next = freeName(workspaces, item.workspace);
        this.vacate(next);
        this.db.query('INSERT INTO local_workspaces (id,name,created_at) VALUES (?,?,?)').run(item.workspaceId, next, Date.now());
      }
      const name = freeName(workspace?.projects ?? [], item.name);
      this.vacate(name, item.workspaceId);
      this.db.query('INSERT INTO local_projects (id,name,workspace_id,created_at) VALUES (?,?,?,?)').run(item.id, name, item.workspaceId, Date.now());
      this.folder(item.id);
      const first = this.hidden();
      // Back in the list, the workspace has the name that stands there, and stays when it is left empty.
      if (first?.workspaceToo && first.workspaceId === item.workspaceId) this.mark({ ...first, workspaceToo: false, lent: { project: first.lent.project } });
      return { id: item.id, name, workspaceId: item.workspaceId };
    }).immediate();
  }

  rename(id: string, input: Record<string, unknown>) {
    const name = nameOf(input.name);
    return this.db.transaction(() => {
      this.keepFirst();
      const { workspaces } = this.list();
      const workspace = workspaces.find((item) => item.id === id);
      const parent = workspaces.find((item) => item.projects.some((entry) => entry.id === id));
      if (!workspace && !parent) throw new LumenError('workspace_missing', 404);
      this.checkName(parent?.projects ?? workspaces, name, id);
      this.vacate(name, workspace ? undefined : parent!.id);
      this.db.query(workspace ? 'UPDATE local_workspaces SET name = ? WHERE id = ?'
        : 'UPDATE local_projects SET name = ? WHERE id = ?').run(name, id);
      return { id, name };
    }).immediate();
  }

  private checkName(rows: { id: string; name: string }[], name: string, except?: string) {
    if (rows.some((row) => row.id !== except && row.name.toLowerCase() === name.toLowerCase())) {
      throw new LumenError('workspace_duplicate', 409);
    }
  }
}
