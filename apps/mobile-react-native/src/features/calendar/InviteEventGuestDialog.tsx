import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  IconButton,
  ListRow,
  Sheet,
  SkeletonRows,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
} from '../../ui';
import type {
  CalendarGuestCandidate,
  CalendarGuestInviteInput,
} from './partsTypes';

export interface InviteEventGuestDialogProps {
  scopeKey: string;
  eventId: string;
  visible: boolean;
  locale?: Locale;
  offline?: boolean;
  canManage?: boolean;
  onSearch: (query: string) => Promise<readonly CalendarGuestCandidate[]>;
  onInvite: (input: CalendarGuestInviteInput) => void | Promise<void>;
  onClose: () => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function candidateLabel(candidate: CalendarGuestCandidate): string {
  const name = candidate.displayName?.trim();
  if (name && name.length > 0) return name;
  return candidate.email?.trim() || candidate.id;
}

function candidateToInput(
  candidate: CalendarGuestCandidate
): CalendarGuestInviteInput {
  return candidate.isMember
    ? { source: 'member', userId: candidate.id }
    : { source: 'contact', contactId: candidate.id };
}

export function InviteEventGuestDialog({
  scopeKey,
  eventId,
  visible,
  locale = 'en',
  offline = false,
  canManage = true,
  onSearch,
  onInvite,
  onClose,
}: InviteEventGuestDialogProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<readonly CalendarGuestCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [searched, setSearched] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const requestRef = useRef(0);
  const scopeGenRef = useRef(0);
  const activeSubmitGenRef = useRef(-1);
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const resetAll = () => {
    requestRef.current += 1;
    scopeGenRef.current += 1;
    setQuery('');
    setMatches([]);
    setSearching(false);
    setSearchFailed(false);
    setSearched(false);
    setInviteError(null);
    setConfirmDiscard(false);
  };

  useEffect(() => {
    resetAll();
  }, [scopeKey, eventId, visible]);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    if (visible) {
      onCloseRef.current();
    }
    // Close open invite dialog when account or workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const inviteLock = useSubmitLock({
    onError: () => {
      if (activeSubmitGenRef.current !== scopeGenRef.current) return;
      setInviteError(offline ? m.calendarGuestOffline : m.calendarGuestFailed);
    },
  });

  const trimmed = query.trim();
  const isValidEmail = EMAIL_PATTERN.test(trimmed);
  const canSearch =
    canManage &&
    !offline &&
    trimmed.length >= 2 &&
    !searching &&
    !inviteLock.isLocked;

  const attemptCloseRef = useRef<() => void>(() => {});
  attemptCloseRef.current = () => {
    if (inviteLock.isLocked) return;
    if (trimmed.length > 0) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      attemptCloseRef.current();
      return true;
    });
    return () => sub.remove();
  }, [visible]);

  const handleSearch = async () => {
    if (!canSearch) return;
    const reqId = ++requestRef.current;
    const gen = scopeGenRef.current;
    setSearching(true);
    setSearchFailed(false);
    setSearched(false);
    setMatches([]);
    try {
      const results = await onSearch(trimmed);
      if (reqId !== requestRef.current || gen !== scopeGenRef.current) return;
      setMatches(results);
      setSearched(true);
    } catch {
      if (reqId !== requestRef.current || gen !== scopeGenRef.current) return;
      setSearchFailed(true);
    } finally {
      if (reqId === requestRef.current && gen === scopeGenRef.current) {
        setSearching(false);
      }
    }
  };

  const handleInvite = (input: CalendarGuestInviteInput) => {
    if (!canManage || offline || inviteLock.isLocked) return;
    setInviteError(null);
    const gen = scopeGenRef.current;
    activeSubmitGenRef.current = gen;
    inviteLock.run(async () => {
      await onInvite(input);
      if (gen !== scopeGenRef.current) return;
      setQuery('');
      setMatches([]);
      onClose();
    });
  };

  return (
    <>
      <Sheet
        testID="invite-guest-dialog"
        visible={visible}
        onClose={() => attemptCloseRef.current()}
        title={m.calendarGuestInvite}
        closeLabel={m.commonClose}
        dismissDisabled={inviteLock.isLocked}
        footer={
          <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
            <Button
              testID="invite-guest-cancel"
              label={m.commonCancel}
              variant="outline"
              disabled={inviteLock.isLocked}
              onPress={() => attemptCloseRef.current()}
              style={styles.flex}
            />
            {canManage && isValidEmail ? (
              <Button
                testID="invite-guest-email-submit"
                label={formatMessage(
                  m.calendarGuestInviteAddress,
                  { address: trimmed },
                  locale
                )}
                variant="primary"
                loading={inviteLock.isLocked}
                disabled={offline || inviteLock.isLocked}
                onPress={() =>
                  handleInvite({ source: 'email', email: trimmed })
                }
                style={styles.flex}
              />
            ) : null}
          </View>
        }
      >
        <View style={{ gap: theme.space['3'] }}>
          {offline ? (
            <Banner
              testID="invite-guest-offline-banner"
              tone="offline"
              title={m.calendarGuestOffline}
            />
          ) : null}

          {inviteError ? (
            <Banner
              testID="invite-guest-error-banner"
              tone="error"
              title={inviteError}
            />
          ) : null}

          <View style={[styles.searchRow, { gap: theme.space['2'] }]}>
            <View style={styles.flex}>
              <TextField
                testID="invite-guest-input"
                label={m.calendarGuests}
                value={query}
                placeholder={m.calendarGuestSearch}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                returnKeyType="search"
                editable={canManage && !inviteLock.isLocked}
                onSubmitEditing={() => {
                  void handleSearch();
                }}
                onChangeText={(text) => {
                  requestRef.current += 1;
                  setQuery(text);
                  setSearching(false);
                  setSearchFailed(false);
                  setSearched(false);
                  setInviteError(null);
                  setMatches([]);
                }}
              />
            </View>
            <View style={styles.searchButtonWrap}>
              <IconButton
                testID="invite-guest-search-button"
                icon="search"
                variant="surface"
                accessibilityLabel={m.commonSearch}
                disabled={!canSearch}
                onPress={() => {
                  void handleSearch();
                }}
              />
            </View>
          </View>

          {searching ? (
            <SkeletonRows count={2} loadingLabel={m.commonLoading} />
          ) : null}

          {searchFailed ? (
            <Banner
              testID="invite-guest-search-error"
              tone="error"
              title={m.calendarGuestFailed}
            />
          ) : null}

          {searched && matches.length === 0 ? (
            <Text testID="invite-guest-empty" variant="body-sm" tone="muted">
              {m.calendarGuestEmpty}
            </Text>
          ) : null}

          {matches.map((candidate, idx) => {
            const label = candidateLabel(candidate);
            return (
              <ListRow
                key={`${candidate.isMember ? 'm' : 'c'}:${candidate.id}`}
                testID={`invite-guest-candidate-${candidate.id}`}
                title={label}
                subtitle={candidate.email ?? undefined}
                divider={idx < matches.length - 1}
                disabled={!canManage || offline || inviteLock.isLocked}
                accessibilityLabel={formatMessage(
                  m.calendarGuestInviteAddress,
                  {
                    address: candidate.email
                      ? `${label} (${candidate.email})`
                      : label,
                  },
                  locale
                )}
                onPress={() => handleInvite(candidateToInput(candidate))}
              />
            );
          })}
        </View>
      </Sheet>

      <Dialog
        testID="invite-guest-discard-dialog"
        visible={confirmDiscard}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          resetAll();
          onClose();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  searchRow: { flexDirection: 'row', alignItems: 'flex-end' },
  searchButtonWrap: { paddingBottom: 2 },
  footerRow: { flexDirection: 'row', alignItems: 'center' },
});
