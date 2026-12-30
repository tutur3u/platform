import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale, type Messages } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  ListRow,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { InviteEventGuestDialog } from './InviteEventGuestDialog';
import type {
  CalendarGuestCandidate,
  CalendarGuestFailureCode,
  CalendarGuestInviteInput,
  CalendarGuestRsvp,
  CalendarGuestsPanelMode,
  CalendarNativeGuest,
  CalendarProviderAttendee,
  CalendarRsvpAnswer,
} from './partsTypes';

export interface EventGuestsPanelProps {
  scopeKey: string;
  eventId: string;
  status: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  canManage?: boolean;
  mode?: CalendarGuestsPanelMode;
  nativeGuests?: readonly CalendarNativeGuest[];
  providerAttendees?: readonly CalendarProviderAttendee[];
  selectedRsvp?: CalendarRsvpAnswer | null;
  failureCode?: CalendarGuestFailureCode | null;
  busy?: boolean;
  defaultExpanded?: boolean;
  onExpand?: () => void | Promise<void>;
  onRetry?: () => void;
  onSearchPeople?: (
    query: string
  ) => Promise<readonly CalendarGuestCandidate[]>;
  onInviteGuest?: (input: CalendarGuestInviteInput) => void | Promise<void>;
  onRemoveGuest?: (guest: CalendarNativeGuest) => void | Promise<void>;
  onRespondRsvp?: (answer: CalendarRsvpAnswer) => void | Promise<void>;
}

function guestDisplayLabel(guest: CalendarNativeGuest): string {
  const name = guest.displayName?.trim();
  return name && name.length > 0 ? name : guest.email;
}

function attendeeDisplayLabel(attendee: CalendarProviderAttendee): string {
  const name = attendee.name?.trim();
  return name && name.length > 0 ? name : attendee.email;
}

function rsvpLabel(rsvp: CalendarGuestRsvp, m: Messages): string {
  switch (rsvp) {
    case 'accepted':
      return m.calendarGuestGoing;
    case 'tentative':
      return m.calendarGuestMaybe;
    case 'declined':
      return m.calendarGuestDeclined;
    case 'pending':
      return m.calendarGuestPending;
  }
}

function failureMessage(code: CalendarGuestFailureCode, m: Messages): string {
  switch (code) {
    case 'offline':
      return m.calendarGuestOffline;
    case 'quota':
    case 'guestLimit':
      return m.calendarGuestLimit;
    case 'denied':
    case 'unavailable':
      return m.calendarGuestUnavailable;
    case 'failed':
      return m.calendarGuestFailed;
  }
}

export function EventGuestsPanel({
  scopeKey,
  eventId,
  status,
  offline = false,
  locale = 'en',
  canManage = true,
  mode = 'native',
  nativeGuests = [],
  providerAttendees = [],
  selectedRsvp = null,
  failureCode = null,
  busy = false,
  defaultExpanded = false,
  onExpand,
  onRetry,
  onSearchPeople,
  onInviteGuest,
  onRemoveGuest,
  onRespondRsvp,
}: EventGuestsPanelProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [guestPendingRemove, setGuestPendingRemove] =
    useState<CalendarNativeGuest | null>(null);
  const [localFailure, setLocalFailure] =
    useState<CalendarGuestFailureCode | null>(null);
  const [localRsvp, setLocalRsvp] = useState<CalendarRsvpAnswer | null>(
    selectedRsvp
  );

  const scopeGenRef = useRef(0);
  const activeSubmitGenRef = useRef(-1);
  const loadedForScopeRef = useRef(defaultExpanded);

  useEffect(() => {
    scopeGenRef.current += 1;
    loadedForScopeRef.current = defaultExpanded;
    setExpanded(defaultExpanded);
    setInviteOpen(false);
    setGuestPendingRemove(null);
    setLocalFailure(null);
    setLocalRsvp(selectedRsvp);
    // Reset expansion, dialogs, and transient state on scope or event switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, eventId]);

  useEffect(() => {
    if (status === 'error') {
      loadedForScopeRef.current = false;
    }
  }, [status]);

  useEffect(() => {
    setLocalRsvp(selectedRsvp);
  }, [selectedRsvp]);

  const actionLock = useSubmitLock({
    locked: busy,
    onError: () => {
      if (activeSubmitGenRef.current !== scopeGenRef.current) return;
      setLocalFailure(offline ? 'offline' : 'failed');
    },
  });

  if (status === 'no-permission') {
    return (
      <Card testID="event-guests-panel">
        <View style={{ gap: theme.space['2'] }}>
          <Text variant="ui" accessibilityRole="header">
            {m.calendarGuests}
          </Text>
          <EmptyState
            icon="lock-closed-outline"
            tone="gray"
            title={m.screenNoPermissionTitle}
            description={m.screenNoPermissionDescription}
          />
        </View>
      </Card>
    );
  }

  const handleToggleExpand = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && !loadedForScopeRef.current && onExpand) {
      loadedForScopeRef.current = true;
      const gen = scopeGenRef.current;
      Promise.resolve()
        .then(() => onExpand())
        .catch(() => {
          if (gen !== scopeGenRef.current) return;
          loadedForScopeRef.current = false;
          setLocalFailure(offline ? 'offline' : 'failed');
        });
    }
  };

  const activeFailure = localFailure ?? failureCode;
  const activeRsvp = localRsvp ?? selectedRsvp;

  const handleConfirmRemove = () => {
    if (!guestPendingRemove || !onRemoveGuest || !canManage) return;
    const target = guestPendingRemove;
    const gen = scopeGenRef.current;
    activeSubmitGenRef.current = gen;
    setLocalFailure(null);
    actionLock.run(async () => {
      await onRemoveGuest(target);
      if (gen !== scopeGenRef.current) return;
      setGuestPendingRemove(null);
    });
  };

  const handleRespond = (answer: CalendarRsvpAnswer) => {
    if (
      !onRespondRsvp ||
      offline ||
      actionLock.isLocked ||
      activeRsvp === answer
    ) {
      return;
    }
    const gen = scopeGenRef.current;
    activeSubmitGenRef.current = gen;
    setLocalFailure(null);
    actionLock.run(async () => {
      await onRespondRsvp(answer);
      if (gen !== scopeGenRef.current) return;
      setLocalRsvp(answer);
    });
  };

  const rsvpChoices: readonly { answer: CalendarRsvpAnswer; label: string }[] =
    [
      { answer: 'accepted', label: m.calendarGuestGoing },
      { answer: 'tentative', label: m.calendarGuestMaybe },
      { answer: 'declined', label: m.calendarGuestDeclined },
    ];

  const isEmptyList =
    status === 'empty' ||
    (status === 'ready' &&
      ((mode === 'native' && nativeGuests.length === 0) ||
        (mode === 'provider-attendees' && providerAttendees.length === 0)));

  return (
    <>
      <Card testID="event-guests-panel" padded={false}>
        <Pressable
          testID="event-guests-toggle"
          accessibilityRole="button"
          accessibilityLabel={m.calendarGuests}
          accessibilityState={{ expanded }}
          onPress={handleToggleExpand}
          style={[
            styles.headerRow,
            {
              minHeight: theme.mobile.listRowMinHeight,
              paddingHorizontal: theme.space['4'],
              paddingVertical: theme.space['3'],
            },
          ]}
        >
          <Text variant="ui" style={styles.flex}>
            {m.calendarGuests}
          </Text>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={theme.colors.mutedForeground}
            accessible={false}
          />
        </Pressable>

        {expanded ? (
          <View
            testID="event-guests-body"
            style={[
              styles.body,
              {
                borderTopColor: theme.colors.border,
                paddingHorizontal: theme.space['4'],
                paddingVertical: theme.space['3'],
                gap: theme.space['3'],
              },
            ]}
          >
            {status === 'loading' ? (
              <SkeletonRows count={2} loadingLabel={m.commonLoading} />
            ) : null}

            {offline && !activeFailure ? (
              <Banner
                testID="event-guests-offline-banner"
                tone="offline"
                title={m.calendarGuestOffline}
                actionLabel={onRetry ? m.commonRetry : undefined}
                onAction={onRetry}
              />
            ) : null}

            {status === 'error' || activeFailure ? (
              <Banner
                testID="event-guests-failure-banner"
                tone={activeFailure === 'offline' ? 'offline' : 'error'}
                title={failureMessage(activeFailure ?? 'failed', m)}
                actionLabel={
                  onRetry && !actionLock.isLocked ? m.commonRetry : undefined
                }
                onAction={onRetry}
              />
            ) : null}

            {isEmptyList ? (
              <Text testID="event-guests-empty" variant="body-sm" tone="muted">
                {m.calendarGuestEmpty}
              </Text>
            ) : null}

            {status === 'ready' && mode === 'provider-attendees'
              ? providerAttendees.map((attendee, idx) => (
                  <ListRow
                    key={attendee.email}
                    testID={`provider-attendee-${attendee.email}`}
                    title={attendeeDisplayLabel(attendee)}
                    subtitle={rsvpLabel(attendee.rsvp, m)}
                    divider={idx < providerAttendees.length - 1}
                  />
                ))
              : null}

            {(status === 'ready' || status === 'empty') && mode === 'native' ? (
              <>
                {status === 'ready'
                  ? nativeGuests.map((guest, idx) => {
                      const label = guestDisplayLabel(guest);
                      const canRemove =
                        canManage &&
                        Boolean(onRemoveGuest) &&
                        !guest.isOrganizer;
                      return (
                        <ListRow
                          key={guest.id}
                          testID={`native-guest-${guest.id}`}
                          title={label}
                          subtitle={rsvpLabel(guest.rsvp, m)}
                          divider={idx < nativeGuests.length - 1}
                          trailing={
                            canRemove ? (
                              <IconButton
                                testID={`native-guest-remove-${guest.id}`}
                                icon="person-remove-outline"
                                variant="destructive"
                                accessibilityLabel={`${m.calendarGuestRemove}: ${label}`}
                                disabled={offline || actionLock.isLocked}
                                onPress={() => {
                                  setLocalFailure(null);
                                  setGuestPendingRemove(guest);
                                }}
                              />
                            ) : undefined
                          }
                        />
                      );
                    })
                  : null}
                {canManage && onInviteGuest ? (
                  <Button
                    testID="event-guests-invite-button"
                    label={m.calendarGuestInvite}
                    variant="outline"
                    icon="person-add-outline"
                    disabled={offline || actionLock.isLocked}
                    onPress={() => setInviteOpen(true)}
                  />
                ) : null}
              </>
            ) : null}

            {status === 'ready' && mode === 'provider-rsvp' ? (
              <View
                testID="event-guests-rsvp-row"
                style={[styles.rsvpRow, { gap: theme.space['2'] }]}
              >
                {rsvpChoices.map(({ answer, label }) => {
                  const selected = activeRsvp === answer;
                  return (
                    <Button
                      key={answer}
                      testID={`event-guest-rsvp-${answer}`}
                      label={label}
                      size="sm"
                      variant={selected ? 'primary' : 'outline'}
                      disabled={offline || actionLock.isLocked || selected}
                      onPress={() => handleRespond(answer)}
                    />
                  );
                })}
              </View>
            ) : null}
          </View>
        ) : null}
      </Card>

      {onInviteGuest ? (
        <InviteEventGuestDialog
          scopeKey={scopeKey}
          eventId={eventId}
          visible={inviteOpen}
          locale={locale}
          offline={offline}
          canManage={canManage}
          onSearch={onSearchPeople ?? (async () => [])}
          onInvite={onInviteGuest}
          onClose={() => setInviteOpen(false)}
        />
      ) : null}

      <Dialog
        testID="event-guest-remove-dialog"
        visible={guestPendingRemove !== null}
        title={m.calendarGuestRemove}
        description={
          guestPendingRemove ? guestDisplayLabel(guestPendingRemove) : undefined
        }
        confirmLabel={m.calendarGuestRemove}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={actionLock.isLocked}
        onCancel={() => {
          setLocalFailure(null);
          setGuestPendingRemove(null);
        }}
        onConfirm={handleConfirmRemove}
      >
        {localFailure ? (
          <Banner
            testID="event-guest-remove-dialog-error"
            tone={localFailure === 'offline' ? 'offline' : 'error'}
            title={failureMessage(localFailure, m)}
          />
        ) : null}
      </Dialog>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  body: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rsvpRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
