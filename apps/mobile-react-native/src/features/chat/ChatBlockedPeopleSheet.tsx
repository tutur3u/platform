import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  Button,
  ListRow,
  ScreenStateGate,
  Section,
  Sheet,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { formatPersonName } from './peopleSafety';
import type { ChatBlockedUserItem } from './peopleTypes';

export interface ChatBlockedPeopleSheetProps {
  visible: boolean;
  /** Account and workspace scope key; changing it resets all sheet state. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  blockedUsers: readonly ChatBlockedUserItem[];
  onUnblock: (user: ChatBlockedUserItem) => Promise<void> | void;
  onRetry?: () => void;
  onRefresh?: () => void;
  onClose: () => void;
}

export function ChatBlockedPeopleSheet({
  visible,
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  blockedUsers,
  onUnblock,
  onRetry,
  onRefresh,
  onClose,
}: ChatBlockedPeopleSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [unblockingIds, setUnblockingIds] = useState<Set<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const generationRef = useRef(0);
  const prevScopeKeyRef = useRef(scopeKey);
  const prevVisibleRef = useRef(visible);
  const unblockingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return;
    prevScopeKeyRef.current = scopeKey;
    generationRef.current += 1;
    unblockingRef.current = new Set();
    setUnblockingIds(new Set());
    setActionError(null);
    setActionSuccess(null);
    if (visible) onClose();
  }, [onClose, scopeKey, visible]);

  useEffect(() => {
    if (prevVisibleRef.current && !visible) {
      generationRef.current += 1;
      unblockingRef.current = new Set();
      setUnblockingIds(new Set());
      setActionError(null);
      setActionSuccess(null);
    }
    prevVisibleRef.current = visible;
  }, [visible]);

  const handleUnblock = (user: ChatBlockedUserItem) => {
    if (offline || unblockingRef.current.has(user.userId)) return;
    const generation = generationRef.current;
    const name = formatPersonName(user, m.chatUnknownSender);

    unblockingRef.current.add(user.userId);
    setUnblockingIds(new Set(unblockingRef.current));
    setActionError(null);
    setActionSuccess(null);

    Promise.resolve()
      .then(() => onUnblock(user))
      .then(() => {
        if (generationRef.current !== generation) return;
        setActionSuccess(formatMessage(m.chatSafetyUnblocked, { name }));
      })
      .catch(() => {
        if (generationRef.current !== generation) return;
        setActionError(m.chatSafetyUnblockFailed);
      })
      .finally(() => {
        if (generationRef.current !== generation) return;
        unblockingRef.current.delete(user.userId);
        setUnblockingIds(new Set(unblockingRef.current));
      });
  };

  const isNoPermission = status === 'no-permission';
  const effectiveStatus: ScreenStatus =
    status === 'ready' && blockedUsers.length === 0 ? 'empty' : status;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.chatSafetyBlockedPeople}
      closeLabel={m.commonClose}
      testID="chat-blocked-people-sheet"
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={!isNoPermission && blockedUsers.length > 0}
        errorBanner={errorBanner}
        emptyIcon="shield-checkmark-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.chatSafetyBlockedPeopleEmpty,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.chatRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.chatSafetyOfflineNotice,
          noPermissionTitle: m.chatNoAccessTitle,
          noPermissionDescription: m.chatNoAccessDescription,
        }}
      >
        <View style={{ gap: theme.space['3'] }}>
          {actionError ? (
            <Banner
              tone="error"
              title={actionError}
              testID="chat-blocked-error"
            />
          ) : null}

          {actionSuccess ? (
            <Banner
              tone="success"
              title={actionSuccess}
              testID="chat-blocked-success"
            />
          ) : null}

          <Section>
            {blockedUsers.map((item, index) => {
              const name = formatPersonName(item, m.chatUnknownSender);
              const isBusy = unblockingIds.has(item.userId);
              return (
                <ListRow
                  key={item.userId}
                  title={name}
                  leading={
                    <Avatar
                      name={name}
                      uri={item.avatarUrl}
                      size={36}
                      tone="gray"
                    />
                  }
                  trailing={
                    <Button
                      label={m.chatSafetyUnblock}
                      variant="outline"
                      size="sm"
                      loading={isBusy}
                      disabled={offline || isBusy}
                      onPress={() => handleUnblock(item)}
                      testID={`chat-unblock-${item.userId}`}
                    />
                  }
                  divider={index < blockedUsers.length - 1}
                  testID={`chat-blocked-${item.userId}`}
                />
              );
            })}
          </Section>

          {onRefresh && !offline ? (
            <Button
              label={m.commonRefresh}
              variant="outline"
              onPress={onRefresh}
              fullWidth
              testID="chat-blocked-refresh"
            />
          ) : null}
        </View>
      </ScreenStateGate>
    </Sheet>
  );
}
