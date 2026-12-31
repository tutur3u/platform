import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { partialUpdate } from './partial-update';

const create = z.object({
  name: z.string().trim().min(1),
  note: z.string().nullable().optional(),
  status: z.enum(['open', 'done']).default('open'),
  tags: z
    .array(z.string())
    .transform((tags) => [...new Set(tags)])
    .default([]),
});

describe('partialUpdate', () => {
  it('returns only the fields the request sent', () => {
    const update = partialUpdate(create);
    expect(update.parse({ name: ' New ' })).toEqual({ name: 'New' });
    expect(update.parse({})).toEqual({});
    expect(update.parse({ note: null, status: 'done', tags: [] })).toEqual({
      note: null,
      status: 'done',
      tags: [],
    });
  });

  it('keeps the field rules', () => {
    const update = partialUpdate(create);
    expect(update.safeParse({ name: '' }).success).toBe(false);
    expect(update.safeParse({ status: 'other' }).success).toBe(false);
    expect(update.parse({ tags: ['a', 'a'] })).toEqual({ tags: ['a'] });
  });

  it('leaves the create schema with its defaults', () => {
    partialUpdate(create);
    expect(create.parse({ name: 'x' })).toEqual({
      name: 'x',
      status: 'open',
      tags: [],
    });
  });
});
