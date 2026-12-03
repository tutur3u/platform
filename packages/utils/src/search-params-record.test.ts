import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { searchParamsToRecord } from './search-params-record';

describe('searchParamsToRecord', () => {
  it('keeps the last value for repeated keys by default', () => {
    expect(
      searchParamsToRecord(new URLSearchParams('page=1&page=2&q=milk'))
    ).toEqual({ page: '2', q: 'milk' });
  });

  it('collects repeated keys into arrays in multi mode', () => {
    expect(
      searchParamsToRecord(
        new URLSearchParams('userIds=a&userIds=b&userIds=c&page=1'),
        { multi: true }
      )
    ).toEqual({ page: '1', userIds: ['a', 'b', 'c'] });
  });

  it('replaces an empty earlier duplicate in multi mode like the old parsers', () => {
    expect(
      searchParamsToRecord(new URLSearchParams('page=&page=2&q=a'), {
        multi: true,
      })
    ).toEqual({ page: '2', q: 'a' });
    expect(
      searchParamsToRecord(new URLSearchParams('ids=a&ids=&ids=b'), {
        multi: true,
      })
    ).toEqual({ ids: ['a', '', 'b'] });
  });

  it('drops leading empty duplicates and preserves later values in order', () => {
    const value = fc.string({ maxLength: 16 });
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 12 }),
        fc.integer({ min: 1, max: 5 }),
        fc.string({ minLength: 1, maxLength: 16 }),
        fc.array(value, { maxLength: 6 }),
        (name, leadingEmpties, first, tail) => {
          const key = `query-${name}`;
          const params = new URLSearchParams();
          for (let index = 0; index < leadingEmpties; index++) {
            params.append(key, '');
          }
          params.append('other', 'kept');
          params.append(key, first);
          for (const item of tail) params.append(key, item);

          expect(searchParamsToRecord(params, { multi: true })).toEqual({
            [key]: tail.length ? [first, ...tail] : first,
            other: 'kept',
          });
        }
      ),
      { seed: 20261203, numRuns: 96 }
    );
  });

  it('keeps prototype-named keys as own properties', () => {
    for (const multi of [false, true]) {
      const record = searchParamsToRecord(
        new URLSearchParams(
          '__proto__=x&__proto__=y&constructor=z&page=1&toString=w'
        ),
        { multi }
      );

      expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
      expect(Object.hasOwn(record, '__proto__')).toBe(true);
      expect(
        Object.getOwnPropertyDescriptor(record, '__proto__')?.value
      ).toEqual(multi ? ['x', 'y'] : 'y');
      expect(record.constructor).toBe('z');
      expect(record.page).toBe('1');
    }
  });
});
