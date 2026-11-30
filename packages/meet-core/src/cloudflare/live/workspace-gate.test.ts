import { expect, it, vi } from 'vitest';
import { liveWorkspaceAllowed } from './workspace-gate';
import { requireCurrentPrivateGrant } from './private-grant';
const { room, database } = vi.hoisted(() => ({
  room: vi.fn(),
  database: vi.fn(),
}));
vi.mock('./room', () => ({ liveRoomCommand: room }));
vi.mock('./storage', () => ({ liveDatabase: database }));
const claims = {
  mode: 'personal',
  ownerId: '00000000-0000-4000-8000-0000000000a1',
  meetingId: 'synthetic-meeting',
  inputSource: 'private-microphone',
  consentVersion: 'synthetic-v1',
  consentRevision: 1,
  workspaceAuthority: 'verified-personal',
};
const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const PROTECTED = '00000000-0000-4000-8000-0000000000ee';
const session = { claims, identity: { workspaceId: WS } };
const on = {
  MEET_AI_DISABLED: 'false',
  MEET_AI_PROTECTED_WORKSPACE_IDS: PROTECTED,
};
it('requires explicit false, private authority and consent for Meet and Parley without pilot bypass', () => {
  expect(liveWorkspaceAllowed(on, session)).toBe(true);
  for (const value of [undefined, '', 'true', 'garbage', '*'])
    expect(
      liveWorkspaceAllowed({ ...on, MEET_AI_DISABLED: value }, session)
    ).toBe(false);
  for (const fields of [
    { mode: 'room' },
    { inputSource: undefined },
    { consentRevision: undefined },
    { consentVersion: undefined },
    { workspaceAuthority: undefined },
  ])
    expect(
      liveWorkspaceAllowed(on, {
        ...session,
        claims: { ...claims, ...fields },
      })
    ).toBe(false);
  expect(liveWorkspaceAllowed(undefined, session)).toBe(false);
  // The gate is app-agnostic: a Parley claim carries no pilot bypass.
  const parley = {
    ...session,
    claims: { ...claims, app: 'parley', billingWorkspaceId: WS },
  };
  expect(liveWorkspaceAllowed({}, parley)).toBe(false);
  expect(liveWorkspaceAllowed(on, parley)).toBe(true);
});
it('ends an ongoing session as soon as the workspace gate closes for it', () => {
  // Operator shutdown, list changes or missing protection.
  for (const env of [
    { ...on, MEET_AI_KILL_SWITCH: 'true' },
    { ...on, MEET_AI_DISABLED_WORKSPACE_IDS: WS },
    { ...on, MEET_AI_DISABLED_WORKSPACE_IDS: 'garbage' },
    { ...on, MEET_AI_PROTECTED_WORKSPACE_IDS: `${PROTECTED},${WS}` },
    { ...on, MEET_AI_PROTECTED_WORKSPACE_IDS: '' },
  ])
    expect(liveWorkspaceAllowed(env, session)).toBe(false);
  expect(
    liveWorkspaceAllowed(
      {
        ...on,
      },
      session
    )
  ).toBe(true);
  expect(
    liveWorkspaceAllowed(on, {
      ...session,
      identity: { workspaceId: 'synthetic' },
    })
  ).toBe(false);
});
it('rechecks the exact durable own-account/meeting/version/revision before provider connection', async () => {
  const choice = {
    choice: 'continue',
    accountId: claims.ownerId,
    meetingId: claims.meetingId,
    version: claims.consentVersion,
    revision: 1,
  };
  room.mockResolvedValue({ choice });
  database
    .mockResolvedValueOnce([
      { id: WS, creator_id: claims.ownerId, personal: true, deleted: false },
    ])
    .mockResolvedValueOnce([
      {
        ws_id: WS,
        attested_by: claims.ownerId,
        audience: 'adults-only',
        terms_version: '2026-11-29',
        attested_at: '2026-11-20T00:00:00Z',
      },
    ]);
  await expect(
    requireCurrentPrivateGrant({} as never, session as never)
  ).resolves.toBeUndefined();
  for (const changed of [
    null,
    { ...choice, choice: 'mute' },
    { ...choice, revision: 2 },
    { ...choice, accountId: 'other' },
    { ...choice, meetingId: 'other' },
    { ...choice, version: 'old' },
  ]) {
    room.mockResolvedValue({ choice: changed });
    await expect(
      requireCurrentPrivateGrant({} as never, session as never)
    ).rejects.toThrow();
  }
  room.mockRejectedValue(new Error('Synthetic read error'));
  await expect(
    requireCurrentPrivateGrant({} as never, session as never)
  ).rejects.toThrow();
});

it.each(['missing', 'unreadable'])(
  'denies a saved Private Live session when workspace acceptance is %s',
  async (state) => {
    room.mockResolvedValue({
      choice: {
        choice: 'continue',
        accountId: claims.ownerId,
        meetingId: claims.meetingId,
        version: claims.consentVersion,
        revision: 1,
      },
    });
    database.mockResolvedValueOnce([
      { id: WS, creator_id: claims.ownerId, personal: true, deleted: false },
    ]);
    if (state === 'unreadable')
      database.mockRejectedValueOnce(new Error('lookup failed'));
    else database.mockResolvedValueOnce([]);
    await expect(
      requireCurrentPrivateGrant({} as never, session as never)
    ).rejects.toThrow('MIRA_WORKSPACE_UNAVAILABLE');
  }
);

it('revokes an active workspace grant when its owner did not attest', async () => {
  const owner = '00000000-0000-4000-8000-000000000011';
  const manager = '00000000-0000-4000-8000-000000000012';
  const current = {
    ...session,
    claims: { ...claims, workspaceAuthority: 'workspace-admin' },
  };
  room.mockResolvedValue({
    choice: {
      choice: 'continue',
      accountId: claims.ownerId,
      meetingId: claims.meetingId,
      version: claims.consentVersion,
      revision: 1,
    },
  });
  const workspace = [
    { id: WS, creator_id: owner, personal: false, deleted: false },
  ];
  const attestation = (actor: string) => [
    {
      ws_id: WS,
      audience: 'adults-only',
      attested_by: actor,
      terms_version: '2026-11-29',
      attested_at: '2026-11-20T00:00:00Z',
    },
  ];
  database
    .mockResolvedValueOnce(workspace)
    .mockResolvedValueOnce(attestation(owner));
  await expect(
    requireCurrentPrivateGrant({} as never, current as never)
  ).resolves.toBeUndefined();
  database
    .mockResolvedValueOnce(workspace)
    .mockResolvedValueOnce(attestation(manager));
  await expect(
    requireCurrentPrivateGrant({} as never, current as never)
  ).rejects.toThrow('MIRA_WORKSPACE_UNAVAILABLE');
});

it('stops a meeting session whose reservation belongs to another workspace', () => {
  const match = {
    ...session,
    claims: { ...claims, app: 'meet', billingWorkspaceId: WS },
  };
  expect(liveWorkspaceAllowed(on, match)).toBe(true);
  expect(
    liveWorkspaceAllowed(on, {
      ...match,
      claims: { ...match.claims, billingWorkspaceId: PROTECTED },
    })
  ).toBe(false);
});
