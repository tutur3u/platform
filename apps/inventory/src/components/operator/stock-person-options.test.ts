import { describe, expect, it } from 'vitest';
import { stockPersonOptions } from './stock-person-options';

const hidden = (id: string, name: string | null, nickname = name) => ({
  email: null,
  id,
  name,
  nickname,
});

describe('stockPersonOptions', () => {
  it('keeps labels as they are for people whose email is in the answer', () => {
    const people = [
      { email: 'a@example.invalid', id: '11111111-a', name: 'Minh An' },
      { email: null, id: '22222222-a', name: 'Minh An' },
      { email: 'c@example.invalid', id: '33333333-a', name: null },
    ];
    expect(stockPersonOptions({ found: people, people, search: '' })).toEqual([
      { id: '11111111-a', name: 'Minh An' },
      { id: '22222222-a', name: 'Minh An' },
      { id: '33333333-a', name: 'c@example.invalid' },
    ]);
  });

  it('tells people with the same name apart', () => {
    const people = [
      hidden('11111111-a', 'Minh An', 'Bean'),
      hidden('22222222-a', 'Minh An'),
      hidden('33333333-a', 'Minh An'),
      hidden('44444444-a', 'Alex Morgan', 'Lex'),
    ];
    expect(
      stockPersonOptions({ found: [], people, search: '' }).map(
        ({ name }) => name
      )
    ).toEqual([
      'Minh An (Bean)',
      'Minh An (#22222222)',
      'Minh An (#33333333)',
      'Alex Morgan',
    ]);
  });

  it('keeps a person the server found who has only an id', () => {
    const found = [hidden('11111111-a', null), hidden('22222222-a', 'Alex')];
    expect(
      stockPersonOptions({ found, people: [], search: 'alex' })
    ).toEqual([
      { id: '11111111-a', name: '11111111-a', searchText: 'alex' },
    ]);
  });
});
