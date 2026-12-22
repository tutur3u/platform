import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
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

export interface LocalProject { id: string; name: string; workspaceId: string }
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

/** Use only application-generated IDs on disk. Names can change without moving any files. */
export class Catalog {
  constructor(private readonly db: Database, private readonly home: string) {
    this.db.transaction(() => {
      if (db.query('SELECT 1 FROM local_workspaces LIMIT 1').get()) return;
      const id = randomUUID();
      db.query('INSERT INTO local_workspaces (id,name,created_at) VALUES (?,?,?)').run(id, 'Personal', Date.now());
      db.query('INSERT INTO local_projects (id,name,workspace_id,created_at) VALUES (?,?,?,?)')
        .run(randomUUID(), 'General', id, Date.now());
    }).immediate();
  }

  get root(): string {
    return (this.db.query('SELECT id FROM local_projects ORDER BY rowid LIMIT 1').get() as { id: string }).id;
  }

  list(current = this.root): Directory {
    const rows = this.db.query('SELECT id, name FROM local_workspaces ORDER BY rowid').all() as { id: string; name: string }[];
    const projects = this.db.query('SELECT id, name, workspace_id AS workspaceId FROM local_projects ORDER BY rowid').all() as LocalProject[];
    return { root: this.root, workspaces: rows.map((row) => ({ ...row, projects: projects.filter((item) => item.workspaceId === row.id) })), current };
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
        this.db.query('INSERT INTO local_workspaces (id,name,created_at) VALUES (?,?,?)').run(workspaceId, name, Date.now());
      } else {
        const ws = workspaces.find((item) => item.id === workspaceId);
        if (!ws) throw new LumenError('workspace_missing', 404);
        this.checkName(ws.projects, project);
      }
      const id = randomUUID();
      this.db.query('INSERT INTO local_projects (id,name,workspace_id,created_at) VALUES (?,?,?,?)')
        .run(id, project, workspaceId, Date.now());
      this.folder(id, true);
      return { id, name: project, workspaceId };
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
