import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import type { Kind } from '../src/main/pages/view.ts';
import { APP_IDS, PART_IDS } from '../src/shared/apps/list.ts';
import { aModelsApp } from './ai-models-help.ts';
import { aLocalApp } from './local-models-help.ts';
import { type FakeContents, own, seen, session } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
session.fromPartition = () => own;
const { createPagesView } = await import('../src/main/pages/view.ts');
const { SETTINGS } = await import('../src/main/pages/apart.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');

/** Names that no list has, as one that somebody adds and forgets there. */
const LATER = [
  ...['models', 'keys', 'keys.view', 'Keys.add', 'MODELS.state'],
  ...['localModels', 'localModels.path', 'LocalModels.delete'],
];
const namesOf = async (t: TestContext) => [
  ...(await aModelsApp(t)).table.names,
  ...(await aLocalApp(t)).table.names,
];
const refused = { ok: false, why: 'failed' };

/** The page at this place, in an app that would answer every one of them. */
async function at(place: string, kind: Kind, names: readonly string[]) {
  const reached: string[] = [];
  let now = 0;
  const run = (name: string) => {
    reached.push(name);
    return { ok: true, value: name } as const;
  };
  const view = createPagesView({
    ...{ kind, colour: '#ffffff', passing: false },
    bridge: {
      version: '0.7.0',
      engine: () => null,
      isOpen: () => true,
      maySend: () => true,
      mayLetOut: async () => false,
    },
    own: createOwnCalls(
      [{ names: [...names, ...LATER], run }],
      () => true,
      // The limit for a script gone wild is tested elsewhere.
      () => (now += 1_000)
    ),
    leaves: () => true,
    openLink() {},
    toOld() {},
    moved() {},
    lost() {},
  });
  const contents = seen.contents.at(-1) as FakeContents;
  await view.show(place);
  const ask = (name: string) =>
    contents.ipc.handlers.get('pages:own')?.(
      { senderFrame: contents.mainFrame },
      name,
      {}
    );
  return { ask, reached, close: () => view.close() };
}

test('Settings reaches exactly the calls for models and keys', async (t) => {
  const names = await namesOf(t);
  const listed = SETTINGS.filter((name) =>
    /^(?:models|keys|localModels)/i.test(name)
  );
  assert.deepEqual([...listed].sort(), [...names].sort());
  const { ask, reached } = await at('/settings/models', 'settings', names);
  for (const name of names)
    assert.deepEqual(await ask(name), { ok: true, value: name }, name);
  for (const name of LATER) assert.deepEqual(await ask(name), refused, name);
  assert.deepEqual(reached, names);
});

test('no other page reaches one of them', async (t) => {
  const names = await namesOf(t);
  const apps = ['home', 'apps', 'notifications', 'team', ...APP_IDS];
  const places = ['/', ...[...apps, ...PART_IDS].map((app) => `/${app}`)];
  const pages: [string, Kind][] = places.map((place) => [place, 'apps']);
  pages.push(['/search', 'search']);
  for (const [place, kind] of pages) {
    const { ask, reached, close } = await at(place, kind, names);
    for (const name of [...names, ...LATER])
      assert.deepEqual(await ask(name), refused, `${place}: ${name}`);
    assert.deepEqual(reached, [], place);
    close();
  }
});

test('the page keeps nothing in the browser and has no field for a key', () => {
  const folder = new URL('../pages/src/ui/app/settings/', import.meta.url);
  const files = readdirSync(folder).filter((name) =>
    /^(?:local-|models?\b)/.test(name)
  );
  assert.deepEqual(files.sort(), [
    ...['local-download-choice.tsx', 'local-downloads.tsx'],
    ...['local-model-row.tsx', 'local-models-calls.ts'],
    ...['local-models.tsx', 'local-queries.ts', 'local-row.tsx'],
    ...['model-choice.tsx', 'model-jobs.tsx'],
    ...['model-keys.tsx', 'model-select.tsx', 'model-services.tsx'],
    ...['models-calls.ts', 'models.tsx'],
  ]);
  for (const file of files)
    assert.doesNotMatch(
      readFileSync(new URL(file, folder), 'utf8'),
      /localStorage|sessionStorage|indexedDB|caches|cookie|location|password/i,
      file
    );
});
