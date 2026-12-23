import { describe, expect, it } from 'vitest';
import { describePeople, nameWithoutEmail } from './person-names';

describe('nameWithoutEmail', () => {
  it.each([
    [' Minh An ', 'Minh An'],
    ['an@example.invalid', null],
    ['  ', null],
    [null, null],
    [undefined, null],
  ])('reads %j as %j', (value, name) => {
    expect(nameWithoutEmail(value)).toBe(name);
  });
});

describe('describePeople', () => {
  const people = [
    { id: '11111111-aaaa', name: 'Minh An', nickname: 'Bean' },
    { id: '22222222-aaaa', name: 'minh  an', nickname: 'Minh An' },
    { id: '33333333-aaaa', name: 'Minh An', nickname: null },
    { id: '44444444-aaaa', name: 'Alex', nickname: 'Lex' },
    { id: '55555555-aaaa', name: 'Kim', nickname: 'Kim' },
    { id: '66666666-aaaa', name: null, nickname: null },
    { id: '77777777-aaaa', name: null, nickname: null },
  ];

  it('uses the nickname, then the start of the id', () => {
    expect([...describePeople(people)]).toEqual([
      ['11111111-aaaa', 'Bean'],
      ['22222222-aaaa', '#22222222'],
      ['33333333-aaaa', '#33333333'],
      ['44444444-aaaa', 'Lex'],
    ]);
  });

  it('can describe only people who share a name', () => {
    expect([...describePeople(people, { sameNameOnly: true }).keys()]).toEqual([
      '11111111-aaaa',
      '22222222-aaaa',
      '33333333-aaaa',
    ]);
  });

  it('adds the start of the id when the nickname is shared too', () => {
    const twins = [
      { id: '11111111-aaaa', name: 'Minh An', nickname: 'Bean' },
      { id: '22222222-aaaa', name: 'Minh An', nickname: 'Bean' },
    ];
    expect([...describePeople(twins).values()]).toEqual([
      'Bean · #11111111',
      'Bean · #22222222',
    ]);
  });
});
