import assert from 'node:assert/strict';
import test from 'node:test';
import { freshReleaseRead } from './pinned-source.mjs';

test('release reads use the canonical live endpoint and refuse stale success', () => {
  const path =
    'repos/tutur3u/platform/actions/runs/42/attempts/1/jobs?per_page=100';
  const args = ['api', path];
  const result = { status: 0, stdout: '{"jobs":[]}', stderr: '' };
  assert.deepEqual(
    freshReleaseRead(args, (command, argv) => {
      assert.equal(command, 'gh');
      assert.deepEqual(argv, [
        'api',
        'https://api.github.com/' + path,
        '--hostname',
        'github.com',
      ]);
      return result;
    }),
    { jobs: [] }
  );
  for (const bad of [
    { status: 1 },
    { stderr: '[ttr ci] serving stale GitHub data' },
    { error: new Error('timeout') },
  ])
    assert.throws(() => freshReleaseRead(args, () => ({ ...result, ...bad })), {
      code: 'PIN_GATE',
    });
  for (const input of [
    ['api', path, '--method', 'POST'],
    ['api', 'repos/other/project/actions/runs'],
    ['api', 'https://example.com'],
  ])
    assert.throws(() => freshReleaseRead(input, () => result), {
      code: 'PIN_INPUT',
    });
});
