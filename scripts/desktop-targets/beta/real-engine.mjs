import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Work only in a disposable staged app. Preserve every original expectation.
export function prepareRealTests(app, version = '0.7.3') {
  const copy = mkdtempSync(join(app, 'real-engine-'));
  cpSync(join(app, 'test'), copy, { recursive: true });
  const edits = [
    ['ai-models-real.test.ts', 'offline: false,'],
    ['chat-real.test.ts', 'offline: true,'],
    ['chat-search-real.test.ts', 'offline: true,'],
    ['native-chat-real.test.ts', 'offline: true,'],
    ['engine-session.ts', 'offline: true,'],
    ['lumen-dies.ts', 'offline: true,'],
    ['lumen-engine.test.ts', '          offline: true,'],
  ];
  for (const [file, needle] of edits) {
    const path = join(copy, file);
    const text = readFileSync(path, 'utf8');
    assert.equal(text.split(needle).length, 2, file);
    writeFileSync(
      path,
      text.replace(
        needle,
        `offline: false, contract: { version: '${version}', format: 23 },`
      )
    );
  }
  return copy;
}

export function realEngine(app, binary) {
  const program = resolve(binary);
  assert.equal(
    basename(program),
    process.platform === 'win32' ? 'lumen.exe' : 'lumen'
  );
  assert(statSync(program).isFile());
  if (process.platform !== 'darwin')
    assert(existsSync(join(dirname(program), 'guardian.cjs')));
  const copy = prepareRealTests(app);
  try {
    const files = [
      'ai-models-real',
      'chat-real',
      'chat-search-real',
      'native-chat-real',
      'lumen-engine',
    ];
    const run = spawnSync(
      process.execPath,
      [
        '--test',
        '--test-reporter=tap',
        '--test-concurrency=1',
        '--test-name-pattern=^real engine:',
        ...files.map((name) => join(copy, name + '.test.ts')),
      ],
      {
        cwd: app,
        env: { ...process.env, LUMEN_ENGINE: program },
        encoding: 'utf8',
        timeout: 1200000,
      }
    );
    if (run.error) throw run.error;
    const results = run.stdout
      .split(/\r?\n/u)
      .filter((line) => /^(?:not )?ok \d+ - real engine:/u.test(line));
    for (const line of results) console.log(line);
    for (const line of run.stdout
      .split(/\r?\n/u)
      .filter((line) => /^# (pass|fail|skipped) /u.test(line)))
      console.log(line);
    assert.equal(run.status, 0, 'Real engine tests failed');
    assert.equal(results.length, 11, 'Expected all eleven real engine cases');
    assert(
      results.every(
        (line) => line.startsWith('ok ') && !/# (SKIP|TODO)/iu.test(line)
      )
    );
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  realEngine(resolve(process.argv[2]), process.argv[3]);
