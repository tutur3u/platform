import type { PageRef } from '../../chat-page/types';
import type { ChatTag } from '../../chat-tags/types';

/** Tagged records as a question sends them. One goes with what is linked to it, several go alone. */
export function tagsPage(tags: readonly ChatTag[]): PageRef | undefined {
  const ids = [...new Set(tags.flatMap(({ type, id }) => type === 'record' ? [id] : []))];
  return ids.length > 1 ? { kind: 'selected', ids } : ids[0] ? { kind: 'record', id: ids[0] } : undefined;
}
