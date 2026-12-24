import type { SentTag } from '../../src/chat-tags/sent';
import type { ChatScope } from '../../src/chat/types';
import type { Store } from '../../src/db/store';
import { inScope } from '../../src/ui/lib/tag-scope';

/** The tags as a box sends them that has named what is outside of the chat. One with `outside` in it, also as undefined, stays as the test wrote it. */
export const asShown = (store: Store, scope: ChatScope, tags?: SentTag[]): SentTag[] | undefined => tags?.map((tag) =>
  'outside' in tag || tag.type === 'chat' || inScope(scope, tag, store.links.describe(tag.id)?.collectionId) ? tag : { ...tag, outside: true });
