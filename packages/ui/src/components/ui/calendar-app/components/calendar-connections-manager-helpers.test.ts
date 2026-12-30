import { describe, expect, it } from 'vitest';
import {
  ownCalendarAccounts,
  pauseCalendarChange,
} from './calendar-connections-manager-helpers';

const connections = [
  { id: 'own', auth_token_id: 'my-account' },
  { id: 'other', auth_token_id: 'their-account' },
  { id: 'unlinked', auth_token_id: null },
];
const change = (
  id: string,
  accounts: { id: string }[] | undefined = [{ id: 'my-account' }]
) => pauseCalendarChange(id, connections, accounts);

describe('pausing a failing calendar', () => {
  it('stops the sync of an own calendar and leaves it switched on', () => {
    expect(change('own')).toEqual({
      owner: 'self',
      request: { syncInboundEnabled: false },
      connection: { sync_inbound_enabled: false },
      message: 'sync_recovery.calendar_paused',
    });
  });

  it.each([
    ['other', 'other', 'sync_recovery.calendar_switched_off'],
    ['unlinked', 'none', 'calendar_disabled'],
  ])('switches off a calendar that is not an own one (%s)', (...row) => {
    const [id, owner, message] = row;
    expect(change(id)).toEqual({
      owner,
      request: { isEnabled: false },
      connection: { is_enabled: false },
      message,
    });
  });

  it.each([
    ['you', 'self'],
    ['colleague', 'other'],
    ['nobody', 'none'],
  ] as const)('trusts the server about the owner (%s)', (owner, expected) => {
    // The account of a colleague never arrives, so it can't tell them apart.
    const shown = [{ id: 'shown', auth_token_id: null, owner }];
    expect(pauseCalendarChange('shown', shown, undefined)?.owner).toBe(
      expected
    );
  });

  it('changes nothing while it is not known whose calendar it is', () => {
    expect(pauseCalendarChange('own', connections, undefined)).toBeNull();
    expect(change('unknown')).toBeNull();
  });
});

it('counts accounts that need a new sign-in as own accounts', () => {
  expect(ownCalendarAccounts(undefined)).toBeUndefined();
  const accounts = [{ id: 'active' }];
  const needsReconnect = [{ id: 'expired' }];
  expect(
    ownCalendarAccounts({ accounts, needsReconnect } as Parameters<
      typeof ownCalendarAccounts
    >[0])
  ).toEqual([...accounts, ...needsReconnect]);
});
