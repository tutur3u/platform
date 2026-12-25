import assert from 'node:assert/strict';
import {
  cpSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3-multiple-ciphers';
import { copyLumen } from '../src/main/takeover/copy.ts';
import { compareDatabases } from '../src/main/takeover/databases.ts';
import {
  aHome,
  aLumen,
  onAMac,
  PROJECT,
  pictureOf,
  sha,
} from './takeover-help.ts';

type Rows = Record<string, string>;
const SECOND = join('projects', PROJECT);
const NONE = {
  'default.ask.provider': 'off',
  'default.generate.provider': 'off',
};
const ONLINE = {
  'default.ask.model': 'gpt-6-luna',
  'default.ask.provider': 'openai',
};
const HERE = {
  'default.ask.model': 'gemma4:12b',
  'default.ask.provider': 'ollama',
};
const under = (start: string, rows: Rows): Rows =>
  Object.fromEntries(
    Object.entries(rows).map(([key, value]) => [start + key, value])
  );
const forAll = (rows: Rows) => under('ai.default.', rows);
/** As Lumen marks a project that follows the choices for all. */
const follows = (rows: Rows) => ({
  'ai.scope.models': `default:${JSON.stringify(Object.entries(rows).sort())}`,
});

function aCopy(t: test.TestContext) {
  const home = aHome(t);
  const from = aLumen(home);
  mkdirSync(join(home, 'app'));
  const place = join(home, 'app/data');
  let copies = 0;
  /** The settings of a project that say something about models. */
  const settings = (folder: string): Rows => {
    const file = join(home, `look-${++copies}`);
    cpSync(join(folder, 'lumen.db'), file);
    const db = new Database(file);
    const rows = db
      .prepare("SELECT substr(key, 9), value FROM meta WHERE key LIKE '%.%'")
      .raw()
      .all() as [string, string][];
    db.close();
    return Object.fromEntries(
      rows.filter(([key]) =>
        /^(?:ai\.(?:default|scope)|default|local|embeddings)\./.test(key)
      )
    );
  };
  const choose = (part: string, rows: Rows) => {
    const db = new Database(join(from, part, 'lumen.db'));
    db.exec("DELETE FROM meta WHERE key GLOB 'setting.[adel]*'");
    const add = db.prepare('INSERT INTO meta VALUES (?, ?)');
    for (const [key, value] of Object.entries(rows))
      add.run(`setting.${key}`, value);
    db.close();
  };
  const copy = (given = from) => {
    const to = join(home, `app/made-${++copies}`);
    const before = pictureOf(from);
    const { at } = copyLumen({ from: given, to, place });
    assert.deepEqual(pictureOf(from), before);
    return { to, at };
  };
  return { home, from, place, choose, copy, settings };
}

test('no question in a copy goes to a model elsewhere', onAMac, (t) => {
  const { choose, copy, settings } = aCopy(t);
  // As in Lumen: the first project and the second follow the choices for all.
  const own = { ...ONLINE, 'default.suggest.provider': 'google' };
  choose('', { ...own, ...follows(own), ...forAll(own) });
  choose(SECOND, follows({}));
  const first = copy().to;
  // The mark fits the new rows, or Lumen took them for choices of its own.
  assert.deepEqual(settings(first), {
    ...{ ...NONE, ...follows(NONE), ...forAll(NONE) },
  });
  assert.deepEqual(settings(join(first, SECOND)), {
    ...NONE,
    ...follows(NONE),
  });

  // A project with choices of its own, and one that nobody has asked yet.
  choose('', {});
  choose(SECOND, { ...ONLINE, 'ai.scope.models': 'own' });
  const second = copy().to;
  assert.deepEqual(settings(second), NONE);
  const mark = { 'ai.scope.models': 'own' };
  assert.deepEqual(settings(join(second, SECOND)), { ...NONE, ...mark });

  // Lumen has settled what counts for all, and that was no model.
  choose('', { 'ai.main': 'id', ...follows({}) });
  assert.deepEqual(settings(copy().to), {
    ...{ ...NONE, ...follows(NONE), ...forAll(NONE) },
  });
});

test('only a model on this Mac stays for questions', onAMac, (t) => {
  const { choose, copy, settings } = aCopy(t);
  const address = (url: string) => ({ 'local.ollama.baseURL': url });
  const stays = (rows: Rows, all: Rows = rows) => {
    choose('', { ...rows, ...forAll(all) });
    const found = settings(copy().to);
    return ['', 'ai.default.'].map(
      (start) => found[`${start}default.ask.provider`] !== 'off'
    );
  };
  for (const url of [
    ...['http://localhost:11434/v1', 'http://127.0.0.1:1/v1'],
    ...['http://[::1]:11434/v1'],
  ])
    assert.deepEqual(stays({ ...HERE, ...address(url) }), [true, true], url);
  assert.deepEqual(stays(HERE), [true, true]);
  // Each of the two places has an address of its own.
  const other = { ...HERE, ...address('http://192.168.1.9:11434/v1') };
  assert.deepEqual(stays(HERE, other), [true, false]);
  assert.deepEqual(stays(other, HERE), [false, true]);
  for (const url of ['http://localhost.example.com/v1', 'ftp://localhost', '?'])
    assert.deepEqual(stays({ ...HERE, ...address(url) }), [false, false], url);
  for (const model of ['gpt-oss:120b-cloud', 'glm-5:cloud', '', '../x'])
    assert.deepEqual(
      stays({ ...HERE, 'default.ask.model': model }),
      [false, false],
      model
    );
  // LM Studio can pass work on to another computer, and the data doesn't say so.
  const linked = { ...HERE, 'default.ask.provider': 'lmstudio' };
  assert.deepEqual(stays(linked), [false, false]);

  // Making entries has no model in any case, so the page suggests none.
  choose('', { ...HERE, 'default.generate.provider': 'google' });
  assert.deepEqual(settings(copy().to), {
    ...{ ...HERE, 'default.generate.provider': 'off' },
  });
});

const LINKED = { provider: 'lmstudio', model: 'qwen/qwen3.6-27b' };
const MINE = { provider: 'ollama', model: 'gemma4:12b' };
const ADDRESS = 'local.ollama.baseURL';
const FAR = 'http://192.168.1.9:11434/v1';
/** What must not stay, with the address of Ollama. */
const NOT_HERE: [name: string, choice: typeof MINE, address?: string][] = [
  ['LM Studio', LINKED],
  ['Ollama on another computer', MINE, FAR],
  ['Ollama in its cloud', { ...MINE, model: 'gpt-oss:120b-cloud' }],
  ['a model on the internet', { provider: 'google', model: 'made-up' }],
];
for (const job of ['default.suggest', 'default.connect', 'embeddings']) {
  const rowsFor = (choice: typeof MINE, address?: string): Rows => ({
    ...HERE,
    [`${job}.provider`]: choice.provider,
    [`${job}.model`]: choice.model,
    ...(address && { [ADDRESS]: address }),
  });
  const isSearch = job === 'embeddings';
  const group = isSearch ? 'index' : 'models';
  /** Only the choices of this job, wherever they are. */
  const only = (rows: Rows) =>
    Object.fromEntries(
      Object.entries(rows).filter(([key]) => key.includes(`${job}.`))
    );
  const gone: Rows = isSearch ? { 'embeddings.provider': 'off' } : {};

  for (const [name, choice, address] of NOT_HERE)
    test(`${name} doesn't stay for ${job}`, onAMac, (t) => {
      const { choose, copy, settings } = aCopy(t);
      const rows = rowsFor(choice, address);
      const own = {
        ...rows,
        'ai.scope.models': 'own',
        'ai.scope.index': 'own',
      };
      // In the first project, in the second one, and for all.
      choose('', own);
      choose(SECOND, {});
      assert.deepEqual(only(settings(copy().to)), gone);
      choose('', {});
      choose(SECOND, own);
      assert.deepEqual(only(settings(join(copy().to, SECOND))), gone);
      choose('', { 'ai.main': 'id', ...forAll(rows) });
      choose(SECOND, { [`ai.scope.${group}`]: 'default:[]' });
      const { to } = copy();
      assert.deepEqual(only(settings(to)), forAll(gone));
      // The second project still goes by what counts for all.
      const second = settings(join(to, SECOND));
      assert.deepEqual(only(second), {});
      if (isSearch) assert.equal(second['ai.scope.index'], 'default:[]');
    });

  test(`a model on this Mac stays for ${job}`, onAMac, (t) => {
    const { choose, copy, settings } = aCopy(t);
    const stays = (rows: Rows) => {
      const of = Object.entries(rows).sort();
      const mark = {
        'ai.main': 'id',
        [`ai.scope.${group}`]: `default:${JSON.stringify(
          of.filter(([key]) => key.startsWith('embeddings') === isSearch)
        )}`,
      };
      choose('', { ...rows, ...mark, ...forAll(rows) });
      const found = settings(copy().to);
      assert.deepEqual(only(found), only({ ...rows, ...forAll(rows) }));
      return found;
    };
    for (const address of [undefined, 'http://localhost:11434/v1'])
      stays(rowsFor(MINE, address));
    stays(HERE);
    if (!isSearch) return;
    for (const provider of ['builtin', 'off']) {
      const consent = { 'embeddings.builtin.consent': 'true' };
      const rows = { 'embeddings.provider': provider, ...consent };
      assert.deepEqual(
        stays(rows)['ai.scope.index'],
        `default:${JSON.stringify(Object.entries(rows).sort())}`
      );
    }
  });
}

test('a first project goes on following what counts for all', onAMac, (t) => {
  const { choose, copy, settings } = aCopy(t);
  const consent = { 'embeddings.builtin.consent': 'true' };
  const rows = {
    ...consent,
    'embeddings.model': LINKED.model,
    'embeddings.provider': LINKED.provider,
  };
  const mark = (of: Rows) => ({
    'ai.scope.index': `default:${JSON.stringify(Object.entries(of).sort())}`,
  });
  choose('', { 'ai.main': 'id', ...rows, ...mark(rows), ...forAll(rows) });
  const found = settings(copy().to);
  const kept = { ...consent, 'embeddings.provider': 'off' };
  assert.equal(found['ai.scope.index'], mark(kept)['ai.scope.index']);
  for (const start of ['', 'ai.default.'])
    assert.deepEqual(
      [`${start}embeddings.provider`, `${start}embeddings.model`].map(
        (key) => found[key]
      ),
      ['off', undefined]
    );
});

test('no address of a server on another computer comes along', onAMac, (t) => {
  const { choose, copy, settings } = aCopy(t);
  const servers = (ollama: string, studio: string) => ({
    [ADDRESS]: ollama,
    'local.lmstudio.baseURL': studio,
  });
  const near = servers('http://localhost:1/v1', 'http://127.0.0.1:2/v1');
  const far = servers(FAR, 'http://studio.local:1234/v1');
  // How Lumen uses a model is no address.
  const others = { 'local.guard': 'strict' };
  const found = (rows: Rows) => {
    choose('', { ...rows, ...others, ...forAll({ ...rows, ...others }) });
    choose(SECOND, { ...rows, ...others, 'ai.scope.models': 'own' });
    const { to } = copy();
    const all = { ...settings(to), ...under('2.', settings(join(to, SECOND))) };
    return Object.fromEntries(
      Object.entries(all).filter(([key]) => key.includes('local.'))
    );
  };
  const everywhere = (rows: Rows) => ({
    ...{ ...rows, ...forAll(rows), ...under('2.', rows) },
  });
  assert.deepEqual(found(near), everywhere({ ...near, ...others }));
  assert.deepEqual(found(far), everywhere(others));
});

test('a copy with any other model is refused', onAMac, (t) => {
  const { home, from, choose, copy, place } = aCopy(t);
  const rows = { ...ONLINE, 'default.connect.provider': 'google' };
  const more = {
    'embeddings.model': 'made-up',
    'embeddings.provider': 'google',
    'local.ollama.baseURL': FAR,
  };
  choose('', { ...rows, ...more, ...follows(rows), ...forAll(more) });
  const { to, at } = copy();
  const changes = [{ id: 'own', path: join(place, 'uploads/plan.zip') }];
  let looks = 0;
  const passes = (sql = '') => {
    looks += 1;
    const [old, now] = [join(home, `old-${looks}`), join(home, `now-${looks}`)];
    cpSync(join(from, 'lumen.db'), old);
    cpSync(join(to, 'lumen.db'), now);
    const db = new Database(now);
    db.exec(sql);
    db.close();
    return compareDatabases(old, now, changes, at);
  };
  assert.equal(passes(), true);
  const put = 'INSERT OR REPLACE INTO meta VALUES';
  for (const start of ['setting.', 'setting.ai.default.'])
    for (const job of ['ask', 'generate', 'suggest', 'connect']) {
      const key = `${start}default.${job}`;
      assert.equal(passes(`${put} ('${key}.provider', 'openai')`), false, key);
      assert.equal(passes(`${put} ('${key}.model', 'gpt-6-luna')`), false, key);
      const gone = `DELETE FROM meta WHERE key = '${key}.provider'`;
      const isNone = ['ask', 'generate'].includes(job);
      assert.equal(passes(gone), !isNone, key);
    }
  for (const start of ['', 'ai.default.'])
    for (const [key, value] of Object.entries(more))
      assert.equal(
        passes(`${put} ('setting.${start}${key}', '${value}')`),
        false,
        start + key
      );
  for (const key of ['ai.scope.models', 'default.connect.provider'])
    assert.equal(passes(`${put} ('setting.${key}', 'own')`), false, key);
});

const LIMIT = '{"maxCostUsd":0.5}';
const ONE = '66666666-2222-4333-8444-555555555555';

test(
  'a limit on spending and the look before adding come along',
  onAMac,
  (t) => {
    const { home, from, place, copy } = aCopy(t);
    const file = join(from, 'preferences.json');
    const populate = (folder: string, start = '') =>
      `${start}lumen.populate.settings.${sha(folder)}`;
    const inside = `project.${PROJECT}.`;
    const elsewhere = populate('/somewhere/else');
    const others = { 'lumen.theme': 'dark', [`${inside}lumen.look`]: 'Bếp ăn' };
    writeFileSync(
      file,
      JSON.stringify({
        ...others,
        [populate(from)]: LIMIT,
        [populate(join(from, SECOND), inside)]: LIMIT,
        // From a time when the data lay where the copy goes.
        [populate(place)]: '{"maxCostUsd":0}',
        [elsewhere]: '{}',
        'lumen.review': 'off',
        [`${inside}lumen.review`]: 'off',
        [`project.${ONE}.lumen.review`]: 'on',
      })
    );
    const read = (to: string) =>
      JSON.parse(readFileSync(join(to, 'preferences.json'), 'utf8'));
    const wanted = {
      ...others,
      [populate(place)]: LIMIT,
      [populate(join(place, SECOND), inside)]: LIMIT,
      [elsewhere]: '{}',
      'lumen.review': 'on',
      [`${inside}lumen.review`]: 'on',
      [`project.${ONE}.lumen.review`]: 'on',
    };
    assert.deepEqual(read(copy().to), wanted);

    // Lumen's folder can be known by a path with a link in it.
    const link = join(home, 'link');
    symlinkSync(from, link);
    writeFileSync(file, JSON.stringify({ [populate(link)]: LIMIT }));
    assert.deepEqual(read(copy(link).to), { [populate(place)]: LIMIT });

    // What Lumen can't read stops no copy.
    for (const text of ['{"lumen.', '[]', 'null', '']) {
      writeFileSync(file, text);
      const { to } = copy();
      assert.equal(readFileSync(join(to, 'preferences.json'), 'utf8'), text);
    }
  }
);
