import { describe, expect, it } from 'vitest';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import {
  type MiraAdmissionInput,
  meetWorkspaceFundsMira,
  miraDemoAdmission,
  originalWorkspaceCreatorId,
} from './demo-admission';

function input(): MiraAdmissionInput {
  return {
    actor: {
      id: 'actor',
      email: 'demo@tuturuuu.com',
      email_confirmed_at: '2026-11-01T00:00:00Z',
      identities: [{ provider: 'email', identity_data: {} }],
    },
    workspaceId: 'workspace',
    meetingId: 'meeting',
    workspaceMember: true,
    admitted: true,
    explicitEnable: true,
    disabled: false,
    personalWorkspace: true,
    workspaceOwnerId: 'actor',
    workspaceAccepted: true,
  };
}

describe('Mira server admission', () => {
  it.each(['demo@tuturuuu.com'])(
    'permits authoritative verified exact-domain identity %s in its own Personal workspace with acceptance',
    (email) => {
      const request = input();
      request.actor!.email = email;
      expect(miraDemoAdmission(request)).toEqual({
        allowed: true,
        authority: 'verified-personal',
        payer: 'tuturuuu',
      });
    }
  );

  it.each([
    'demo@sub.tuturuuu.com',
    'demo@tuturuuu.com.example',
    'demo@tuturuuuXcom',
    'demo@tuturuuu.com ',
    'demo@example.com',
    'demo@xwf.tuturuuu.com',
  ])('does not grant the internal exception to %s', (email) => {
    const request = input();
    request.actor!.email = email;
    expect(miraDemoAdmission(request).allowed).toBe(false);
  });

  it('requires verification and preserves explicit-enable and kill-switch checks', () => {
    const request = input();
    expect(
      miraDemoAdmission({
        ...request,
        actor: { ...request.actor!, email_confirmed_at: null },
      }).allowed
    ).toBe(false);
    for (const disabled of [true, undefined, 'false', 0, null])
      expect(miraDemoAdmission({ ...request, disabled }).allowed).toBe(false);
    for (const explicitEnable of [false, undefined, 'true', 1, null])
      expect(miraDemoAdmission({ ...request, explicitEnable }).allowed).toBe(
        false
      );
  });

  it('admits staff who are not workspace members but never skips participation', () => {
    const request = input();
    expect(
      miraDemoAdmission({ ...request, workspaceMember: false }).allowed
    ).toBe(true);
    expect(miraDemoAdmission({ ...request, admitted: false }).allowed).toBe(
      false
    );
    expect(miraDemoAdmission({ ...request, actor: null }).allowed).toBe(false);
  });

  it('admits paid Personal tiers to pay with their own credits, never free accounts', () => {
    const request = input();
    request.actor!.email = 'paid@example.com';
    for (const paidAccount of [false, undefined, 'true', 1, null])
      expect(miraDemoAdmission({ ...request, paidAccount })).toEqual({
        allowed: false,
        reason: 'plan',
      });
    expect(miraDemoAdmission({ ...request, paidAccount: true })).toEqual({
      allowed: true,
      authority: 'workspace-admin',
      payer: 'account',
    });
    // A paid account's own Personal workspace still needs its 18+ attestation.
    expect(
      miraDemoAdmission({
        ...request,
        paidAccount: true,
        workspaceAccepted: false,
      })
    ).toEqual({ allowed: false, reason: 'workspace' });
    expect(
      miraDemoAdmission({
        ...request,
        paidAccount: true,
        actor: { ...request.actor!, email_confirmed_at: null },
      })
    ).toEqual({ allowed: false, reason: 'account' });
  });

  it('bills staff to the root workspace even in an attested team workspace', () => {
    const request = input();
    request.personalWorkspace = false;
    request.workspaceOwnerId = 'owner';
    expect(miraDemoAdmission(request)).toEqual({
      allowed: true,
      authority: 'workspace-admin',
      payer: 'tuturuuu',
    });
    expect(miraDemoAdmission({ ...request, workspaceAccepted: false })).toEqual(
      {
        allowed: false,
        reason: 'workspace',
      }
    );
  });

  describe('meeting workspace funding', () => {
    const staff = {
      email: 'host@tuturuuu.com',
      email_confirmed_at: '2026-11-01T00:00:00Z',
      identities: [{ provider: 'email', identity_data: {} }],
    };
    const customer = { ...staff, email: 'host@example.com' };
    const freeUser = {
      id: 'free-user',
      email: 'person@example.com',
      email_confirmed_at: '2026-11-01T00:00:00Z',
      identities: [{ provider: 'email', identity_data: {} }],
    };
    function attendee(
      workspace: Parameters<typeof meetWorkspaceFundsMira>[0],
      overrides: Partial<MiraAdmissionInput> = {}
    ) {
      return miraDemoAdmission({
        ...input(),
        actor: freeUser,
        personalWorkspace: false,
        workspaceOwnerId: 'owner',
        workspaceFunded: meetWorkspaceFundsMira(workspace),
        ...overrides,
      });
    }

    it.each(['PRO', 'MAX', 'ULTRA', 'ENTERPRISE'])(
      'funds every admitted participant of a %s workspace',
      (tier) => {
        for (const workspaceMember of [true, false])
          expect(
            attendee(
              { workspaceId: 'ws', tier, creator: customer },
              {
                workspaceMember,
              }
            )
          ).toEqual({
            allowed: true,
            authority: 'workspace-admin',
            payer: 'account',
          });
      }
    );

    it('funds members and guests of a free workspace created by staff', () => {
      for (const workspaceMember of [true, false])
        expect(
          attendee(
            { workspaceId: 'ws', tier: 'FREE', creator: staff },
            {
              workspaceMember,
            }
          ).allowed
        ).toBe(true);
    });

    it('funds the root workspace whatever its tier', () => {
      expect(
        attendee({ workspaceId: ROOT_WORKSPACE_ID, tier: 'FREE' }).allowed
      ).toBe(true);
    });

    it('refuses a free account in a free or Plus workspace created by a customer', () => {
      for (const tier of ['FREE', 'PLUS', null, undefined, 'UNKNOWN'])
        for (const workspaceMember of [true, false])
          expect(
            attendee(
              { workspaceId: 'ws', tier, creator: customer },
              {
                workspaceMember,
              }
            )
          ).toEqual({ allowed: false, reason: 'plan' });
    });

    it('admits a free-workspace participant with a paid Personal plan', () => {
      expect(
        attendee(
          { workspaceId: 'ws', tier: 'FREE', creator: customer },
          { paidAccount: true, workspaceMember: false }
        ).allowed
      ).toBe(true);
    });

    it('admits staff as a guest of a free customer workspace', () => {
      expect(
        attendee(
          { workspaceId: 'ws', tier: 'FREE', creator: customer },
          {
            actor: { ...staff, id: 'staff-guest' },
            workspaceMember: false,
          }
        )
      ).toEqual({
        allowed: true,
        authority: 'workspace-admin',
        payer: 'tuturuuu',
      });
    });

    it('keeps admission, 18+ acceptance and account confirmation fences when funded', () => {
      const pro = { workspaceId: 'ws', tier: 'PRO', creator: customer };
      expect(attendee(pro, { admitted: false })).toEqual({
        allowed: false,
        reason: 'participation',
      });
      expect(attendee(pro, { workspaceAccepted: false })).toEqual({
        allowed: false,
        reason: 'workspace',
      });
      expect(
        attendee(pro, { actor: { ...freeUser, email_confirmed_at: null } })
      ).toEqual({ allowed: false, reason: 'account' });
      expect(attendee(pro, { workspaceFunded: 'true' }).allowed).toBe(false);
    });

    it('does not count unverified or QA staff-looking creators', () => {
      for (const creator of [
        { ...staff, email_confirmed_at: null },
        { ...staff, identities: [] },
        { ...staff, email: 'host@sub.tuturuuu.com' },
        undefined,
      ])
        expect(
          meetWorkspaceFundsMira({ workspaceId: 'ws', tier: 'FREE', creator })
        ).toBe(false);
    });
  });

  it('judges staff creation by the original creator, never a later owner', () => {
    expect(originalWorkspaceCreatorId('current', [])).toBe('current');
    expect(
      originalWorkspaceCreatorId('staff-now', [
        { previous_creator_id: 'customer' },
      ])
    ).toBe('customer');
    expect(originalWorkspaceCreatorId('current', undefined)).toBeNull();
    expect(
      originalWorkspaceCreatorId('current', [{ previous_creator_id: null }])
    ).toBeNull();
  });
});
