import {
  RECORD_APPS,
  type RecordApp,
} from '../../shared/app-records/changes.ts';
import type { Part } from '../this-mac/everything.ts';
import type { AppRecords } from './records.ts';

/**
 * The apps of this store for "Delete all entries on this Mac". `ends`: what an
 * app has to stop first, as a file that is still on its way in would make a new
 * store right after the deletion.
 */
export function recordParts(
  records: Pick<AppRecords, 'count' | 'deleteAll'>,
  ends: { readonly [App in RecordApp]?: () => void } = {}
): Part[] {
  return RECORD_APPS.map((app) => ({
    id: app,
    count: () => records.count(app),
    deleteAll: (mayDelete) =>
      // The store asks directly before it deletes, with no wait in between.
      records.deleteAll(app, () => {
        const may = mayDelete();
        if (may) ends[app]?.();
        return may;
      }),
  }));
}
