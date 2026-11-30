import { describe, expect, it } from 'vitest';
import { memberLabel, resolveGrantTarget } from './target';

const creator = { id: 'u-creator', name: 'Zed Owner', handle: 'zed' };
const alice = { id: 'u-alice', name: 'Alice', handle: 'alice' };
const bob = { id: 'u-bob', name: null, handle: 'bob' };

const none = { requestedId: null, requested: null, creator: null };

describe('resolveGrantTarget', () => {
  it.each(['PLUS', 'PRO', 'ENTERPRISE', null])(
    'grants to the workspace balance on %s',
    (tier) => {
      expect(
        resolveGrantTarget(tier, { ...none, members: [alice], creator })
      ).toEqual({ kind: 'workspace', memberConflict: false });
    }
  );

  it('flags an explicit member on a paid workspace instead of dropping it', () => {
    expect(
      resolveGrantTarget('PRO', {
        members: [],
        requestedId: alice.id,
        requested: null,
        creator: null,
      })
    ).toEqual({ kind: 'workspace', memberConflict: true });
  });

  it('defaults a FREE grant to the creator, listed first', () => {
    expect(
      resolveGrantTarget('FREE', { ...none, members: [alice, bob], creator })
    ).toEqual({
      kind: 'member',
      members: [creator, alice, bob],
      selected: creator,
      missing: false,
    });
  });

  it('falls back to the first member only when nothing was requested', () => {
    const target = resolveGrantTarget('FREE', {
      ...none,
      members: [bob, alice],
    });
    expect(target).toMatchObject({ selected: bob, missing: false });
  });

  it('selects an explicitly requested member outside the search page', () => {
    const target = resolveGrantTarget('FREE', {
      members: [alice],
      requestedId: bob.id,
      requested: bob,
      creator: null,
    });
    expect(target).toEqual({
      kind: 'member',
      members: [bob, alice],
      selected: bob,
      missing: false,
    });
  });

  it('refuses an explicit member who is not a MEMBER, without a fallback', () => {
    const target = resolveGrantTarget('FREE', {
      members: [alice],
      requestedId: 'u-guest',
      requested: null,
      creator,
    });
    expect(target).toEqual({
      kind: 'member',
      members: [alice],
      selected: null,
      missing: true,
    });
  });

  it('has nothing selected when a FREE workspace has no members', () => {
    expect(resolveGrantTarget('FREE', { ...none, members: [] })).toEqual({
      kind: 'member',
      members: [],
      selected: null,
      missing: false,
    });
  });
});

describe('memberLabel', () => {
  it('labels by name, handle, then id', () => {
    expect(memberLabel(alice)).toBe('Alice');
    expect(memberLabel(bob)).toBe('bob');
    expect(memberLabel({ id: 'u-x', name: null, handle: null })).toBe('u-x');
  });
});
