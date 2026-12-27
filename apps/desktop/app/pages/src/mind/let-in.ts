import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { OtherFile } from './file-mark';
import { markAt } from './files';
import { Allowed, SECRET, secretName } from './secret-files';

/** Files that Lumen reads in spite of their name, because the person said so for each of them. */
export class LetIn {
  constructor(private readonly store: Store) {}

  /** Only a listed file that its name closes can be let in, or one that was let in and has an everyday name now. */
  private listed(id: string, path: string) {
    const source = this.store.db.query(`SELECT kind, path AS root FROM mind_sources WHERE id = ?1 AND EXISTS (SELECT 1 FROM mind_files WHERE source_id = ?1 AND path = ?2 AND state != 'missing')`)
      .get(id, path) as { kind: string; root: string } | null;
    if (!source || !(secretName(path) || new Allowed(this.store, id).about(path))) throw new LumenError('not_found', 404);
    return source;
  }

  /** Which file has this name now. */
  async markAt(id: string, path: string) { const { kind, root } = this.listed(id, path); return markAt(kind, root, path); }

  /** Lets Lumen read the file with this mark, or takes that back (null). A record it already became stays either way. */
  allow(id: string, path: string, mark: string | null) {
    this.store.db.transaction(() => {
      this.listed(id, path);
      const allowed = new Allowed(this.store, id);
      if (mark) { allowed.allow(path, mark); this.anew(id, path); } else { allowed.takeBack(path); this.shut(id, path); }
    }).immediate();
    return { changed: 1 };
  }

  /** Reads one again that was let in. That gives no yes: one that was taken back meanwhile stays closed. */
  again(id: string, path: string) {
    this.store.db.transaction(() => {
      this.listed(id, path);
      if (!new Allowed(this.store, id).has(path)) throw new OtherFile();
      this.anew(id, path);
    }).immediate();
    return { changed: 1 };
  }

  /** Another file has the name of one that was let in. It is asked about again, unless its name is an everyday one. */
  replaced(id: string, path: string) {
    new Allowed(this.store, id).end(path);
    if (secretName(path)) this.shut(id, path);
  }

  /** The next look reads it as it is now. */
  private anew(id: string, path: string) {
    this.store.db.query("UPDATE mind_files SET mtime = -1 WHERE source_id = ? AND path = ? AND coalesce(reason, '') != 'mind_deleted'").run(id, path);
  }

  private shut(id: string, path: string) {
    this.store.db.query("UPDATE mind_files SET state = 'skipped', reason = ? WHERE source_id = ? AND path = ? AND state != 'done' AND coalesce(reason, '') != 'mind_deleted'").run(SECRET, id, path);
  }
}
