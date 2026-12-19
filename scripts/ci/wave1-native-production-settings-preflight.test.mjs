// Calendar, 18 Dec 2026 (run 50230444828): live script settings sampled at
// 0.05 while the wave-1 profile pins 1. Production publication (a version
// upload, then a deployments POST) never writes script settings, so the
// release activated at 100% and then failed the post-activation settings
// check with the new version serving. The read-only preflight now refuses
// that case before any write.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  newId,
  oldId,
  setup,
  sha,
} from './wave1-native-production-test-helper.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { productionFailureMessage } from './wave1-native-upload-error.mjs';
import {
  assertLiveObservabilityBeforeDeploy,
  ScriptObservabilityPreflightError,
} from './wave1-native-script-settings.mjs';

const drifted = { observability: { enabled: true, head_sampling_rate: 0.05 } };

test('Calendar with live sampling 0.05 refuses in preflight before any write', async (t) => {
  const p = setup(t, { app: 'calendar' });
  p.state.scriptSettings = drifted;
  await assert.rejects(p.run(), (error) => {
    assert.match(
      productionFailureMessage(error),
      /tuturuuu-calendar live script settings differ from the release profile before deploy \(expected enabled=true, head_sampling_rate=1; observed enabled=true, head_sampling_rate=0\.05\)\. Nothing was deployed\./
    );
    return true;
  });
  assert.equal(p.state.preflightSettingsReads, 1);
  assert.equal(p.state.settingsReads, 0);
  assert.equal(p.state.writes, 0);
  assert.deepEqual(p.state.deploymentWrites, []);
  assert.equal(p.state.active, oldId);
});

for (const app of ['mail', 'apps', 'finance', 'drive'])
  test(`${app} with drifted live settings refuses in preflight`, async (t) => {
    const p = setup(t, { app });
    p.state.scriptSettings = {
      observability: { enabled: false, head_sampling_rate: 1 },
    };
    await assert.rejects(p.run(), ScriptObservabilityPreflightError);
    assert.equal(p.state.writes, 0);
    assert.equal(p.state.active, oldId);
  });

test('Calendar with matching live settings reads them once in preflight and publishes', async (t) => {
  const p = setup(t, { app: 'calendar' });
  const result = await p.run();
  assert.equal(result.state, 'accepted-private');
  assert.equal(p.state.preflightSettingsReads, 1);
  assert.equal(p.state.settingsReads, 1);
  assert.equal(p.state.writes, 1);
});

test('preflight check compares both fields and names only scalar values', () => {
  const expected = { enabled: true, head_sampling_rate: 1 };
  assertLiveObservabilityBeforeDeploy({
    worker: 'w',
    expected,
    settings: { observability: { ...expected, logs: { secret: 'x' } } },
  });
  for (const settings of [
    { observability: { enabled: true, head_sampling_rate: 0.05 } },
    { observability: { enabled: false, head_sampling_rate: 1 } },
    { observability: null },
    {},
    null,
  ])
    assert.throws(
      () =>
        assertLiveObservabilityBeforeDeploy({
          worker: 'w',
          expected,
          settings,
        }),
      (error) => {
        assert.ok(error instanceof ScriptObservabilityPreflightError);
        assert.doesNotMatch(error.message, /secret|logs/);
        return true;
      }
    );
});

test('a superseded run stops as superseded even with drifted settings', async (t) => {
  const p = setup(t, { app: 'calendar' });
  p.state.scriptSettings = drifted;
  p.state.liveSha = 'f'.repeat(40);
  p.state.compareStatus = 'ahead';
  const result = await p.run();
  assert.equal(result.state, 'superseded');
  assert.equal(p.state.preflightSettingsReads, 0);
  assert.equal(p.state.writes, 0);
});

test('a reconciled run (version already active) skips the preflight read', async (t) => {
  const p = setup(t, { app: 'calendar' });
  p.state.ids = [newId];
  p.state.active = newId;
  p.state.uppercaseVersionDetail = true;
  p.state.prior = true;
  const result = await p.run();
  assert.equal(result.reconciled, true);
  // With the target already active the fixture counts every settings read as
  // post-activation, so the real check is settingsReads staying at 1: a
  // preflight read on this path would make it 2.
  assert.equal(p.state.preflightSettingsReads, 0);
  assert.equal(p.state.settingsReads, 1);
  assert.equal(p.state.writes, 0);
});

test('the separate preflight step logs the drifted values and the remedy', async (t) => {
  // The workflow runs `preflight` as its own step, where only the preflight
  // diagnostics print: they must carry the reason, not "operation failed".
  const p = setup(t, { app: 'calendar' });
  p.state.scriptSettings = drifted;
  const env = { ...p.env };
  delete env.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
  const log = t.mock.method(console, 'error', () => {});
  await assert.rejects(
    p.run({ argv: ['calendar', sha, 'preflight'], env }),
    ScriptObservabilityPreflightError
  );
  const failure = JSON.parse(
    readFileSync(
      join(env.RUNNER_TEMP, 'calendar-production-preflight-failure.json'),
      'utf8'
    )
  );
  assert.equal(failure.check, 'Cloudflare script settings');
  assert.equal(
    failure.actual,
    'expected enabled=true, head_sampling_rate=1; observed enabled=true, head_sampling_rate=0.05; nothing was deployed; apply a release-authority-ACKed settings PATCH, then dispatch the release again'
  );
  const output = log.mock.calls
    .map(({ arguments: args }) => args.join(' '))
    .join('\n');
  assert.match(
    output,
    /observed .*head_sampling_rate=0\.05; nothing was deployed; apply a release-authority-ACKed settings PATCH/
  );
  assert.equal(p.state.writes, 0);
  assert.deepEqual(p.state.deploymentWrites, []);
});
