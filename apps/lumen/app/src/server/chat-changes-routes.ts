import type { ChatChanges } from '../chat-changes/service';
import type { AuditInput } from '../audit/store';
import type { TellDone } from '../chat-changes/types';
import type { Route } from './router';

const base = '/api/chat-changes';

/** Changes to records from a chat: what a message changed, the buttons on its cards, and the switch. */
export function chatChangesRoutes(changes: ChatChanges, audit: (event: AuditInput) => void): Route[] {
  // Only the service knows what a press did: it can write a record, or only open, change or put away a card.
  const tell: TellDone = (action, entity) => audit({ actor: 'user', action, entity, outcome: 'accepted' });
  return [
    { method: 'GET', path: `${base}/settings`, handle: () => changes.settings() },
    { method: 'PUT', path: `${base}/settings`, bodyLimit: 256, handle: ({ body }) => changes.saveSettings(body) },
    { method: 'GET', path: `${base}/threads/:threadId`, handle: ({ params }) => changes.thread(params.threadId!) },
    { method: 'POST', path: `${base}/threads/:threadId/turns/:turnId/act`, bodyLimit: 4_096, handle: ({ params, body }) => changes.direct(params.threadId!, params.turnId!, body, tell) },
    { method: 'POST', path: `${base}/threads/:threadId/turns/:turnId/all`, bodyLimit: 2_048, handle: ({ params, body }) => changes.all(params.threadId!, params.turnId!, body, tell) },
    { method: 'POST', path: `${base}/threads/:threadId/items/:id/:action`, optionalBody: true, bodyLimit: 1_024,
      handle: ({ params, body }) => changes.act(params.threadId!, params.id!, params.action!, body, tell) },
  ];
}
