import { describe, expect, it, vi } from 'vitest';
import type { GithubClaims } from './oidc';
import { findProject } from './projects';
import {
  type AdmissionEnv,
  enforceReleaseTagClaim,
} from './release-admission-guards';

const SHA = 'a'.repeat(40);
const TAG = `refs/tags/release/tasks/${SHA.slice(0, 12)}`;
const target = {
  project: findProject('tasks')!,
  environment: 'production' as const,
};

const claims = (ref = TAG): GithubClaims => ({
  repository: 'tutur3u/platform',
  repository_id: '1',
  ref,
  sha: SHA,
  run_id: '101',
  run_attempt: '1',
  event_name: 'workflow_dispatch',
  job_workflow_ref: `tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@${ref}`,
  workflow_ref: `tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@${ref}`,
  actor: 'github-actions[bot]',
});

const claimed = () =>
  vi.fn<NonNullable<AdmissionEnv['mainFollowCall']>>(async () => ({
    ok: true,
    value: { ok: true },
  }));

describe('enforceReleaseTagClaim main-follow switch', () => {
  it.each([false, undefined])(
    'refuses a claimed tag and names the switch when it is %s',
    async (mainFollowEnabled) => {
      const mainFollowCall = claimed();
      const response = await enforceReleaseTagClaim(
        { now: () => 0, mainFollowEnabled, mainFollowCall },
        target,
        claims()
      );
      expect(response?.status).toBe(403);
      expect(await response?.json()).toEqual({
        error: 'UNCLAIMED_RELEASE_TAG',
        message: 'Main-follow is off, so release tags are refused',
      });
      expect(mainFollowCall).not.toHaveBeenCalled();
    }
  );

  it('admits a claimed tag when it is on', async () => {
    const mainFollowCall = claimed();
    const response = await enforceReleaseTagClaim(
      { now: () => 0, mainFollowEnabled: true, mainFollowCall },
      target,
      claims()
    );
    expect(response).toBeNull();
    expect(mainFollowCall).toHaveBeenCalledOnce();
  });

  it('still refuses when it is on but cannot be asked', async () => {
    const response = await enforceReleaseTagClaim(
      { now: () => 0, mainFollowEnabled: true },
      target,
      claims()
    );
    expect(response?.status).toBe(403);
    expect(await response?.json()).toEqual({
      error: 'UNCLAIMED_RELEASE_TAG',
      message: 'Main-follow release tag verification unavailable',
    });
  });

  it('leaves main dispatches alone when it is off', async () => {
    expect(
      await enforceReleaseTagClaim(
        { now: () => 0, mainFollowEnabled: false },
        target,
        claims('refs/heads/main')
      )
    ).toBeNull();
  });
});
