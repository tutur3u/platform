import { computerText } from './computer-text.mjs';
import { plannerText } from './planner-text.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RELEASE } from '../../desktop-stable/contract.mjs';
import { changeOnce } from '../../desktop-stable/make.mjs';
import { versionOf } from './identity.mjs';
import { withoutMacNotes } from './mac-notes.mjs';

const [input, target, digest, version, commit, ...extra] =
  process.argv.slice(2);
assert.equal(extra.length, 0);
assert.ok(['linux', 'win32'].includes(target));
assert.match(commit, /^[0-9a-f]{40}$/u);
const root = resolve(input);
const windows = target === 'win32';
const included = digest !== 'none';
const read = (file) => readFileSync(join(root, file), 'utf8');
const write = (file, source) => writeFileSync(join(root, file), source);
const template = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
function edit(file, ...pairs) {
  let source = read(file);
  for (const pair of pairs) source = changeOnce(source, pair, file);
  write(file, source);
}
const sha = (file) =>
  createHash('sha256')
    .update(readFileSync(join(root, file)))
    .digest('hex');
assert.ok(!existsSync(join(root, '../../../.git')));
const app = JSON.parse(read('package.json'));
assert.equal(app.productName, 'Tuturuuu');
assert.equal(app.version, RELEASE.version);
assert.ok(
  read('src/main/config.ts').includes(
    "PROTOCOL_SCHEME = 'com.tuturuuu.desktop'"
  )
);
assert.ok(read('src/main/key-window/key-apps.ts').includes('AI_KEYS_HERE'));
const program = windows ? 'engine/lumen.exe' : 'engine/lumen';
if (included) {
  assert.match(version, /^\d+\.\d+\.\d+$/u);
  assert.equal(sha(program), digest);
} else {
  assert.equal(version, 'none');
  for (const name of ['engine/lumen', 'engine/lumen.exe'])
    assert.ok(!existsSync(join(root, name)));
}
const build = 'src/shared/build.ts';
const metadata = read(build);
assert.ok(metadata.includes(commit));
if (included)
  edit(
    'engine/guardian.cjs',
    ["service.once('exit', () => {", "service.once('exit', (code) => {"],
    [
      'process.exit(closing ? 0 : 1);',
      'process.exit(closing ? 0 : code === 74 ? 74 : 1);',
    ]
  );
if (included && windows)
  edit('engine/guardian.cjs', [
    "const errors = openSync(log, 'w', 0o600);",
    `if (Object.keys(env).some(name => /^BUN_/iu.test(name))) throw new Error('Unexpected Bun variable');
const errors = openSync(log, 'w', 0o600);`,
  ]);
write(
  'src/main/beta-start.ts',
  template('beta-start.ts.txt')
    .replace('__TARGET__', target)
    .replace('__ENGINE__', digest)
    .replace('__GUARDIAN__', sha('engine/guardian.cjs'))
);
write('src/main/runtime-env.ts', template('runtime-env.ts.txt'));
// Only the Windows and Linux Beta stages run here. Let the system draw
// the caption buttons and expose the application menu above the content.
const curtain = 'src/main/lock/curtain.ts';
const lines = read(curtain).split('\n');
const hidden = "      titleBarStyle: 'hidden',";
assert.equal(lines.filter((line) => line === hidden).length, 1);
lines[lines.indexOf(hidden)] = "      titleBarStyle: 'default',";
write(curtain, lines.join('\n'));
const main = 'src/main/main.ts';
const before = read(main);
const oldGate = before.slice(
  before.indexOf('const refusedBy = async'),
  before.indexOf('/** One alarm for the timers of Track')
);
assert.match(oldGate, /\brefusal\(\s*\{/u);
assert.match(oldGate, /^const refused = \(\) => refusedBy\(\);$/mu);
edit(
  main,
  [
    "import { type Refusal, refusal, type run } from './this-mac/gate.ts';",
    "import type { Refusal } from './this-mac/gate.ts';\nimport { betaRefusal, engineRefusal, allowStart } from './beta-start.ts';",
  ],
  [
    '  if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);',
    '',
  ],
  [
    'function start(): void {',
    'function start(): void {\n  app.setAsDefaultProtocolClient(' +
      (windows
        ? "PROTOCOL_SCHEME, process.execPath, ['--']);"
        : 'PROTOCOL_SCHEME);'),
  ],
  [
    oldGate,
    'const refusedBy = async (_ask?: unknown) => betaRefusal();\nconst refused = () => refusedBy();\n',
  ],
  [
    "    process.platform === 'darwin',\n    lumenFolder()",
    '    true,\n    lumenFolder()',
  ],
  [
    '// The planner is only for the Mac so far.',
    '// Both desktop targets include the planner.',
  ],
  [
    'async function begin() {',
    `async function begin() {
  if (!(await allowStart(isPlain))) {
    app.exit(1);
    return;
  }`,
  ]
);
assert.equal(
  read(main).split('prepareLumen(() => appWindow, refused)').length,
  3
);
write(
  main,
  read(main).replaceAll(
    'prepareLumen(() => appWindow, refused)',
    included
      ? 'prepareLumen(() => appWindow, engineRefusal)'
      : '(null as LumenService | null)'
  )
);
write(
  'src/main/system-folders.ts',
  template('system-folders.ts.txt').replace(
    '__SESSION__',
    windows ? sha('windows-session.exe') : 'unavailable'
  )
);
if (windows) {
  // The link handler puts this word before the link, so that nothing after it
  // counts as a start option. Only one link of ours may follow it.
  edit(
    'src/main/plain-start.ts',
    [
      'import { commandLine,',
      "import { PROTOCOL_SCHEME } from './config.ts';\nimport { commandLine,",
    ],
    [
      '  if (argv.slice(1).some((word) =>',
      `  const words = argv.slice(1);
  if (platform === 'win32' && words[0] === '--')
    return words.length === 2 &&
      !!words[1]?.toLowerCase().startsWith(PROTOCOL_SCHEME + '://');
  if (words.some((word) =>`,
    ]
  );
  write('src/main/windows-storage.ts', template('windows-storage.ts.txt'));
  const put = 'src/main/put-file.ts';
  const mover = read(put);
  const parts = ['const run = (', '/**\n * Moves a file to its place, because'];
  for (const part of parts) assert.equal(mover.split(part).length, 2);
  const [from, to] = parts.map((part) => mover.indexOf(part));
  assert.ok(from < to);
  write(
    put,
    mover.slice(0, from) +
      template('windows-put.ts.txt') +
      '\n' +
      mover.slice(to)
  );
  edit(
    put,
    ["import { execFile } from 'node:child_process';\n", ''],
    ['  closeSync,\n  linkSync,', '  closeSync,\n  constants,\n  linkSync,'],
    [
      '  openSync,\n  renameSync,',
      '  openSync,\n  readFileSync,\n  renameSync,',
    ],
    [
      "  rmSync,\n} from 'node:fs';",
      "  rmSync,\n  writeFileSync,\n} from 'node:fs';\nimport { copyFile } from 'node:fs/promises';",
    ],
    ["'EPERM', 'ENOSYS']);", "'EPERM', 'ENOSYS', 'EISDIR']);"],
    [
      ` * Moves a file to its place, because Node's copy would lose the mark of a
 * download. False`,
      ' * Moves a file to its place with the mark of a download. False',
    ],
    [
      '  try {\n    return takeName(held, place);',
      '  // Before the first name, so the mark is there on every drive.\n  markDownload(held);\n  try {\n    return takeName(held, place);',
    ],
    [
      `    // Some disks keep no rights or times. Only the content has to be the same.
    await run('/bin/cp', '-p', held, partial).catch(() =>
      run('/usr/bin/cmp', '-s', held, partial)
    );
    await keepMark(held, partial);
`,
      '    await copyMarked(held, partial);\n',
    ]
  );
  assert.ok(!/child_process|\/usr\/bin|\/bin\//u.test(read(put)));
  // Only for a copy that could not get its mark. The rest keeps its own text.
  edit(
    'src/main/strings.ts',
    [
      "  later: 'Later',",
      `  noMarksBody:
    'This drive can’t keep the Windows download mark, so the file wasn’t saved there. Download it again and save it to a folder on this computer.',
  later: 'Later',`,
    ],
    [
      "  later: 'Để sau',",
      `  noMarksBody:
    'Ổ đĩa này không giữ được dấu mà Windows gắn cho tệp tải về, nên tệp chưa được lưu ở đó. Hãy tải lại tệp và lưu vào một thư mục trên máy tính này.',
  later: 'Để sau',`,
    ]
  );
  edit(
    'src/main/downloads.ts',
    [
      'import { type Place, placeAt, putFile }',
      'import { DriveWithoutMarks, type Place, placeAt, putFile }',
    ],
    [
      '    if (hasChosen) void tellNotSaved(window);\n    throw error;',
      '    if (hasChosen)\n      void tellNotSaved(window, error instanceof DriveWithoutMarks);\n    throw error;',
    ],
    [
      'async function tellNotSaved(window: BaseWindow): Promise<void> {',
      'async function tellNotSaved(\n  window: BaseWindow,\n  isWithoutMarks = false\n): Promise<void> {',
    ],
    [
      'const { notSavedTitle, notSavedBody } = appText;',
      'const { notSavedTitle, notSavedBody, noMarksBody } = appText;',
    ],
    [
      'detail: notSavedBody,',
      'detail: isWithoutMarks ? noMarksBody : notSavedBody,',
    ]
  );
  write(
    main,
    "import { secureStorage } from './windows-storage.ts';\n" + read(main)
  );
  edit(main, [
    '  if (!(await mayStart(',
    '  if (!(await secureStorage())) { app.exit(1); return; }\n  if (!(await mayStart(',
  ]);
  edit('src/main/config.ts', [
    "export const SESSION_PARTITION = 'persist:tuturuuu-desktop';",
    "export { sessionPartition } from './windows-storage.ts';",
  ]);
  for (const name of [
    'account-person',
    'chat/account',
    'home/start',
    'libraries/start',
    'main',
    'notices/start',
    'notifications/start',
    'profile/website',
    'settings/profile',
    'sign-in-cookie',
    'web-page',
  ]) {
    const file = 'src/main/' + name + '.ts';
    const use =
      name === 'web-page'
        ? 'partition: SESSION_PARTITION,'
        : 'session.fromPartition(SESSION_PARTITION)';
    edit(
      file,
      [use, use.replace('SESSION_PARTITION', 'sessionPartition()')],
      ['SESSION_PARTITION', 'sessionPartition']
    );
  }
  // Windows does not support opening a directory for fsync. Flush the
  // actual file with a writable handle before the atomic rename.
  edit('src/main/this-mac/disk.ts', [
    "function flush(path: string): void {\n  const file = openSync(path, 'r');",
    "function flush(path: string): void {\n  if (statSync(path).isDirectory()) return;\n  const file = openSync(path, 'r+');",
  ]);
}
write(main, "import './runtime-env.ts';\n" + read(main));
edit('src/main/lumen-start.ts', ['keychain: isPackaged,', 'keychain: false,']);
edit('src/main/updates/start.ts', [
  'export function startUpdates(host: Host): Updates {',
  "export function startUpdates(host: Host): Updates | null {\n  if (process.platform !== 'darwin') return null;",
]);
const ui = 'pages/src/ui/app/';
edit(
  ui + 'texts/frame.ts',
  [
    'This version can’t be updated from this page.',
    'Get new versions at tuturuuu.com/download.',
  ],
  [
    'Không thể cập nhật phiên bản này từ trang này.',
    'Tải phiên bản mới tại tuturuuu.com/download.',
  ],
  ["'appAbout.stable': 'Stable'", "'appAbout.stable': 'Beta'"],
  ["'appAbout.stable': 'Chính thức'", "'appAbout.stable': 'Beta'"]
);
edit(ui + 'settings/updates.tsx', [
  '<Channels channels={channels} {...part} />',
  '',
]);
if (!included) {
  write(
    ui + 'without-lumen.tsx',
    `import { useI18n } from '../i18n';
export default function WithoutLumen() {
  const { language } = useI18n();
  return <p role="status" className="p-4">{language === 'vi'
    ? 'Phiên bản này chưa có Lumen.'
    : "Lumen isn't included in this version yet."}</p>;
}
`
  );
  edit(ui + 'pages.ts', [
    `page: () => import('../routes/chat').then((it) => it.ChatPage),
    column: () => import('../routes/chat').then((it) => it.ChatColumn),`,
    "page: () => import('./without-lumen').then((it) => it.default),",
  ]);
  edit(
    ui + 'settings/list.ts',
    ...[
      'models',
      'activity-settings',
      'memory-settings',
      'projects',
      'datasets',
      'data',
      'history',
      'profile',
    ].map((name) => [
      "page: () => import('./" + name + "'),",
      "page: () => import('../without-lumen'),",
    ])
  );
}
const messages = 'src/main/this-mac/message-text.ts';
write(messages, plannerText(read(messages), windows ? 'Windows' : 'Linux'));
const changes = 'src/shared/news/changes.ts';
const news = withoutMacNotes(read(changes));
write(changes, news.source);
console.log('Left out news', news.left.map(({ id }) => id).join(' '));
if (included) {
  assert.equal(version, versionOf(windows ? 'windows-x64' : 'linux-x64'));
  write(
    'src/main/lumen/desktop-service.ts',
    changeOnce(
      template('desktop-service.ts.txt'),
      ["meta.version === '0.7.3'", `meta.version === '${version}'`],
      'desktop-service.ts.txt'
    )
  );
  const { adaptService, cleanWindowsEnvironment } =
    await import('./service.mjs');
  adaptService(edit, version);
  if (windows) cleanWindowsEnvironment(edit);
}
computerText(root, windows ? 'Windows' : 'Linux', { read, write, edit });
