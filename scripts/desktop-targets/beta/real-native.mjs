import { failureDetails, maskEngineLines } from './engine-diagnostics.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { prepareRealTests } from './real-engine.mjs';

const windows = process.platform === 'win32';
assert.ok(windows || (process.platform === 'linux' && process.getuid() !== 0));
const app = resolve(process.argv[2]);
const program = resolve(process.argv[3]);
assert.equal(basename(program), windows ? 'lumen.exe' : 'lumen');
assert.ok(existsSync(program));
const guardian = join(dirname(program), 'guardian.cjs');
assert.ok(
  readFileSync(guardian, 'utf8').includes(
    'process.exit(closing ? 0 : code === 74 ? 74 : 1);'
  )
);

function change(text, before, after) {
  assert.equal(text.split(before).length, 2, 'Unexpected real engine fixture');
  return text.replace(before, () => after);
}

function adjustWindows(copy, text) {
  // Plain Node needs Electron's resource path for the real signed-in user
  // check. The production folder helper and its digest are unchanged.
  for (const name of ['lumen-help.ts', 'lumen-dies.ts']) {
    const path = join(copy, name);
    writeFileSync(
      path,
      'process.resourcesPath = ' +
        JSON.stringify(dirname(dirname(program))) +
        ';\n' +
        readFileSync(path, 'utf8')
    );
  }
  copyFileSync(
    new URL('./windows-lifecycle.mjs', import.meta.url),
    join(copy, 'windows-lifecycle.mjs')
  );
  text = change(
    text,
    "assert.equal(statSync(join(folder, 'data')).mode & 0o077, 0);",
    "checkPrivate(join(folder, 'data'));"
  );
  text = change(
    text,
    "assert.equal(existsSync(join(folder, 'data/lumen.pid')), false);",
    'restoreStaleNote(folder, stale);'
  );
  text = change(
    text,
    'assert.ok(isRunning(pid));\n    await first.stop();',
    "assert.ok(isRunning(pid));\n    const stale = readFileSync(join(folder, 'data/lumen.pid'));\n    await first.stop();"
  );
  text = change(
    text,
    'assert.deepEqual(files, [left], why);',
    "assert.deepEqual(files.map(path => path.replaceAll('\\\\', '/')), [left], why);"
  );
  text = change(
    text,
    'a record survives, and nothing stays behind',
    'Windows record survives sudden stop and stale note'
  );
  text = change(
    text,
    'assert.equal(again.origin, session.origin);',
    'assert.notEqual(pidIn(folder), pid); assert.equal(again.origin, session.origin);'
  );
  for (const name of [
    'it goes when its guardian is killed',
    'one that outlived the app and its guardian goes at the next start',
    'a signal opens no port for a debugger',
  ]) {
    text = change(
      text,
      "'real engine: " + name + "'",
      "'Unix only: " + name + "'"
    );
  }
  return (
    text +
    "\nimport { checkPrivate, restoreStaleNote, windowsCases } from './windows-lifecycle.mjs';\n" +
    'windowsCases({ test, withReal, aFolder, anEngine, anApp, pidIn, isRunning, until, ask, program: REAL_ENGINE });\n'
  );
}

function diagnostics(lines) {
  const safe = maskEngineLines(lines);
  if (windows)
    appendFileSync(join(process.argv[4], 'engine.txt'), safe.join('\n') + '\n');
  else for (const line of safe) console.log('[engine] ' + line);
}

let reported = false;
let copy;
try {
  copy = prepareRealTests(app);
  const path = join(copy, 'lumen-engine.test.ts');
  let text = readFileSync(path, 'utf8');
  const instance =
    'assert.ok(error instanceof EngineRefused, `${what}: ${error}`);';
  text = change(
    text,
    instance,
    instance +
      "\n        assert.equal(error.why, 'data-missing-or-damaged', what);"
  );
  // Observe the installed guardian directly in the partial-copy case.
  // A refusal in the desktop preflight alone cannot satisfy this check.
  text += `
import { channel } from 'node:diagnostics_channel';
const guardianExits = [];
channel('child_process').subscribe(({process: child}) => {
  child.once('exit', code => {
    if (child.spawnfile === REAL_ENGINE && child.spawnargs.includes(join(dirname(REAL_ENGINE),'guardian.cjs')))
      guardianExits.push(code);
  });
});
`;
  text = change(
    text,
    'const why = `${left}, ${time}`;',
    'const why = `${left}, ${time}`; guardianExits.length = 0;'
  );
  text = change(
    text,
    'await assert.rejects(engine.ready, EngineRefused, why);',
    "await assert.rejects(engine.ready, error => error instanceof EngineRefused && error.why === 'data-missing-or-damaged', why); await engine.gone; assert.deepEqual(guardianExits, [74], why);"
  );
  writeFileSync(path, windows ? adjustWindows(copy, text) : text);
  if (!windows) {
    const { adjustLinux } = await import('../linux/beta/real-linux.mjs');
    adjustLinux(copy);
  }
  const files = [
    'ai-models-real',
    'chat-real',
    'chat-search-real',
    'native-chat-real',
    'lumen-engine',
  ];
  let modelCase = 'a cloud model for Chat moves no work of its own';
  let run;
  if (windows) {
    const { localCase, windowsFixtures } =
      await import('./windows-fixtures.mjs');
    const { runFiles } = await import('./windows-files.mjs');
    windowsFixtures(copy, change);
    modelCase = localCase;
    run = runFiles(files, copy, app, program, diagnostics);
    reported = run.status !== 0;
  } else {
    run = spawnSync(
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
        timeout: 600_000,
      }
    );
  }
  if (!windows && (run.error || run.status !== 0)) {
    diagnostics(failureDetails(run));
    reported = true;
  }
  const tap = run.stdout ?? '';
  const durations = new Map();
  for (const match of tap.matchAll(
    /^(?:not )?ok \d+ - real engine: ([^\r\n]+)\r?\n  ---\r?\n  duration_ms: (\d+(?:\.\d+)?)/gmu
  )) {
    durations.set(match[1], Math.round(Number(match[2])));
  }
  const results = tap
    .split(/\r?\n/u)
    .filter((line) => /^(?:not )?ok \d+ - real engine: /u.test(line));
  const expected = [
    modelCase,
    'Chat reads, asks, names and deletes',
    'a search elsewhere needs a yes',
    'native Chat lists and opens a saved answer after restart',
    windows
      ? 'Windows record survives sudden stop and stale note'
      : 'a record survives, and nothing stays behind',
    'it goes when the app is killed',
    'damaged or missing main data is neither changed nor replaced',
    'a part of a copy without a note of ours stays as it was',
    ...(windows
      ? [
          'Windows guardian loss and restart',
          'Windows app and guardian loss before restart',
          'Windows only the service listens during use',
        ]
      : [
          'it goes when its guardian is killed',
          'one that outlived the app and its guardian goes at the next start',
          'a signal opens no port for a debugger',
        ]),
  ];
  for (const [index, name] of expected.entries()) {
    const matched = results.filter((line) =>
      line.endsWith(' - real engine: ' + name)
    );
    const passed =
      matched.length === 1 &&
      matched[0].startsWith('ok ') &&
      (!windows || durations.has(name));
    if (windows && run.failed.has(Math.min(index, 4))) {
      diagnostics([
        'Case ' +
          index +
          ' TAP ' +
          (passed ? 'passed' : 'failed or missing') +
          ', file failed',
      ]);
    }
    const ms = durations.get(name);
    console.log(
      passed ? 'PASS' : 'FAIL',
      name,
      ms === undefined ? 'no timing' : ms / 1000 + 's'
    );
    if (windows && ms !== undefined)
      appendFileSync(join(process.argv[4], 'timings'), index + ' ' + ms + '\n');
    if (windows && passed && !run.failed.has(Math.min(index, 4)))
      writeFileSync(join(process.argv[4], 'passed-' + index), '', {
        flag: 'wx',
      });
    if (!passed) {
      process.exitCode = 1;
      if (!reported) {
        diagnostics([
          'Missing, duplicate or skipped case: ' + name,
          ...failureDetails(run),
        ]);
        reported = true;
      }
    }
  }
  if (run.error) throw run.error;
  assert.equal(run.status, 0, 'Installed service tests failed');
  assert.equal(results.length, 11);
  assert.equal(
    new Set(results.map((line) => line.split(' - real engine: ')[1])).size,
    11
  );
  assert.ok(
    results.every(
      (line) => line.startsWith('ok ') && !/# (SKIP|TODO)/iu.test(line)
    )
  );
} catch (error) {
  if (!reported) diagnostics(String(error.stack ?? error).split(/\r?\n/u));
  process.exitCode = 1;
} finally {
  if (copy) {
    try {
      rmSync(copy, {
        recursive: true,
        force: true,
        maxRetries: windows ? 3 : 0,
      });
    } catch {
      diagnostics(['Test copy deletion failed']);
      process.exitCode = 1;
    }
  }
}
