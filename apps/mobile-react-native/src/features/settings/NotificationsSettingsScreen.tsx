import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Switch,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type {
  DeviceNotificationPermissionStatus,
  PushNotificationSettingsState,
} from './restTypes';

export interface NotificationsSettingsScreenProps {
  /** Account + workspace key; changing it resets pending toggles, disclosures, and errors. */
  scopeKey: string;
  status: ScreenStatus;
  /** OS-level notification permission on this phone (separate from in-app choices). */
  devicePermission: DeviceNotificationPermissionStatus;
  push: PushNotificationSettingsState | null;
  remindersSummary?: string | null;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  onTogglePushNotifications?: (enabled: boolean) => void | Promise<void>;
  onRequestDevicePermission?: () => void | Promise<void>;
  onOpenSystemSettings?: () => void | Promise<void>;
  onOpenReminders?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
  errorDescription?: string;
}

export function NotificationsSettingsScreen({
  scopeKey,
  status,
  devicePermission,
  push,
  remindersSummary,
  offline = false,
  errorBanner,
  locale = 'en',
  onTogglePushNotifications,
  onRequestDevicePermission,
  onOpenSystemSettings,
  onOpenReminders,
  onRetry,
  onBack,
  errorDescription,
}: NotificationsSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [pendingPush, setPendingPush] = useState<boolean | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [disclosureOpen, setDisclosureOpen] = useState(false);

  const prevScopeRef = useRef(scopeKey);
  const pushGenRef = useRef(0);
  const permissionGenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    pushGenRef.current += 1;
    permissionGenRef.current += 1;
    setPendingPush(null);
    setPushError(null);
    setPermissionError(null);
    setDisclosureOpen(false);
  }, [scopeKey]);

  useEffect(() => {
    if (status !== 'no-permission') return;
    pushGenRef.current += 1;
    permissionGenRef.current += 1;
    setPendingPush(null);
    setPushError(null);
    setPermissionError(null);
    setDisclosureOpen(false);
  }, [status]);

  const pushLock = useSubmitLock();
  const permissionLock = useSubmitLock();

  const isPushBusy = pushLock.isLocked || Boolean(push?.saving);
  const phoneAllowsPush = devicePermission === 'granted';
  const phoneRefused = devicePermission === 'denied';
  const pushLoaded = push !== null && push.enabled !== null && !push.loading;

  // Never show an in-app push choice as on before the stored value is known or when the phone cannot deliver notifications.
  const displayedPushEnabled =
    phoneAllowsPush && pushLoaded && (pendingPush ?? Boolean(push?.enabled));

  const handleTogglePush = useCallback(
    (nextEnabled: boolean) => {
      if (isPushBusy || phoneRefused || !pushLoaded) return;
      if (!phoneAllowsPush) {
        if (!nextEnabled || permissionLock.isLocked) return;
        if (onRequestDevicePermission) {
          permissionLock.run(async () => {
            const generation = ++permissionGenRef.current;
            setPermissionError(null);
            try {
              await onRequestDevicePermission();
              // One tap is enough: a switch stored as off is saved as on too.
              if (
                push?.enabled === false &&
                mountedRef.current &&
                permissionGenRef.current === generation
              ) {
                await onTogglePushNotifications?.(true);
              }
            } catch {
              if (
                mountedRef.current &&
                permissionGenRef.current === generation
              ) {
                setPermissionError(m.settingsNotificationsActionError);
              }
            }
          });
        } else if (onTogglePushNotifications) {
          pushLock.run(async () => {
            const generation = ++pushGenRef.current;
            setPushError(null);
            try {
              await onTogglePushNotifications(true);
            } catch {
              if (mountedRef.current && pushGenRef.current === generation) {
                setPushError(m.settingsPushSaveError);
              }
            }
          });
        }
        return;
      }

      if (!onTogglePushNotifications) return;
      pushLock.run(async () => {
        const generation = ++pushGenRef.current;
        setPushError(null);
        setPendingPush(nextEnabled);
        try {
          await onTogglePushNotifications(nextEnabled);
          if (mountedRef.current && pushGenRef.current === generation) {
            setPendingPush(null);
          }
        } catch {
          if (mountedRef.current && pushGenRef.current === generation) {
            // Revert to the confirmed value on failure.
            setPendingPush(null);
            setPushError(m.settingsPushSaveError);
          }
        }
      });
    },
    [
      isPushBusy,
      m.settingsNotificationsActionError,
      m.settingsPushSaveError,
      onRequestDevicePermission,
      onTogglePushNotifications,
      permissionLock,
      phoneAllowsPush,
      phoneRefused,
      push?.enabled,
      pushLoaded,
      pushLock,
    ]
  );

  const handleOpenSystemSettings = useCallback(() => {
    if (!onOpenSystemSettings || permissionLock.isLocked) return;
    permissionLock.run(async () => {
      const generation = ++permissionGenRef.current;
      setPermissionError(null);
      try {
        await onOpenSystemSettings();
      } catch {
        if (mountedRef.current && permissionGenRef.current === generation) {
          setPermissionError(m.settingsNotificationsActionError);
        }
      }
    });
  }, [
    m.settingsNotificationsActionError,
    onOpenSystemSettings,
    permissionLock,
  ]);

  const handleRequestDevicePermission = useCallback(() => {
    if (!onRequestDevicePermission || permissionLock.isLocked) return;
    permissionLock.run(async () => {
      const generation = ++permissionGenRef.current;
      setPermissionError(null);
      try {
        await onRequestDevicePermission();
      } catch {
        if (mountedRef.current && permissionGenRef.current === generation) {
          setPermissionError(m.settingsNotificationsActionError);
        }
      }
    });
  }, [
    m.settingsNotificationsActionError,
    onRequestDevicePermission,
    permissionLock,
  ]);

  const pushFailed = Boolean(pushError) || Boolean(push?.failed);
  const pushSubtitle = pushFailed
    ? (pushError ?? m.settingsPushSaveError)
    : phoneRefused
      ? m.settingsNotificationsRequiresPhonePermission
      : devicePermission === 'undetermined'
        ? m.settingsNotificationsPhoneNotSetDescription
        : m.settingsPushSummary;

  const canInteractWithPushSwitch =
    !isPushBusy &&
    !permissionLock.isLocked &&
    !phoneRefused &&
    devicePermission !== 'unknown' &&
    pushLoaded &&
    (phoneAllowsPush
      ? Boolean(onTogglePushNotifications)
      : Boolean(onRequestDevicePermission || onTogglePushNotifications));

  const hasSavedContent = push !== null || Boolean(onOpenReminders);
  const effectiveStatus: ScreenStatus =
    status === 'ready' && !hasSavedContent ? 'empty' : status;

  return (
    <Screen
      testID="notifications-settings-screen"
      title={m.settingsNotificationsTitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={errorBanner}
        emptyIcon="notifications-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.settingsNotificationsTitle,
          emptyDescription: m.settingsNotificationsDescription,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          key={scopeKey}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['5'],
          }}
        >
          <Section
            title={m.settingsNotificationsDevicePermissionGroup}
            grouped={
              devicePermission === 'granted' || devicePermission === 'unknown'
            }
          >
            {devicePermission === 'denied' ? (
              <Banner
                testID="notifications-phone-denied-banner"
                tone="warning"
                title={m.settingsNotificationsPhoneDeniedTitle}
                description={m.settingsNotificationsPhoneDeniedDescription}
                actionLabel={
                  onOpenSystemSettings
                    ? m.settingsNotificationsOpenDeviceSettings
                    : undefined
                }
                onAction={
                  onOpenSystemSettings ? handleOpenSystemSettings : undefined
                }
              />
            ) : devicePermission === 'undetermined' ? (
              <Banner
                testID="notifications-phone-undetermined-banner"
                tone="info"
                title={m.remindersPermissionOff}
                description={m.settingsNotificationsPhoneNotSetDescription}
                actionLabel={
                  onRequestDevicePermission
                    ? m.remindersEnableNotifications
                    : undefined
                }
                onAction={
                  onRequestDevicePermission
                    ? handleRequestDevicePermission
                    : undefined
                }
              />
            ) : devicePermission === 'granted' ? (
              <ListRow
                testID="notifications-phone-granted-row"
                title={m.remindersPermissionOn}
                leadingIcon="notifications-outline"
                leadingTone="green"
                trailing={
                  <Badge
                    testID="notifications-phone-granted-badge"
                    label={m.commonOn}
                    tone="green"
                  />
                }
              />
            ) : (
              <ListRow
                testID="notifications-phone-unknown-row"
                title={m.settingsNotificationsDevicePermissionGroup}
                value={m.commonLoading}
                leadingIcon="notifications-outline"
              />
            )}
          </Section>

          {permissionError ? (
            <Banner
              testID="notifications-permission-action-error"
              tone="error"
              title={permissionError}
            />
          ) : null}

          <Section title={m.settingsNotificationsTitle}>
            {push !== null ? (
              <View>
                <ListRow
                  testID="settings-push-row"
                  title={m.settingsPushNotifications}
                  subtitle={pushSubtitle}
                  leadingIcon="notifications-outline"
                  leadingTone={phoneRefused ? 'orange' : 'default'}
                  divider={!disclosureOpen && Boolean(onOpenReminders)}
                  trailing={
                    <Switch
                      testID="settings-push-switch"
                      value={displayedPushEnabled}
                      onValueChange={handleTogglePush}
                      disabled={!canInteractWithPushSwitch}
                      accessibilityLabel={m.settingsPushNotifications}
                    />
                  }
                />

                <View
                  style={[
                    styles.disclosureBox,
                    {
                      paddingHorizontal: theme.space['4'],
                      paddingBottom: theme.space['3'],
                      borderBottomWidth: onOpenReminders
                        ? StyleSheet.hairlineWidth
                        : 0,
                      borderBottomColor: theme.colors.border,
                      gap: theme.space['2'],
                    },
                  ]}
                >
                  <Button
                    testID="settings-push-disclosure-toggle"
                    label={
                      disclosureOpen ? m.commonShowLess : m.settingsLearnMore
                    }
                    variant="ghost"
                    size="sm"
                    onPress={() => setDisclosureOpen((prev) => !prev)}
                    style={styles.disclosureButton}
                  />
                  {disclosureOpen ? (
                    <Text
                      testID="settings-push-disclosure-body"
                      variant="body-sm"
                      tone="muted"
                    >
                      {m.settingsPushFirebaseDisclosure}
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : null}

            {onOpenReminders ? (
              <ListRow
                testID="settings-reminders-row"
                title={m.remindersTitle}
                value={remindersSummary ?? undefined}
                leadingIcon="alarm-outline"
                showChevron
                onPress={onOpenReminders}
              />
            ) : null}
          </Section>
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  disclosureBox: {
    alignItems: 'flex-start',
  },
  disclosureButton: {
    marginLeft: -12,
  },
});
