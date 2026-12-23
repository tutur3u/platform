import type { ChatScope } from './types';

/**
 * Whether the records that a chat may use bring those they link to, also from datasets it was not limited to. What a question
 * sends and what the app says about it both come from here, so the two cannot drift apart.
 */
export const linksGoAlong = (scope: ChatScope) => scope.kind !== 'records';
