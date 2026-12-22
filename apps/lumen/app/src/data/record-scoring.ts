import type { Store } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { parseWikilinks } from '../domain/wikilinks';
import { HistoryStore } from './history';
import { withVersionContext } from './history-context';
import type { VersionContext } from './history-types';
import { LensStore, recordScore, scoreFields } from './lenses';

export function withRecordScore<T>(store: Store, input: {
  id: string;
  collectionId: string;
  fields: Field[];
  data: RecordData;
  before?: RecordData;
  actor: VersionContext['actor'];
  model?: string;
}, write: () => T): T {
  if (store.db.query('SELECT 1 FROM version_context WHERE id = 1').get()) return write();
  const { id, collectionId, fields, data, before, actor } = input;
  if (before && JSON.stringify(before) === JSON.stringify(data)) return write();

  const previous = before ? new HistoryStore(store).latest(id) : undefined;
  const lens = new LensStore(store).forCollection(collectionId);
  const evidence = scoreFields(fields, data, lens);
  let relationshipChanged = false;

  for (const field of fields) {
    const key = field.key;
    const value = data[key];
    const old = before?.[key];
    const oldEvidence = previous?.fields?.[key];
    if (value === old && oldEvidence) {
      evidence[key] = { ...oldEvidence, relevance: evidence[key]!.relevance };
      continue;
    }
    const links = (text: unknown) => typeof text === 'string' ? parseWikilinks(text).sort().join('\n') : '';
    if (field.type === 'relation' || links(old) !== links(value)) {
      evidence[key] = { ...evidence[key]!, reason: 'links' };
      relationshipChanged = true;
    }
  }

  return withVersionContext(store.db, {
    actor, kind: relationshipChanged ? 'relationship' : 'edit', lens, fields: evidence,
    model: input.model ?? previous?.model, score: recordScore(evidence), baseVersion: previous?.id,
  }, write);
}
