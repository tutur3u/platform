// What the trials press and read in each version, against the words of the app.
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { rowWords } from '../desktop-canary/signed-use/steps.mjs';
import { copiedApp } from './app-copy.mjs';
import { appTest } from './app-fixture.mjs';
import { createUnopened, remainsUnopened } from './empty-project.mjs';
import { reachDownload } from './proof.mjs';
import { settingsFirst } from './settings.mjs';
import { EARLIER, NEWER, shownBy } from './shown.mjs';

test('model settings come first and every page must load without an error', async () => {
  const visit = async (
    fault,
    ready = true,
    cold = true,
    modelRows = ['OpenAI'],
    afterReady = modelRows
  ) => {
    const seen = [];
    let running = false;
    let reads = 0;
    const started = {
      hands: (...args) => {
        seen.push(args.at(-1));
        return true;
      },
      shows: () => !seen.includes('^Close$'),
      hasOnly: (content, gone) => {
        assert.match('This page stopped working', new RegExp(gone));
        if (seen.at(-1) === '^AI models and keys$' && !fault) {
          assert.ok(running);
          if (reads++ > 0) modelRows = afterReady;
          return (
            modelRows.some((row) => new RegExp(content).test(row)) &&
            !modelRows.some((row) => new RegExp(gone).test(row))
          );
        }
        assert.notEqual(content, seen.at(-1));
        return seen.at(-1) !== fault;
      },
    };
    await settingsFirst(
      started,
      'App',
      assert.ok,
      assert.ok,
      async (seconds) => {
        assert.equal(seconds, 120);
        assert.deepEqual(seen, ['Settings…', '^AI models and keys$']);
        running = ready;
        return ready;
      },
      () => cold
    );
    return seen;
  };
  for (const rows of [
    ['Keys'],
    [
      'Keys',
      'The list of your keys can’t be read, so no key is used and none can be changed.',
    ],
    ['OpenAI', 'The list of your keys can’t be read'],
    ['OpenAI', 'Tuturuuu couldn’t open the local data.'],
    ['OpenAI', 'This page stopped working'],
  ])
    await assert.rejects(visit(null, true, true, rows), /stopped working/);
  await assert.rejects(
    visit(
      null,
      true,
      true,
      ['OpenAI'],
      ['OpenAI', 'This page stopped working']
    ),
    /stopped after startup/
  );
  const path = await visit();
  assert.equal(path.at(-1), '^Close$');
  const pages = path.slice(1, -1);
  assert.equal(new Set(pages).size, 8);
  for (const page of pages)
    await assert.rejects(visit(page), /stopped working/);
  await assert.rejects(visit(null, true, false), /already running/);
  await assert.rejects(visit(null, false), /expected engine/);
});

appTest('the trial finds every English Settings control and row', async () => {
  const app = (path) =>
    readFileSync(join(copiedApp(), 'apps/desktop/app', path), 'utf8');
  const ui = (file) => app('pages/src/ui/' + file);
  const names = [
    ui('app/texts/frame.ts'),
    ui('app/texts/lumen-rows.ts'),
    ui('i18n/en-settings.ts'),
    ui('i18n/en.ts'),
  ].join('\n');
  const rows = [
    names,
    ui('app/settings/activity-settings.tsx'),
    ui('app/settings/engine-page.tsx'),
    ui('app/texts/models.ts'),
    app('pages/src/secrets/store.ts'),
  ].join('\n');
  const labels = [...names.matchAll(/: '([^'\n]+)'/gu)].map(
    ([, value]) => value
  );
  const find = (pattern) =>
    labels.some((label) => new RegExp(pattern).test(label));
  const controls = [];
  await settingsFirst(
    {
      shows: (name) => !controls.includes('^Close$') && find(name),
      hands(verb, name, item) {
        if (verb === 'menu')
          return (
            item === 'Settings…' &&
            app('src/main/strings.ts').includes("settings: 'Settings'")
          );
        controls.push(name);
        return find(name);
      },
      hasOnly(content, gone) {
        for (const error of gone.split('|'))
          assert.ok(rows.includes(error), error);
        assert.ok(rows.includes(content.replace(/^\^|\$$/gu, '')), content);
        return true;
      },
    },
    'Tuturuuu',
    assert.ok,
    assert.ok,
    async () => true,
    () => true,
    NEWER.settings
  );
  assert.equal(controls.length, NEWER.settings.length + 1);
  assert.equal(controls.at(-1), '^Close$');
  assert.ok(
    ui('app/settings/index.tsx').includes("aria-label={t('app.close')}")
  );
  assert.ok(names.includes("'app.close': 'Close'"));
});

appTest('the trial knows that the window of this app starts the engine', () => {
  const main = readFileSync(
    join(copiedApp(), 'apps/desktop/app/src/main/main.ts'),
    'utf8'
  );
  assert.equal(NEWER.startsEngine, main.includes('keepReady(lumen, '));
  // In the earlier versions, a page has to start it.
  assert.equal(EARLIER.startsEngine, undefined);
});

appTest('the trial matches menu, planner, forms and upgrade text', () => {
  const read = (path) => readFileSync(join(import.meta.dirname, path), 'utf8');
  const trial = [
    'use.mjs',
    'made-up.mjs',
    'ask.mjs',
    'shown.mjs',
    '../desktop-canary/signed-use/mac.mjs',
  ]
    .map(read)
    .join('\n');
  for (const [file, labels] of Object.entries({
    'src/main/strings.ts': [
      'Go',
      'Mira',
      'Apps',
      'Tasks',
      'Before you use this new version',
      'Quit',
      'Go on',
      'Settings…',
      'Open this link in your browser?',
      'Cancel',
    ],
    'src/main/this-mac/message-text.ts': [
      'Start on this Mac',
      'File',
      'Remind me to export',
      'Go back to a copy…',
      'Use the copy last changed',
    ],
    'src/page/text.ts': [
      'Nothing planned today',
      'New list',
      'Add a task',
      'Add a subtask',
    ],
    'src/main/lock/text.ts': ['Not Now'],
    'src/shared/updates-text.ts': [
      'Updates',
      'Install now',
      'Install updates',
      'On next quit',
      'Ask first',
    ],
    'pages/src/ui/app/texts/models.ts': ['Key saved', 'Connected'],
    'pages/src/ui/app/texts/forms.ts': [
      'Forms',
      'Form title',
      'New form',
      'Saved on this Mac',
    ],
    'pages/src/ui/app/texts/lumen-rows.ts': ['Projects'],
    'pages/src/ui/app/texts/chat.ts': [
      'Ask a question',
      'Chat needs an AI model on this Mac',
      'Memory',
      'Send',
      'Show how',
    ],
    'pages/src/ui/app/texts/chat-box.ts': [
      'Download a model',
      'Mira needs a model to answer.',
    ],
    'pages/src/ui/routes/forms/side-texts.ts': ['No forms yet'],
    'pages/src/ui/i18n/en.ts': ['Close'],
  })) {
    const text = readFileSync(
      join(copiedApp(), 'apps/desktop/app', file),
      'utf8'
    );
    for (const label of labels) {
      // The trials write a full stop as a pattern.
      assert.ok(trial.replaceAll('\\\\.', '.').includes(label), label);
      assert.ok(
        text.includes(
          "'" +
            label.replace(/…$/u, '') +
            (label === 'Nothing planned today' ? '.' : '') +
            "'"
        ),
        file + ' ' + label
      );
    }
  }
  // This page says that keys cannot be saved, and then offers nothing for it.
  const models = readFileSync(
    join(copiedApp(), 'apps/desktop/app/pages/src/ui/app/texts/models.ts'),
    'utf8'
  );
  for (const words of [
    'Saving, changing and removing keys isn’t available in this version.',
    'Add a key for',
  ]) {
    assert.ok(
      read('made-up.mjs').replaceAll('\\\\.', '.').includes(`'^${words}`)
    );
    assert.ok(models.includes(`'${words}`), words);
  }
  // The private chat is not Go > Chat, which would open the team chat.
  assert.deepEqual(EARLIER.menu, ['Go', 'Lumen']);
  assert.deepEqual(NEWER.menu, ['Go', 'Mira']);
  assert.doesNotMatch(trial, /'Go', 'Chat'/u);
  assert.match(
    readFileSync(
      join(copiedApp(), 'apps/desktop/app/src/main/menu.ts'),
      'utf8'
    ),
    /label: text\.lumen,\s+enabled,\s+click: \(\) => actions\.open\('lumen'\)/u
  );
  assert.ok(
    readFileSync(
      join(copiedApp(), 'apps/desktop/app/src/main/this-mac/messages.ts'),
      'utf8'
    ).includes("'Newest copy for 1.0'")
  );
  // The app opens a tile only after a click that it saw itself.
  assert.match(read('made-up.mjs'), /await started\.openApp\('Forms'\);/u);
  // So is the choice that keeps updates away on the way back.
  assert.match(read('made-up.mjs'), /hands\('click', '\^Ask first\$'\)/u);
  assert.match(
    readFileSync(
      join(copiedApp(), 'apps/desktop/app/src/main/settings/table.ts'),
      'utf8'
    ),
    /afterClick: \[[^\]]*\.\.\.FOR_UPDATES/u
  );
  for (const source of [
    'settings.mjs',
    '../desktop-canary/signed-use/mac.mjs',
  ]) {
    assert.ok(read(source).includes("hands('press', '^Close$')"));
  }
});

test('a form in the list is found by its name with the time behind it', () => {
  const row = new RegExp(rowWords('Survey one'), 'u');
  assert.match('Survey one Changed at 10:41 PM', row);
  assert.match('Survey one', row);
  assert.doesNotMatch('No forms yet', row);
  const read = (name) => readFileSync(join(import.meta.dirname, name), 'utf8');
  assert.match(read('made-up.mjs'), /FORM_ROW = rowWords\(FORM\);/u);
  // Gone counts only in a list that has come and is empty.
  const use = read('use.mjs');
  assert.match(use, /shows\(FORM_ROW\), 'The form is lost'/u);
  assert.match(
    use,
    /shows\(NO_FORMS, 30\)[^;]+;\s+need\(started\.hasOnly\(NO_FORMS, FORM_ROW\)/u
  );
});

test('the menu records unexpected focus and still needs the link', () => {
  const link = 'Open its download page';
  const look = 'Look again';
  for (const [opening, keys, expected] of [
    [look, [link], true],
    [look, [look], false],
    [link, [], true],
    ['AXDialog', [link], true],
    ['other', [look, link], true],
    ['Show how', ['Ask a question'], false],
    ['unknown', [look, null], false],
    [null, [], false],
  ]) {
    const events = [];
    const tab = () => {
      events.push('Tab');
      return keys.shift();
    };
    const record = (name) => events.push(name);
    const tabs = keys.map(() => 'Tab');
    assert.equal(reachDownload(opening, tab, record), expected);
    if (opening && opening !== look) tabs.unshift(opening);
    assert.deepEqual(events, tabs);
  }
});

test('the question in 1.1.1 is sent with keys alone', () => {
  const read = (name) => readFileSync(join(import.meta.dirname, name), 'utf8');
  const source = read('ask.mjs');
  const keys = source.slice(
    source.indexOf('function sendWithKeys('),
    source.indexOf('/** Chat has to say that it needs a model')
  );
  assert.match(keys, /'key', TAB\)[^]*'\^Send\$'[^]*'key', RETURN\)/u);
  assert.doesNotMatch(keys, /'press'|'click'/u);
  // The link and "Look again" too. The box itself is one of macOS.
  const without = source.slice(
    source.indexOf('function firstWithoutModel('),
    source.indexOf('async function firstWithModel(')
  );
  assert.match(
    without,
    /'\^Show how\$'[^]*'\^Look again\$'[^]*key\(TAB\)[^]*'\^Open its download page\$'[^]*key\(RETURN\)[^]*'\^Cancel\$'[^]*'\^Open its download page\$'[^]*key\(TAB\)[^]*'\^Look again\$'[^]*key\(RETURN\)/u
  );
  assert.deepEqual(
    [...without.matchAll(/'(?:press|click)', '([^']+)'/gu)].map(([, it]) => it),
    ['^Show how$', '^Cancel$']
  );
  assert.ok(without.includes("picture('model-menu-focus')"));
  assert.match(source, /await until\(30, .*shows\(.*escaped\(ANSWER\).* 0\)/u);
  // Without a model first, and before any key is saved.
  const made = read('made-up.mjs');
  const fill = made.slice(made.indexOf('export async function fill('));
  const at = (words) => {
    assert.ok(fill.includes(words), words);
    return fill.indexOf(words);
  };
  assert.ok(
    at('askWithoutModel(started, older)') < at('answersOnPage(session, send)')
  );
  assert.ok(
    at('answersOnPage(session, send)') < fill.indexOf('await saveIt()')
  );
  assert.match(
    made,
    /const send = \(\) => askWithModel\(started, older\);\s+need\(await answersOnPage\(session, send\)/u
  );
});

test('each version is read by what it shows itself', () => {
  const of = (version, isNative = true) =>
    shownBy({ version, isNative, engine: '0.7.1' });
  for (const version of ['1.1.0', '1.1.1']) assert.equal(of(version), EARLIER);
  // The release itself and the private version after it.
  for (const version of ['1.1.2', '1.1.99']) assert.equal(of(version), NEWER);
  assert.equal(of('1.0.3', false).engine.version, '0.7.1');
  assert.ok(!of('1.0.3', false).isNewer);
  // This engine says no version, so the trial asks for what it does say.
  assert.equal(NEWER.engine.version, undefined);
  assert.equal(NEWER.engine.service, 1);
});

test('an unopened project stays listed without getting a replacement database', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'stable-empty-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const id = '11111111-1111-4111-8111-111111111111';
  const workspaceId = '22222222-2222-4222-8222-222222222222';
  const folder = join(home, 'projects', id);
  mkdirSync(folder, { recursive: true });
  const created = await createUnopened(home, async (method, path, body) => {
    assert.deepEqual(
      [method, path, body],
      ['POST', 'workspaces', { name: 'Garden', project: 'Seedlings' }]
    );
    return { status: 200, value: { id, workspaceId, name: body.project } };
  });
  assert.deepEqual(created, { id, workspaceId });
  const group = {
    id: workspaceId,
    name: 'Garden',
    projects: [{ id, name: 'Seedlings' }],
  };
  const check = (status, error, workspaces = [group], write = false) =>
    remainsUnopened(
      home,
      async (...args) => {
        if (args[1] === 'workspaces')
          return { status: 200, value: { workspaces } };
        assert.deepEqual(args, ['GET', 'collections', undefined, 30000, id]);
        if (write) writeFileSync(join(folder, 'new.db'), '');
        return { status, value: { error } };
      },
      created
    );
  const absent = 'project_database_unavailable';
  assert.equal(await check(409, absent), true);
  assert.equal(await check(409, absent, []), false);
  assert.equal(await check(409, absent, [{ ...group, projects: [] }]), false);
  assert.equal(await check(200, absent), false);
  assert.equal(await check(409, 'other'), false);
  assert.equal(await check(409, absent, [group], true), false);
});
