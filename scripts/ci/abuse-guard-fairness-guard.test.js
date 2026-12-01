const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { findViolations, inScope } = require('./abuse-guard-fairness-guard');

function fixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'abuse-fairness-guard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, source] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), source);
  }
  return findViolations({ root, files: Object.keys(files) });
}

test('every replay and integrity caller in the repository passes fairness', () => {
  assert.deepEqual(
    findViolations({ root: path.resolve(__dirname, '../..') }),
    []
  );
});

test('rejects getUpstashRestRedisClient replay/integrity calls lacking fairness or principal/source', (t) => {
  const violations = fixture(t, {
    'apps/web/src/missing-replay.ts':
      "export const f = () => getUpstashRestRedisClient({ family: 'replay' });",
    'apps/web/src/missing-integrity.ts':
      "export const f = () => getUpstashRestRedisClient({ family: 'integrity' });",
    'apps/web/src/missing-principal.ts':
      "export const f = () => getUpstashRestRedisClient({ family: 'replay', fairness: { source: 'unknown' } });",
    'apps/web/src/blank-principal.ts':
      "export const f = () => getUpstashRestRedisClient({ family: 'replay', fairness: { source: 'unknown', principal: '   ' } });",
    'apps/web/src/missing-source.ts':
      "export const f = () => getUpstashRestRedisClient({ family: 'replay', fairness: { principal: userId } });",
    'apps/web/src/const-family.ts':
      "const FAMILY = 'replay'; export const f = () => getUpstashRestRedisClient({ family: FAMILY });",
  });
  assert.deepEqual(
    violations.map((v) => v.file),
    [
      'apps/web/src/blank-principal.ts',
      'apps/web/src/const-family.ts',
      'apps/web/src/missing-integrity.ts',
      'apps/web/src/missing-principal.ts',
      'apps/web/src/missing-replay.ts',
      'apps/web/src/missing-source.ts',
    ]
  );
});

test('accepts getUpstashRestRedisClient replay/integrity calls with source and principal, and non-principal families', (t) => {
  const violations = fixture(t, {
    'apps/web/src/ok-replay.ts':
      "export const f = (u: string) => getUpstashRestRedisClient({ family: 'replay', fairness: { principal: u, source: guardSourceBucket(ip) } });",
    'apps/web/src/ok-integrity.ts':
      "export const f = (u: string) => getUpstashRestRedisClient({ family: 'integrity', fairness: { principal: u, source: 'web-native-integrity' } });",
    'apps/web/src/ok-ratelimit.ts':
      "export const f = () => getUpstashRestRedisClient({ family: 'ratelimit' });",
    'apps/web/src/ok-proxy.ts':
      "export const f = () => getUpstashRestRedisClient({ family: 'proxy' });",
  });
  assert.deepEqual(violations, []);
});

test('rejects selectAbuseGuard and createAbuseGuardClient on replay/integrity without withFairness', (t) => {
  const violations = fixture(t, {
    'apps/web/src/select-bad.ts':
      "export function f() { const s = selectAbuseGuard('integrity'); return s; }",
    'apps/web/src/select-missing-principal.ts':
      "export function f() { const s = selectAbuseGuard('replay'); return s.kind === 'durable-object' ? s.client.withFairness({ source: 'ip' }) : null; }",
    'apps/web/src/select-ok.ts':
      "export function f(actorId: string) { const s = selectAbuseGuard('integrity'); return s.kind === 'durable-object' ? s.client.withFairness({ source: 'web', principal: actorId }) : null; }",
    'apps/web/src/select-proxy.ts':
      "export function f() { return selectAbuseGuard('proxy'); }",
    'packages/foo/src/client-bad.ts':
      "export const c = () => createAbuseGuardClient({ family: 'replay', pepper, transport });",
    'packages/foo/src/client-ok.ts':
      "export const c = (u: string) => createAbuseGuardClient({ family: 'replay', pepper, transport, fairness: { source: 's', principal: u } });",
  });
  assert.deepEqual(
    violations.map((v) => v.file),
    [
      'apps/web/src/select-bad.ts',
      'apps/web/src/select-missing-principal.ts',
      'packages/foo/src/client-bad.ts',
    ]
  );
});

test('scope includes app/package sources and excludes tests and internal abuse-guard files', () => {
  assert.equal(inScope('apps/web/src/a.ts'), true);
  assert.equal(inScope('packages/utils/src/a.ts'), true);
  assert.equal(inScope('apps/web/src/a.test.ts'), false);
  assert.equal(inScope('packages/utils/src/__tests__/a.ts'), false);
  assert.equal(inScope('apps/abuse-guard/src/worker.ts'), false);
  assert.equal(inScope('packages/utils/src/abuse-guard/select.ts'), false);
  assert.equal(inScope('packages/utils/src/upstash-rest.ts'), false);
});
