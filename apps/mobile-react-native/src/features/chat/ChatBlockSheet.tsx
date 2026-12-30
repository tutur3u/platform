import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Checkbox,
  ScreenStateGate,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';
import { formatPersonName } from './peopleSafety';
import type { ChatUserProfile } from './peopleTypes';

export interface ChatBlockSheetProps {
  visible: boolean;
  /** Account and workspace scope key; changing it resets all sheet state. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  user: ChatUserProfile | null;
  onConfirmBlock: (user: ChatUserProfile) => Promise<void> | void;
  onBlocked?: (result: { user: ChatUserProfile; alsoReport: boolean }) => void;
  onRetry?: () => void;
  onClose: () => void;
}

export function ChatBlockSheet({
  visible,
  scopeKey,
  status = 'ready',
  offline = false,
  locale = 'en',
  user,
  onConfirmBlock,
  onBlocked,
  onRetry,
  onClose,
}: ChatBlockSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [alsoReport, setAlsoReport] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const generationRef = useRef(0);
  const prevScopeKeyRef = useRef(scopeKey);
  const prevUserIdRef = useRef<string | null>(user?.id ?? null);
  const prevVisibleRef = useRef(visible);

  useEffect(() => {
    const scopeChanged = prevScopeKeyRef.current !== scopeKey;
    const nextUserId = user?.id ?? null;
    const userChanged =
      !scopeChanged &&
      nextUserId !== null &&
      prevUserIdRef.current !== null &&
      nextUserId !== prevUserIdRef.current;

    if (scopeChanged || userChanged) {
      prevScopeKeyRef.current = scopeKey;
      prevUserIdRef.current = nextUserId;
      generationRef.current += 1;
      setAlsoReport(false);
      setSubmitError(null);
      if (visible) onClose();
      return;
    }

    if (nextUserId !== null) {
      prevUserIdRef.current = nextUserId;
    }
  }, [onClose, scopeKey, user?.id, visible]);

  useEffect(() => {
    if (prevVisibleRef.current && !visible) {
      prevUserIdRef.current = null;
      generationRef.current += 1;
      setAlsoReport(false);
      setSubmitError(null);
    }
    prevVisibleRef.current = visible;
  }, [visible]);

  const { isLocked, run } = useSubmitLock();

  const isNoPermission = status === 'no-permission';
  const personName = formatPersonName(user, m.chatUnknownSender);

  const sheetTitle =
    isNoPermission || user === null
      ? m.chatSafetyBlock
      : formatMessage(m.chatSafetyBlockTitle, { name: personName });

  const handleConfirm = () => {
    if (isNoPermission || user === null || offline || isLocked) return;
    setSubmitError(null);
    const generation = generationRef.current;
    const targetUser = user;
    const shouldReport = alsoReport;

    run(async () => {
      try {
        await onConfirmBlock(targetUser);
        if (generationRef.current !== generation) return;
        onBlocked?.({ user: targetUser, alsoReport: shouldReport });
        onClose();
      } catch {
        if (generationRef.current !== generation) return;
        setSubmitError(m.chatSafetyBlockFailed);
      }
    });
  };

  const effectiveStatus: ScreenStatus =
    status === 'ready' && user === null ? 'empty' : status;

  const canShowFooter =
    !isNoPermission && effectiveStatus === 'ready' && user !== null;

  const bullets: readonly { icon: IconName; text: string }[] = [
    { icon: 'chatbox-ellipses-outline', text: m.chatSafetyBlockNoMessages },
    { icon: 'eye-off-outline', text: m.chatSafetyBlockHidden },
    { icon: 'person-remove-outline', text: m.chatSafetyBlockUnfriend },
    { icon: 'settings-outline', text: m.chatSafetyBlockUndo },
  ];

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={sheetTitle}
      closeLabel={m.commonClose}
      dismissDisabled={isLocked}
      testID="chat-block-sheet"
      footer={
        canShowFooter ? (
          <View style={{ gap: theme.space['2'] }}>
            <Button
              label={m.chatSafetyBlock}
              variant="destructive"
              loading={isLocked}
              disabled={isLocked || offline}
              onPress={handleConfirm}
              fullWidth
              testID="chat-block-confirm"
            />
            <Button
              label={m.commonCancel}
              variant="ghost"
              disabled={isLocked}
              onPress={onClose}
              fullWidth
              testID="chat-block-cancel"
            />
          </View>
        ) : undefined
      }
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={effectiveStatus !== 'ready' && offline}
        hasSavedContent={!isNoPermission && user !== null}
        emptyIcon="ban-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.chatNoDirectoryResults,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.chatRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.chatSafetyOfflineNotice,
          noPermissionTitle: m.chatNoAccessTitle,
          noPermissionDescription: m.chatNoAccessDescription,
        }}
      >
        {user ? (
          <View style={{ gap: theme.space['3'] }}>
            {offline ? (
              <Banner
                tone="offline"
                title={m.screenOfflineTitle}
                description={m.chatSafetyOfflineNotice}
                testID="chat-block-offline"
              />
            ) : null}

            <View style={{ gap: theme.space['2'] }}>
              {bullets.map((bullet, index) => (
                <View
                  key={index}
                  style={[styles.bulletRow, { gap: theme.space['3'] }]}
                >
                  <Ionicons
                    name={bullet.icon}
                    size={18}
                    color={theme.colors.mutedForeground}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                  <Text variant="body-sm" style={styles.bulletText}>
                    {bullet.text}
                  </Text>
                </View>
              ))}
            </View>

            <Checkbox
              checked={alsoReport}
              disabled={isLocked}
              onChange={setAlsoReport}
              label={formatMessage(m.chatSafetyAlsoReport, {
                name: personName,
              })}
              testID="chat-block-also-report"
            />

            {submitError ? (
              <Banner
                tone="error"
                title={submitError}
                testID="chat-block-error"
              />
            ) : null}
          </View>
        ) : null}
      </ScreenStateGate>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  bulletText: {
    flex: 1,
  },
});
