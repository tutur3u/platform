const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');

const root = resolve(__dirname, '..');

/**
 * Workspace encryption runs on the server with a key the server holds
 * (`packages/utils/src/encryption/encryption-service.ts`), so it is encryption
 * at rest. End-to-end would mean the server cannot read the events.
 */
const CLAIM = /\bE2EE\b|end[- ]to[- ]end[- ]encrypt|mã h[oó]a đầu[- ]cuối/iu;
/** Meet says plainly that calls are not end-to-end encrypted. */
const DENIAL = /\bnot end-to-end encrypted|không được mã hóa đầu cuối/giu;

const claimIn = (text) => CLAIM.exec(text.replace(DENIAL, ''))?.[0];
/** In code, lower-case `e2ee` is an id or a search word, never shown copy. */
const claimInCode = (line) => claimIn(line.replace(/\be2ee\b/gu, ''));

const tracked = (...patterns) =>
  execFileSync('git', ['ls-files', '-z', '--', ...patterns], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split('\0')
    .filter((file) => file && !file.includes('.test.'));

function* strings(value, path = '') {
  if (typeof value === 'string') yield [path, value];
  else if (value && typeof value === 'object')
    for (const [key, child] of Object.entries(value))
      yield* strings(child, path ? `${path}.${key}` : key);
}

test('the pattern catches the removed claims and keeps the denial', () => {
  for (const claim of [
    'End-to-end encrypted calendar events',
    'Enable E2EE for this workspace',
    'Mã hóa Đầu-Cuối',
    'This call is not end-to-end encrypted. Your events use end-to-end encryption.',
  ])
    assert.ok(claimIn(claim), claim);
  for (const fine of [
    'This call is not end-to-end encrypted.',
    'Cuộc gọi này không được mã hóa đầu cuối.',
    'Vận hành chương trình cấp chứng chỉ từ đầu đến cuối',
  ])
    assert.equal(claimIn(fine), undefined, fine);
});

test('in code, only a lower-case id or search word is let through', () => {
  for (const name of ["id: 'security-e2ee-events',", 'matches: /event|e2ee/,'])
    assert.equal(claimInCode(name), undefined, name);
  for (const claim of [
    "title: 'E2EE for calendar events',",
    "id: 'security-e2ee-events', title: 'End-to-end encrypted events',",
  ])
    assert.ok(claimInCode(claim), claim);
});

test('no message catalog calls server-side encryption end-to-end', () => {
  const catalogs = tracked(
    'apps/*/messages/*.json',
    'apps/*/src/messages/*.json',
    'packages/*/messages/*.json'
  );
  assert.ok(catalogs.includes('apps/calendar/messages/vi.json'));
  const claims = catalogs.flatMap((file) =>
    [...strings(JSON.parse(readFileSync(resolve(root, file), 'utf8')))]
      .filter(([, text]) => claimIn(text))
      .map(([key, text]) => `${file} ${key}: ${text}`)
  );
  assert.deepEqual(claims, []);
});

test('the roadmap, the assistant and the TanStack pages do not call it end-to-end', () => {
  const files = tracked(
    'packages/roadmap-core/src/content/*.ts',
    'packages/ai/src/tools/*.ts',
    'apps/tanstack-web/src/routes/*.tsx'
  );
  for (const file of [
    'packages/ai/src/tools/executors/calendar.ts',
    'apps/tanstack-web/src/routes/$locale/security.tsx',
  ])
    assert.ok(files.includes(file), file);
  const claims = files.flatMap((file) =>
    readFileSync(resolve(root, file), 'utf8')
      .split('\n')
      .flatMap((line, index) =>
        !/^\s*(?:\/\/|\/?\*)/u.test(line) && claimInCode(line)
          ? [`${file}:${index + 1}: ${line.trim()}`]
          : []
      )
  );
  assert.deepEqual(claims, []);
});
