// @vitest-environment jsdom
import type { MeetRealtimeWaitingParticipant } from '@tuturuuu/realtime/meet';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import { ParticipantsWaitingGroup } from './participants-waiting-group';

afterEach(cleanup);

const now = Date.parse('2026-12-02T09:00:00Z');
const requestedAt = '2026-12-02T08:59:00Z';
const unverified: MeetRealtimeWaitingParticipant = {
  userId: 'venue',
  displayName: 'Venue guest',
  guest: true,
  unverified: true,
  requestedAt,
};
const verified: MeetRealtimeWaitingParticipant = {
  userId: 'checked',
  displayName: 'Checked guest',
  guest: true,
  verified: true,
  requestedAt,
};
const proven: MeetRealtimeWaitingParticipant = {
  userId: 'proven',
  displayName: 'Proven guest',
  guest: true,
  unverified: true,
  eventProof: now + 60_000,
  requestedAt,
};

function renderGroup(
  patch: Partial<ComponentProps<typeof ParticipantsWaitingGroup>> = {},
  locale: 'en' | 'vi' = 'en'
) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? messages : viMessages}
    >
      <ParticipantsWaitingGroup
        waiting={[unverified, verified]}
        now={now}
        event={false}
        isHost
        onDecideAdmission={vi.fn()}
        {...patch}
      />
    </NextIntlClientProvider>
  );
}

const row = (name: string) => {
  const item = screen.getByText(name).closest('li');
  if (!item) throw new Error(`No row for ${name}`);
  return within(item);
};

describe('ParticipantsWaitingGroup', () => {
  it('marks a waiting guest without a passed check as not verified', () => {
    renderGroup();
    expect(row('Venue guest').getByText('Not verified')).toBeTruthy();
    expect(row('Checked guest').queryByText('Not verified')).toBeNull();
  });

  it('uses natural Vietnamese for the badge', () => {
    renderGroup({}, 'vi');
    expect(row('Venue guest').getByText('Chưa xác minh')).toBeTruthy();
  });

  it('counts only guests Admit all seats in an ordinary room and marks the rest', () => {
    const member: MeetRealtimeWaitingParticipant = {
      userId: 'member',
      displayName: 'Signed-in member',
      requestedAt,
    };
    const onAdmitAll = vi.fn();
    renderGroup({ waiting: [unverified, verified, member], onAdmitAll });
    expect(screen.getByRole('button', { name: 'Admit all (2)' })).toBeTruthy();
    const individual = messages.meet.call.guest_join.event_waiting_individual;
    expect(row('Venue guest').getByText(individual)).toBeTruthy();
    expect(row('Checked guest').queryByText(individual)).toBeNull();
    expect(row('Signed-in member').queryByText(individual)).toBeNull();
  });

  it('hides Admit all when only unverified guests wait in an ordinary room', () => {
    renderGroup({ waiting: [unverified], onAdmitAll: vi.fn() });
    expect(screen.queryByRole('button', { name: /Admit all/ })).toBeNull();
  });

  it('marks event guests without a proof for an individual decision', () => {
    renderGroup({
      event: true,
      eventExpiresAt: now + 60_000,
      waiting: [unverified, proven],
      onAdmitAll: vi.fn(),
    });
    const individual = messages.meet.call.guest_join.event_waiting_individual;
    expect(row('Venue guest').getByText(individual)).toBeTruthy();
    expect(row('Venue guest').getByText('Not verified')).toBeTruthy();
    expect(row('Proven guest').queryByText(individual)).toBeNull();
  });
});
