import { describe, expect, it } from 'vitest';
import {
  CRON_PRODUCER_FILE,
  REQUIRED_WORKFLOW_FILES,
  summarizeCandidateRuns,
} from './release-candidates';
import {
  buildPinBundle,
  candidateCommands,
  parseCiFence,
  parseCiRegistration,
  pinControls,
  pinGates,
} from './release-pin-bundle';

const sha = 'a'.repeat(40);
const repo = { full_name: 'tutur3u/platform' };
const run = (file: string, over: Record<string, unknown> = {}) => ({
  id: 1,
  name: file,
  path: `.github/workflows/${file}`,
  event: 'workflow_dispatch',
  head_branch: `release-candidate/${sha}`,
  head_sha: sha,
  status: 'completed',
  conclusion: 'success',
  created_at: '2026-11-24T01:00:00Z',
  html_url: 'https://github.com/tutur3u/platform/actions/runs/1',
  repository: repo,
  head_repository: repo,
  ...over,
});
const summary = (cron: Record<string, unknown> = {}) =>
  summarizeCandidateRuns(sha, {
    workflow_runs: REQUIRED_WORKFLOW_FILES.map((file, index) =>
      run(file, {
        id: index + 1,
        ...(file === CRON_PRODUCER_FILE ? cron : {}),
      })
    ),
  });
const mainPush = { event: 'push', head_branch: 'main' };

describe('pinGates', () => {
  it('passes only a green set with a main-push producer', () => {
    expect(pinGates(summary(mainPush))).toEqual([
      { id: 'required_ci', state: 'pass' },
      { id: 'cron_artifact', state: 'pass' },
    ]);
    expect(pinGates(summary())[1]).toEqual({
      id: 'cron_artifact',
      state: 'block',
    });
  });
  it('never passes unknown evidence', () => {
    const unknown = summarizeCandidateRuns(sha, null);
    expect(pinGates(unknown).map((gate) => gate.state)).toEqual([
      'pending',
      'pending',
    ]);
    const red = summary({ conclusion: 'failure' });
    expect(pinGates(red).map((gate) => gate.state)).toEqual([
      'block',
      'pending',
    ]);
  });
});

describe('pinControls', () => {
  it('names the exact pin in every command', () => {
    const controls = pinControls(summary(mainPush));
    const commands = controls.flatMap((control) =>
      control.kind === 'command' ? [control.command] : []
    );
    expect(commands).toEqual([
      `gh workflow run release-candidate.yaml -R tutur3u/platform -f sha=${sha}`,
      `gh workflow run release-candidate.yaml -R tutur3u/platform -f sha=${sha} -f mode=status`,
    ]);
  });
  it('never offers promotion, even for a fully green pin', () => {
    const promote = (cron?: Record<string, unknown>) =>
      pinControls(summary(cron)).find((control) => control.id === 'promote');
    expect(promote(mainPush)).toEqual({
      id: 'promote',
      kind: 'missing_contract',
      contract: 'git_sync_pin',
    });
    expect(promote()).toMatchObject({
      kind: 'blocked',
      reason: 'cron_artifact',
    });
    expect(promote({ conclusion: 'failure' })).toMatchObject({
      kind: 'blocked',
      reason: 'required_ci',
    });
    expect(
      pinControls(summary(mainPush)).some(
        (control) =>
          control.kind === 'command' && control.command.includes('git-sync')
      )
    ).toBe(false);
  });
  it('records the dispatch and pin contracts as missing', () => {
    const missing = pinControls(summary()).flatMap((control) =>
      control.kind === 'missing_contract' ? [control.contract] : []
    );
    expect(missing).toEqual(['admin_dispatch', 'coordinator_pins']);
  });
  it('refuses a malformed SHA', () => {
    expect(() => candidateCommands('a'.repeat(39))).toThrow();
    expect(() => candidateCommands(`${sha}; rm -rf /`)).toThrow();
  });
});

describe('buildPinBundle', () => {
  it('omits controls for a viewer', () => {
    const bundle = buildPinBundle(summary(), { kind: 'absent' }, false);
    expect(bundle.controls).toBeNull();
    expect(bundle.ref).toBe(`release-candidate/${sha}`);
    expect(
      buildPinBundle(summary(), { kind: 'absent' }, true).controls
    ).toHaveLength(5);
  });
});

describe('parseCiRegistration', () => {
  const body = {
    sha,
    before: null,
    base: null,
    runId: 11,
    runAttempt: 1,
    actor: 'ci',
    logsUrl: 'https://github.com/tutur3u/platform/actions/runs/11',
    registeredAt: Date.parse('2026-11-24T00:00:00Z'),
    plan: [
      {
        workflow: 'type-check.yaml',
        run: true,
        reason: 'x',
        closureKey: 'ab12',
      },
      { workflow: 'oxc-check.yaml', run: false, reason: 'x', closureKey: 'ZZ' },
      { workflow: 'other.yaml', run: true, reason: 'x', closureKey: 'cd' },
    ],
  };
  it('keeps the required set with valid closure keys', () => {
    const parsed = parseCiRegistration(sha, body);
    expect(parsed.kind).toBe('registered');
    if (parsed.kind !== 'registered') return;
    expect(parsed.entries.map((entry) => entry.file)).toEqual([
      ...REQUIRED_WORKFLOW_FILES,
    ]);
    const byFile = new Map(parsed.entries.map((e) => [e.file, e]));
    expect(byFile.get('type-check.yaml')).toEqual({
      file: 'type-check.yaml',
      run: true,
      closureKey: 'ab12',
    });
    expect(byFile.get('oxc-check.yaml')?.closureKey).toBeNull();
    expect(byFile.get('security-checks.yaml')).toEqual({
      file: 'security-checks.yaml',
      run: null,
      closureKey: null,
    });
    expect(parsed.registeredAt).toBe('2026-11-24T00:00:00.000Z');
  });
  it('refuses foreign or malformed registrations', () => {
    for (const bad of [
      null,
      [],
      { ...body, sha: 'b'.repeat(40) },
      { ...body, runId: 0 },
      { ...body, registeredAt: 'yesterday' },
      { ...body, plan: null },
    ])
      expect(parseCiRegistration(sha, bad).kind).toBe('unavailable');
  });
  it('drops non-repository log links', () => {
    const parsed = parseCiRegistration(sha, {
      ...body,
      logsUrl: 'https://evil.example/actions/runs/11',
    });
    expect(parsed.kind === 'registered' && parsed.logsUrl).toBeNull();
  });
});

describe('parseCiFence', () => {
  it('reads running only from an explicit flag', () => {
    expect(parseCiFence({ meta: { stopped: false } })).toEqual({
      kind: 'running',
    });
    expect(parseCiFence({ meta: { stopped: true, stopReason: 'r' } })).toEqual({
      kind: 'stopped',
      reason: 'r',
    });
    expect(parseCiFence({ meta: {} }).kind).toBe('unavailable');
    expect(parseCiFence(null).kind).toBe('unavailable');
  });
});
