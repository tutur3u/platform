import { describe, expect, it } from 'vitest';
import type { MessagePeople } from './message-api';
import {
  type Audience,
  choose,
  covered,
  groupPeople,
  NOBODY,
  reached,
} from './message-model';

const person = (
  parentId: string,
  childName: string,
  classIds: string[],
  ready = true
) => ({ parentId, parentName: `P ${parentId}`, childName, classIds, ready });

// Ann has a child in each class; Eve is not verified; Kai is in no class.
const directory: MessagePeople = {
  actorId: 'staff',
  classes: [
    { id: 'math', name: 'Toán' },
    { id: 'art', name: 'Art' },
  ],
  people: [
    person('ann', 'Sam', ['math']),
    person('ann', 'Mia', ['art']),
    person('bob', 'Trần Lê', ['math']),
    person('eve', 'Lee', ['math'], false),
    person('kai', 'Kim', []),
  ],
  received: [],
};
const chosen = (over: Partial<Audience>) => ({ ...NOBODY, ...over });
const who = (audience: Audience) => [...covered(audience, directory)].sort();

describe('choosing who gets a message', () => {
  it('counts a parent of two classes once and leaves out the unverified', () => {
    expect(who(chosen({ classIds: ['math', 'art'] }))).toEqual(['ann', 'bob']);
    expect(who(chosen({ everyone: true }))).toEqual(['ann', 'bob', 'kai']);
    expect(who(chosen({ parentIds: ['eve'] }))).toEqual([]);
  });

  it('keeps a ticked class as a class', () => {
    expect(choose(NOBODY, directory, { classId: 'math' }, true)).toEqual(
      chosen({ classIds: ['math'] })
    );
    // Its parents ticked one by one stay parents.
    const bob = choose(NOBODY, directory, { parentId: 'bob' }, true);
    const both = choose(bob, directory, { parentId: 'ann' }, true);
    expect(both.classIds).toEqual([]);
    expect(who(both)).toEqual(['ann', 'bob']);
  });

  it('leaves the rest of a class chosen when one parent is cleared', () => {
    expect(
      choose(
        chosen({ classIds: ['math', 'art'] }),
        directory,
        { parentId: 'bob' },
        false
      )
    ).toEqual(chosen({ classIds: ['art'] }));
    expect(
      choose(
        chosen({ classIds: ['math'] }),
        directory,
        { parentId: 'ann' },
        false
      )
    ).toEqual(chosen({ parentIds: ['bob'] }));
  });

  it('turns everyone into what is left', () => {
    const all = choose(NOBODY, directory, 'everyone', true);
    expect(choose(all, directory, { classId: 'art' }, true)).toBe(all);
    const without = choose(all, directory, { parentId: 'bob' }, false);
    expect(without).toEqual(chosen({ classIds: ['art'], parentIds: ['kai'] }));
    expect(choose(all, directory, 'everyone', false)).toEqual(NOBODY);
  });

  it('ticks the parents of students in no class one by one', () => {
    expect(choose(NOBODY, directory, { classId: 'none' }, true)).toEqual(
      chosen({ parentIds: ['kai'] })
    );
  });

  it('leaves out who already has the message', () => {
    const later = { ...directory, received: [{ parentId: 'ann', read: true }] };
    expect([...reached(chosen({ classIds: ['math'] }), later)]).toEqual([
      'bob',
    ]);
  });
});

describe('finding people', () => {
  const found = (search: string) =>
    groupPeople(directory, search).map(({ id, people, whole }) => [
      id,
      whole,
      people.length,
    ]);

  it('finds a class, a student or a parent without accents', () => {
    expect(found('toan')).toEqual([['math', true, 3]]);
    expect(found('tran')).toEqual([['math', false, 1]]);
    expect(found('p ann')).toEqual([
      ['math', false, 1],
      ['art', false, 1],
    ]);
    expect(found('')).toHaveLength(3);
    expect(found('nobody')).toEqual([]);
  });
});
