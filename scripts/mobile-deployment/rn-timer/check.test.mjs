import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appChanged,
  MAIN,
  readApproval,
  refreshMain,
  requireHarmless,
} from './check.mjs';
import { APP, approvalFile } from './facts.mjs';
import { harmlessKind } from './paths.mjs';
import { importReasons, readImports, wordReasons } from './source.mjs';
import {
  CHECK,
  createRepository,
  LOCK,
  SCREEN,
} from './world.test-support.mjs';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

/** Commits files on a fresh repository and judges them against its start. */
function judge(t, files, { before = {} } = {}) {
  const repo = createRepository();
  t.after(repo.remove);
  const approved = repo.commit(before);
  const candidate = repo.commit(files);
  return () =>
    requireHarmless(repo.git, { approved, candidate, control: candidate });
}

const harmless = {
  'a changed screen': {
    [SCREEN]: `import { View } from 'react-native';\nexport const Total = () => <View />;\n`,
  },
  'a new screen, its test and a picture': {
    [`${APP}src/features/finance/New.tsx`]: `import { Ionicons } from '@expo/vector-icons';\n`,
    [`${APP}src/features/finance/New.test.tsx`]: `import { render } from '@testing-library/react-native';\nimport { New } from './New';\nrender(New);\n`,
    [`${APP}assets/new.png`]: PNG,
  },
  'a deleted file': { [`${APP}src/logic/finance/sum.ts`]: null },
  'the readme of the app': { [`${APP}README.md`]: 'New\n' },
  'another app': { 'apps/web/page.tsx': 'export default 1;\n' },
  'a package of another app': { 'bun.lock': LOCK('19.0.0', '17.0.0') },
};
for (const [name, files] of Object.entries(harmless))
  test(`passes: ${name}`, (t) => {
    assert.doesNotThrow(judge(t, files));
  });

const code = (text) => ({ [SCREEN]: `${text}\n` });
const refused = {
  'a change in ui/app.tsx': [
    { [`${APP}src/ui/app.tsx`]: 'export const App = 1;\n' },
    /ui\/app\.tsx: it is not on the harmless list/u,
  ],
  'a platform variant of ui/app': [
    { [`${APP}src/ui/app.ios.tsx`]: 'export const App = 1;\n' },
    /not on the harmless list/u,
  ],
  'a new file in an unknown folder': [
    { [`${APP}src/other/new.ts`]: 'export const a = 1;\n' },
    /src\/other\/new\.ts: it is not on the harmless list/u,
  ],
  'a harmless file with a new import': [
    code(`import * as Files from 'expo-file-system';`),
    /it imports expo-file-system/u,
  ],
  'an import of a file that is not harmless': [
    code(`import { signIn } from '../../logic/auth/signIn';`),
    /it loads .*logic\/auth\/signIn\.ts: it is not on the harmless list/u,
  ],
  'an import from outside the app': [
    code(`import page from '../../../../web/page';`),
    /from outside the app/u,
  ],
  'react-native as a whole': [
    code(`import * as Native from 'react-native';`),
    /takes react-native as a whole/u,
  ],
  'a dynamic import': [code(`const a = import('react');`), /not a plain/u],
  'a dynamic import after a dash': [
    code(`const a = 1-import('react');`),
    /not a plain/u,
  ],
  'a require call': [code(`const a = require('react');`), /require\(\)/u],
  'require under another name': [
    code(`const load = require\nload(1)`),
    /require\(\)/u,
  ],
  'require spelled with an escape': [
    code('const a = r\\u0065quire(1);'),
    /a hidden import/u,
  ],
  'a changed file that is re-exported from outside the list': [
    code(`export * from '../../logic/auth/signIn';`),
    /it loads/u,
  ],
  'a direct network call': [code(`fetch('/a');`), /direct network call/u],
  'a link': [code(`import { Linking } from 'react-native';`), /Linking/u],
  'a picture from an address': [
    code(`const source = { uri: address };`),
    /names uri/u,
  ],
  'a moved sign-in file': [
    {
      [`${APP}src/logic/auth/signIn.ts`]: null,
      [`${APP}src/features/finance/signIn.ts`]:
        'export const signIn = () => {};\n',
    },
    /logic\/auth\/signIn\.ts: it is not on the harmless list/u,
  ],
  'a test of the app itself': [
    { [`${APP}test/setup.ts`]: 'export const a = 1;\n' },
    /not on the harmless list/u,
  ],
  'a changed check script': [
    { [CHECK]: 'export const requireHarmless = () => {};\n' },
    /rn-timer\/check\.mjs: the build or the upload uses it/u,
  ],
  'a changed root file': [
    { 'metro.config.js': 'module.exports = {};\n' },
    /metro\.config\.js: the build/u,
  ],
  'a package of the app': [
    { 'bun.lock': LOCK('19.0.1', '16.0.0') },
    /changes a package of the app/u,
  ],
  'an unreadable lockfile': [{ 'bun.lock': '{' }, /unreadable/u],
  'a link in place of a screen': [
    { [SCREEN]: { link: '../../logic/auth/signIn.ts' } },
    /not a plain file/u,
  ],
  'a picture that is none': [
    { [`${APP}assets/new.png`]: 'text' },
    /not the picture/u,
  ],
};
for (const [name, [files, reason]] of Object.entries(refused))
  test(`stops: ${name}`, (t) => {
    assert.throws(judge(t, files), reason);
  });

test('stops: the old version had a connection that the new one lacks', (t) => {
  const file = `${APP}src/features/finance/Old.ts`;
  assert.throws(
    judge(
      t,
      { [file]: 'export const a = 1;\n' },
      { before: { [file]: `import * as Store from 'expo-secure-store';\n` } }
    ),
    /it imports expo-secure-store/u
  );
});

test('stops: a screen that takes a connected neighbour', (t) => {
  assert.throws(
    judge(t, code(`import { load } from './load';`), {
      before: {
        [`${APP}src/features/finance/load.ts`]: `import * as Store from 'expo-secure-store';\n`,
      },
    }),
    /it loads .*load\.ts: it imports expo-secure-store/u
  );
});

/** Each of these stops for one reason only, so every rule has its own test. */
const native = (names, use) =>
  `import { ${names} } from 'react-native';\n${use}\n`;
const single = {
  'its text names sign-in': [native('View', 'const a = signIn;')],
  'its text names authentication': [native('View', 'const a = auth;')],
  'its text names a sign-in secret': [native('View', 'const a = password;')],
  'its text names a sign-in token': [native('View', 'const a = accessToken;')],
  'its text names session': [native('View', 'const a = session;')],
  'its text names secure storage': [native('View', 'const a = keychain;')],
  'its text names the request layer': [native('View', 'const a = supabase;')],
  'its text names a direct network call': [native('View', "fetch('/a');")],
  'its text names src': [
    native('View', '<View src={name} />'),
    native('View', '<View src/**/={name} />'),
    native('View', 'const props = { src: name };'),
    native('View', '<View srcSet={name} />'),
  ],
  'its text names prefetch': [native('View', 'part.prefetch(name);')],
  'its text names getSize': [
    native('View', 'part.getSize(name);'),
    native('View', 'part.getSizeWithHeaders(name);'),
  ],
  'its text names url()': [
    native('View', 'const style = { background: `url(${name})` };'),
  ],
  'its text names an address': [
    native('View', "const link = 'https://example.com';"),
    native('View', "const link = scheme + '://' + name;"),
  ],
  'its text names uri': [native('View', 'const source = { uri: name };')],
  'its text names a web view': [native('View', "const name = 'WebView';")],
  'its text names Settings': [native('View', 'const a = Settings;')],
  'its text names Linking': [native('View', 'part.openURL(name);')],
  'its text names Share': [native('View', 'const a = Share;')],
  'its text names native modules': [native('View', 'const a = NativeModules;')],
  'its text names native events': [
    native('View', 'const a = DeviceEventEmitter;'),
  ],
  'its text names PermissionsAndroid': [
    native('View', 'const a = PermissionsAndroid;'),
  ],
  'its text names hidden access': [
    native('View', "const a = globalThis['a'];"),
    native('View', "const a = eval('a');"),
    native('View', "const a = self['a'];"),
    native('View', 'const a = self'),
    native('View', 'const a = self as unknown;'),
    native('View', "const a = part.constructor('a');"),
  ],
  'it uses Animated in an unlisted way': [
    native('Animated', '<Animated.Image />'),
    native('Animated', 'const Part = Animated;'),
    native('Animated', 'Animated.createAnimatedComponent(View);'),
  ],
  'it renames Animated': [native('Animated as Part', '<Part.View />')],
  'it takes createIconSet from @expo/vector-icons': [
    `import { createIconSet } from '@expo/vector-icons';\n`,
  ],
};
test('stops: every way to reach an address or the device', (t) => {
  const repo = createRepository();
  t.after(repo.remove);
  for (const [reason, texts] of Object.entries(single))
    for (const text of texts) {
      const candidate = repo.commit({ [SCREEN]: text });
      assert.throws(
        () =>
          requireHarmless(repo.git, {
            approved: repo.start,
            candidate,
            control: candidate,
          }),
        {
          name: 'Stop',
          message: `These changes need an approval:\n${SCREEN}: ${reason}`,
        },
        text
      );
    }
});

test('stops: every part of React Native that is not listed', () => {
  const reasons = (names) =>
    importReasons(SCREEN, `import { ${names} } from 'react-native';`, {
      within: () => [],
    });
  for (const name of [
    'Image',
    'ImageBackground',
    'ActionSheetIOS',
    'Alert',
    'AppRegistry',
    'Clipboard',
    'DevSettings',
    'Linking',
    'NativeModules',
    'PermissionsAndroid',
    'PushNotificationIOS',
    'Settings',
    'Share',
    'TurboModuleRegistry',
    'UIManager',
    'AnythingNew',
  ])
    for (const names of [name, `View, ${name}`, `${name} as View`])
      assert.deepEqual(reasons(names), [`it takes ${name} from react-native`]);
  assert.deepEqual(reasons('View, type ImageStyle, Text as Label'), []);
  assert.deepEqual(reasons('Animated'), []);
});

test('passes: self as a part of a word or of a text', () => {
  for (const text of ['selfUserId', "'u-self'", "'self-hosted'", "'self view'"])
    assert.deepEqual(wordReasons(SCREEN, `const a = ${text};`), [], text);
});

test('passes: listed animations', () => {
  assert.deepEqual(
    importReasons(
      SCREEN,
      `import { Animated, View } from 'react-native';\nAnimated.timing(new Animated.Value(1));\n<Animated.View />;\n`,
      { within: () => [] }
    ),
    []
  );
});

test('a connection stops however many files away it is', (t) => {
  const near = `${APP}src/features/finance/`;
  const before = {
    [`${near}Panel.tsx`]: `export { Row } from './Row';\n`,
    [`${near}Row.tsx`]: `import { load } from './load';\nimport { Panel } from './Panel';\n`,
    [`${near}load.ts`]: `import * as Store from 'expo-secure-store';\n`,
  };
  const change = code(`import { Panel } from './Panel';`);
  assert.throws(
    judge(t, change, { before }),
    /it loads .*load\.ts: it imports expo-secure-store/u
  );
  for (const [from, reason] of [
    ['../workspace/Switcher', /Switcher\.tsx: it is not on the harmless/u],
    ['../../ui/app', /app\.tsx: it is not on the harmless/u],
    ['../documents/documentEditHelpers', /Helpers\.ts: it is not on the/u],
  ])
    assert.throws(
      judge(t, change, {
        before: {
          ...before,
          [`${APP}src/features/workspace/Switcher.tsx`]: 'export {};\n',
          [`${APP}src/features/documents/documentEditHelpers.ts`]:
            'export {};\n',
          [`${near}Row.tsx`]: `import { a } from '${from}';\n`,
        },
      }),
      reason
    );
  // A circle of harmless files ends, and an approved picture part may stay.
  assert.doesNotThrow(
    judge(t, change, {
      before: {
        ...before,
        [`${near}Row.tsx`]: `import { Image } from 'react-native';\nimport { Panel } from './Panel';\n`,
      },
    })
  );
});

test('stops: a screen that takes a test, or a part that takes other data', (t) => {
  const near = `${APP}src/features/finance/`;
  const change = code(`import { Panel } from './Panel';`);
  const part = (from) => ({
    [`${near}Panel.tsx`]: `import values from '../../../../../${from}';\n`,
  });
  const colours = part('packages/ui/src/sorbet-tokens.json');
  assert.doesNotThrow(judge(t, change, { before: colours }));
  for (const from of ['packages/ui/src/other.json', 'metro.config.js'])
    assert.throws(
      judge(t, change, { before: part(from) }),
      /it loads .*Panel\.tsx: it imports .* from outside the app/u
    );
  // Only a loaded part may use that data; a changed one may not.
  assert.throws(judge(t, colours), /from outside the app/u);
  assert.throws(
    judge(t, code(`import { a } from './Panel.test';`), {
      before: { [`${near}Panel.test.tsx`]: 'export const a = 1;\n' },
    }),
    /it imports the test file .*Panel\.test\.tsx/u
  );
});

test('shared logic passes only when all it loads is harmless', (t) => {
  const shared = `${APP}src/logic/shared/`;
  const change = code(`import { fold } from '../../logic/shared/text';`);
  const text = (more = '') => ({
    [`${shared}text.ts`]: `import { trim } from './trim';\n${more}`,
    [`${shared}trim.ts`]: `import values from './values.json';\n`,
    [`${shared}values.json`]: '{ "a": 1 }\n',
  });
  assert.doesNotThrow(judge(t, change, { before: text() }));
  for (const before of [
    text('const store = AsyncStorage;\n'),
    { ...text(), [`${shared}trim.ts`]: 'const a = session;\n' },
    { ...text(), [`${shared}trim.ts`]: `fetch('/a');\n` },
    { ...text(), [`${shared}values.json`]: '{ "password": 1 }\n' },
  ])
    assert.throws(judge(t, change, { before }), /it loads .*shared/u);
  // A change of the shared file itself always needs an approval.
  assert.throws(
    judge(t, { [`${shared}text.ts`]: 'export {};\n' }, { before: text() }),
    /shared\/text\.ts: it is not on the harmless list/u
  );
});

test('stops: an executable file, a submodule and names that differ in case', (t) => {
  const repo = createRepository();
  t.after(repo.remove);
  const approved = repo.start;
  const check = (reason) => {
    const candidate = repo.run('rev-parse', 'HEAD');
    assert.throws(
      () =>
        requireHarmless(repo.git, { approved, candidate, control: candidate }),
      reason
    );
    repo.run('reset', '-q', '--hard', approved);
  };
  const add = (...entry) => {
    repo.run('update-index', '--add', '--cacheinfo', ...entry);
    repo.run('commit', '-q', '-m', 'change');
  };
  const blob = repo.run('rev-parse', `HEAD:${SCREEN}`);
  add(`100755,${blob},${SCREEN}`);
  check(/not a plain file/u);
  add(`160000,${approved},${APP}src/features/part.ts`);
  check(/not a plain file/u);
  add(`100644,${blob},${SCREEN.replace('Total', 'total')}`);
  check(/share the name/u);
});

test('stops: the approved commit is not an ancestor of the new one', (t) => {
  const repo = createRepository();
  t.after(repo.remove);
  const approved = repo.screen('Side');
  repo.run('reset', '-q', '--hard', repo.start);
  const candidate = repo.screen('Two');
  assert.throws(
    () =>
      requireHarmless(repo.git, { approved, candidate, control: candidate }),
    /not an ancestor/u
  );
  assert.throws(
    () =>
      requireHarmless(repo.git, {
        approved,
        candidate: 'f'.repeat(40),
        control: candidate,
      }),
    /cannot be read/u
  );
});

test('stops: the running workflow has a changed upload script', (t) => {
  const repo = createRepository();
  t.after(repo.remove);
  const candidate = repo.screen('Two');
  const control = repo.commit({ [CHECK]: 'export const a = 1;\n' });
  assert.throws(
    () =>
      requireHarmless(repo.git, { approved: repo.start, candidate, control }),
    /the running workflow uses it/u
  );
});

test('the approval is read from main and only from a change of its own', (t) => {
  const repo = createRepository();
  t.after(repo.remove);
  const { git, start } = repo;
  const file = approvalFile('android');
  const read = () => readApproval(git, 'android');
  assert.throws(read, /No commit is approved/u);

  const change = repo.approve(start);
  assert.deepEqual(read(), { approved: start, change });
  repo.approve(start, 'ios');
  assert.equal(read().change, change);
  // The other platform keeps its own approval.
  assert.equal(readApproval(git, 'ios').approved, start);

  const refuse = (content, reason, more = {}) => {
    const before = repo.run('rev-parse', 'HEAD');
    repo.commit({ [file]: content, ...more });
    assert.throws(read, reason);
    repo.run('reset', '-q', '--hard', before);
    repo.publish();
  };
  const good = repo.approval(start, 'android', { date: '2027-01-05' });
  refuse(good, /touched other files/u, { 'apps/web/page.tsx': '1\n' });
  refuse(`${good}note why\n`, /something other/u);
  refuse(good.replaceAll('\n', '\r\n'), /something other/u);
  refuse(repo.approval(start, 'ios'), /another platform/u);
  refuse(repo.approval(start, 'android', { date: '2027-02-30' }), /date/u);
  refuse(repo.approval(start, 'android', { commit: 'a'.repeat(40) }), /exist/u);
  refuse(
    repo.approval(start, 'android', { tree: 'a'.repeat(40) }),
    /tree does not belong/u
  );
  refuse({ link: 'ios' }, /not a plain file/u);

  // A commit that main does not hold.
  const side = repo.commit({ 'apps/web/page.tsx': '2\n' }, { publish: false });
  repo.run('reset', '-q', '--hard', 'refs/remotes/origin/main');
  refuse(repo.approval(side), /not on main/u);
});

test('a fetch shows a changed approval, and a failed fetch stops', (t) => {
  const repo = createRepository();
  t.after(repo.remove);
  repo.approve(repo.start);
  const next = repo.commit(
    { [approvalFile('android')]: null },
    { publish: false }
  );
  assert.equal(readApproval(repo.git, 'android').approved, repo.start);
  refreshMain(repo.git);
  assert.equal(repo.run('rev-parse', MAIN), next);
  assert.throws(() => readApproval(repo.git, 'android'), /No commit/u);
  repo.run('remote', 'set-url', 'origin', './missing');
  assert.throws(() => refreshMain(repo.git), /cannot be fetched/u);
});

test('only files that reach testers count as a change of the app', (t) => {
  const repo = createRepository();
  t.after(repo.remove);
  const last = repo.start;
  const changed = (files) => {
    const candidate = repo.commit(files);
    const found = appChanged(repo.git, last, candidate);
    repo.run('reset', '-q', '--hard', last);
    return found;
  };
  assert.equal(changed({ 'apps/web/page.tsx': '1\n' }), false);
  assert.equal(changed({ [`${APP}README.md`]: '1\n' }), false);
  assert.equal(changed({ [`${APP}src/ui/a.test.ts`]: '1\n' }), false);
  assert.equal(changed({ 'bun.lock': LOCK('19.0.0', '17.0.0') }), false);
  assert.equal(changed({ 'bun.lock': LOCK('19.0.1', '16.0.0') }), true);
  assert.equal(changed({ [SCREEN]: '1\n' }), true);
});

test('the harmless list holds screens, texts and pictures only', () => {
  const kind = (file) => harmlessKind(`${APP}${file}`);
  for (const file of [
    'src/features/finance/A.tsx',
    'src/features/finance/A.test.tsx',
    'src/ui/button.tsx',
    'src/l10n/vi.ts',
    'src/logic/finance/sum.ts',
    'src/preview/a.tsx',
  ])
    assert.equal(kind(file), 'code', file);
  assert.equal(kind('assets/a/b.webp'), 'image');
  for (const file of [
    'package.json',
    'app.config.ts',
    'index.ts',
    'assets/font.ttf',
    'assets/a.svg',
    'distribution/sign-store.sh',
    'src/data/request.ts',
    'src/features/a.js',
    'src/features/a.json',
    'src/features/a.d.ts',
    'src/features/__mocks__/a.ts',
    'src/features/workspace/A.tsx',
    'src/features/Workspace/A.tsx',
    'src/features/boards/TaskFormScreen.tsx',
    'src/features/tasks/MyTasksScreen.tsx',
    'src/features/habits/HabitFormScreen.tsx',
    'src/features/calendar/CalendarMonthStrip.tsx',
    'src/features/notifications/notificationRouting.ts',
    'src/features/documents/documentEditHelpers.ts',
    'src/ui/app.tsx',
    'src/ui/app/index.tsx',
    'src/logic/auth/a.ts',
    'src/logic/habits/builders.ts',
    'src/logic/workspace/a.ts',
    'src/logic/shared/a.ts',
    'test/a.test.ts',
  ])
    assert.equal(kind(file), null, file);
});

test('prose about imports is no import, unusual imports are', () => {
  for (const text of [
    '// import the exact file, then import again.',
    `const a = { import: 1, label: 'Import' };`,
    `const text = 'import {count} users';`,
    '// These screens require a workspace.',
    `import { a } from 'react';\n// import more later`,
  ])
    assert.deepEqual(readImports(text).problems, [], text);
  for (const text of [
    `import/**/{ a } from 'x';`,
    `import a = require('x');`,
    `import { a as "b" } from 'x';`,
    'import.meta.url',
    'import(`x`)',
    `export/**/* from 'x';`,
    `export { a } /**/ from 'x';`,
    `require?.('x')`,
    `(0, require)('x')`,
    `-require('x')`,
  ])
    assert.notDeepEqual(readImports(text).problems, [], text);
});
