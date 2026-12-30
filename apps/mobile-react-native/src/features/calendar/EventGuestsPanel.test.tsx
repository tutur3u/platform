import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { EventGuestsPanel } from './EventGuestsPanel';
import { InviteEventGuestDialog } from './InviteEventGuestDialog';
import type {
  CalendarGuestCandidate,
  CalendarNativeGuest,
  CalendarProviderAttendee,
} from './partsTypes';

const nativeGuests: CalendarNativeGuest[] = [
  {
    id: 'g-org',
    email: 'owner@example.com',
    displayName: 'Minh Organizer',
    isOrganizer: true,
    rsvp: 'accepted',
  },
  {
    id: 'g-1',
    email: 'linh@example.com',
    displayName: 'Linh Nguyen',
    isOrganizer: false,
    rsvp: 'pending',
  },
];

const providerAttendees: CalendarProviderAttendee[] = [
  { email: 'alex@example.com', name: 'Alex Tran', rsvp: 'tentative' },
];

const searchCandidates: CalendarGuestCandidate[] = [
  {
    id: 'u-1',
    isMember: true,
    displayName: 'Hoa Member',
    email: 'hoa@example.com',
  },
];

describe('EventGuestsPanel and InviteEventGuestDialog', () => {
  test('lazy-loads on expand, hides organizer remove button, confirms remove naming the guest, and gates on canManage', async () => {
    const onExpand = jest.fn();
    const onRemoveGuest = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          status="ready"
          mode="native"
          nativeGuests={nativeGuests}
          canManage
          onExpand={onExpand}
          onRemoveGuest={onRemoveGuest}
          onInviteGuest={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('event-guests-body')).toBeNull();
    await fireEvent.press(screen.getByTestId('event-guests-toggle'));
    expect(onExpand).toHaveBeenCalledTimes(1);

    // Organizer has no remove button; non-organizer has one.
    expect(screen.queryByTestId('native-guest-remove-g-org')).toBeNull();
    expect(screen.getByTestId('native-guest-remove-g-1')).toBeOnTheScreen();

    // Tapping remove asks with the guest's name before invoking onRemoveGuest.
    await fireEvent.press(screen.getByTestId('native-guest-remove-g-1'));
    expect(onRemoveGuest).not.toHaveBeenCalled();
    expect(screen.getByTestId('event-guest-remove-dialog')).toBeOnTheScreen();
    expect(screen.getAllByText('Linh Nguyen').length).toBeGreaterThanOrEqual(2);

    await fireEvent.press(screen.getAllByText('Remove guest')[1]!);
    expect(onRemoveGuest).toHaveBeenCalledWith(nativeGuests[1]);

    // Revoking canManage hides invite and remove buttons immediately.
    await rerender(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          status="ready"
          mode="native"
          nativeGuests={nativeGuests}
          canManage={false}
          onRemoveGuest={onRemoveGuest}
          onInviteGuest={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('native-guest-remove-g-1')).toBeNull();
    expect(screen.queryByTestId('event-guests-invite-button')).toBeNull();
  });

  test('invite dialog requires >=2 chars to search, names email address, sends nothing automatically, and keeps typed text on failed invite', async () => {
    const onSearchPeople = jest.fn(async () => searchCandidates);
    const onInviteGuest = jest
      .fn()
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValueOnce(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          status="ready"
          mode="native"
          defaultExpanded
          nativeGuests={nativeGuests}
          onSearchPeople={onSearchPeople}
          onInviteGuest={onInviteGuest}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('event-guests-invite-button'));
    expect(screen.getByTestId('invite-guest-dialog')).toBeOnTheScreen();

    // 1 char keeps search disabled and sends nothing.
    await fireEvent.changeText(screen.getByTestId('invite-guest-input'), 'a');
    expect(screen.getByTestId('invite-guest-search-button')).toBeDisabled();
    expect(onSearchPeople).not.toHaveBeenCalled();
    expect(onInviteGuest).not.toHaveBeenCalled();

    // Typing a valid email reveals an explicit button naming the address.
    await fireEvent.changeText(
      screen.getByTestId('invite-guest-input'),
      'al@ex.com'
    );
    expect(onInviteGuest).not.toHaveBeenCalled();
    expect(screen.getByText('Invite al@ex.com')).toBeOnTheScreen();

    // Failed invite keeps dialog open with the typed text and shows an error banner.
    await fireEvent.press(screen.getByTestId('invite-guest-email-submit'));
    expect(
      await screen.findByTestId('invite-guest-error-banner')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('invite-guest-input').props.value).toBe(
      'al@ex.com'
    );

    // Searching >=2 chars returns candidates and tapping one invites that member.
    await fireEvent.changeText(screen.getByTestId('invite-guest-input'), 'ho');
    await fireEvent.press(screen.getByTestId('invite-guest-search-button'));
    expect(
      await screen.findByTestId('invite-guest-candidate-u-1')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('invite-guest-candidate-u-1'));
    expect(onInviteGuest).toHaveBeenLastCalledWith({
      source: 'member',
      userId: 'u-1',
    });
  });

  test('supports provider read-only attendees, provider RSVP chips, scope resets, and all screen states', async () => {
    const onRespondRsvp = jest.fn();
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-1:ws-1"
          eventId="evt-prov"
          status="ready"
          mode="provider-attendees"
          defaultExpanded
          providerAttendees={providerAttendees}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Alex Tran')).toBeOnTheScreen();
    expect(screen.getByText('Maybe')).toBeOnTheScreen();
    expect(screen.queryByTestId('event-guests-invite-button')).toBeNull();

    // Provider RSVP mode (409 invited_account).
    await rerender(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-1:ws-1"
          eventId="evt-prov"
          status="ready"
          mode="provider-rsvp"
          defaultExpanded
          onRespondRsvp={onRespondRsvp}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('event-guest-rsvp-accepted'));
    expect(onRespondRsvp).toHaveBeenCalledWith('accepted');

    // Failure codes map to exact Flutter messages with retry.
    await rerender(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-1:ws-1"
          eventId="evt-prov"
          status="error"
          defaultExpanded
          failureCode="guestLimit"
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByText('The invitation limit was reached')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Changing scopeKey collapses/resets expansion and closes dialogs.
    await rerender(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-2:ws-2"
          eventId="evt-prov"
          status="ready"
          mode="native"
          nativeGuests={nativeGuests}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('event-guests-body')).toBeNull();

    // no-permission shows only the general Guests title and hides all guests/buttons.
    await rerender(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-2:ws-2"
          eventId="evt-prov"
          status="no-permission"
          defaultExpanded
          nativeGuests={nativeGuests}
          onInviteGuest={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Guests')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('Linh Nguyen')).toBeNull();
    expect(screen.queryByTestId('event-guests-invite-button')).toBeNull();
  });

  test('shows invite button on empty status, retries failed onExpand, shows remove error inside dialog, ignores late rejections, and closes invite dialog on scopeKey change', async () => {
    const onExpand = jest
      .fn()
      .mockRejectedValueOnce(new Error('load-failed'))
      .mockResolvedValueOnce(undefined);
    let rejectRemove!: (err: Error) => void;
    const onRemoveGuest = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectRemove = reject;
        })
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          status="empty"
          mode="native"
          canManage
          onExpand={onExpand}
          onInviteGuest={jest.fn()}
          onRemoveGuest={onRemoveGuest}
        />
      </ThemeProvider>
    );

    // Expanding catches failed onExpand and allows retry when collapsed and re-expanded.
    await fireEvent.press(screen.getByTestId('event-guests-toggle'));
    expect(
      await screen.findByTestId('event-guests-failure-banner')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('event-guests-invite-button')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('event-guests-toggle'));
    await fireEvent.press(screen.getByTestId('event-guests-toggle'));
    expect(onExpand).toHaveBeenCalledTimes(2);

    // Failed remove renders error banner inside the still-open remove confirmation dialog.
    await rerender(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          status="ready"
          mode="native"
          canManage
          nativeGuests={nativeGuests}
          onInviteGuest={jest.fn()}
          onRemoveGuest={onRemoveGuest}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('native-guest-remove-g-1'));
    await fireEvent.press(screen.getAllByText('Remove guest')[1]!);
    rejectRemove(new Error('server-error'));
    expect(
      await screen.findByTestId('event-guest-remove-dialog-error')
    ).toBeOnTheScreen();

    // Late rejection after switching eventId does not leak an error banner onto the new event.
    await fireEvent.press(screen.getAllByText('Remove guest')[1]!);
    await rerender(
      <ThemeProvider reducedMotion>
        <EventGuestsPanel
          scopeKey="acct-1:ws-1"
          eventId="evt-2"
          status="ready"
          mode="native"
          defaultExpanded
          canManage
          nativeGuests={nativeGuests}
          onInviteGuest={jest.fn()}
          onRemoveGuest={onRemoveGuest}
        />
      </ThemeProvider>
    );
    rejectRemove(new Error('late-error'));
    await Promise.resolve();
    expect(screen.queryByTestId('event-guests-failure-banner')).toBeNull();

    // Standalone InviteEventGuestDialog closes itself on scopeKey change and ignores late invite rejections.
    let rejectInvite!: (err: Error) => void;
    const onInvite = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectInvite = reject;
        })
    );
    const onCloseInvite = jest.fn();
    const { rerender: rerenderInvite } = await render(
      <ThemeProvider reducedMotion>
        <InviteEventGuestDialog
          scopeKey="acct-1:ws-1"
          eventId="evt-1"
          visible
          onSearch={async () => []}
          onInvite={onInvite}
          onClose={onCloseInvite}
        />
      </ThemeProvider>
    );
    await fireEvent.changeText(
      screen.getByTestId('invite-guest-input'),
      'al@ex.com'
    );
    await fireEvent.press(screen.getByTestId('invite-guest-email-submit'));
    await rerenderInvite(
      <ThemeProvider reducedMotion>
        <InviteEventGuestDialog
          scopeKey="acct-2:ws-2"
          eventId="evt-1"
          visible
          onSearch={async () => []}
          onInvite={onInvite}
          onClose={onCloseInvite}
        />
      </ThemeProvider>
    );
    expect(onCloseInvite).toHaveBeenCalledTimes(1);
    rejectInvite(new Error('late-invite-error'));
    await Promise.resolve();
    expect(screen.queryByTestId('invite-guest-error-banner')).toBeNull();
  });
});
