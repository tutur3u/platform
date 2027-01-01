import assert from 'node:assert/strict';
import test from 'node:test';
import config from '../../apps/gateway/cloudflare.config.ts';
import { buildOutputObservability } from './cf-build-output-publisher.mjs';
import { readJsonc } from './gateway-deploy-config.mjs';
import { settingsExpectation } from './wave1-native-emitted-observability.mjs';
import { observabilityFor } from './wave1-native-profile.mjs';
import {
  assertLiveObservabilityBeforeDeploy,
  waitForScriptObservability,
} from './wave1-native-script-settings.mjs';

test('gateway and redirect deployment configs keep only sampled request summaries', () => {
  const expected = {
    enabled: true,
    headSamplingRate: 0.01,
    redactQueryString: true,
    logs: { enabled: true, headSamplingRate: 0.01, invocationLogs: false },
    traces: { enabled: false },
  };
  assert.deepEqual(config.worker.observability, expected);
  for (const file of ['wrangler.jsonc', 'wrangler.subdomain-redirect.jsonc']) {
    const wrangler = readJsonc(
      new URL(`../../apps/gateway/${file}`, import.meta.url)
    );
    assert.deepEqual(
      buildOutputObservability(wrangler.observability),
      expected
    );
    assert.notEqual(wrangler.logpush, true);
    assert.equal(wrangler.tail_consumers, undefined);
    assert.equal(wrangler.streaming_tail_consumers, undefined);
  }
});

test('Calendar checks the emitted and live invocation logging policy', async () => {
  const worker = 'tuturuuu-calendar';
  const expected = observabilityFor('calendar');
  const observability = buildOutputObservability(expected);
  const emitted = {
    app: 'calendar',
    worker,
    readWorkerConfig: async () => ({ observability }),
  };
  assert.deepEqual(await settingsExpectation(emitted), expected);
  assert.doesNotThrow(() =>
    assertLiveObservabilityBeforeDeploy({
      worker,
      expected,
      settings: { observability: expected },
    })
  );
  const live = structuredClone(expected);
  live.logs.invocation_logs = true;
  assert.throws(
    () =>
      assertLiveObservabilityBeforeDeploy({
        worker,
        expected,
        settings: { observability: live },
      }),
    /live script settings differ/u
  );
  observability.logs.invocationLogs = true;
  await assert.rejects(
    settingsExpectation(emitted),
    /Build Output observability differs/u
  );
});

for (const [label, enableExport] of [
  [
    'log destinations',
    (settings) => (settings.observability.logs.destinations = ['fixture']),
  ],
  [
    'trace destinations',
    (settings) => (settings.observability.traces.destinations = ['fixture']),
  ],
  ['Logpush', (settings) => (settings.logpush = true)],
  [
    'tail consumers',
    (settings) => (settings.tail_consumers = [{ service: 'fixture' }]),
  ],
  [
    'streaming tail consumers',
    (settings) =>
      (settings.streaming_tail_consumers = [{ service: 'fixture' }]),
  ],
]) {
  test(`Calendar requires ${label} to be clear before and after deployment`, async () => {
    const worker = 'tuturuuu-calendar';
    const expected = observabilityFor('calendar');
    const good = {
      observability: structuredClone(expected),
      logpush: false,
      tail_consumers: [],
    };
    good.observability.logs.destinations = [];
    good.observability.traces.destinations = [];
    const bad = structuredClone(good);
    enableExport(bad);
    assert.throws(
      () =>
        assertLiveObservabilityBeforeDeploy({
          worker,
          expected,
          settings: bad,
        }),
      /live script settings differ/u
    );
    assert.doesNotThrow(() =>
      assertLiveObservabilityBeforeDeploy({ worker, expected, settings: good })
    );

    let reads = 0;
    let clock = 0;
    await waitForScriptObservability({
      worker,
      expected,
      readSettings: async () => ({
        success: true,
        result: reads++ === 0 ? bad : good,
      }),
      timing: {
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
      },
    });
    assert.equal(reads, 2);
  });
}
