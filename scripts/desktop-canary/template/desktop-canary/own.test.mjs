import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { assertOwn, NIGHTLY } from './own.mjs';
import { APPS, CANARY } from './rule.mjs';

const APP = join(import.meta.dirname, '../../apps/desktop/app');
// The source here may be the Nightly's or one that `make.mjs` has changed.
const source = (file) => readFileSync(join(APP, 'src/main', file), 'utf8');
const plain = (text) => text.replace(/\): string \{/gu, ') {');
const { data } = APPS[CANARY];
const ofCanary = (text) =>
  text
    .replaceAll(NIGHTLY.id, CANARY)
    .replaceAll(NIGHTLY.data, data)
    .replaceAll(`'${NIGHTLY.switched}'`, `'${data} Test'`);
const allCode = () =>
  readdirSync(join(APP, 'src/main'), { recursive: true })
    .filter((file) => file.endsWith('.ts'))
    .map(source);
const canary = () => ({
  info: {
    CFBundleIdentifier: CANARY,
    CFBundleURLTypes: [{ CFBundleURLSchemes: [CANARY] }],
  },
  config: ofCanary(plain(source('config.ts'))),
  main: source('main.ts'),
  code: allCode(),
  files: [
    'assets/app-icons/canary/dark.png',
    'dist/pages/index.html',
    'dist/pages/list.json',
    'dist/pages/apps.json',
  ],
});
const refused = (change, message) => {
  const app = canary();
  change(app);
  assert.throws(() => assertOwn(CANARY, app), { message });
};

test('the data folder of Canary is not that of the Nightly', () => {
  const names = assertOwn(CANARY, canary());
  assert.equal(names.data, 'Tuturuuu Canary');
  assert.notEqual(names.data, NIGHTLY.data);
  assert.equal(names.switched, 'Tuturuuu Canary Test');
});

test('the names of the Nightly are the ones it has', () => {
  const config = source('config.ts');
  if (config.includes(CANARY)) return;
  assert.ok(config.includes(`export const DATA_NAME = '${NIGHTLY.data}';`));
  assert.ok(
    config.includes(`const SWITCHED_DATA_NAME = '${NIGHTLY.switched}';`)
  );
  assert.ok(config.includes(`export const BUNDLE_ID = '${NIGHTLY.id}';`));
  assert.ok(
    config.includes(`export const PROTOCOL_SCHEME = '${NIGHTLY.link}';`)
  );
});

test('one shared name is enough to refuse the app', () => {
  for (const name of [NIGHTLY.data, NIGHTLY.data.toUpperCase()])
    refused((app) => {
      app.config = app.config.replace(`'${data}'`, `'${name}'`);
    }, 'Shared with the Nightly: data');
  refused((app) => {
    app.config = app.config.replace(
      `PROTOCOL_SCHEME = '${CANARY}'`,
      `PROTOCOL_SCHEME = '${NIGHTLY.link}'`
    );
    app.info.CFBundleURLTypes = [{ CFBundleURLSchemes: [NIGHTLY.link] }];
  }, 'Shared with the Nightly: link');
  refused((app) => {
    app.config = app.config.replace(
      `BUNDLE_ID = '${CANARY}'`,
      `BUNDLE_ID = '${NIGHTLY.id}'`
    );
    app.info.CFBundleIdentifier = NIGHTLY.id;
  }, 'Shared with the Nightly: id');
});

test('a start with a switch shares its folder with nobody', () => {
  const named = (name) => (app) => {
    app.config = app.config.replace(
      `SWITCHED_DATA_NAME = '${data} Test'`,
      `SWITCHED_DATA_NAME = '${name}'`
    );
  };
  refused(named(NIGHTLY.switched), 'Shared with the Nightly: switched');
  for (const name of [data, data.toUpperCase(), NIGHTLY.data, 'Tuturuuu'])
    refused(
      named(name),
      'A start with a switch reaches the folder of a person'
    );
  refused(named('Tuturuuu Other'), 'Another name: switched');
});

test('the app has to use the name that it carries', () => {
  refused((app) => {
    app.main = app.main.replace(
      'app.setName(name);',
      `app.setName('${NIGHTLY.data}');`
    );
  }, 'Not exactly once in the app: app.setName(name);');
  refused((app) => {
    app.config = app.config.replace('? DATA_NAME :', `? '${NIGHTLY.data}' :`);
  }, 'The packed app takes its data folder from elsewhere');
  // Each start would then be the person's own.
  refused((app) => {
    app.main = app.main.replace(' || isPlainStart(process);', ' || true;');
  }, 'Not exactly once in the app: const isPlain = !app.isPackaged || isPlainStart(process);');
  refused((app) => {
    app.config += `export const DATA_NAME = '${data}';\n`;
  }, 'Not exactly one DATA_NAME');
  refused(
    (app) => app.code.push(`app.setName('${NIGHTLY.data}');`),
    'Another place gives the app a name'
  );
  refused(
    (app) => app.code.push(`app.setPath("userData", folder);`),
    'Another place gives the app a data folder'
  );
});

test('icons of another version and missing pages are refused', () => {
  refused(
    (app) => app.files.push('assets/app-icons/nightly/dark.png'),
    'The icons are not those of Canary'
  );
  refused((app) => app.files.shift(), 'The icons are not those of Canary');
  const plain = 'assets/app-icons/plain/dark.png';
  const both = canary();
  both.files.push(plain);
  assert.ok(assertOwn(CANARY, both));
  refused((app) => {
    app.files[0] = plain;
  }, 'The icons are not those of Canary');
  refused((app) => app.files.pop(), 'The pages are missing: apps.json');
});
