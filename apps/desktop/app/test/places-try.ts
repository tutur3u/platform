import { readFileSync, statSync } from 'node:fs';
import type { Part, PlaceApp, PlaceList } from '../src/main/places/app.ts';
import { inMode, PLACE_APPS } from '../src/main/places/apps/list.ts';
import { askWebsite, NoWord, Said } from '../src/main/places/ask.ts';
import { Online, type Who } from '../src/main/places/online.ts';
import { type CookieLike, tokenOf } from '../src/main/identity.ts';
import type { Fields, Row } from '../src/shared/places/contract.ts';

/**
 * Reads one made-up workspace on the real website, with the app's own code and
 * without a window. It changes nothing: the routes that write are left out.
 *
 *   node test/places-try.ts <state file> <user> <workspace> <app>...
 *
 * The file is a storage state of Playwright and belongs to the made-up user
 * alone. What it prints are routes, numbers, names of fields and their types.
 * It prints no value, no ID and nothing of the sign-in. Whoever starts it makes
 * sure that the user and the workspace are made up.
 */
const [file = '', user = '', workspace = '', ...names] = process.argv.slice(2);
const LASTS_MS = 30_000;
const DAY_MS = 86_400_000;
const say = (line: string) => void process.stdout.write(`${line}\n`);

if ((statSync(file).mode & 0o077) !== 0)
  throw new Error('Somebody else can read the file with the sign-in');
const { cookies } = JSON.parse(readFileSync(file, 'utf8')) as {
  cookies: CookieLike[];
};
const modes = Object.fromEntries(names.map((name) => [name, 'read'] as const));
const apps = inMode(PLACE_APPS, modes);
if (apps.length !== names.length || names.length === 0)
  throw new Error('Name apps that have an adapter');

const own = new AbortController();
/** What the website has said last. */
let status = 0;
const who: Who = {
  ...{ person: user, left: own.signal },
  async signIn() {
    const token = tokenOf(cookies, user, LASTS_MS);
    if (token === null) return null;
    const load = async (address: string, init?: RequestInit) => {
      status = 0;
      const answer = await fetch(address, init);
      ({ status } = answer);
      return answer;
    };
    return { token, fetch: load as never };
  },
};
const online = new Online({
  apps,
  who: () => who,
  workspaces: async () => [{ id: workspace, name: 'made up', word: 'try' }],
  here: () => 'try',
  isOffline: () => false,
  maySave: () => false,
  async send(...asked) {
    const [, route] = asked;
    const began = performance.now();
    const ended = (how: string | number) => {
      const took = Math.round(performance.now() - began);
      say(`  ${route.method} ${route.path}: ${how}, ${took} ms`);
    };
    if (route.method !== 'GET') throw new Error('This only reads');
    try {
      const answer = await askWebsite(...asked);
      ended(status);
      return answer;
    } catch (error) {
      ended(
        error instanceof Said
          ? error.status
          : error instanceof NoWord
            ? `no clear answer, status ${status || 'none'}`
            : 'failed'
      );
      throw error;
    }
  },
});

/** Something that fits, as far as the lists before it have named it. */
function fitting(name: string, part: Part, known: Map<string, Row[]>) {
  if (part === 'id') return known.get(name)?.[0]?.id ?? null;
  if (part === 'count') return 0;
  if (typeof part !== 'string') return part[0] ?? null;
  const isEnd = /^(?:to|end|until|before)/i.test(name);
  const at = new Date(Date.now() + (isEnd ? 14 : -14) * DAY_MS).toISOString();
  if (part === 'moment') return at;
  return part === 'date' ? at.slice(0, 10) : null;
}
const typeOf = (value: unknown) => (value === null ? 'null' : typeof value);
const typed = (fields: Fields) =>
  Object.entries(fields)
    .map(([name, value]) => `${name}: ${typeOf(value)}`)
    .join(', ');

/** What a list gets, once for each word of its first choice. */
function valuesFor(given: PlaceList['given'], known: Map<string, Row[]>) {
  const values: Fields = {};
  for (const [name, part] of Object.entries(given))
    values[name] = fitting(name, part, known);
  for (const [name, part] of Object.entries(given))
    if (typeof part !== 'string')
      return part.map((word): Fields => ({ ...values, [name]: word }));
  for (const [name, part] of Object.entries(given))
    if (part === 'id')
      return (known.get(name) ?? []).map(({ id }): Fields => ({
        ...values,
        [name]: id,
      }));
  return [values];
}

type Result = 'GOOD' | 'NOT PROVED' | 'NOT GOOD';

async function look(app: PlaceApp, place: string): Promise<Result> {
  let isGood = true;
  let isWhole = true;
  const known = new Map<string, Row[]>();
  for (const [name, { given }] of Object.entries(app.lists)) {
    const isMissing = Object.entries(given).some(
      ([one, part]) => part === 'id' && !known.has(one)
    );
    if (isMissing) {
      isWhole = false;
      say(` list ${name}: not asked, there is no entry to ask about`);
      continue;
    }
    for (const [index, values] of valuesFor(given, known).entries()) {
      const filled = Object.entries(values).filter(([, one]) => one !== null);
      const said = filled.map(([one, value]) =>
        typeof given[one] === 'string' ? one : `${one} "${value}"`
      );
      say(` list ${name} ${index + 1}, with: ${said.join(', ') || 'nothing'}`);
      const answer = await online.list(app.app, place, name, values);
      if (answer.is !== 'here') {
        isGood = false;
        say(`  ${answer.is === 'closed' ? `closed, ${answer.why}` : 'gone'}`);
        continue;
      }
      const { rows, next } = answer.value;
      say(`  ${rows.length} entries${next === null ? '' : ', and more'}`);
      for (const row of rows) {
        // One of each kind is enough, so that a try asks the website little.
        if (!known.has(row.kind)) known.set(row.kind, [row]);
      }
    }
  }
  for (const kind of Object.keys(app.kinds))
    if (!known.has(kind)) {
      isWhole = false;
      say(` ${kind}: none seen in a list, so none was opened`);
    }
  for (const [kind, entries] of known) {
    for (const [index, { id, fields }] of entries.entries()) {
      say(` ${kind} ${index + 1}`);
      if (!Object.hasOwn(app.kinds, kind)) {
        say(` ${kind}, only in a list: ${typed(fields)}`);
        continue;
      }
      const answer = await online.read(app.app, place, kind, id);
      if (answer.is !== 'here') {
        isGood = false;
        say(` ${kind}: ${answer.is === 'closed' ? answer.why : 'gone'}`);
        continue;
      }
      say(` ${kind}: ${typed(answer.value.fields)}`);
      const locked = Object.keys(answer.value.locked);
      if (locked.length > 0) say(`  locked: ${locked.join(', ')}`);
    }
  }
  if (!isGood) return 'NOT GOOD';
  return isWhole ? 'GOOD' : 'NOT PROVED';
}

const here = await online.here();
if (here.is !== 'here') throw new Error('No sign-in, or no workspace');
const results: Result[] = [];
for (const app of apps) {
  say(app.app);
  const result = await look(app, here.value.word);
  say(` ${result}`);
  results.push(result);
}
const worst = (['NOT GOOD', 'NOT PROVED', 'GOOD'] as const).find((one) =>
  results.includes(one)
);
say(`RESULT ${worst}`);
process.exitCode = worst === 'GOOD' ? 0 : worst === 'NOT PROVED' ? 2 : 1;
