import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  identity: vi.fn(),
  workspace: vi.fn(),
  membership: vi.fn(),
  host: vi.fn(),
  gate: vi.fn(),
  attestation: vi.fn(),
  tier: vi.fn(),
  transfers: vi.fn(),
}));
vi.mock('../../meeting-ai/server/workspace-gate', () => ({
  meetAiGateEnv: async () => ({ synthetic: 'env' }),
  passesMeetAiOperatorControls: f.gate,
}));
vi.mock('@tuturuuu/utils/meet-hosting', () => ({
  canVerifiedAccountHostMeeting: f.host,
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: f.membership,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: { admin: { getUserById: f.identity } },
    rpc: f.tier,
    schema: (name: string) => ({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            maybeSingle:
              name === 'private' &&
              table === 'workspace_mira_audience_attestations'
                ? f.attestation
                : f.workspace,
          }),
        }),
      }),
    }),
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle:
            table === 'workspace_mira_audience_attestations'
              ? f.attestation
              : f.workspace,
          order: () => ({ limit: f.transfers }),
        }),
      }),
    }),
  }),
}));

import {
  readMiraAdultAttestation,
  readMiraDemoAuthority,
} from './demo-authority';

const actor = {
  id: 'synthetic-actor',
  email: 'synthetic@tuturuuu.com',
  email_confirmed_at: '2026-11-01T00:00:00Z',
  identities: [{ provider: 'email', identity_data: {} }],
};
const workspace = {
  id: 'synthetic-workspace',
  personal: true,
  creator_id: actor.id,
  deleted: false,
};
const request = {
  accountId: actor.id,
  workspaceId: workspace.id,
  meetingId: 'synthetic-meeting',
  admitted: true,
  workspaceMember: true,
  disabledBinding: 'false',
};

beforeEach(() => {
  vi.resetAllMocks();
  f.identity.mockResolvedValue({ data: { user: actor }, error: null });
  f.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
  f.workspace.mockResolvedValue({ data: workspace, error: null });
  f.host.mockResolvedValue(false);
  f.gate.mockReturnValue(true);
  f.tier.mockResolvedValue({ data: 'FREE', error: null });
  f.transfers.mockResolvedValue({ data: [], error: null });
  f.attestation.mockResolvedValue({
    data: {
      ws_id: workspace.id,
      audience: 'adults-only',
      attested_by: actor.id,
      terms_version: '2026-11-29',
      attested_at: '2026-11-20T00:00:00Z',
    },
    error: null,
  });
});

it('uses current server Auth and actual creator_id for a staff-owned Personal workspace', async () => {
  expect(await readMiraDemoAuthority(request)).toEqual({
    allowed: true,
    authority: 'verified-personal',
    payer: 'tuturuuu',
  });
  expect(f.identity).toHaveBeenCalledWith(actor.id);
  // Staff never need the paid-subscription lookup.
  expect(f.host).not.toHaveBeenCalled();
  f.workspace.mockResolvedValue({
    data: { ...workspace, creator_id: 'other' },
    error: null,
  });
  expect((await readMiraDemoAuthority(request)).allowed).toBe(false);
});

it('keeps unattested teams and deleted workspaces off even for staff members', async () => {
  f.attestation.mockResolvedValue({ data: null, error: null });
  f.workspace.mockResolvedValue({
    data: { ...workspace, personal: false },
    error: null,
  });
  expect((await readMiraDemoAuthority(request)).allowed).toBe(false);
  f.workspace.mockResolvedValue({
    data: { ...workspace, deleted: true },
    error: null,
  });
  expect((await readMiraDemoAuthority(request)).allowed).toBe(false);
});

it('fails closed for missing, foreign, unverified or failed authoritative identity reads', async () => {
  for (const user of [
    null,
    { ...actor, id: 'other' },
    { ...actor, email_confirmed_at: null },
  ]) {
    f.identity.mockResolvedValue({ data: { user }, error: null });
    expect((await readMiraDemoAuthority(request)).allowed).toBe(false);
  }
  f.identity.mockRejectedValue(new Error('Synthetic Auth unavailable'));
  expect((await readMiraDemoAuthority(request)).allowed).toBe(false);
});

it('reads only a complete stored attestation and keeps an absent enable binding off', async () => {
  f.attestation.mockResolvedValueOnce({ data: null, error: null });
  expect(await readMiraAdultAttestation(workspace.id)).toBeNull();
  f.attestation.mockResolvedValue({
    data: {
      ws_id: workspace.id,
      audience: 'adults-only',
      attested_by: 'synthetic-admin',
      terms_version: '2026-11-29',
      attested_at: '2026-11-20T00:00:00Z',
    },
    error: null,
  });
  expect(await readMiraAdultAttestation(workspace.id)).toEqual({
    workspaceId: workspace.id,
    actorId: 'synthetic-admin',
    attestedAt: Date.parse('2026-11-20T00:00:00Z'),
    termsVersion: '2026-11-29',
    audience: 'adults-only',
  });
  for (const data of [
    {
      ws_id: 'other',
      audience: 'adults-only',
      attested_by: 'a',
      terms_version: '2026-11-29',
      attested_at: '2026-11-20T00:00:00Z',
    },
    {
      ws_id: workspace.id,
      audience: 'all',
      attested_by: 'a',
      terms_version: '2026-11-29',
      attested_at: '2026-11-20T00:00:00Z',
    },
    {
      ws_id: workspace.id,
      audience: 'adults-only',
      attested_by: null,
      terms_version: '2026-11-29',
      attested_at: '2026-11-20T00:00:00Z',
    },
    {
      ws_id: workspace.id,
      audience: 'adults-only',
      attested_by: 'a',
      terms_version: '2026-11-29',
      attested_at: 'garbage',
    },
  ]) {
    f.attestation.mockResolvedValue({ data, error: null });
    expect(await readMiraAdultAttestation(workspace.id)).toBeNull();
  }
  f.attestation.mockResolvedValue({ data: null, error: { message: 'x' } });
  await expect(readMiraAdultAttestation(workspace.id)).rejects.toThrow();
  f.attestation.mockResolvedValue({ data: null, error: null });
  expect(
    (await readMiraDemoAuthority({ ...request, disabledBinding: undefined }))
      .allowed
  ).toBe(false);
  expect(
    (await readMiraDemoAuthority({ ...request, disabledBinding: 'true' }))
      .allowed
  ).toBe(false);
});

it('decides by workspace funding, not membership, for a non-staff account', async () => {
  const person = { ...actor, email: 'synthetic@example.com' };
  f.identity.mockResolvedValue({ data: { user: person }, error: null });
  f.membership.mockResolvedValue({ ok: false, error: 'membership_missing' });
  expect(
    await readMiraDemoAuthority({ ...request, workspaceMember: false })
  ).toEqual({ allowed: false, reason: 'plan' });
  f.tier.mockResolvedValue({ data: 'PRO', error: null });
  expect(
    await readMiraDemoAuthority({ ...request, workspaceMember: false })
  ).toEqual({ allowed: true, authority: 'workspace-admin', payer: 'account' });
  expect(f.tier).toHaveBeenCalledWith('_resolve_workspace_tier', {
    p_ws_id: workspace.id,
  });
  // An unreadable tier funds nothing.
  f.tier.mockResolvedValue({ data: null, error: { message: 'synthetic' } });
  expect((await readMiraDemoAuthority(request)).allowed).toBe(false);
});

it('funds a free workspace whose creator is verified staff', async () => {
  const person = {
    ...actor,
    id: 'synthetic-guest',
    email: 'guest@example.com',
  };
  const staffOwner = { ...actor, id: 'synthetic-staff-owner' };
  f.identity.mockImplementation(async (id: string) => ({
    data: { user: id === staffOwner.id ? staffOwner : person },
    error: null,
  }));
  f.workspace.mockResolvedValue({
    data: { ...workspace, personal: false, creator_id: staffOwner.id },
    error: null,
  });
  f.attestation.mockResolvedValue({
    data: {
      ws_id: workspace.id,
      audience: 'adults-only',
      attested_by: staffOwner.id,
      terms_version: '2026-11-29',
      attested_at: '2026-11-20T00:00:00Z',
    },
    error: null,
  });
  const guestRequest = {
    ...request,
    accountId: person.id,
    workspaceMember: false,
  };
  expect(await readMiraDemoAuthority(guestRequest)).toMatchObject({
    allowed: true,
  });
  // A workspace transferred to staff keeps its original, non-staff creator.
  f.transfers.mockResolvedValue({
    data: [{ previous_creator_id: 'synthetic-customer' }],
    error: null,
  });
  expect(await readMiraDemoAuthority(guestRequest)).toEqual({
    allowed: false,
    reason: 'plan',
  });
  // An unreadable transfer log funds nothing.
  f.transfers.mockResolvedValue({
    data: null,
    error: { message: 'synthetic' },
  });
  expect((await readMiraDemoAuthority(guestRequest)).allowed).toBe(false);
  f.transfers.mockResolvedValue({ data: [], error: null });
  // A creator who is not verified staff funds nothing on a free workspace.
  f.identity.mockImplementation(async (id: string) => ({
    data: {
      user:
        id === staffOwner.id
          ? { ...staffOwner, email: 'owner@example.com' }
          : person,
    },
    error: null,
  }));
  expect(await readMiraDemoAuthority(guestRequest)).toEqual({
    allowed: false,
    reason: 'plan',
  });
});

it('uses the Meet hosting rule for non-staff accounts and fails closed when it throws', async () => {
  const paid = { ...actor, email: 'synthetic@example.com' };
  f.identity.mockResolvedValue({ data: { user: paid }, error: null });
  expect(await readMiraDemoAuthority(request)).toEqual({
    allowed: false,
    reason: 'plan',
  });
  expect(f.host).toHaveBeenCalledWith(actor.id, paid);
  f.host.mockResolvedValue(true);
  f.attestation.mockResolvedValueOnce({ data: null, error: null });
  // Paid, but the Personal workspace has no stored 18+ attestation yet.
  expect(await readMiraDemoAuthority(request)).toEqual({
    allowed: false,
    reason: 'workspace',
    optIn: 'owner_must_enable',
  });
  f.host.mockRejectedValue(new Error('Synthetic entitlement outage'));
  expect((await readMiraDemoAuthority(request)).allowed).toBe(false);
  f.host.mockResolvedValue(true);
  expect(
    (await readMiraDemoAuthority({ ...request, disabledBinding: 'true' }))
      .allowed
  ).toBe(false);
});

it('requires the meeting workspace to pass the Meet AI workspace gate', async () => {
  f.gate.mockReturnValue(false);
  expect(await readMiraDemoAuthority(request)).toEqual({
    allowed: false,
    reason: 'workspace_disabled',
  });
  expect(f.gate).toHaveBeenCalledWith(workspace.id, { synthetic: 'env' });
});

it('requires the current owner to have attested before admitting a paid account to a team workspace', async () => {
  f.identity.mockResolvedValue({
    data: { user: { ...actor, email: 'synthetic@example.com' } },
    error: null,
  });
  f.host.mockResolvedValue(true);
  f.workspace.mockResolvedValue({
    data: { ...workspace, personal: false, creator_id: 'synthetic-owner' },
    error: null,
  });
  f.attestation.mockResolvedValue({
    data: {
      ws_id: workspace.id,
      audience: 'adults-only',
      attested_by: 'synthetic-owner',
      terms_version: '2026-11-29',
      attested_at: '2026-11-20T00:00:00Z',
    },
    error: null,
  });
  expect(await readMiraDemoAuthority(request)).toEqual({
    allowed: true,
    authority: 'workspace-admin',
    payer: 'account',
  });
  f.workspace.mockResolvedValue({
    data: { ...workspace, personal: false, creator_id: 'another-owner' },
    error: null,
  });
  expect(await readMiraDemoAuthority(request)).toEqual({
    allowed: false,
    reason: 'workspace',
    optIn: 'owner_must_enable',
  });
});

it('fails closed with the same workspace reason for unreadable and absent staff Personal acceptance', async () => {
  f.attestation.mockResolvedValue({ data: null, error: { message: 'x' } });
  expect(await readMiraDemoAuthority(request)).toEqual({
    allowed: false,
    reason: 'workspace',
    optIn: 'unreadable',
  });
  f.attestation.mockResolvedValue({ data: null, error: null });
  f.workspace.mockResolvedValue({
    data: { ...workspace, personal: false },
    error: null,
  });
  expect(await readMiraDemoAuthority(request)).toEqual({
    allowed: false,
    reason: 'workspace',
    optIn: 'owner_must_enable',
  });
});

it('requires renewed owner terms for an otherwise valid Personal workspace opt-in', async () => {
  f.attestation.mockResolvedValue({
    data: {
      ws_id: workspace.id,
      audience: 'adults-only',
      attested_by: actor.id,
      terms_version: 'old',
      attested_at: '2026-11-20T00:00:00Z',
    },
    error: null,
  });
  expect(await readMiraDemoAuthority(request)).toMatchObject({
    allowed: false,
    reason: 'workspace',
    optIn: 'terms_required',
  });
});
