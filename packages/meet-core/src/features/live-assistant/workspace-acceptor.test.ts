import { describe, expect, it, vi } from 'vitest';
import { hasMiraAdultAttestation } from './participant-consent';
import { miraAcceptorEligible } from './workspace-acceptor';

const owner = '00000000-0000-4000-8000-0000000000a1';
const admin = '00000000-0000-4000-8000-0000000000b2';
const checks = (roles: {
  admin?: boolean;
  staff?: boolean;
  fail?: boolean;
}) => ({
  isWorkspaceAdmin: vi.fn(async () => {
    if (roles.fail) throw new Error('lookup failed');
    return roles.admin === true;
  }),
  isVerifiedStaff: vi.fn(async () => roles.staff === true),
});

describe('miraAcceptorEligible', () => {
  it('needs no role lookup for the owner or a missing acceptance', async () => {
    const lookup = checks({ admin: true });
    expect(await miraAcceptorEligible({ actorId: owner }, owner, lookup)).toBe(
      false
    );
    expect(await miraAcceptorEligible(null, owner, lookup)).toBe(false);
    expect(lookup.isWorkspaceAdmin).not.toHaveBeenCalled();
  });

  it('counts a current admin or verified staff account', async () => {
    expect(
      await miraAcceptorEligible(
        { actorId: admin },
        owner,
        checks({ admin: true })
      )
    ).toBe(true);
    expect(
      await miraAcceptorEligible(
        { actorId: admin },
        owner,
        checks({ staff: true })
      )
    ).toBe(true);
    expect(
      await miraAcceptorEligible({ actorId: admin }, owner, () =>
        checks({ staff: true })
      )
    ).toBe(true);
  });

  it('stops counting a demoted admin and fails closed on lookup errors', async () => {
    expect(
      await miraAcceptorEligible({ actorId: admin }, owner, checks({}))
    ).toBe(false);
    expect(
      await miraAcceptorEligible(
        { actorId: admin },
        owner,
        checks({ fail: true })
      )
    ).toBe(false);
    expect(
      await miraAcceptorEligible({ actorId: admin }, owner, () => {
        throw new Error('unavailable');
      })
    ).toBe(false);
  });
});

describe('hasMiraAdultAttestation', () => {
  const attestation = {
    workspaceId: 'ws',
    actorId: admin,
    attestedAt: 1,
    audience: 'adults-only' as const,
  };
  it('accepts a non-owner acceptance only when the reader found it eligible', () => {
    expect(
      hasMiraAdultAttestation({
        workspaceId: 'ws',
        attestation,
        workspaceOwnerId: owner,
      })
    ).toBe(false);
    expect(
      hasMiraAdultAttestation({
        workspaceId: 'ws',
        attestation,
        workspaceOwnerId: owner,
        acceptorEligible: true,
      })
    ).toBe(true);
    expect(
      hasMiraAdultAttestation({
        workspaceId: 'other',
        attestation,
        workspaceOwnerId: owner,
        acceptorEligible: true,
      })
    ).toBe(false);
  });
});
