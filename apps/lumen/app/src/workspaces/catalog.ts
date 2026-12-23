import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readSetting } from '../db/store';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';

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

export interface LocalProject { id: string; name: string; workspaceId: string; records?: number; used?: number }
export interface Workspace { id: string; name: string; projects: LocalProject[] }
export interface Directory { root: string; workspaces: Workspace[]; current: string }

function nameOf(value: unknown) {
  if (typeof value !== 'string') throw new LumenError('invalid_request');
  const name = value.trim().normalize('NFC');
  if (!name || name.length > 72 || /[\p{Cc}\p{Cf}]/u.test(name) || name !== redactStoredText(name)) {
    throw new LumenError('workspace_invalid_name');
  }
  return name;
}

/** The name itself, or with a number when it is taken. */
function freeName(rows: { name: string }[], name: string) {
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
    const first = this.firstDeleted();
    const shown = projects.filter((item) => item.id !== first?.id);
    // A workspace that holds nothing but the deleted first project went with it.
    const listed = rows.filter((row) => row.id !== first?.workspaceId || shown.some((item) => item.workspaceId === row.id));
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
    const text = readSetting(this.db, FIRST);
    if (text === null) return;
    let mark: Partial<Record<keyof FirstDeleted, unknown>> | null;
    try { mark = JSON.parse(text) as typeof mark; } catch { return; }
    const { root } = this;
    const { workspaceId } = this.db.query('SELECT workspace_id AS workspaceId FROM local_projects WHERE id = ?').get(root) as { workspaceId: string };
    if (mark?.id !== root || typeof mark.deletedAt !== 'number' || !(mark.deletedAt > 0) || typeof mark.name !== 'string' || typeof mark.workspace !== 'string') return;
    const others = this.db.query('SELECT id FROM local_projects WHERE id != ?').all(root) as { id: string }[];
    if (!others.some(({ id }) => this.opens(id))) return;
    return { id: root, name: mark.name, workspaceId, workspace: mark.workspace, deletedAt: mark.deletedAt };
  }

  /** Whether the folder of a project is where it should be. */
  opens(id: string) {
    try { return Boolean(this.folder(id)); } catch { return false; }
  }

  /** Marks the first project as deleted. The caller holds the transaction and undoes it when nothing else could be shown. */
  hideFirst(deletedAt = Date.now()) {
    const { workspaces, root } = this.list();
    const workspace = workspaces.find((item) => item.projects.some((project) => project.id === root));
    const project = workspace?.projects.find((item) => item.id === root);
    if (!workspace || !project) throw new LumenError('workspace_missing', 404);
    const mark: FirstDeleted = { id: root, name: project.name, workspaceId: workspace.id, workspace: workspace.name, deletedAt };
    this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${FIRST}`, JSON.stringify(mark));
    if (!this.firstDeleted()) throw new LumenError('workspace_last', 409);
  }

  /** Shows the first project again, under its old name when that is still free. */
  showFirst(): LocalProject {
    return this.db.transaction(() => {
      const first = this.firstDeleted();
      if (!first) throw new LumenError('workspace_missing', 404);
      const rename = (table: 'local_projects' | 'local_workspaces', id: string, name: string, taken: { name: string }[]) => {
        if (!taken.some((row) => row.name.toLowerCase() === name.toLowerCase())) this.db.query(`UPDATE ${table} SET name = ? WHERE id = ?`).run(name, id);
      };
      const { workspaces } = this.list();
      const listed = workspaces.find((item) => item.id === first.workspaceId);
      // A workspace that stayed in the list keeps the name it has there now.
      if (!listed) rename('local_workspaces', first.workspaceId, first.workspace, workspaces);
      rename('local_projects', first.id, first.name, listed?.projects ?? []);
      this.db.query('DELETE FROM meta WHERE key = ?').run(`setting.${FIRST}`);
      return this.list().workspaces.flatMap((item) => item.projects).find((item) => item.id === first.id)!;
    }).immediate();
  }

  /** The deleted first project keeps its rows, whose names nobody sees. When someone wants such a name, the row gives it up. */
  private vacate(name: string, workspaceId?: string) {
    const first = this.firstDeleted();
    if (!first || (workspaceId !== undefined && workspaceId !== first.workspaceId)) return;
    if (workspaceId === undefined && this.list().workspaces.some((item) => item.id === first.workspaceId)) return;
    const [table, id, others] = workspaceId === undefined
      ? ['local_workspaces', first.workspaceId, this.db.query('SELECT name FROM local_workspaces WHERE id != ?').all(first.workspaceId)] as const
      : ['local_projects', first.id, this.db.query('SELECT name FROM local_projects WHERE workspace_id = ? AND id != ?').all(workspaceId, first.id)] as const;
    const { name: now } = this.db.query(`SELECT name FROM ${table} WHERE id = ?`).get(id) as { name: string };
    if (now.toLowerCase() === name.toLowerCase()) this.db.query(`UPDATE ${table} SET name = ? WHERE id = ?`).run(freeName([...others as { name: string }[], { name }], now), id);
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
      return { id, name: project, workspaceId };
    }).immediate();
  }

  /** Puts a deleted project back under its own ID, in its workspace or a new one with the same name. */
  readd(item: { id: string; name: string; workspaceId: string; workspace: string }): LocalProject {
    return this.db.transaction(() => {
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
      return { id: item.id, name, workspaceId: item.workspaceId };
    }).immediate();
  }

  rename(id: string, input: Record<string, unknown>) {
    const name = nameOf(input.name);
    return this.db.transaction(() => {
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
