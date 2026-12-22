import { describe, expect, it } from 'vitest';
import {
  buildInvitationSnapshot,
  type CalendarEventRow,
  type GuestRow,
  type InvitationSettingsRow,
} from './context';
import { attendeesVisibleTo } from './snapshot';

const event = {
  id: '00000000-0000-4000-8000-000000000001',
  ws_id: '00000000-0000-4000-8000-000000000002',
  title: 'Sync',
  description: null,
  location: null,
  start_at: '2026-12-01T09:00:00.000Z',
  end_at: '2026-12-01T10:00:00.000Z',
  is_encrypted: false,
  scheduling_metadata: null,
} as unknown as CalendarEventRow;

const settings = {
  ical_uid: 'uid@calendar.tuturuuu.com',
  ical_sequence: 0,
  guests_can_see_guest_list: true,
} as unknown as InvitationSettingsRow;

const guest = (email: string, fields: Partial<GuestRow> = {}): GuestRow =>
  ({
    email,
    display_name: null,
    rsvp_status: 'pending',
    is_optional: false,
    is_organizer: false,
    source: 'email',
    user_id: null,
    ...fields,
  }) as GuestRow;

const guests = [
  guest('owner@example.com', {
    is_organizer: true,
    source: 'member',
    user_id: '00000000-0000-4000-8000-000000000003',
  }),
  guest('member@example.com', {
    source: 'member',
    user_id: '00000000-0000-4000-8000-000000000004',
    display_name: 'Member',
  }),
  guest('contact@example.com', { source: 'contact' }),
  guest('typed@example.com'),
];

const organizer = {
  userId: '00000000-0000-4000-8000-000000000003',
  email: 'owner@example.com',
  name: 'Owner',
};

function build(hideMemberEmail: boolean) {
  return buildInvitationSnapshot({
    event,
    encrypted: false,
    settings,
    guests,
    organizer,
    hideMemberEmail,
  });
}

describe('invitation snapshot under hidden member emails', () => {
  it('marks every member and contact guest, the organizer included', () => {
    expect(
      build(true).attendees.map(({ email, hidden }) => [email, hidden === true])
    ).toEqual([
      ['owner@example.com', true],
      ['member@example.com', true],
      ['contact@example.com', true],
      ['typed@example.com', false],
    ]);
  });

  it('marks nobody when the workspace shows member emails', () => {
    expect(build(false).attendees.some((a) => a.hidden)).toBe(false);
  });

  it('shows other recipients the hidden guest by name, never by address', () => {
    const seenByTyped = attendeesVisibleTo(build(true), 'typed@example.com');
    expect(seenByTyped.map((a) => a.email)).toEqual([
      'owner@example.com',
      null,
      null,
      'typed@example.com',
    ]);
    expect(seenByTyped[1]?.name).toBe('Member');
    expect(JSON.stringify(seenByTyped)).not.toContain('member@example.com');
    expect(JSON.stringify(seenByTyped)).not.toContain('contact@example.com');
  });

  it('keeps the sending organizer’s address visible to every recipient', () => {
    const seenByTyped = attendeesVisibleTo(build(true), 'typed@example.com');
    expect(seenByTyped[0]?.email).toBe('owner@example.com');
  });

  it('hides the event creator when another manager sends', () => {
    const snapshot = buildInvitationSnapshot({
      event,
      encrypted: false,
      settings,
      guests,
      organizer: {
        userId: '00000000-0000-4000-8000-000000000004',
        email: 'member@example.com',
        name: 'Member',
      },
      hideMemberEmail: true,
    });
    const seenByTyped = attendeesVisibleTo(snapshot, 'typed@example.com');
    expect(seenByTyped.map((a) => a.email)).toEqual([
      null,
      'member@example.com',
      null,
      'typed@example.com',
    ]);
    expect(JSON.stringify(seenByTyped)).not.toContain('owner@example.com');
  });

  it('keeps the hidden guest’s address on their own copy', () => {
    const own = attendeesVisibleTo(build(true), 'member@example.com');
    expect(own[1]?.email).toBe('member@example.com');
  });
});
