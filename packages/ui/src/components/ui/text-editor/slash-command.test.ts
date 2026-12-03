import { describe, expect, it } from 'vitest';
import {
  filterSlashCommands,
  readSlashQuery,
  SLASH_COMMANDS,
} from './slash-command';

describe('readSlashQuery', () => {
  it('opens at the start of a block and after a space', () => {
    expect(readSlashQuery('/', 1)).toEqual({ from: 0, to: 1, query: '' });
    expect(readSlashQuery('Agenda /hea', 11)).toEqual({
      from: 7,
      to: 11,
      query: 'hea',
    });
  });

  it('ignores slashes inside words, URLs and long runs', () => {
    expect(readSlashQuery('and/or', 6)).toBeNull();
    expect(readSlashQuery('https://example.com/a', 21)).toBeNull();
    expect(readSlashQuery(`/${'x'.repeat(25)}`, 26)).toBeNull();
    expect(readSlashQuery('/ heading', 9)).toBeNull();
  });

  it('accepts Vietnamese letters in the query', () => {
    expect(readSlashQuery('/tiêu', 5)?.query).toBe('tiêu');
  });
});

describe('filterSlashCommands', () => {
  const vi = (id: string) => (id === 'heading-1' ? 'Tiêu đề 1' : id);
  it('lists every block for an empty query', () => {
    expect(filterSlashCommands('', vi)).toEqual([...SLASH_COMMANDS]);
  });

  it('matches the localized label and the English alias', () => {
    expect(filterSlashCommands('tiêu', vi)).toEqual(['heading-1']);
    expect(filterSlashCommands('todo', vi)).toEqual(['task-list']);
    expect(filterSlashCommands('zzz', vi)).toEqual([]);
  });
});
