import type { Store } from '../db/store';
import { asTyped } from '../db/word-filter';
import { find, findIds } from '../find/find';
import { explorerSummary, matchingRecords, recordSource, recordSummaries } from '../mind/explorer';
import type { ReviewService } from '../review/service';
import type { Route } from './router';

/** What the Explorer page shows across collections and sources. It only reads. */
export function explorerRoutes(store: Store, review: ReviewService): Route[] {
  return [
    { method: 'GET', path: '/api/explorer/records', handle: () => ({ records: recordSummaries(store) }) },
    // The letters side by side, and plain words also apart from each other, so that Search and Explorer find the same records.
    { method: 'GET', path: '/api/explorer/matches', handle: ({ query }) => {
      const typed = query.get('q') ?? '';
      const found = matchingRecords(store, typed);
      return { exact: asTyped(found), ids: [...new Set([...found.keys(), ...(/^[\p{L}\p{M}\p{N}\s]+$/u.test(typed) ? findIds(store, typed) : [])])] };
    } },
    { method: 'GET', path: '/api/find', handle: ({ query }) => find(store, query.get('q') ?? '') },
    { method: 'GET', path: '/api/explorer/summary', handle: () => explorerSummary(store, review) },
    { method: 'GET', path: '/api/explorer/records/:id/source', handle: ({ params }) => ({ source: recordSource(store, params.id!) }) },
  ];
}
