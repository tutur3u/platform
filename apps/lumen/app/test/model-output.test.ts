import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { checkReply, flattenRecord } from '../src/llm/json-reply';

describe('model output with lists in single-value fields', () => {
  test('a list of plain values becomes the comma-separated text a field stores', () => {
    expect(flattenRecord({ title: 'Bug triage', tags: ['work', ' team ', 3, ''] })).toEqual({ title: 'Bug triage', tags: 'work, team, 3' });
  });

  test('anything else is left for validation to reject', () => {
    const nested = { title: 'x', tags: [{ name: 'work' }] };
    expect(flattenRecord(nested)).toBe(nested);
    expect(flattenRecord('text')).toBe('text');
    expect(flattenRecord(null)).toBeNull();
  });

  test('a plain JSON reply with tag lists passes the record check without a repair round', () => {
    const schema = z.object({ records: z.array(z.object({ title: z.string(), tags: z.string().nullable() })) });
    const reply = 'Sure: {"records": [{"title": "Standup", "tags": ["work", "daily"]}, {"title": "Plan", "tags": []}]}';
    expect(checkReply(reply, schema)).toEqual({
      ok: true,
      value: { records: [{ title: 'Standup', tags: 'work, daily' }, { title: 'Plan', tags: '' }] },
    });
  });
});
