import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { DATA_NAME, dataName } from '../src/main/config.ts';
import { isPlainStart } from '../src/main/plain-start.ts';

const execPath = '/Applications/Tuturuuu.app/Contents/MacOS/Tuturuuu';
const given = { argv: [execPath], execPath, pid: 7 };
const never = () => assert.fail('nothing is asked');

test('only a start without a switch gets the data of the person', () => {
  assert.equal(dataName(true, true), DATA_NAME);
  const names = [DATA_NAME, dataName(true, false), dataName(false, true)];
  assert.equal(new Set(names).size, 3);
});

test('the line of the system decides on a Mac', () => {
  const answer = (line: string, own = execPath) =>
    isPlainStart({ ...given, execPath: own }, 'darwin', (file, args) => {
      assert.deepEqual(
        [file, ...args],
        ['/bin/ps', '-ww', '-o', 'args=', '-p', '7']
      );
      return line;
    });
  assert.equal(answer(`${execPath}\n`), true);
  // Electron's own list named no switch in any of these.
  for (const more of [
    ' ',
    ' --remote-debugging-port=0',
    ' -remote-debugging-port=0',
    ' --remote-debugging-pipe',
    ' --user-data-dir=/tmp/x',
  ])
    assert.equal(answer(`${execPath}${more}\n`), false, more);
  // Started in pieces from such a folder, the line is the same as the path.
  const hidden = '/tmp/x --remote-debugging-port=1 /Tuturuuu';
  assert.equal(answer(`${hidden}\n`, hidden), false);
  const vietnamese = '/Users/x/Ứng dụng/Tuturuuu';
  const line = `${vietnamese.normalize('NFD')}\n`;
  assert.equal(answer(line, vietnamese.normalize('NFC')), true);
});

test('no answer is asked for once more, and then counts as a switch', () => {
  const answering = (...answers: string[]) => {
    let asked = 0;
    const isPlain = isPlainStart(given, 'darwin', () => {
      const answer = answers[asked] ?? assert.fail('asked too often');
      asked += 1;
      if (answer === 'broken') throw new Error('no answer');
      return answer;
    });
    return [isPlain, asked];
  };
  const good = `${execPath}\n`;
  assert.deepEqual(answering(good), [true, 1]);
  for (const none of ['broken', '']) {
    assert.deepEqual(answering(none, good), [true, 2]);
    assert.deepEqual(answering(none, none), [false, 2]);
  }
  // A switch is an answer, so nothing is asked again.
  const debugged = `${execPath} --remote-debugging-port=0\n`;
  assert.deepEqual(answering(debugged), [false, 1]);
  assert.deepEqual(answering('broken', debugged), [false, 2]);
});

test('a switch in the list of Electron is enough on every system', () => {
  for (const platform of ['darwin', 'linux', 'win32'])
    for (const word of ['--remote-debugging-port=0', '-x', '--'])
      assert.equal(
        isPlainStart({ ...given, argv: [execPath, word] }, platform, never),
        false
      );
  const link = 'com.tuturuuu.desktop://open';
  for (const platform of ['linux', 'win32'])
    assert.equal(
      isPlainStart({ ...given, argv: [execPath, link] }, platform, never),
      true
    );
});

test('the installer for Windows opens the app as a person does', () => {
  const start = (platform: string, ...words: string[]) =>
    isPlainStart({ ...given, argv: [execPath, ...words] }, platform, never);
  assert.equal(start('win32', '--updated'), true);
  assert.equal(start('win32', '--updated=1'), false);
  assert.equal(start('win32', '--updated', '--remote-debugging-port=0'), false);
  for (const platform of ['darwin', 'linux'])
    assert.equal(start(platform, '--updated'), false);
});

test(
  'a real process is told apart',
  {
    skip: process.platform !== 'darwin',
  },
  (t) => {
    // Its own words stay in the line, so here they are a part of the path.
    const started = (argv0: string) => {
      const sleeping = spawn('/bin/sleep', ['60'], { argv0 });
      t.after(() => sleeping.kill());
      return { ...given, execPath: `${execPath} 60`, pid: sleeping.pid ?? 0 };
    };
    assert.equal(isPlainStart(started(execPath)), true);
    assert.equal(
      isPlainStart(started(`${execPath} --remote-debugging-port=0`)),
      false
    );
  }
);
