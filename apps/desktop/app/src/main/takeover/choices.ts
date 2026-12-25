import { createHash } from 'node:crypto';

/**
 * What a copy does with choices that decide where words go, what a run may cost
 * and whether a person sees AI entries first. The model picked in Lumen's small
 * window is only in the browser of the separate Lumen and can't come along, so
 * nothing in the copy may take another one instead.
 */
const OWN = 'setting.';
/** The first database also holds what counts in every project. */
const FOR_ALL = 'setting.ai.default.';
/** How Lumen knows a project that follows it: by the rows it had then. */
const FOLLOWS = 'setting.ai.scope.';
/** Lumen has settled what counts for all, which can be no model at all. */
const SETTLED = 'setting.ai.main';
/** Where they are, for SQL. */
export const MODEL_ROWS = `key IN ('${FOLLOWS}models', '${FOLLOWS}index', '${SETTLED}') OR ${[
  OWN,
  FOR_ALL,
]
  .flatMap((start) => [
    `${start}default.*`,
    `${start}local.*`,
    `${start}embeddings.*`,
  ])
  .map((names) => `key GLOB '${names}'`)
  .join(' OR ')}`;
/** Lumen's two groups of settings about models, each with a mark of its own. */
const GROUPS = {
  models:
    /^(?:default\.(?:generate|ask|suggest|connect)\.(?:provider|model)|local\..*)$/,
  index: /^embeddings\.(?:provider|model|builtin\.consent)$/,
};

type Rows = [name: string, value: string][];
/** The value each key has in a copy. Null: the copy doesn't have it. */
export type Choices = ReadonlyMap<string, string | null>;

const rowsOf = (
  meta: ReadonlyMap<string, string>,
  start: string,
  group: RegExp
): Rows =>
  [...meta]
    .filter(([key]) => key.startsWith(start))
    .map(([key, value]): Rows[number] => [key.slice(start.length), value])
    .filter(([name]) => group.test(name))
    .sort(([a], [b]) => (a < b ? -1 : 1));
const following = (rows: Rows) => `default:${JSON.stringify(rows)}`;

/** Whether a server is on this Mac. Without an address Lumen takes the usual one. */
function isHere(address: string | undefined): boolean {
  if (address === undefined) return true;
  if (!URL.canParse(address)) return false;
  const { protocol, hostname } = new URL(address);
  return (
    /^https?:$/.test(protocol) &&
    ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
  );
}

/**
 * Only Ollama on this Mac, with a model that it doesn't run on its own servers.
 * LM Studio can pass work on to a computer it is linked with, and the data
 * doesn't say so. What is unclear is not here.
 */
function isOnThisMac(rows: ReadonlyMap<string, string>, job: string): boolean {
  const model = rows.get(`${job}.model`) ?? '';
  return (
    rows.get(`${job}.provider`) === 'ollama' &&
    /^[a-z0-9][\w.:/@+-]*$/i.test(model) &&
    !/[:-]cloud$/i.test(model) &&
    isHere(rows.get('local.ollama.baseURL'))
  );
}

/** Lumen's own word for "None": then a person picks a model each time. */
const NONE = 'off';
const SERVERS = ['local.ollama.baseURL', 'local.lmstudio.baseURL'];

/**
 * One rule: only Ollama on this Mac stays, and for the search also Lumen's own
 * model. Making entries has no model in any case: without its first choice
 * Lumen's page suggests the one used last or simply the first there is, which
 * can be on the internet. Without a model of their own, suggestions and
 * connections use the one for questions. The address of a server on another
 * computer goes too, because the page asks every server at each start whether it
 * runs.
 */
export function modelChoices(meta: ReadonlyMap<string, string>): Choices {
  const choices = new Map<string, string | null>();
  const settle = (start: string) => {
    const models = new Map(rowsOf(meta, start, GROUPS.models));
    const index = new Map(rowsOf(meta, start, GROUPS.index));
    const all = new Map([...models, ...index]);
    const change = (rows: Map<string, string>, name: string, to?: string) => {
      if (to === undefined) rows.delete(name);
      else rows.set(name, to);
      choices.set(start + name, to ?? null);
    };
    for (const job of ['ask', 'generate']) {
      if (job === 'ask' && isOnThisMac(all, 'default.ask')) continue;
      change(models, `default.${job}.provider`, NONE);
      change(models, `default.${job}.model`);
    }
    for (const job of ['suggest', 'connect']) {
      if (isOnThisMac(all, `default.${job}`)) continue;
      change(models, `default.${job}.provider`);
      change(models, `default.${job}.model`);
    }
    const search = index.get('embeddings.provider');
    if (
      search !== undefined &&
      ![NONE, 'builtin'].includes(search) &&
      !isOnThisMac(all, 'embeddings')
    ) {
      change(index, 'embeddings.provider', NONE);
      change(index, 'embeddings.model');
    }
    for (const server of SERVERS)
      if (!isHere(all.get(server))) change(models, server);
    return { models, index };
  };
  const own = settle(OWN);
  // A project that followed the choices for all goes on with that.
  for (const group of ['models', 'index'] as const) {
    const before = following(rowsOf(meta, OWN, GROUPS[group]));
    if (meta.get(FOLLOWS + group) !== before) continue;
    const rows = [...own[group]].sort(([a], [b]) => (a < b ? -1 : 1));
    choices.set(FOLLOWS + group, following(rows));
  }
  // Without a word there, Lumen would empty the first project's rows again.
  if (
    meta.has(SETTLED) ||
    Object.values(GROUPS).some((group) => rowsOf(meta, FOR_ALL, group).length)
  )
    settle(FOR_ALL);
  return choices;
}

const REVIEW = /^(?:project\.[0-9a-f-]{36}\.)?lumen\.review$/;
const OF_A_FOLDER =
  /^((?:project\.[0-9a-f-]{36}\.)?lumen\.populate\.[\w.-]+\.)([0-9a-f]{64})$/;
const fingerprint = (folder: string) =>
  createHash('sha256').update(folder).digest('hex');

/**
 * The page's settings for the new place. AI entries are shown before they are
 * added. Smart Populate, with its limit on spending, names its settings after
 * the path of the data folder, so they get the name of the new one. `folders`
 * holds pairs of an old path and its new one. What Lumen can't read stays as it
 * is: it begins without settings then.
 */
export function pageSettings(
  text: string,
  folders: readonly (readonly [string, string])[]
): string {
  let old: unknown;
  try {
    old = JSON.parse(text);
  } catch {
    return text;
  }
  if (!old || typeof old !== 'object' || Array.isArray(old)) return text;
  const names = new Map(
    folders.map(([from, to]) => [fingerprint(from), fingerprint(to)])
  );
  const values = new Map<string, unknown>(Object.entries(old));
  for (const [key, value] of Object.entries(old)) {
    if (REVIEW.test(key)) values.set(key, 'on');
    const [, name, folder] = OF_A_FOLDER.exec(key) ?? [];
    const next = folder && names.get(folder);
    if (!next || next === folder) continue;
    values.delete(key);
    values.set(name + next, value);
  }
  return JSON.stringify(Object.fromEntries(values), null, 2);
}
