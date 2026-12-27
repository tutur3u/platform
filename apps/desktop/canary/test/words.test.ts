import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const UI = new URL('../pages/src/ui/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, UI), 'utf8');

/** The texts of a file with words, without the names they are stored under. */
function texts(source: string): string[] {
  const plain = source
    .replace(/^\s*(?:import|\/?\*|\/\/).*$/gm, '')
    .replace(/(['"])[\w.-]+\1\s*:/g, '');
  return [
    ...plain.matchAll(
      /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g
    ),
  ].map(([text]) => text);
}

const oldWord = (source: string) =>
  texts(source).filter((text) => /workspace|không gian/iu.test(text));

test('the test finds the old word in a text, and only there', () => {
  assert.deepEqual(oldWord(`  'spaces.a': "Move to workspace",`), [
    '"Move to workspace"',
  ]);
  assert.deepEqual(oldWord(`  'spaces.a': 'It\\'s a Workspace',`), [
    "'It\\'s a Workspace'",
  ]);
  assert.deepEqual(oldWord(`{ en: 'x', vi: 'Không gian mới' }`), [
    "'Không gian mới'",
  ]);
  assert.deepEqual(oldWord(`  'error.workspace_last': "No project",`), []);
  assert.deepEqual(
    oldWord(`import { enWorkspace } from './en-workspace';`),
    []
  );
});

test("Lumen's workspaces are called libraries in every text", () => {
  const files = readdirSync(new URL('i18n/', UI))
    .filter((name) => /^(?:en|vi)(?:-[\w-]+)?\.ts$/.test(name))
    .map((name) => `i18n/${name}`);
  assert.ok(files.length > 100, `${files.length} files with words`);
  for (const file of [...files, 'lib/versions.ts']) {
    const source = read(file);
    assert.ok(texts(source).length > 0, `${file} has no texts`);
    assert.deepEqual(oldWord(source), [], file);
  }
});

test('the place for files is not called a library too', () => {
  for (const [file, name] of [
    ['i18n/en-files.ts', 'Files'],
    ['i18n/vi-files.ts', 'Tệp'],
  ] as const) {
    assert.match(read(file), new RegExp(`'files\\.place': '${name}'`));
    assert.deepEqual(
      texts(read(file)).filter((text) => /library|thư viện/iu.test(text)),
      []
    );
  }
});
