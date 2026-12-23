import type { RecordData } from '../../types';

/** An event as the editor writes it down, so opening one and changing nothing counts as no change. */
export const asEdited = (data: RecordData): RecordData => ({
  ...data, title: String(data.title ?? '').trim(), details: data.details ?? '', start_time: data.start_time ?? null, end_time: data.end_time ?? null, tasks: data.tasks ?? null,
});

export function sameData(snapshot: RecordData, current: RecordData) {
  const keys = Object.keys(snapshot);
  return keys.length === Object.keys(current).length && keys.every((key) => snapshot[key] === current[key]);
}
