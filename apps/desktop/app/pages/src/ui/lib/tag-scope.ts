import type { ChatScope } from '../../chat/types';
import type { ChatTag } from '../../chat-tags/types';

/** Stands for what a chat is limited to, whatever order its parts have. Nothing when it is about everything. */
export const limitsKey = (scope: ChatScope | undefined) => scope && scope.kind !== 'all' ? JSON.stringify([scope.kind, ...[...scope.ids].sort()]) : undefined;

/** Whether an item is part of what a chat is about. `dataset` is where a record is. */
export function inScope(scope: ChatScope | undefined, { type, id }: ChatTag, dataset?: string) {
  if (!scope || scope.kind === 'all') return true;
  if (type === 'record') return scope.ids.includes(scope.kind === 'records' ? id : dataset ?? '');
  return type === 'dataset' && scope.kind === 'collections' && scope.ids.includes(id);
}
