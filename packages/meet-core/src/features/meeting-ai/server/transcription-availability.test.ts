import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  attestation: vi.fn(),
  owner: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: mocks.context,
}));
vi.mock('../../live-assistant/server/mira-attestation', () => ({
  readMiraAdultAttestation: mocks.attestation,
  readMiraWorkspaceOwnerId: mocks.owner,
}));

import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { readMeetTranscriptionAvailability } from './transcription-availability';

const PROTECTED = '00000000-0000-4000-8000-0000000000ee';
const CUSTOMER = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const OWNER = '00000000-0000-4000-8000-0000000000a1';
const attested = (workspaceId: string) => ({
  workspaceId,
  actorId: OWNER,
  attestedAt: 1,
  termsVersion: '2026-11-29',
  audience: 'adults-only',
});
/** The production frontend release: operator shutdown lifted. */
const RELEASED = {
  MEET_AI_DISABLED: 'false',
  MEET_AI_PROTECTED_WORKSPACE_IDS: PROTECTED,
};
const withEnv = (env: object | undefined) =>
  mocks.context.mockResolvedValue({ env });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.attestation.mockImplementation(async (id: string) => attested(id));
  mocks.owner.mockResolvedValue(OWNER);
});

describe('meeting transcript availability', () => {
  it('opens for workspaces with owner acceptance', async () => {
    withEnv(RELEASED);
    for (const wsId of [ROOT_WORKSPACE_ID, CUSTOMER])
      expect(await readMeetTranscriptionAvailability(wsId)).toEqual({
        available: true,
      });
  });

  it.each([
    ['source containment', { ...RELEASED, MEET_AI_DISABLED: 'true' }],
    ['missing kill switch value', { ...RELEASED, MEET_AI_DISABLED: undefined }],
    ['no Worker env', undefined],
  ])('stays disabled under %s', async (_, env) => {
    withEnv(env);
    expect(await readMeetTranscriptionAvailability(ROOT_WORKSPACE_ID)).toEqual({
      available: false,
      reason: 'disabled',
    });
  });

  it('stays disabled when the Worker context is unavailable', async () => {
    mocks.context.mockRejectedValue(new Error('no context'));
    expect(await readMeetTranscriptionAvailability(ROOT_WORKSPACE_ID)).toEqual({
      available: false,
      reason: 'disabled',
    });
  });

  it.each([
    ['protected', { MEET_AI_PROTECTED_WORKSPACE_IDS: ROOT_WORKSPACE_ID }],
    ['denylisted', { MEET_AI_DISABLED_WORKSPACE_IDS: ROOT_WORKSPACE_ID }],
    ['missing protection config', { MEET_AI_PROTECTED_WORKSPACE_IDS: '' }],
  ])('keeps the internal workspace off when it is %s', async (_, controls) => {
    withEnv({ ...RELEASED, ...controls });
    expect(await readMeetTranscriptionAvailability(ROOT_WORKSPACE_ID)).toEqual({
      available: false,
      reason: 'workspace',
    });
  });

  it('needs the workspace 18+ attestation', async () => {
    withEnv(RELEASED);
    mocks.attestation.mockResolvedValue(null);
    expect(await readMeetTranscriptionAvailability(ROOT_WORKSPACE_ID)).toEqual({
      available: false,
      reason: 'audience',
      code: 'owner_must_enable',
    });
    mocks.attestation.mockResolvedValue(attested(CUSTOMER));
    expect(
      await readMeetTranscriptionAvailability(ROOT_WORKSPACE_ID)
    ).toMatchObject({ reason: 'audience' });
  });

  it('requires the exact accepted terms version on an otherwise valid adult declaration', async () => {
    withEnv(RELEASED);
    for (const termsVersion of [undefined, null, 'old-version']) {
      mocks.attestation.mockResolvedValue({
        ...attested(CUSTOMER),
        termsVersion,
      });
      expect(await readMeetTranscriptionAvailability(CUSTOMER)).toEqual({
        available: false,
        reason: 'audience',
        code: 'terms_required',
      });
    }
  });

  it('ignores a declaration not recorded by the current owner', async () => {
    withEnv(RELEASED);
    mocks.owner.mockResolvedValue('00000000-0000-4000-8000-0000000000b2');
    expect(await readMeetTranscriptionAvailability(CUSTOMER)).toEqual({
      available: false,
      reason: 'audience',
      code: 'owner_must_enable',
    });
    // A deleted or ownerless workspace has no current owner.
    mocks.owner.mockResolvedValue(null);
    expect(await readMeetTranscriptionAvailability(CUSTOMER)).toMatchObject({
      reason: 'audience',
      code: 'owner_must_enable',
    });
  });

  it('reports a failed owner lookup as retryable', async () => {
    withEnv(RELEASED);
    mocks.owner.mockRejectedValue(new Error('lookup failed'));
    expect(await readMeetTranscriptionAvailability(CUSTOMER)).toEqual({
      available: false,
      reason: 'error',
      code: 'temporary_error_retry',
    });
  });

  it('reports a failed attestation lookup as retryable', async () => {
    withEnv(RELEASED);
    mocks.attestation.mockRejectedValue(new Error('lookup failed'));
    expect(await readMeetTranscriptionAvailability(ROOT_WORKSPACE_ID)).toEqual({
      available: false,
      reason: 'error',
      code: 'temporary_error_retry',
    });
  });
});

describe('Parley', () => {
  it('keeps room transcription off', async () => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_MEETING_APP', 'parley');
    const parley = await import('./transcription-availability');
    withEnv(RELEASED);
    expect(
      await parley.readMeetTranscriptionAvailability(ROOT_WORKSPACE_ID)
    ).toEqual({ available: false, reason: 'disabled' });
    vi.unstubAllEnvs();
  });
});
