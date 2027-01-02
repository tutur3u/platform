import assert from 'node:assert/strict';
import type { PlaceApp } from '../src/main/places/app.ts';
import { askWebsite } from '../src/main/places/ask.ts';
import { Online, type Who, type Workspace } from '../src/main/places/online.ts';
import type { Fields } from '../src/shared/places/contract.ts';

const id = (end: number) =>
  `10000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
export const ANNA = id(1);
export const BEN = id(2);
/** Anna is in both of them, and Ben only in the second one. */
export const TEAM = id(11);
export const SCHOOL = id(12);
const LISTS: Record<string, Workspace[]> = {
  [ANNA]: [
    { id: TEAM, name: 'Team', word: 'personal' },
    { id: SCHOOL, name: 'School', word: SCHOOL },
  ],
  [BEN]: [{ id: SCHOOL, name: 'School', word: SCHOOL }],
};

export type Asked = {
  method: string;
  /** With what stands behind "?". */
  path: string;
  body: Record<string, unknown> | null;
};
/** A made-up website for the routes of one app, in the workspace `TEAM`. */
export type Site = {
  answer(asked: Asked): {
    status?: number;
    value: unknown;
    /** Such as the website's own clock, for `ask.dated`. */
    headers?: Record<string, string>;
  };
  /** Somebody else changes this entry, in a field that `change` changes. */
  another(id: string): void;
};
export type Example = {
  app: PlaceApp;
  site(): Site;
  lists: readonly (readonly [name: string, given: Fields])[];
  /** One that is there, may be changed, and isn't in the trash. */
  kind: string;
  id: string;
  /** Without one of them, this app can't do it. */
  add?: Fields;
  change?: Fields;
};

/** The real code up to the request, with a made-up website behind it. */
export function aPlace(app: PlaceApp, site: Site) {
  const sent: (Asked & { person: string })[] = [];
  const state = {
    person: ANNA as string | null,
    left: new AbortController(),
    hasSignIn: true,
    isOffline: false,
    maySave: true,
    isCurrent: true,
    here: TEAM as string | null,
    headers: {} as Record<string, string>,
    /** What a request that writes gets instead of the usual answer. */
    said: null as { status: number; value?: unknown } | null,
    /** The answer to it gets lost: before it is done over there, or after. */
    lost: null as 'before' | 'after' | null,
    /** While it is under way. */
    meanwhile: null as (() => void) | null,
  };
  const website: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const { method = 'GET', body } = init;
    assert.equal(url.origin, 'https://tuturuuu.com');
    assert.deepEqual(
      [init.credentials, init.redirect, init.cache],
      ['omit', 'error', 'no-store']
    );
    const names = Object.keys(init.headers ?? {}).sort();
    const usual = body ? ['authorization', 'content-type'] : ['authorization'];
    assert.deepEqual(names, usual);
    const { authorization = '' } = init.headers as Record<string, string>;
    const asked = {
      ...{ method, path: `${url.pathname}${url.search}` },
      body: body ? JSON.parse(String(body)) : null,
    };
    sent.push({ ...asked, person: authorization.replace('Bearer of ', '') });
    const isWrite = method !== 'GET';
    if (isWrite && state.lost === 'before') throw new Error('Lost');
    const answer: ReturnType<Site['answer']> =
      isWrite && state.said
        ? { ...state.said, value: state.said.value }
        : site.answer(asked);
    const { status = 200, value } = answer;
    if (isWrite) state.meanwhile?.();
    if (isWrite && state.lost === 'after') throw new Error('Lost');
    const headers = { ...state.headers, ...answer.headers };
    return new Response(JSON.stringify(value ?? {}), { status, headers });
  };
  const online = new Online({
    ...{ apps: [app], send: askWebsite },
    who(): Who | null {
      const { person, left } = state;
      if (person === null) return null;
      const signIn = { token: `of ${person}`, fetch: website };
      return {
        ...{ person, left: left.signal },
        signIn: async () => (state.hasSignIn ? signIn : null),
      };
    },
    workspaces: async ({ person }) => LISTS[person] ?? [],
    here: () => state.here,
    isOffline: () => state.isOffline,
    maySave: () => state.maySave,
  });
  const writes = () => sent.filter(({ method }) => method !== 'GET');
  /** Somebody else signs in, and then nobody may see an answer for Anna. */
  const change = (person: string | null) => {
    const { left } = state;
    state.person = person;
    state.left = new AbortController();
    left.abort();
    online.changed();
  };
  const word = async (name = 'Team'): Promise<string> => {
    const places = await online.places();
    assert.equal(places.is, 'here');
    const found = places.is === 'here' && places.value;
    const one = (found || []).find((place) => place.name === name);
    assert.ok(one);
    return one.word;
  };
  return { sent, state, online, writes, change, word };
}
