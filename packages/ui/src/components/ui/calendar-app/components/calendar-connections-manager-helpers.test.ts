import { describe, expect, it } from 'vitest';
import { pauseCalendarChange } from './calendar-connections-manager-helpers';

const connections = [
  { id: 'own', auth_token_id: 'my-account' },
  { id: 'other', auth_token_id: 'their-account' },
  { id: 'unlinked', auth_token_id: null },
];
const change = (id: string, accounts = [{ id: 'my-account' }]) =>
  pauseCalendarChange(id, connections, accounts);

describe('pausing a failing calendar', () => {
  it('stops the sync of an own calendar and leaves it switched on', () => {
    expect(change('own')).toEqual({
      own: true,
      request: { syncInboundEnabled: false },
      connection: { sync_inbound_enabled: false },
    });
  });

  it.each(['other', 'unlinked', 'unknown'])(
    'only switches off when the calendar is not an own one (%s)',
    (id) => {
      expect(change(id)).toEqual({
        own: false,
        request: { isEnabled: false },
        connection: { is_enabled: false },
      });
    }
  );

  it('switches off while the own accounts are not known', () => {
    expect(change('own', []).request).toEqual({ isEnabled: false });
  });
});
