import type { OwnAnswer } from '../../shared/own-calls.ts';
import {
  type Change,
  type Fields,
  PLACE_ASKS,
  type PlaceAsk,
  placeCall,
} from '../../shared/places/contract.ts';
import { lockTurn } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { NotValid, type PlaceApp } from './app.ts';
import type { Online } from './online.ts';

/** Together, in one change. A longer text is no text of a person. */
const MOST_TEXT = 1_000_000;
const MOST_FIELDS = 100;

/** The calls of one app. Its page reaches them, and no other page does. */
export const placeCallsOf = (app: string): string[] =>
  PLACE_ASKS.map((ask) => placeCall(app, ask));

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The values, if the page sent exactly these. */
function exactly(value: unknown, names: readonly string[]) {
  if (!isObject(value)) throw new NotValid('value');
  if (Object.keys(value).sort().join() !== [...names].sort().join())
    throw new NotValid('value');
  return value;
}

function fieldsOf(value: unknown): Fields {
  if (!isObject(value)) throw new NotValid('fields');
  const all = Object.entries(value);
  if (all.length > MOST_FIELDS) throw new NotValid('fields');
  let length = 0;
  for (const [name, one] of all) {
    const isPlain =
      one === null ||
      typeof one === 'string' ||
      typeof one === 'boolean' ||
      Number.isFinite(one);
    if (!isPlain) throw new NotValid(name);
    length += typeof one === 'string' ? one.length : 0;
  }
  if (length > MOST_TEXT) throw new NotValid('fields');
  return { ...value } as Fields;
}

const SHAPES: Record<Change['do'], readonly string[]> = {
  add: ['do', 'kind', 'fields'],
  change: ['do', 'kind', 'id', 'fields', 'seen'],
  remove: ['do', 'kind', 'id', 'seen'],
  bringBack: ['do', 'kind', 'id'],
};
function changeOf(value: unknown): Change {
  if (!isObject(value)) throw new NotValid('change');
  const act = value.do;
  if (typeof act !== 'string' || !Object.hasOwn(SHAPES, act))
    throw new NotValid('do');
  const names = SHAPES[act as Change['do']];
  const { fields, ...words } = exactly(value, names);
  for (const one of Object.values(words))
    if (typeof one !== 'string' || one.length > 20_000)
      throw new NotValid('change');
  return {
    ...words,
    ...(names.includes('fields') && { fields: fieldsOf(fields) }),
  } as Change;
}

/** What the pages may ask about workspaces, each one for its own app. */
export function placesTable(
  online: Online,
  apps: readonly PlaceApp[],
  /** False: there is no window or no such page. */
  openWebsite: (app: string) => boolean
): OwnTable {
  const known = new Map<string, { app: string; ask: PlaceAsk }>();
  for (const { app } of apps)
    for (const ask of PLACE_ASKS) known.set(placeCall(app, ask), { app, ask });
  const run = async (
    { app, ask }: { app: string; ask: PlaceAsk },
    value: unknown,
    isCurrent: () => boolean
  ): Promise<unknown> => {
    switch (ask) {
      case 'places':
        exactly(value, []);
        return online.places();
      case 'here':
        exactly(value, []);
        return online.here();
      case 'state':
        return online.state(app, exactly(value, ['place']).place);
      case 'before': {
        const { place, question } = exactly(value, ['place', 'question']);
        if (isObject(question) && typeof question.list === 'string') {
          exactly(question, ['list', 'given']);
          return online.before(app, place, {
            list: question.list,
            given: fieldsOf(question.given),
          });
        }
        const { kind, id } = exactly(question, ['kind', 'id']);
        if (typeof kind !== 'string' || typeof id !== 'string')
          throw new NotValid('question');
        return online.before(app, place, { kind, id });
      }
      case 'list': {
        const sent = exactly(value, ['place', 'name', 'given']);
        const given = fieldsOf(sent.given);
        return online.list(app, sent.place, sent.name, given);
      }
      case 'read': {
        const { place, kind, id } = exactly(value, ['place', 'kind', 'id']);
        return online.read(app, place, String(kind), id);
      }
      case 'save': {
        const { place, change } = exactly(value, ['place', 'change']);
        return online.save(app, place, changeOf(change), isCurrent);
      }
      case 'tryAgain':
        exactly(value, []);
        online.tryAgain();
        return null;
      case 'after':
        return online.after(exactly(value, ['news']).news);
      case 'website':
        exactly(value, []);
        if (!openWebsite(app)) throw new Error('It did not open');
        return null;
    }
  };
  return {
    names: [...known.keys()],
    // The person says it with a click, and no page by itself.
    afterClick: apps.flatMap(({ app }) => [
      placeCall(app, 'tryAgain'),
      placeCall(app, 'website'),
    ]),
    async run(name, value, isCurrent): Promise<OwnAnswer> {
      const asked = known.get(name);
      if (!asked) return { ok: false, why: 'not-allowed' };
      // Whoever unlocks the app may be somebody else. `inPlace` would do more:
      // a step to another entry would also stop the save of the one before.
      const turn = lockTurn();
      const isThere = () => turn === lockTurn() && isCurrent();
      if (!isThere()) return { ok: false, why: 'failed' };
      try {
        const answer = await run(asked, value, isThere);
        if (isThere()) return { ok: true, value: answer };
        // It may be saved, so nobody may take it for something that failed.
        return { ok: false, why: asked.ask === 'save' ? 'unknown' : 'failed' };
      } catch (error) {
        if (error instanceof NotValid)
          return { ok: false, why: 'not-allowed', field: error.field };
        // Its own words could hold an address or a text.
        console.warn('[places] A call failed');
        return { ok: false, why: 'failed' };
      }
    },
  };
}
