// @vitest-environment jsdom
import { meetRealtimePresenceSchema } from '@tuturuuu/realtime/meet';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import { ParticipantActivityChip } from '../components/participant-activity-chip';
import { ActivityDockPresence, ActivityPresenceRow } from './activity-presence';
import { PRESENCE_TOOLTIP_DELAY_MS } from './presence-avatar';
import { usePresence } from './use-activity-presence';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const PEOPLE = [
  { userId: 'u-minh', displayName: 'Minh Nguyen', activityTitle: 'Live Q&A' },
  { userId: 'u-guest', displayName: 'Lan', guest: true },
  { userId: 'u-alex', displayName: 'Alex', following: true },
];

function wrap(locale: 'en' | 'vi' = 'en') {
  return ({ children }: { children: ReactNode }) => (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? enMessages : viMessages}
    >
      {children}
    </NextIntlClientProvider>
  );
}

const tooltip = () =>
  document.body.querySelector('[data-slot="tooltip-content"]');

describe('PresenceAvatar', () => {
  it('opens the name tooltip on keyboard focus', () => {
    render(<ActivityPresenceRow activityId="document" people={PEOPLE} />, {
      wrapper: wrap(),
    });
    const minh = screen.getByRole('button', { name: 'Minh Nguyen' });
    act(() => minh.focus());
    expect(tooltip()?.textContent).toContain('Minh Nguyen');
  });

  it('opens the tooltip on hover after the shared delay', () => {
    vi.useFakeTimers();
    render(<ActivityPresenceRow activityId="document" people={PEOPLE} />, {
      wrapper: wrap(),
    });
    const alex = screen.getByRole('button', { name: 'Alex (following)' });
    fireEvent.pointerMove(alex, { pointerType: 'mouse' });
    expect(tooltip()).toBeNull();
    act(() => vi.advanceTimersByTime(PRESENCE_TOOLTIP_DELAY_MS + 10));
    expect(tooltip()?.textContent).toContain('Alex (following)');
  });

  it('labels guests in both locales', () => {
    const { unmount } = render(
      <ActivityPresenceRow activityId="document" people={PEOPLE} />,
      { wrapper: wrap() }
    );
    const guest = screen.getByRole('button', { name: 'Lan · Guest' });
    act(() => guest.focus());
    expect(tooltip()?.textContent).toContain('Guest');
    unmount();
    render(<ActivityPresenceRow activityId="document" people={PEOPLE} />, {
      wrapper: wrap('vi'),
    });
    expect(screen.getByRole('button', { name: 'Lan · Khách' })).toBeTruthy();
  });

  it('keeps dock avatars out of the trigger button focus order', () => {
    render(
      <button type="button" aria-label="Activities">
        <ActivityDockPresence people={PEOPLE} />
      </button>,
      { wrapper: wrap() }
    );
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(
      document.querySelectorAll('[data-presence-avatar][aria-hidden="true"]')
    ).toHaveLength(3);
  });

  it('names the participant on the tile activity chip', () => {
    render(
      <ParticipantActivityChip
        badge={{ title: 'Live document', following: true }}
        person={{ displayName: 'Lan', guest: true }}
      />,
      { wrapper: wrap() }
    );
    const chip = screen.getByRole('button', {
      name: 'Lan (following) · Guest · Live document',
    });
    act(() => chip.focus());
    expect(tooltip()?.textContent).toContain('Lan (following)');
  });

  it('skips leading symbols such as "[QA]" when picking the avatar initial', () => {
    render(
      <ActivityPresenceRow
        activityId="programming"
        people={[
          { userId: 'u-qa', displayName: '[QA] Test User' },
          { userId: 'u-sym', displayName: '[[[]]]' },
        ]}
      />,
      { wrapper: wrap() }
    );
    const qaBtn = screen.getByRole('button', { name: '[QA] Test User' });
    expect(qaBtn.textContent).toBe('Q');
    expect(qaBtn.textContent).not.toContain('[');
    const symBtn = screen.getByRole('button', { name: '[[[]]]' });
    expect(symBtn.textContent).toBe('');
    expect(symBtn.querySelector('svg')).toBeTruthy();
  });
});

describe('presence tooltip privacy', () => {
  const email = 'minh@example.com';
  const accountId = '11111111-1111-4111-8111-111111111111';

  it('never renders an email for any viewer', () => {
    const leaky = { ...PEOPLE[0]!, email, accountId };
    render(<ActivityPresenceRow activityId="document" people={[leaky]} />, {
      wrapper: wrap(),
    });
    act(() => screen.getByRole('button', { name: 'Minh Nguyen' }).focus());
    expect(document.body.textContent).not.toContain(email);
    expect(document.body.textContent).not.toContain(accountId);
  });

  it('derives activity presence without account identifiers or email', () => {
    const { result } = renderHook(
      () =>
        usePresence({
          room: {
            updateActivityPresence: () => {},
            state: { selfUserId: 'u-self' } as never,
            connectionStatus: 'closed' as never,
          },
          live: true,
          participants: [
            {
              userId: 'u-minh',
              displayName: 'Lan (guest)',
              activeActivityId: 'document',
              guest: true,
              ...({ email, accountId } as object),
            },
          ],
          stage: { focused: null },
          nav: { following: null },
        }),
      { wrapper: wrap() }
    );
    const [entry] = result.current.dockPresence;
    expect(entry).toBeDefined();
    expect(Object.keys(entry!).sort()).toEqual(
      [
        'activityTitle',
        'avatarUrl',
        'displayName',
        'following',
        'guest',
        'userId',
      ].sort()
    );
    expect(entry!.displayName).toBe('Lan');
    expect(JSON.stringify(entry)).not.toContain(email);
  });

  it('keeps email out of the room presence broadcast schema', () => {
    expect(Object.keys(meetRealtimePresenceSchema.shape)).not.toContain(
      'email'
    );
    const parsed = meetRealtimePresenceSchema.parse({
      userId: '22222222-2222-4222-8222-222222222222',
      displayName: 'Lan',
      guest: true,
      role: 'speaker',
      joinedAt: '2026-11-29T00:00:00.000Z',
      lastSeenAt: '2026-11-29T00:00:00.000Z',
      media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
      email,
    });
    expect(parsed).not.toHaveProperty('email');
    expect(parsed).not.toHaveProperty('accountId');
  });
});
