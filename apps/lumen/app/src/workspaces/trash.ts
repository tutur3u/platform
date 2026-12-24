import { Database } from 'bun:sqlite';
import { existsSync, lstatSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readSetting } from '../db/store';
import { LumenError } from '../errors';
import { databasePath } from '../paths';
import { storageName } from '../secrets/key-slots';
import type { SecretStore } from '../secrets/store';
import { type Catalog, NEW_LIST } from './catalog';

const KEY = 'projects.deleted';
/** Projects of an earlier project list that was lost. Nobody knows whether they were erased. */
const SPARED = 'projects.spared';
/** Projects that an earlier start found gone. */
const MISSED = 'projects.missed';
/** Folders under this name are being erased. A restart finishes the job. */
const ERASING = '.erasing-';
export const KEEP_DAYS = 30;
const KEEP = KEEP_DAYS * 86_400_000;
const isId = (id: unknown) => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);

export interface DeletedProject { id: string; name: string; workspaceId: string; workspace: string; deletedAt: number; /** The first project, which waits without an end. */ first?: true }
export interface Contents { records: number; chats: number; memories: number }

/** Deleted projects wait here with their files untouched, then everything in their folder is erased. */
export class ProjectTrash {
  constructor(private readonly db: Database, private readonly home: string, private readonly catalog: Catalog,
    private readonly secretsOf: (folder: string) => SecretStore, private readonly erased: (id: string) => void = () => undefined,
    /** Asked while the folder has its name, called once nobody can restore it. */
    private readonly soundKey: (folder: string) => () => Promise<void> = () => async () => undefined) {}

  list(): DeletedProject[] {
    try {
      const saved: unknown = JSON.parse(readSetting(this.db, KEY) ?? '[]');
      return Array.isArray(saved) ? (saved as (DeletedProject | null)[]).filter((item): item is DeletedProject => isId(item?.id)) : [];
    } catch {
      return [];
    }
  }

  private save(items: DeletedProject[]) {
    this.store(KEY, items);
  }

  private store(key: string, value: unknown) {
    this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${key}`, JSON.stringify(value));
  }

  /** A list that was only just made does not know the projects these settings came from, so they never count as gone. */
  spareIfNew(ids: string[]) {
    if (readSetting(this.db, NEW_LIST) === null) return;
    this.db.transaction(() => {
      this.store(SPARED, ids);
      this.db.query('DELETE FROM meta WHERE key = ?').run(`setting.${NEW_LIST}`);
    }).immediate();
  }

  /** Those that an earlier start found gone too. A backup can come back in steps, with a start in between. */
  goneAgain(ids: string[]): Set<string> {
    const gone = [...this.gone(ids)];
    const before = readSetting(this.db, MISSED) ?? '[]';
    if (before !== JSON.stringify(gone)) this.store(MISSED, gone);
    return new Set(gone.filter((id) => before.includes(id)));
  }

  /**
   * Which of these projects are gone for good: not listed, not waiting here, and without a folder. When a list cannot be
   * read or looks damaged, none of them is: a project that can still come back keeps its settings.
   */
  gone(ids: string[]): Set<string> {
    try {
      if (!ids.length || readSetting(this.db, NEW_LIST) !== null) return new Set();
      const read = (key: string) => {
        const saved: unknown = JSON.parse(readSetting(this.db, key) ?? '[]');
        if (!Array.isArray(saved)) throw new LumenError('workspace_missing');
        return saved as unknown[];
      };
      const waiting = read(KEY).map((item) => (item as DeletedProject).id);
      const known = new Set([...this.catalog.list().workspaces.flatMap((item) => item.projects.map((project) => project.id)), this.catalog.root, ...waiting, ...read(SPARED)]);
      if (![...known].every(isId)) return new Set();
      return new Set(ids.filter((id) => !known.has(id) && !lstatSync(join(this.home, 'projects', id), { throwIfNoEntry: false })));
    } catch {
      return new Set();
    }
  }

  /** Which projects an ID names: one project, or every project of a workspace. */
  private members(id: string) {
    const { workspaces } = this.catalog.list();
    const workspace = workspaces.find((item) => item.id === id) ?? workspaces.find((item) => item.projects.some((project) => project.id === id));
    if (!workspace) throw new LumenError('workspace_missing', 404);
    const projects = workspace.id === id ? workspace.projects : workspace.projects.filter((project) => project.id === id);
    return { workspace, projects, left: workspaces.reduce((n, item) => n + item.projects.length, 0) - projects.length };
  }

  /** How much would go, read from the files without opening the project. */
  contents(id: string): Contents {
    const total = { records: 0, chats: 0, memories: 0 };
    for (const project of this.members(id).projects) {
      const file = databasePath(this.catalog.folder(project.id));
      if (!existsSync(file)) continue;
      const db = new Database(file, { readonly: true });
      try {
        const count = (sql: string) => {
          try { return (db.query(sql).get() as { n: number }).n; } catch { return 0; }
        };
        total.records += count('SELECT count(*) n FROM records WHERE deleted = 0');
        total.chats += count('SELECT count(*) n FROM chat_threads');
        total.memories += count('SELECT count(*) n FROM studio_entries');
      } finally {
        db.close();
      }
    }
    return total;
  }

  /**
   * Whether nobody put anything into a project that waits here, going by what is in it and by its own history without the
   * actions that `made` it. It has stopped, so nothing can be added after this. What cannot be read counts as something.
   */
  untouched(id: string, made: string) {
    try {
      const folder = this.folderOf(this.find(id));
      if (!folder || !existsSync(databasePath(folder))) return true;
      const db = new Database(databasePath(folder), { readonly: true });
      try {
        return ['records', 'chat_threads', 'studio_entries', 'mind_sources', 'raw_inputs'].every((table) => !db.query(`SELECT 1 FROM ${table} LIMIT 1`).get())
          && !db.query("SELECT 1 FROM audit_events WHERE actor != 'system' AND action != ? LIMIT 1").get(made);
      } finally {
        db.close();
      }
    } catch {
      return false;
    }
  }

  /**
   * Takes a project, or a whole workspace, off the list. Returns the IDs that must stop. The first project is only
   * marked, never put among those that wait here: their folders are erased later, and its folder is Lumen's own.
   */
  remove(id: string, typed: unknown) {
    return this.db.transaction(() => {
      this.catalog.keepFirst();
      const { workspace, projects, left } = this.members(id);
      if (left < 1) throw new LumenError('workspace_last', 409);
      const name = workspace.id === id ? workspace.name : projects[0]!.name;
      const { records, chats, memories } = this.contents(id);
      if (records + chats + memories > 0 && (typeof typed !== 'string' || typed.trim().normalize('NFC') !== name)) throw new LumenError('workspace_confirm');
      const at = Date.now();
      const { root } = this.catalog;
      const others = projects.filter((project) => project.id !== root);
      if (others.length < projects.length) this.catalog.hideFirst(at);
      if (others.length) this.save([...others.map((project) => ({ id: project.id, name: project.name, workspaceId: workspace.id, workspace: workspace.name, deletedAt: at })), ...this.list()]);
      for (const project of others) this.db.query('DELETE FROM local_projects WHERE id = ?').run(project.id);
      this.db.query('DELETE FROM local_workspaces WHERE id = ? AND NOT EXISTS (SELECT 1 FROM local_projects WHERE workspace_id = ?)').run(workspace.id, workspace.id);
      this.catalog.dropWorkspace(workspace.id);
      // Only now is it known what is left. A list of projects whose folders are gone is not enough to hide the first one.
      if (others.length < projects.length && !this.catalog.firstDeleted()) throw new LumenError('workspace_last', 409);
      return projects.map((project) => project.id);
    }).immediate();
  }

  private find(id: string) {
    const item = this.list().find((entry) => entry.id === id);
    if (!item) throw new LumenError('workspace_missing', 404);
    return item;
  }

  /** Puts a project back under its own ID. A name taken meanwhile gets a number. */
  restore(id: string) {
    if (id === this.catalog.root) return this.catalog.showFirst();
    return this.db.transaction(() => {
      const item = this.find(id);
      const restored = this.catalog.readd(item);
      this.save(this.list().filter((entry) => entry.id !== id));
      return restored;
    }).immediate();
  }

  /** The own folder of a project that waits here, if it is still there. */
  private folderOf({ id: known }: DeletedProject) {
    if (!/^[0-9a-f-]{36}$/.test(known) || known === this.catalog.root) throw new LumenError('workspace_missing', 404);
    const projects = join(realpathSync(this.home), 'projects');
    const folder = join(projects, known);
    const plain = (path: string) => {
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new LumenError('workspace_missing', 409);
      return Boolean(info);
    };
    return plain(projects) && plain(folder) ? folder : undefined;
  }

  /** Removes the saved keys, then erases the folder. Nothing outside that one folder is touched. */
  async erase(id: string) {
    const item = this.find(id);
    const folder = this.folderOf(item);
    if (folder) {
      await this.dropKeys(folder);
      // Restoring in another tab may have won while the keys were removed.
      this.find(id);
      const forget = existsSync(join(folder, 'voice')) ? this.soundKey(folder) : undefined;
      renameSync(folder, join(dirname(folder), ERASING + item.id));
      await forget?.();
    }
    this.save(this.list().filter((entry) => entry.id !== id));
    this.finish();
  }

  /** Keys live in the system keychain, not in the folder, so they are removed one by one. */
  private async dropKeys(folder: string) {
    const secrets = this.secretsOf(folder);
    const names = secrets.definitions.flatMap(({ name }) => [...new Set([name, ...secrets.slots.of(name).slots.map((slot) => storageName(name, slot.id))])]);
    for (const name of names) if (secrets.recorded(name) || secrets.waitingKind(name)) await secrets.deleteStored(name).catch(() => undefined);
    // A key whose removal began but was not confirmed is still in the keychain.
    const waiting = secrets.removals();
    if (!waiting || names.some((name) => waiting.has(name) || secrets.recorded(name))) throw new LumenError('workspace_keys', 409);
  }

  private finish() {
    const projects = join(this.home, 'projects');
    if (!lstatSync(projects, { throwIfNoEntry: false })?.isDirectory()) return;
    for (const name of readdirSync(projects)) if (name.startsWith(ERASING)) rmSync(join(projects, name), { recursive: true, force: true });
  }

  /** Finishes an interrupted erase and erases what has waited long enough. */
  async sweep(now = Date.now()) {
    this.finish();
    const waiting = this.list();
    const kept = waiting.filter((item) => existsSync(join(this.home, 'projects', item.id)));
    if (kept.length < waiting.length) {
      this.save(kept);
      for (const item of waiting) if (!kept.includes(item)) this.erased(item.id);
    }
    for (const item of this.list()) if (now - item.deletedAt >= KEEP) await this.erase(item.id).then(() => this.erased(item.id)).catch(() => undefined);
  }
}
