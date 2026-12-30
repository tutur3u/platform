// @vitest-environment node
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  download: vi.fn(),
  excludeDraftInheritance: vi.fn(async () => undefined),
  getOrCreateDraftVersion: vi.fn(),
  inheritDraft: vi.fn(),
  upload: vi.fn(),
}));

vi.mock('./draft-inheritance', () => ({
  excludeDraftInheritance: mocks.excludeDraftInheritance,
  getOrCreateDraftVersion: mocks.getOrCreateDraftVersion,
  inheritDraft: mocks.inheritDraft,
}));
vi.mock('@/lib/workspace-storage-provider', () => ({
  downloadWorkspaceStorageObjectForProvider: mocks.download,
  uploadWorkspaceStorageFileDirect: mocks.upload,
}));
vi.mock('@tuturuuu/auth/api-keys', () => ({
  hashApiKey: async (token: string) =>
    `sha256:${createHash('sha256').update(token).digest('hex')}`,
  validateApiKeyHash: async (token: string, hash: string) =>
    hash === `sha256:${createHash('sha256').update(token).digest('hex')}`,
}));

import {
  MOBILE_DEPLOYMENT_GITHUB_ENVIRONMENT,
  MOBILE_DEPLOYMENT_REF,
  MOBILE_DEPLOYMENT_REPOSITORY,
  MOBILE_DEPLOYMENT_REPOSITORY_ID,
  MOBILE_DEPLOYMENT_REPOSITORY_OWNER_ID,
  MOBILE_DEPLOYMENT_RUNNER_ENVIRONMENT,
  MOBILE_DEPLOYMENT_WORKFLOW_REF,
  MOBILE_INTERNAL_DELIVERY_TOKEN_NAME,
  MOBILE_INTERNAL_DELIVERY_WORKFLOW_REF,
} from './constants';
import { encryptSecretValue } from './crypto';
import { MobileDeploymentOidcError, validateGitHubOidcClaims } from './oidc';
import {
  fetchMobileDeploymentBundle,
  issueMobileDeploymentCiToken,
  revokeMobileDeploymentCiToken,
} from './store';
import {
  claims as storeClaims,
  setupStoreFixture,
  USER_ID,
} from './store-fixtures.test-support';

const INTERNAL = MOBILE_INTERNAL_DELIVERY_WORKFLOW_REF;
const STORE = MOBILE_DEPLOYMENT_WORKFLOW_REF;
const valid = {
  actor: 'synthetic-actor',
  environment: MOBILE_DEPLOYMENT_GITHUB_ENVIRONMENT,
  event_name: 'workflow_dispatch',
  job_workflow_ref: INTERNAL,
  ref: MOBILE_DEPLOYMENT_REF,
  repository: MOBILE_DEPLOYMENT_REPOSITORY,
  repository_id: MOBILE_DEPLOYMENT_REPOSITORY_ID,
  repository_owner_id: MOBILE_DEPLOYMENT_REPOSITORY_OWNER_ID,
  runner_environment: MOBILE_DEPLOYMENT_RUNNER_ENVIRONMENT,
  run_attempt: '1',
  run_id: '1234567890',
  sha: '0123456789abcdef0123456789abcdef01234567',
  workflow_ref: INTERNAL,
};
const file = (name: string, ref = 'refs/heads/main') =>
  `${MOBILE_DEPLOYMENT_REPOSITORY}/.github/workflows/${name}@${ref}`;

describe('identity of the internal delivery workflow', () => {
  it('is pinned to one file on main', () => {
    expect(INTERNAL).toBe(
      'tutur3u/platform/.github/workflows/mobile-rn-internal-delivery.yaml@refs/heads/main'
    );
    expect(validateGitHubOidcClaims(valid).workflowRef).toBe(INTERNAL);
  });

  it.each([
    [
      'the store workflow calling the internal one',
      { workflow_ref: STORE },
      'invalid_workflow',
    ],
    [
      'the internal workflow calling the store one',
      { job_workflow_ref: STORE },
      'invalid_workflow',
    ],
    ['no job workflow', { job_workflow_ref: undefined }, 'invalid_workflow'],
    [
      'a third file',
      {
        job_workflow_ref: file('mobile-internal.yaml'),
        workflow_ref: file('mobile-internal.yaml'),
      },
      'invalid_workflow',
    ],
    [
      'a near-miss file name',
      {
        job_workflow_ref: file('mobile-rn-internal-delivery.yml'),
        workflow_ref: file('mobile-rn-internal-delivery.yml'),
      },
      'invalid_workflow',
    ],
    [
      'the file of another branch',
      {
        job_workflow_ref: file(
          'mobile-rn-internal-delivery.yaml',
          'refs/heads/other'
        ),
        workflow_ref: file(
          'mobile-rn-internal-delivery.yaml',
          'refs/heads/other'
        ),
      },
      'invalid_workflow',
    ],
    ['another branch', { ref: 'refs/heads/other' }, 'invalid_ref'],
    ['a pull request ref', { ref: 'refs/pull/1/merge' }, 'invalid_ref'],
    ['a pull request', { event_name: 'pull_request' }, 'invalid_event'],
    [
      'a pull request target',
      { event_name: 'pull_request_target' },
      'invalid_event',
    ],
    ['a push', { event_name: 'push' }, 'invalid_event'],
    ['a schedule', { event_name: 'schedule' }, 'invalid_event'],
    ['a second attempt', { run_attempt: '2' }, 'invalid_run'],
    [
      'an attempt that only looks like the first',
      { run_attempt: '01' },
      'invalid_run',
    ],
    [
      'a self-hosted machine',
      { runner_environment: 'self-hosted' },
      'invalid_runner',
    ],
    [
      'another environment',
      { environment: 'production' },
      'invalid_environment',
    ],
    [
      'another repository',
      { repository: 'attacker/platform' },
      'invalid_repository',
    ],
  ])('refuses %s', (_label, change, code) => {
    let refusal: unknown;
    try {
      validateGitHubOidcClaims({ ...valid, ...change });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(MobileDeploymentOidcError);
    expect(refusal).toMatchObject({ code, message: 'Unauthorized' });
  });

  it('still answers a second attempt of the store workflow', () => {
    expect(
      validateGitHubOidcClaims({
        ...valid,
        job_workflow_ref: STORE,
        run_attempt: '2',
        workflow_ref: STORE,
      }).runAttempt
    ).toBe('2');
  });
});

describe('the vault switch of the internal delivery workflow', () => {
  const fx = setupStoreFixture(mocks);
  beforeEach(() => fx.seedActiveVersion());

  const issue = async (name: string) =>
    (
      await issueMobileDeploymentCiToken({
        db: fx.db as never,
        expiresInDays: 30,
        name,
        platforms: ['android', 'ios'],
        userId: USER_ID,
      })
    ).token;
  const fetchAs = (
    workflowRef: string,
    token: string,
    platform: 'android' | 'ios' = 'android'
  ) =>
    fetchMobileDeploymentBundle({
      claims: { ...storeClaims, workflowRef },
      db: fx.db as never,
      platform,
      requestIp: null,
      token,
    });
  const refused = { code: 'invalid_token', status: 401 };

  it('is off without its own token, also with a valid store token', async () => {
    const store = await issue('GitHub Actions mobile deploy');

    for (const platform of ['android', 'ios'] as const)
      await expect(fetchAs(INTERNAL, store, platform)).rejects.toMatchObject(
        refused
      );
    expect(mocks.download).not.toHaveBeenCalled();
    await expect(fetchAs(STORE, store)).resolves.toBeDefined();
  });

  it('answers with its own token, which no other workflow can use', async () => {
    const token = await issue(MOBILE_INTERNAL_DELIVERY_TOKEN_NAME);

    await expect(fetchAs(STORE, token)).rejects.toMatchObject(refused);
    expect(mocks.download).not.toHaveBeenCalled();
    await expect(fetchAs(INTERNAL, token)).resolves.toBeDefined();
    await expect(fetchAs(INTERNAL, token, 'ios')).resolves.toBeDefined();
  });

  it('is off again as soon as the token is revoked', async () => {
    const token = await issue(MOBILE_INTERNAL_DELIVERY_TOKEN_NAME);
    await revokeMobileDeploymentCiToken({
      db: fx.db as never,
      tokenId: fx.db.tables.mobile_deployment_ci_tokens[0]?.id as string,
      userId: USER_ID,
    });

    await expect(fetchAs(INTERNAL, token)).rejects.toMatchObject(refused);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it.each(['alpha', 'beta', 'production'])(
    'gets the internal Play track while %s is selected',
    async (track) => {
      const values = fx.db.tables.mobile_deployment_secret_values;
      values.find((row) => row.name === 'GOOGLE_PLAY_TRACK')!.encrypted_value =
        encryptSecretValue(track, fx.activeKey);
      values.push({
        encrypted_value: encryptSecretValue(track, fx.activeKey),
        id: 'env-track',
        kind: 'env',
        name: 'GOOGLE_PLAY_TRACK',
        version_id: 'v-active',
      });
      const internal = await fetchAs(
        INTERNAL,
        await issue(MOBILE_INTERNAL_DELIVERY_TOKEN_NAME)
      );
      const store = await fetchAs(STORE, await issue('store'));

      expect(internal.scalarValues.GOOGLE_PLAY_TRACK).toBe('internal');
      expect(internal.envFile).not.toContain('GOOGLE_PLAY_TRACK');
      expect(store.scalarValues.GOOGLE_PLAY_TRACK).toBe(track);
    }
  );
});
