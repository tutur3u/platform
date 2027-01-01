import assert from 'node:assert/strict';
import test from 'node:test';
import { isLookingAfter, readRestart, stampOf } from './again-log.mjs';

const ID = 'com.tuturuuu.desktop';
const ask = (time, id = ID) =>
  `2027-01-01 02:13:${time} I  CoreServicesUIAgent[312:25b9] [com.apple.launchservices:open] _LSLaunchRB(${id} <private>, event=-, args=- 0x8000000/ opts=LSOpen2Options(preferIdentical skipWaitForCheckin )`;
const matched = (time) =>
  `2027-01-01 02:13:${time} I  CoreServicesUIAgent[312:25b9] [com.apple.launchservices:open] LAUNCH: Launch of <FSNode 0xb1cd1ce00> { isDir = y, path = <private> } matched already running application, 0x0-0x25025`;
const gone = (time, pid = 1901) =>
  `2027-01-01 02:13:${time} I  launchservicesd[127:2ad1] [com.apple.launchservices:cas] DEATH: Unregister, removing LSApplication:0x0-0x25025 pid=${pid} "Tuturuuu"(quitting)  from the application list.`;
const read = (...lines) => readRestart(lines.join('\n'), 1901, ID);

test('the log of macOS tells when and how often it was asked', () => {
  assert.deepEqual(read(gone('34.294'), ask('35.400')), {
    ...{ waited: 1106, requests: 1, refused: 0 },
  });
  // The fault: asked too early, and then once more.
  const early = [ask('34.279'), matched('34.290'), gone('34.294')];
  assert.deepEqual(read(...early, ask('41.000')), {
    ...{ waited: -15, requests: 2, refused: 1 },
  });
  // Other apps and other processes say nothing about this one.
  assert.deepEqual(read(gone('34.294', 19), ask('35.400', `${ID}.nightly`)), {
    ...{ waited: null, requests: 0, refused: 0 },
  });
});

test('the step that looks after the app is found by its program', () => {
  const program = '/Applications/Tuturuuu.app/Contents/MacOS/Tuturuuu';
  const shell = ` 2434 /bin/sh -c \\012app=$1 again /Applications/Tuturuuu.app ${program} 1`;
  assert.ok(isLookingAfter(`1 launchd\n${shell}`, program));
  for (const other of [` 2434 ${program}`, ` 9 grep -e ${program}`, ''])
    assert.ok(!isLookingAfter(other, program));
  assert.equal(stampOf(new Date(2027, 0, 1, 2, 3, 4)), '2027-01-01 02:03:04');
});
