import type { Store } from '../db/store';
import { exportData } from '../domain/data-transfer';
import { redactStoredText } from '../secrets/redact';
import { archiveResponse } from './archive';
import type { RawStore } from './raw-store';

export function archiveJson(name: string, value: unknown) {
  return { name, content: new Blob([JSON.stringify(value, (_key, item) => typeof item === 'string' ? redactStoredText(item) : item)]) };
}

export function exportResearch(store: Store, raw: RawStore) {
  const originals = store.db.query(`
    SELECT i.id, i.collection_id AS collectionId, i.hash, i.kind, i.mime, i.title, i.origin, i.ts, i.lens,
      i.synthetic, b.bytes, x.text IS NOT NULL AS hasExtract, x.error
    FROM raw_inputs i JOIN raw_blobs b ON i.hash = b.hash LEFT JOIN raw_extracts x ON i.id = x.raw_id
    ORDER BY i.rowid`).all() as { id: string; hash: string; lens: string; hasExtract: number }[];
  const processed = exportData(store).content;
  const inputMetadata = originals.map(({ hasExtract, lens, ...input }) => ({
    ...input, lens: JSON.parse(lens), originalPath: `raw/${input.hash}`, extractedPath: hasExtract ? `extracted/${input.id}.txt` : null,
  }));
  function* entries() {
    yield { name: 'processed.json', content: new Blob([processed]) };
    yield archiveJson('raw-inputs.json', { version: 1, inputs: inputMetadata });
    const extraction = store.db.query('SELECT text FROM raw_extracts WHERE raw_id = ?');
    for (const { id, hasExtract } of originals) {
      if (!hasExtract) continue;
      const row = extraction.get(id) as { text: string | null } | null;
      if (row?.text != null) yield { name: `extracted/${id}.txt`, content: new Blob([redactStoredText(row.text)]) };
    }
    for (const hash of new Set(originals.map((row) => row.hash))) {
      yield { name: `raw/${hash}`, content: Bun.file(raw.path(hash)) };
    }
  }
  return archiveResponse('lumen-research.tar', entries());
}
