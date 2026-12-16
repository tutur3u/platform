import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  canRemoveMailboxMember,
  canSetCatchAllTarget,
  canUpdateMailboxMemberRole,
  decideInboundRoute,
  formatFormerEmployeeLabel,
  type InboundMailboxCandidate,
  type InboundMailboxStatus,
  type MailboxMemberRole,
  type MailboxMemberSnapshot,
} from './routing';

const statusArb = fc.constantFrom<InboundMailboxStatus>(
  'active',
  'archived',
  'disabled',
  'quarantined'
);

const roleArb = fc.constantFrom<MailboxMemberRole>(
  'owner',
  'admin',
  'sender',
  'viewer'
);

const localPartArb = fc
  .stringMatching(/^[a-z0-9][a-z0-9._-]{0,20}$/)
  .filter((value) => value.length > 0);

const memberArb = fc
  .record({
    readable: fc.boolean(),
    role: roleArb,
    userId: fc.uuid(),
  })
  .map((member): MailboxMemberSnapshot => member);

const uniqueMembersArb = fc
  .array(memberArb, { maxLength: 6, minLength: 0 })
  .map((members) => {
    const seen = new Set<string>();
    return members.filter((member) => {
      if (seen.has(member.userId)) return false;
      seen.add(member.userId);
      return true;
    });
  });

const validCatchAllArb = fc
  .integer({ max: 10, min: 1 })
  .map((readableMemberCount): InboundMailboxCandidate => ({
    address: 'catchall@tuturuuu.com',
    id: 'catch-all-mailbox',
    readableMemberCount,
    status: 'active',
    type: 'personal',
  }));

describe('inbound mail routing invariants (law-based)', () => {
  it('always resolves any address to >= 1 readable destination when a valid catch-all is configured', () => {
    fc.assert(
      fc.property(
        localPartArb,
        validCatchAllArb,
        fc.option(
          fc.record({
            id: fc.uuid(),
            readableMemberCount: fc.integer({ max: 8, min: 0 }),
            status: statusArb,
            type: fc.constantFrom<'personal' | 'shared'>('personal', 'shared'),
          }),
          { nil: null }
        ),
        fc.option(
          fc.record({
            readable: fc.boolean(),
            userId: fc.uuid(),
          }),
          { nil: null }
        ),
        fc.boolean(),
        fc.constantFrom<'active' | 'offboarded' | 'preflight'>(
          'active',
          'offboarded',
          'preflight'
        ),
        fc.option(
          fc.record({
            id: fc.uuid(),
            readableMemberCount: fc.integer({ max: 3, min: 0 }),
            status: statusArb,
          }),
          { nil: null }
        ),
        (
          localPart,
          catchAllMailbox,
          existingMailboxRaw,
          existingAccountRaw,
          employeeManaged,
          employeeReason,
          employeeMailboxRaw
        ) => {
          const recipient = `${localPart}@tuturuuu.com`;
          // Active managed employees are only modelled as healthy when they
          // hold an active readable mailbox; suspended/integrity anomalies fail
          // closed and are tested separately below.
          const effectiveReason =
            employeeReason === 'active' &&
            (!employeeMailboxRaw ||
              employeeMailboxRaw.status !== 'active' ||
              employeeMailboxRaw.readableMemberCount < 1)
              ? 'offboarded'
              : employeeReason;
          const decision = decideInboundRoute({
            catchAll: {
              enabled: true,
              mailbox: catchAllMailbox,
            },
            employeeManaged: {
              mailbox: employeeMailboxRaw
                ? {
                    ...employeeMailboxRaw,
                    address: recipient,
                    type: 'personal',
                  }
                : null,
              managed: employeeManaged,
              reason: employeeManaged ? effectiveReason : null,
            },
            existingAccount: existingAccountRaw
              ? { ...existingAccountRaw, address: recipient }
              : null,
            existingMailbox: existingMailboxRaw
              ? {
                  ...existingMailboxRaw,
                  address: recipient,
                  // Active personal mailboxes with assigned-but-unreadable
                  // owners intentionally fail closed and are covered below.
                  totalMemberCount: existingMailboxRaw.readableMemberCount,
                }
              : null,
            recipient,
          });

          expect(decision).not.toBeNull();
          expect(decision?.readableMemberCount).toBeGreaterThanOrEqual(1);
        }
      ),
      { numRuns: 300 }
    );
  });

  it('enforces shared >=1 readable member > existing account/personal > catch-all precedence', () => {
    fc.assert(
      fc.property(
        localPartArb,
        validCatchAllArb,
        fc.integer({ max: 5, min: 1 }),
        fc.boolean(),
        (localPart, catchAllMailbox, sharedReaders, hasAccount) => {
          const recipient = `${localPart}@tuturuuu.com`;
          const sharedDecision = decideInboundRoute({
            catchAll: { enabled: true, mailbox: catchAllMailbox },
            existingAccount: hasAccount
              ? { address: recipient, readable: true, userId: 'user-1' }
              : null,
            existingMailbox: {
              address: recipient,
              id: 'shared-1',
              readableMemberCount: sharedReaders,
              status: 'active',
              type: 'shared',
            },
            recipient,
          });

          expect(sharedDecision).toEqual({
            kind: 'shared',
            mailboxId: 'shared-1',
            readableMemberCount: sharedReaders,
            route: 'exact',
          });

          // Deleting the shared mailbox reverts to personal account (if readable)
          // or catch-all, never dropping mail.
          const afterDelete = decideInboundRoute({
            catchAll: { enabled: true, mailbox: catchAllMailbox },
            existingAccount: hasAccount
              ? { address: recipient, readable: true, userId: 'user-1' }
              : null,
            existingMailbox: null,
            recipient,
          });

          expect(afterDelete).not.toBeNull();
          expect(afterDelete?.readableMemberCount).toBeGreaterThanOrEqual(1);
          if (hasAccount) {
            expect(afterDelete?.kind).toBe('provision_personal');
          } else {
            expect(afterDelete?.kind).toBe('catch_all');
          }
        }
      ),
      { numRuns: 150 }
    );
  });

  it('routes orphaned 0-member mailboxes to catch-all, and fails closed when an active personal mailbox has unreadable members', () => {
    fc.assert(
      fc.property(
        localPartArb,
        validCatchAllArb,
        fc.constantFrom<'personal' | 'shared'>('personal', 'shared'),
        (localPart, catchAllMailbox, mailboxType) => {
          const recipient = `${localPart}@tuturuuu.com`;
          // 0 total members (unmanaged / orphaned) always falls back to catch-all.
          const orphanedDecision = decideInboundRoute({
            catchAll: { enabled: true, mailbox: catchAllMailbox },
            existingAccount: {
              address: recipient,
              readable: false,
              userId: 'deleted-user',
            },
            existingMailbox: {
              address: recipient,
              id: 'orphaned-mailbox',
              readableMemberCount: 0,
              status: 'active',
              totalMemberCount: 0,
              type: mailboxType,
            },
            recipient,
          });

          expect(orphanedDecision).toEqual({
            catchAllLabel: null,
            kind: 'catch_all',
            mailboxId: catchAllMailbox.id,
            readableMemberCount: catchAllMailbox.readableMemberCount,
            route: 'catch_all',
          });
        }
      ),
      { numRuns: 100 }
    );

    // Active personal mailbox with assigned member(s) who are currently
    // unreadable (e.g. temporarily banned) must fail closed, never leaking
    // private mail to catch-all.
    const suspendedPersonal = decideInboundRoute({
      catchAll: {
        enabled: true,
        mailbox: {
          address: 'catchall@tuturuuu.com',
          id: 'catch-all-mailbox',
          readableMemberCount: 1,
          status: 'active',
          totalMemberCount: 1,
          type: 'personal',
        },
      },
      existingAccount: null,
      existingMailbox: {
        address: 'staff@tuturuuu.com',
        id: 'personal-banned',
        readableMemberCount: 0,
        status: 'active',
        totalMemberCount: 1,
        type: 'personal',
      },
      recipient: 'staff@tuturuuu.com',
    });
    expect(suspendedPersonal).toBeNull();
  });

  it('routes offboarded or pre-flight managed employee addresses to catch-all with a former:<local-part> tag', () => {
    fc.assert(
      fc.property(
        localPartArb,
        validCatchAllArb,
        fc.constantFrom<'offboarded' | 'preflight'>('offboarded', 'preflight'),
        (localPart, catchAllMailbox, reason) => {
          const recipient = `${localPart}@tuturuuu.com`;
          const decision = decideInboundRoute({
            catchAll: { enabled: true, mailbox: catchAllMailbox },
            employeeManaged: { mailbox: null, managed: true, reason },
            existingAccount: null,
            existingMailbox: null,
            recipient,
          });

          expect(decision).toEqual({
            catchAllLabel: formatFormerEmployeeLabel(recipient),
            kind: 'catch_all',
            mailboxId: catchAllMailbox.id,
            readableMemberCount: catchAllMailbox.readableMemberCount,
            route: 'catch_all',
          });
          expect(
            decision?.kind === 'catch_all' && decision.catchAllLabel?.name
          ).toBe(`former: ${localPart}`);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('fails closed on active/provisioning employee anomalies instead of leaking mail to catch-all', () => {
    for (const reason of ['provisioning', 'suspended', 'integrity'] as const) {
      const decision = decideInboundRoute({
        catchAll: {
          enabled: true,
          mailbox: {
            address: 'catchall@tuturuuu.com',
            id: 'catch-all-mailbox',
            readableMemberCount: 1,
            status: 'active',
            totalMemberCount: 1,
            type: 'personal',
          },
        },
        employeeManaged: { mailbox: null, managed: true, reason },
        existingAccount: null,
        existingMailbox: null,
        recipient: 'active-employee@tuturuuu.com',
      });
      expect(decision).toBeNull();
    }
  });

  it('refuses removing the last member/owner/manager of an active shared mailbox or last catch-all reader', () => {
    fc.assert(
      fc.property(
        uniqueMembersArb.filter((members) => members.length >= 1),
        fc.boolean(),
        (members, isCatchAllTarget) => {
          for (const target of members) {
            const check = canRemoveMailboxMember({
              isCatchAllTarget,
              mailboxStatus: 'active',
              mailboxType: 'shared',
              members,
              targetUserId: target.userId,
            });
            const remaining = members.filter((m) => m.userId !== target.userId);
            const remainingReadable = remaining.filter((m) => m.readable);

            if (check.ok) {
              expect(remaining.length).toBeGreaterThanOrEqual(1);
              if (target.readable) {
                expect(remainingReadable.length).toBeGreaterThanOrEqual(1);
              }
              if (isCatchAllTarget) {
                expect(remainingReadable.length).toBeGreaterThanOrEqual(1);
              }
              if (target.role === 'owner' && target.readable) {
                expect(remainingReadable.some((m) => m.role === 'owner')).toBe(
                  true
                );
              }
              if (
                (target.role === 'owner' || target.role === 'admin') &&
                target.readable
              ) {
                expect(
                  remainingReadable.some(
                    (m) => m.role === 'owner' || m.role === 'admin'
                  )
                ).toBe(true);
              }
            }
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it('refuses demoting the last readable owner or manager of an active shared mailbox', () => {
    fc.assert(
      fc.property(
        uniqueMembersArb.filter((members) => members.length >= 1),
        roleArb,
        (members, nextRole) => {
          for (const target of members) {
            const check = canUpdateMailboxMemberRole({
              mailboxStatus: 'active',
              mailboxType: 'shared',
              members,
              nextRole,
              targetUserId: target.userId,
            });
            const othersReadable = members.filter(
              (m) => m.userId !== target.userId && m.readable
            );
            if (
              target.role === 'owner' &&
              target.readable &&
              nextRole !== 'owner' &&
              !othersReadable.some((m) => m.role === 'owner')
            ) {
              expect(check).toEqual({ code: 'last_owner', ok: false });
            }
          }
        }
      ),
      { numRuns: 150 }
    );
  });

  it('refuses configuring an enabled catch-all destination without >= 1 active readable member', () => {
    expect(
      canSetCatchAllTarget({
        enabled: true,
        targetMailbox: {
          address: 'catchall@tuturuuu.com',
          id: 'mb-1',
          readableMemberCount: 0,
          status: 'active',
          type: 'shared',
        },
      })
    ).toEqual({ code: 'no_readable_members', ok: false });

    expect(
      canSetCatchAllTarget({
        enabled: true,
        targetMailbox: {
          address: 'catchall@tuturuuu.com',
          id: 'mb-1',
          readableMemberCount: 2,
          status: 'disabled',
          type: 'shared',
        },
      })
    ).toEqual({ code: 'inactive_mailbox', ok: false });

    expect(
      canSetCatchAllTarget({
        enabled: true,
        targetMailbox: {
          address: 'catchall@tuturuuu.com',
          id: 'mb-1',
          readableMemberCount: 1,
          status: 'active',
          type: 'personal',
        },
      })
    ).toEqual({ ok: true });
  });
});
