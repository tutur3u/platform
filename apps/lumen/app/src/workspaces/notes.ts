import { Database } from 'bun:sqlite';
import { statSync } from 'node:fs';
import { readSetting } from '../db/store';
import { databasePath } from '../paths';
import type { Catalog, Directory } from './catalog';

const KEY = 'projects.notes';
/** A window asks for the list often. When it was last used is kept to the minute. */
const MINUTE = 60_000;
interface Note { records?: number; stamp?: string; used?: number }

const count = (db: Database) => (db.query('SELECT count(*) AS n FROM records WHERE deleted = 0').get() as { n: number }).n;

/** How many records each project has and when it was last open. Another project's file is only read again after it changed. */
export class ProjectNotes {
  constructor(private readonly db: Database, private readonly catalog: Catalog) {}

  private read(): Record<string, Note> {
    try {
      const saved: unknown = JSON.parse(readSetting(this.db, KEY) ?? '{}');
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Record<string, Note> : {};
    } catch {
      return {};
    }
  }

  /** The list with its notes. Only a window that shows project `open` counts as using it, not a program or an update that looks at the list. */
  directory(open: string, window: boolean, now = Date.now()): Directory {
    const list = this.catalog.list(open);
    const before = this.read();
    const notes: Record<string, Note> = {};
    // The deleted first project is not in the list, but may come back with what is noted about it.
    const away = this.catalog.firstDeleted()?.id;
    if (away && before[away]) notes[away] = before[away];
    const workspaces = list.workspaces.map((workspace) => ({
      ...workspace,
      projects: workspace.projects.map((project) => {
        const note = this.counted(project.id, list.root, before[project.id] ?? {});
        if (window && project.id === open && !(note.used && now - note.used < MINUTE)) note.used = now;
        notes[project.id] = note;
        return { ...project, ...(note.records !== undefined && { records: note.records }), ...(note.used && { used: note.used }) };
      }),
    }));
    const next = JSON.stringify(notes);
    if (next !== JSON.stringify(before)) {
      // On a full disk or with data that is read-only, the list matters more than its notes.
      try { this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${KEY}`, next); } catch { /* The next look tries again. */ }
    }
    return { ...list, workspaces };
  }

  /** The project that a person had open last, among those that can be opened now. */
  last(): string | undefined {
    const notes = this.read();
    const used = (id: string) => { const at = notes[id]?.used; return typeof at === 'number' ? at : 0; };
    return this.catalog.list().workspaces.flatMap((item) => item.projects.map(({ id }) => id)).filter((id) => this.catalog.opens(id))
      .reduce<string | undefined>((best, id) => best === undefined || used(id) > used(best) ? id : best, undefined);
  }

  private counted(id: string, root: string, { records, stamp, used }: Note): Note {
    try {
      if (id === root) return { records: count(this.db), used };
      const file = databasePath(this.catalog.folder(id));
      const now = [file, `${file}-wal`].map((path) => { const info = statSync(path, { throwIfNoEntry: false }); return info?.size ? `${info.mtimeMs}/${info.size}` : ''; }).join(' ');
      if (now === stamp) return { records, stamp, used };
      const db = new Database(file, { readonly: true });
      try { return { records: count(db), stamp: now, used }; } finally { db.close(); }
    } catch {
      // A project never opened, or one that cannot be read now. The list works without its number.
      return { used };
    }
  }
}
