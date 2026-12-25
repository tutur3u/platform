import { extname } from 'node:path';
import type { Store } from '../db/store';
import { asWritten } from '../secrets/hidden';
import { redactStoredText } from '../secrets/redact';
import type { Timeline } from './events';
import { fileTopics, foundIn } from './file-topics';
import { fileTitle } from './import-removal';
import { againAt, broughtBack, COLUMNS, type FileRow, type Held, type Outcome } from './moved-files';
import { isUndone } from './undo-note';

/** What the record of a file in a source says about where it is. */
export const pathWritten = (path: string) => redactStoredText(path).slice(0, 1_000).trim();

/**
 * Leads the record of a file to where the file is now. Its text, links, facts and what the person wrote stay as they are.
 * One that has more words now, on scanned pages, is read once more under its new name, as it would have been under the old one.
 * The text of an Excel file from an older version waits for "Read again", as it does where the file did not move.
 * Null when anything changed since the look, or the record is not only this file's: then the file is a new one.
 */
export function moveRecord({ store, timeline, people }: { store: Store; timeline: Timeline; people: () => ReadonlySet<string> }, sourceId: string, before: FileRow, { file, reason, textHash }: Held<Outcome>): Outcome | null {
  try {
    return store.db.transaction((): Outcome | null => {
      if (isUndone(store, sourceId)) return null;
      const row = store.db.query(`SELECT ${COLUMNS} FROM mind_files WHERE source_id = ? AND path = ?`).get(sourceId, before.path) as FileRow | null;
      const { n } = store.db.query('SELECT count(*) AS n FROM mind_files WHERE record_id = ?').get(before.record_id) as { n: number };
      const record = store.db.query('SELECT data FROM records WHERE id = ? AND deleted = 0').get(before.record_id) as { data: string } | null;
      if (!row || !record || n !== 1 || row.record_id !== before.record_id || row.text_hash !== before.text_hash || row.state !== before.state) return null;
      const data = JSON.parse(record.data);
      // What the person wrote in their place stays.
      const own = (field: 'title' | 'path', name: string) => String(data[field] ?? '').trim() === name.trim() || broughtBack(store.db, before.record_id!, field);
      const text = String(data.text ?? '');
      // A table has other topics than a text. Those the person typed stay.
      const kind = extname(before.path).toLowerCase() !== extname(file.path).toLowerCase() && foundIn(data.topics, text, before.path, people());
      const now = {
        ...(own('title', fileTitle(before.path)) && { title: fileTitle(file.path) }),
        ...(own('path', pathWritten(before.path)) && { path: pathWritten(file.path) }),
        ...(kind && { topics: fileTopics(text, file.path, people()).join(', ') }),
      };
      if (Object.entries(now).some(([key, value]) => data[key] !== value)) asWritten(() => store.updateRecord(before.record_id!, { ...data, ...now }, undefined, 'import'));
      const again = before.text_hash !== textHash && extname(file.path).toLowerCase() !== '.xlsx';
      // An older version may have taken what it had read for the length of the file.
      store.db.query("UPDATE mind_files SET path = ?, size = ?, mtime = ?, reason = ?, state = 'done' WHERE source_id = ? AND path = ?")
        .run(file.path, file.size, again ? againAt(file.mtime) : file.mtime, before.reason && reason ? reason : before.reason, sourceId, before.path);
      // Nothing else knows the old name from now on, so it could not be found when the record is deleted for good.
      timeline.forgetFile(sourceId, before.path);
      return { state: 'done', reason, created: false, changed: false, moved: true, recordId: before.record_id };
    }).immediate();
  } catch { return null; }
}
