import type { MailMailboxRole } from '@tuturuuu/internal-api';
import { InternalApiError } from '@tuturuuu/internal-api';
import { describe, expect, it } from 'vitest';
import {
  assignableRoles,
  canEditMember,
  canSearchCandidates,
  defaultMemberRole,
  memberErrorCode,
  type MemberPolicyMailbox,
  removalGuard,
  roleChangeGuard,
} from './mail-mailbox-member-policy';

const shared = (role: MailMailboxRole): MemberPolicyMailbox => ({
  groupPolicy: null,
  role,
  type: 'shared',
});
const members = (...roles: MailMailboxRole[]) =>
  roles.map((role) => ({ role }));

describe('shared mailbox member policy', () => {
  it('defaults new shared members to read and reply', () => {
    expect(defaultMemberRole(shared('owner'))).toBe('sender');
    expect(
      defaultMemberRole({ groupPolicy: null, role: 'owner', type: 'personal' })
    ).toBe('viewer');
  });

  it('offers people search only to shared mailbox owners', () => {
    expect(canSearchCandidates(shared('owner'))).toBe(true);
    for (const role of ['admin', 'sender', 'viewer'] as const)
      expect(canSearchCandidates(shared(role))).toBe(false);
    expect(
      canSearchCandidates({
        groupPolicy: null,
        role: 'owner',
        type: 'personal',
      })
    ).toBe(false);
  });

  it('lets only owners grant or edit the owner role', () => {
    expect(assignableRoles(shared('owner'))).toEqual([
      'owner',
      'admin',
      'sender',
      'viewer',
    ]);
    expect(assignableRoles(shared('admin'))).toEqual([
      'admin',
      'sender',
      'viewer',
    ]);
    expect(assignableRoles(shared('sender'))).toEqual([]);
    expect(canEditMember(shared('owner'), { role: 'owner' })).toBe(true);
    expect(canEditMember(shared('admin'), { role: 'owner' })).toBe(false);
    expect(canEditMember(shared('admin'), { role: 'admin' })).toBe(true);
    expect(canEditMember(shared('viewer'), { role: 'viewer' })).toBe(false);
  });

  it('keeps the owner role locked outside plain shared mailboxes', () => {
    const group = {
      groupPolicy: {} as MemberPolicyMailbox['groupPolicy'],
      role: 'owner' as const,
      type: 'shared' as const,
    };
    expect(assignableRoles(group)).toEqual(['admin', 'sender', 'viewer']);
    expect(canEditMember(group, { role: 'owner' })).toBe(false);
  });

  it('guards the last member, owner and manager from removal', () => {
    const mailbox = shared('owner');
    expect(removalGuard(mailbox, members('owner'), { role: 'owner' })).toBe(
      'last_member'
    );
    const roster = members('owner', 'sender');
    expect(removalGuard(mailbox, roster, { role: 'owner' })).toBe('last_owner');
    expect(removalGuard(mailbox, roster, { role: 'sender' })).toBeNull();
    const managed = members('admin', 'viewer');
    expect(removalGuard(mailbox, managed, { role: 'admin' })).toBe(
      'last_manager'
    );
    expect(
      removalGuard(
        { groupPolicy: null, role: 'owner', type: 'personal' },
        members('owner'),
        { role: 'owner' }
      )
    ).toBeNull();
  });

  it('guards demotions that would leave no owner or manager', () => {
    const mailbox = shared('owner');
    const roster = members('owner', 'admin', 'sender');
    expect(roleChangeGuard(mailbox, roster, { role: 'owner' }, 'admin')).toBe(
      'last_owner'
    );
    expect(
      roleChangeGuard(mailbox, roster, { role: 'admin' }, 'viewer')
    ).toBeNull();
    expect(
      roleChangeGuard(
        mailbox,
        members('admin', 'sender'),
        { role: 'admin' },
        'sender'
      )
    ).toBe('last_manager');
    expect(
      roleChangeGuard(
        mailbox,
        members('owner', 'owner'),
        { role: 'owner' },
        'viewer'
      )
    ).toBeNull();
    expect(
      roleChangeGuard(mailbox, members('owner'), { role: 'owner' }, 'owner')
    ).toBeNull();
  });

  it('reads structured refusal codes from API errors', () => {
    expect(memberErrorCode(new InternalApiError('x', 409, 'last_owner'))).toBe(
      'last_owner'
    );
    expect(memberErrorCode(new InternalApiError('x', 403))).toBe('forbidden');
    expect(memberErrorCode(new InternalApiError('x', 409, 'other'))).toBeNull();
    expect(memberErrorCode(new Error('network'))).toBeNull();
  });
});
