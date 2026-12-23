import { api, ApiError } from '../api';
import type { Field, RecordData, StoredRecord } from '../types';
import { withTags } from './records';
import { sameValue } from './record-values';

/** New values of some fields, and the ones they had when the person began. */
export interface Changes { changes: RecordData; base: RecordData }

export function changesOf(before: RecordData, after: RecordData): Changes {
  const keys = Object.keys(after).filter((key) => !sameValue(before[key], after[key]));
  return {
    changes: Object.fromEntries(keys.map((key) => [key, after[key] ?? null])),
    base: Object.fromEntries(keys.map((key) => [key, before[key] ?? null])),
  };
}

/** Saves only these fields. Refused with `record_changed` when one of them got another value since. */
export const saveChanges = (id: string, { changes, base }: Changes, model?: string) => api<StoredRecord>(`/api/records/${id}`, {
  method: 'PUT', body: { changes, base, ...(model ? { source: 'generate', model } : {}) },
});

/** Adds a tag to what the record has now, also when its tags changed since it was read. */
export async function addTag(record: StoredRecord, field: Field, tag: string) {
  for (let current = record, turn = 0; ; turn += 1) {
    try {
      return await saveChanges(record.id, changesOf(current.data, withTags(current.data, field, [tag])));
    } catch (error) {
      if (turn === 2 || !(error instanceof ApiError) || error.code !== 'record_changed') throw error;
      current = await api<StoredRecord>(`/api/records/${record.id}`);
    }
  }
}
