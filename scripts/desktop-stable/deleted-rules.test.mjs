import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  delayFor,
  endedIn,
  exchangeIn,
  howOpened,
  installerIn,
  judgeOpening,
  loadsIn,
  nearness,
  runsFromPlace,
  SECOND_TRY,
  TO_DECIDE,
  triesIn,
} from './deleted-rules.mjs';

test('two looks are one try, and only the refusal of the engine is expected', () => {
  const look = (reason) => `[chat-close] ${reason} 12`;
  const of = (...reasons) => triesIn(reasons.map(look).join('\n'));
  assert.deepEqual(of(), { whole: 0, isTrying: false, isExpected: true });
  assert.deepEqual(of('error'), { whole: 0, isTrying: true, isExpected: true });
  assert.deepEqual(of('error', 'error', 'error'), {
    ...{ whole: 1, isTrying: true, isExpected: true },
  });
  for (const other of ['writing', 'late', 'clear', 'invalid'])
    assert.equal(of('error', other).isExpected, false);
  assert.equal(triesIn('[updates] other\n[chat-close] error').whole, 0);
});

test('the exchange is read from the folders at the place of the app', () => {
  const text = '100 7\n900 none\n912 8\n';
  assert.deepEqual(exchangeIn(text, 400), { went: 500, came: 512 });
  // Without a gap, the new one comes when the old one goes.
  assert.deepEqual(exchangeIn('100 7\n900 8\n', 400), { went: 500, came: 500 });
  for (const other of [
    '',
    '100 7\n',
    '100 7\n900 none\n',
    '100 7\n900 none\n950 7\n',
  ])
    assert.equal(exchangeIn(other, 400), null);
});

test('the older version needs a second try, and a second opening a person', () => {
  const judge = (change) =>
    judgeOpening({
      ...{ worked: true, version: '1.1.2', from: '1.1.1', to: '1.1.2' },
      ...change,
    });
  assert.equal(judge({}), 'GREEN');
  assert.equal(judge({ worked: false }), TO_DECIDE);
  assert.equal(judge({ version: '1.1.1' }), SECOND_TRY);
  assert.equal(judge({ version: '1.1.1', worked: false }), TO_DECIDE);
  assert.equal(judge({ version: '' }), 'RED');
});

test('after the button, no result says which opening started the app', () => {
  assert.equal(howOpened('quit', false), 'after the first opening');
  assert.equal(
    howOpened('restart', false),
    'somebody and the installer opened it'
  );
  for (const by of ['quit', 'restart'])
    assert.equal(howOpened(by, true), 'after a second opening');
});

test('an app whose files were moved away does not run from its place', () => {
  const program = '/Applications/Tuturuuu.app/Contents/MacOS/Tuturuuu';
  assert.ok(runsFromPlace(`p12\nftxt\nn${program}\nn/usr/lib/dyld`, program));
  const moved = `p12\nftxt\nn/private/var/T/x${program}\nn/usr/lib/dyld`;
  assert.equal(runsFromPlace(moved, program), false);
});

test('an opening is at a fixed time, at the exchange or shortly before it', () => {
  assert.equal(delayFor(1000), 1000);
  assert.equal(delayFor('exchange', 5200), null);
  assert.equal(delayFor('before', 5200), 4900);
  assert.equal(delayFor('before', 100), 0);
});

test('the log says how near each opening was', () => {
  const exchange = { went: 5200, came: 5200 };
  const near = (change) =>
    nearness({ at: 5215, exchange, ended: 9, ...change });
  assert.equal(near(), '15 ms after the exchange');
  assert.equal(near({ at: 4900 }), '300 ms before the exchange');
  assert.equal(
    near({ at: 1000, exchange: null, ended: 5100 }),
    '4100 ms before the installer gave up, not exchanged'
  );
  assert.match(near({ exchange: null, ended: null }), /nobody saw/u);
  assert.equal(
    near({ at: 5198, isSeen: true }),
    'right after the exchange was seen'
  );
  const text = '100 7\n900 ended\n';
  assert.equal(endedIn(text, 400), 500);
  assert.equal(endedIn('100 7\n', 400), null);
  assert.equal(exchangeIn(text, 400), null);
});

test('only an installer with a process is waiting or working', () => {
  const list = (pid) => `12\t0\tother\n${pid}\t0\tcom.example.app.ShipIt`;
  assert.equal(installerIn(list('345'), 'com.example.app'), 345);
  assert.equal(installerIn(list('-'), 'com.example.app'), 0);
  assert.equal(installerIn('', 'com.example.app'), 0);
});

test('a download counts only once all of it has arrived', () => {
  const trace = [
    ...['HEAD a.zip begins', 'HEAD a.zip ends after 0 bytes'],
    ...['GET a.zip begins', 'GET a.zip ends after 9 bytes'],
    ...['GET a.zip begins', 'GET a.zip breaks off after 5 bytes'],
    ...['GET b.json begins', 'GET a.zip begins'],
  ].join('\n');
  assert.deepEqual(loadsIn(trace, 'a.zip'), { whole: 1, broken: 1, open: 1 });
  assert.deepEqual(loadsIn('', 'a.zip'), { whole: 0, broken: 0, open: 0 });
});
