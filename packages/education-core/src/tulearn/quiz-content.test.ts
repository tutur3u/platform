import { describe, expect, it } from 'vitest';
import {
  asRecord,
  displayText,
  getMatchingPairs,
  getStringItems,
} from './quiz-content';

describe('quiz answer parsing', () => {
  it('does not treat an array or a scalar as a record of answer fields', () => {
    expect(asRecord(null)).toBeNull();
    expect(asRecord(undefined)).toBeNull();
    expect(asRecord(['Cat'])).toBeNull();
    expect(asRecord('Cat')).toBeNull();
    expect(asRecord({ left: 'Cat' })).toEqual({ left: 'Cat' });
  });

  it('stringifies scalar prompt values and drops objects', () => {
    expect(displayText(' Cat ')).toBe(' Cat ');
    expect(displayText(0)).toBe('0');
    expect(displayText(false)).toBe('false');
    expect(displayText(null)).toBe('');
    expect(displayText({ left: 'Cat' })).toBe('');
  });

  it('reads an ordering list and ignores a missing or non-list field', () => {
    expect(getStringItems({ order: ['b', 2, false, null] }, 'order')).toEqual([
      'b',
      '2',
      'false',
      '',
    ]);
    expect(getStringItems({ items: ['a'] }, 'order')).toEqual([]);
    expect(getStringItems(['a'], 'order')).toEqual([]);
    expect(getStringItems(null, 'order')).toEqual([]);
  });

  it('keeps duplicate matching pairs and drops a side that is blank', () => {
    expect(
      getMatchingPairs([
        { left: 'Cat', right: 'Meo' },
        { left: 'Cat', right: 'Meo' },
        { left: '', right: 'Meo' },
        { left: 'Dog', right: '' },
        { left: 0, right: 1 },
        'nope',
        { left: 'Bird' },
      ])
    ).toEqual([
      { left: 'Cat', right: 'Meo' },
      { left: 'Cat', right: 'Meo' },
      { left: '0', right: '1' },
    ]);
  });

  it('reads pairs from an answer object and does not grade a left-only prompt', () => {
    expect(
      getMatchingPairs({
        pairs: [{ left: 'Cat', right: 'Meo' }, { left: 'Dog' }],
      })
    ).toEqual([{ left: 'Cat', right: 'Meo' }]);

    expect(
      getMatchingPairs({
        pairs: [{ left: 'Cat' }, { left: 'Dog' }],
        choices: ['Meo', 'Gau'],
      })
    ).toEqual([]);
  });
});
