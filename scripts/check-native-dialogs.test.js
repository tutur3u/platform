const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { main: checkChanged } = require('./check-changed.js');
const {
  compareWithBaseline,
  findNativeDialogCalls,
  isScannedFile,
  readBaseline,
  scanNativeDialogs,
} = require('./check-native-dialogs.js');

test('the repository stays within the native dialog baseline', () => {
  const commit = process.env.TUTURUUU_CHECK_COMMITTED_TREE;
  const root = path.resolve(__dirname, '..');
  const snapshot = commit
    ? require('./check-changed/committed-tree.js').readGitTree(root, commit)
    : undefined;
  assert.deepEqual(
    compareWithBaseline(
      scanNativeDialogs({ snapshot }),
      readBaseline(root, snapshot)
    ),
    []
  );
});

test('reports global dialog calls', () => {
  const source = [
    "if (!confirm('Delete?')) return;",
    "window.alert('Saved');",
    "const name = globalThis.prompt('Name');",
  ].join('\n');
  assert.deepEqual(findNativeDialogCalls(source, 'a.tsx'), [1, 2, 3]);
});

test('ignores dialogs the file binds and member calls on other objects', () => {
  const source = [
    "import { alert } from '@tuturuuu/ui/hooks/use-alert';",
    'const { confirm } = useConfirm();',
    'function run(prompt) { prompt(); }',
    'await alert({ title: "x" });',
    'void confirm();',
    'dialog.confirm();',
    'class Engine { confirm(input) { return input; } }',
  ].join('\n');
  assert.deepEqual(findNativeDialogCalls(source, 'b.tsx'), []);
});

test('scans app and package source but not tests or paused runtimes', () => {
  assert.equal(isScannedFile('apps/web/src/components/x.tsx'), true);
  assert.equal(isScannedFile('packages/ui/src/hooks/y.ts'), true);
  assert.equal(isScannedFile('apps/web/src/components/x.test.tsx'), false);
  assert.equal(isScannedFile('apps/web/src/__tests__/x.tsx'), false);
  assert.equal(isScannedFile('apps/tanstack-web/src/x.tsx'), false);
  assert.equal(isScannedFile('apps/web/scripts/x.ts'), false);
  assert.equal(isScannedFile('apps/web/src/x.server-mock.ts'), false);
  assert.equal(isScannedFile('apps/web/src/x-mock.tsx'), false);
});

test('a same-file replacement is a new call site and an unused exception', () => {
  const file = 'apps/web/src/dialog.tsx';
  const scan = (text) =>
    scanNativeDialogs({ files: [file], readText: () => text });
  const [original] = scan("window.confirm('original');")[file];
  const [replacement] = scan("window.confirm('replacement');")[file];
  const originalException = {
    file,
    hash: original.hash,
    reason: 'Existing cleanup task.',
    task: 1107,
  };
  const oldBaseline = [originalException];
  const newBaseline = [{ ...originalException, hash: replacement.hash }];
  const errors = compareWithBaseline(
    scan("window.confirm('replacement');"),
    oldBaseline
  );
  assert.equal(errors.length, 2);
  assert.match(errors[0], /dialog\.tsx:1 calls a native dialog/);
  assert.match(errors[1], /remove the unused call-site exception/);
  assert.match(
    compareWithBaseline(
      scan("window.confirm('replacement');"),
      newBaseline,
      oldBaseline
    )[0],
    /cannot add a call-site exception/
  );
  assert.throws(
    () => compareWithBaseline({}, { [file]: 2 }),
    /must list call sites/
  );
});

test('a local binding cannot hide a native dialog in an outer scope', () => {
  const source = [
    'confirm("global");',
    'function task(confirm: () => void) { confirm(); }',
    'const ui = { run(prompt: () => void) { prompt(); } };',
    'prompt("global");',
  ].join('\n');
  assert.deepEqual(findNativeDialogCalls(source), [1, 4]);
});

test('recognizes bracket and optional syntax and ignores shadowed browser globals', () => {
  const source = [
    'window["alert"]("global");',
    'self.prompt?.("optional");',
    'globalThis?.confirm("global");',
    'function local(window: { alert: () => void }) { window.alert(); }',
  ].join('\n');
  assert.deepEqual(findNativeDialogCalls(source), [1, 2, 3]);
});

test('recognizes wrapped and static template-property direct calls', () => {
  const source = [
    'window[`confirm`]("one");',
    'window.confirm!("two");',
    '(window as Window).alert("three");',
  ].join('\n');
  assert.deepEqual(findNativeDialogCalls(source), [1, 2, 3]);
});

test('resolves TypeScript value imports and constructor parameter properties', () => {
  const source = [
    'import confirm = require("./dialog.cjs");',
    'confirm();',
    'class Dialog {',
    '  constructor(private prompt: () => void) { prompt(); }',
    '}',
  ].join('\n');
  assert.deepEqual(findNativeDialogCalls(source, 'fixture.ts'), []);
});

test('pushed source uses the commit even when tracked and untracked drafts differ', (t) => {
  const rootDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'native-dialog-snapshot-')
  );
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-C', rootDir, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.name', 'vhpx');
  git('config', 'user.email', 'contact@vohoangphuc.com');
  git('config', 'core.hooksPath', path.join(rootDir, '.git', 'fixture-hooks'));
  const committed = 'apps/web/src/committed.ts';
  const draft = 'apps/contacts/src/draft.ts';
  const write = (file, source) => {
    const target = path.join(rootDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
  };
  write('package.json', '{"workspaces":[]}');
  git('add', '--', 'package.json');
  git('commit', '-qm', 'test: base fixture');
  const base = git('rev-parse', 'HEAD');
  const source = 'window.confirm("committed");';
  write(committed, source);
  git('add', '--', committed);
  git('commit', '-qm', 'test: snapshot fixture');
  const commit = git('rev-parse', 'HEAD');
  write(committed, '');
  write(draft, 'window.alert("draft");');
  assert.deepEqual(Object.keys(scanNativeDialogs({ rootDir, commit })), [
    committed,
  ]);
  assert.deepEqual(Object.keys(scanNativeDialogs({ rootDir })), [draft]);

  write(committed, source);
  const logs = [];
  const code = checkChanged(
    ['--hook', '--dry-run', '--only', 'native-dialogs', '--base', base],
    {
      root: rootDir,
      stdin: `HEAD ${commit} refs/heads/fix/dialogs ${'0'.repeat(40)}\n`,
      env: { TUTURUUU_PRE_PUSH: '1' },
      execFile: (_command, args) => {
        assert.ok(
          !args.includes('--others'),
          'committed checks must ignore drafts'
        );
        return execFileSync('git', ['-C', rootDir, ...args], {
          encoding: 'utf8',
        });
      },
      selectAffected: () => ({ ok: false }),
      log: (line) => logs.push(line),
    }
  );
  assert.equal(code, 0);
  assert.match(
    logs.join('\n'),
    new RegExp(`native-dialogs:.*--commit ${commit}`)
  );
});
