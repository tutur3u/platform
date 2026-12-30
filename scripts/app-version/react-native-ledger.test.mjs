import assert from 'node:assert/strict';
import test from 'node:test';
import { allocate, isStale, readLedger } from './allocate.mjs';
import {
  entryMessage,
  parseEntry,
  planAllocation,
  planReactNativeAllocation,
} from './ledger.mjs';

// Commit n is an ancestor of commit m when n <= m.
const sha = (n) => String(n).repeat(40);
const isAncestor = (a, b) => Number(a[0]) <= Number(b[0]);
const pubspec = 'name: mobile\nversion: 0.27.0+102\n';
const flutter = (build, version, n, extra = {}) => ({
  build,
  version,
  sha: sha(n),
  shared: true,
  platforms: [],
  ...extra,
});
const reactNative = (build, version, n) =>
  flutter(build, version, n, { app: 'react-native', internalOnly: true });
const plan = (overrides = {}) =>
  planReactNativeAllocation({
    entries: [flutter(1_000_045, '0.27.63', 1)],
    internalEntries: [],
    reactNativeEntries: [],
    reservedBuild: 1_000_045,
    sha: sha(2),
    pubspec,
    isAncestor,
    ...overrides,
  });

/** The local git output for these entries, as readLedger reads it. */
function gitRunner(entries) {
  const id = (entry) => String(entry.build).padStart(40, '0');
  return (args) => {
    if (args[0] === 'for-each-ref')
      return Buffer.from(
        entries.map((e) => `app-b${e.build} tag ${id(e)} ${e.sha}`).join('\n')
      );
    return Buffer.from(
      entries
        .map((e) => {
          const body = `object ${e.sha}\ntype commit\ntag app-b${e.build}\ntagger x <x> 0 +0000\n\n${entryMessage(e)}\n`;
          return `${id(e)} tag ${Buffer.byteLength(body)}\n${body}\n`;
        })
        .join('')
    );
  };
}

test('the first build continues above both the last number and the last version', () => {
  assert.deepEqual(plan(), {
    action: 'create',
    entry: reactNative(1_000_046, '0.27.64', 2),
  });
  // Even without any readable entry it never falls to a number Flutter used.
  const empty = plan({ entries: [], reservedBuild: 0 }).entry;
  assert.equal(empty.build, 1_000_046);
  assert.equal(empty.version, '0.27.64');
});

test('numbers follow every reserved ref and are never used twice', () => {
  const next = plan({
    // An unreadable tag still takes its number.
    reservedBuild: 1_000_050,
    reactNativeEntries: [reactNative(1_000_046, '0.27.64', 2)],
    sha: sha(3),
  });
  assert.equal(next.entry.build, 1_000_051);
  assert.equal(next.entry.version, '0.27.64');
});

test('the version passes Flutter releases of every audience and never falls', () => {
  const version = (overrides) =>
    plan({ sha: sha(5), ...overrides }).entry.version;
  assert.equal(
    version({ entries: [flutter(1_000_048, '0.27.64', 4)] }),
    '0.27.65'
  );
  assert.equal(
    version({
      internalEntries: [
        flutter(1_000_048, '0.27.70', 4, { internalOnly: true }),
      ],
    }),
    '0.27.71'
  );
  assert.equal(version({ pubspec: 'version: 0.28.0+103\n' }), '0.28.1');
  assert.equal(
    version({ reactNativeEntries: [reactNative(1_000_049, '0.29.3', 4)] }),
    '0.29.3'
  );
});

test('one commit keeps one number; an older commit cannot follow a newer one', () => {
  const entry = reactNative(1_000_046, '0.27.64', 3);
  assert.deepEqual(plan({ reactNativeEntries: [entry], sha: sha(3) }), {
    action: 'reuse',
    entry,
  });
  assert.equal(
    plan({ reactNativeEntries: [entry], sha: sha(2) }).action,
    'superseded'
  );
  // A newer Flutter or desktop entry does not hold this app back.
  assert.equal(
    plan({ entries: [flutter(1_000_050, '0.27.64', 9)], sha: sha(2) }).action,
    'create'
  );
});

test('an entry of this app is valid only when marked internal', () => {
  const entry = reactNative(1_000_046, '0.27.64', 2);
  const parse = (data) =>
    parseEntry('app-b1000046', JSON.stringify(data), sha(2));
  assert.deepEqual(
    parseEntry('app-b1000046', entryMessage(entry), sha(2)),
    entry
  );
  const { internalOnly: _, ...unmarked } = entry;
  assert.equal(parse(unmarked), null);
  assert.equal(parse({ ...entry, app: 'other' }), null);
  assert.equal(parse({ ...entry, extra: true }), null);
});

test('Flutter planning sees none of it except the taken number', () => {
  const entries = [flutter(1_000_045, '0.27.63', 1)];
  const ledger = readLedger(
    gitRunner([...entries, reactNative(1_000_046, '0.27.64', 3)])
  );
  assert.deepEqual(ledger.entries, entries);
  assert.deepEqual(ledger.internalEntries, []);
  assert.equal(ledger.reactNativeEntries.length, 1);
  assert.equal(ledger.reservedBuild, 1_000_046);
  // Commit 2 is older than the React Native one and still releases normally.
  const next = planAllocation({
    ...ledger,
    sha: sha(2),
    pubspec,
    isAncestor,
    changedFiles: () => ['apps/mobile/lib/main.dart'],
  });
  assert.equal(next.action, 'create');
  assert.equal(next.entry.build, 1_000_047);
  assert.equal(next.entry.version, '0.27.64');
});

test('the check before an upload compares React Native commits only', async () => {
  const git = {
    fetchLedger() {},
    read: () => ({
      entries: [flutter(1_000_050, '0.27.64', 9)],
      internalEntries: [],
      reactNativeEntries: [
        reactNative(1_000_047, '0.27.64', 4),
        reactNative(1_000_046, '0.27.64', 2),
      ],
      reservedBuild: 1_000_050,
    }),
  };
  const request = async (path) => {
    const [, from, to] = /compare\/(\w+)\.\.\.(\w+)$/.exec(path);
    return { status: isAncestor(from, to) ? 'ahead' : 'behind' };
  };
  const stale = (n) =>
    isStale({ request, git, sha: sha(n), reactNative: true });
  assert.equal(await stale(4), false);
  assert.equal(await stale(2), true);
  await assert.rejects(stale(3), /no release ledger entry/);
  const reused = await allocate({
    sha: sha(4),
    git,
    reuseOnly: true,
    reactNative: true,
  });
  assert.equal(reused.entry.build, 1_000_047);
});
