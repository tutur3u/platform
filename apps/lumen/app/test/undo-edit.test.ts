import { describe, expect, test } from 'bun:test';
import { beforeEdit } from '../src/ui/lib/undo-edit';

const version = (id: number, data: Record<string, string>, deleted = false) => ({ id, data, deleted });

describe('taking an edit back', () => {
  test('goes to the version before the save, and names the newest one', () => {
    expect(beforeEdit([version(3, { status: 'done' }), version(2, { status: 'open' }), version(1, { status: 'new' })], { status: 'done' })).toEqual({ id: 2, expect: 3 });
  });

  test('skips versions that say the same', () => {
    expect(beforeEdit([version(3, { status: 'done' }), version(2, { status: 'done' }), version(1, { status: 'open' })], { status: 'done' })).toEqual({ id: 1, expect: 3 });
  });

  test('is refused once something else changed, or the record is gone', () => {
    expect(beforeEdit([version(4, { status: 'on hold' }), version(3, { status: 'done' }), version(2, { status: 'open' })], { status: 'done' })).toBeUndefined();
    expect(beforeEdit([version(3, { status: 'done' }, true), version(2, { status: 'open' })], { status: 'done' })).toBeUndefined();
    expect(beforeEdit([], { status: 'done' })).toBeUndefined();
  });

  test('has nothing to go back to when the record began this way', () => {
    expect(beforeEdit([version(1, { status: 'done' })], { status: 'done' })).toBeUndefined();
  });
});
