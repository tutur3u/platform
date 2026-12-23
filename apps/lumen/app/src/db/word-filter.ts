import type { Database } from 'bun:sqlite';
import { beyondEnglish, plainText } from '../domain/same-text';
import { fold } from '../ui/lib/graph-filter';

/**
 * Live records with these words anywhere in their values, and whether they hold them with the accents
 * as typed. Case and accents do not matter for a match, and "đ" is a "d". This one place decides both.
 */
export function recordsWith(db: Database, words: string, collectionId = ''): Map<string, boolean> {
  const found = new Map<string, boolean>();
  const wanted = fold(words.trim());
  if (!wanted) return found;
  const typed = plainText(words.trim());
  const live = `FROM records r JOIN collections c ON c.id = r.collection_id WHERE r.deleted = 0 AND c.deleted = 0 AND (?1 = '' OR r.collection_id = ?1)`;
  // SQLite ignores the case of plain letters only, so records without any other are left to it.
  const plain = `NOT r.data GLOB '*[^' || char(1) || '-' || char(127) || ']*'`;
  // It looks at values only, so a search for a field name does not match every row.
  const rows = db.query(`SELECT r.id ${live} AND ${plain} AND EXISTS (SELECT 1 FROM json_each(r.data) j WHERE CAST(j.value AS TEXT) LIKE ?2 ESCAPE '\\')`)
    .all(collectionId, `%${wanted.replace(/[\\%_]/g, '\\$&')}%`) as { id: string }[];
  for (const { id } of rows) found.set(id, !beyondEnglish(typed));
  for (const { id, data } of db.query(`SELECT r.id, r.data ${live} AND NOT (${plain})`).iterate(collectionId) as Iterable<{ id: string; data: string }>) {
    const texts = Object.values(JSON.parse(data) as Record<string, unknown>)
      .flatMap((value) => value === null ? [] : [String(value === true ? 1 : value === false ? 0 : value)])
      .filter((text) => fold(text).includes(wanted));
    if (texts.length) found.set(id, texts.some((text) => plainText(text).includes(typed)));
  }
  return found;
}

/** The ids that hold the words exactly as typed. */
export const asTyped = (found: ReadonlyMap<string, boolean>) => [...found].filter(([, exact]) => exact).map(([id]) => id);
