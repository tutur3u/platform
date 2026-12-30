import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';
import type {
  HapticsSettingsState,
  LinkBrowserPreference,
  LinkBrowserSettingsState,
  TimezoneSettingsState,
} from './restTypes';
import { TimezoneSettingsRows } from './TimezoneSettingsRows';

export interface GeneralSettingsScreenProps {
  /** Account + workspace key; changing it closes open sheets, drops pending picks, and ignores late answers. */
  scopeKey: string;
  status: ScreenStatus;
  hasWorkspace?: boolean;
  canManageWorkspaceTimezone?: boolean;
  languageLabel?: string;
  timezone: TimezoneSettingsState | null;
  haptics: HapticsSettingsState | null;
  linkBrowser: LinkBrowserSettingsState | null;
  timezones?: readonly string[];
  now?: Date;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  onOpenLanguage?: () => void;
  onSavePersonalTimezone?: (zone: string) => void | Promise<void>;
  onSaveWorkspaceTimezone?: (zone: string) => void | Promise<void>;
  onRetryTimezone?: () => void | Promise<void>;
  onSaveHapticsEnabled?: (enabled: boolean) => void | Promise<void>;
  onRetryHaptics?: () => void | Promise<void>;
  onSaveLinkBrowser?: (
    preference: LinkBrowserPreference
  ) => void | Promise<void>;
  onRetryLinkBrowser?: () => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
  errorDescription?: string;
}

interface ChoiceItem<T extends string | boolean> {
  readonly value: T;
  readonly label: string;
  readonly icon: IconName;
}

export function GeneralSettingsScreen({
  scopeKey,
  status,
  hasWorkspace = false,
  canManageWorkspaceTimezone = false,
  languageLabel,
  timezone,
  haptics,
  linkBrowser,
  timezones,
  now,
  offline = false,
  errorBanner,
  locale = 'en',
  onOpenLanguage,
  onSavePersonalTimezone,
  onSaveWorkspaceTimezone,
  onRetryTimezone,
  onSaveHapticsEnabled,
  onRetryHaptics,
  onSaveLinkBrowser,
  onRetryLinkBrowser,
  onRetry,
  onBack,
  errorDescription,
}: GeneralSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [hapticsSheetOpen, setHapticsSheetOpen] = useState(false);
  const [pendingHaptics, setPendingHaptics] = useState<boolean | null>(null);
  const [hapticsError, setHapticsError] = useState<string | null>(null);

  const [browserSheetOpen, setBrowserSheetOpen] = useState(false);
  const [pendingBrowser, setPendingBrowser] =
    useState<LinkBrowserPreference | null>(null);
  const [browserError, setBrowserError] = useState<string | null>(null);

  const prevScopeRef = useRef(scopeKey);
  const hapticsGenRef = useRef(0);
  const browserGenRef = useRef(0);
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
    hapticsGenRef.current += 1;
    browserGenRef.current += 1;
    setHapticsSheetOpen(false);
    setPendingHaptics(null);
    setHapticsError(null);
    setBrowserSheetOpen(false);
    setPendingBrowser(null);
    setBrowserError(null);
  }, [scopeKey]);

  useEffect(() => {
    if (status !== 'no-permission') return;
    hapticsGenRef.current += 1;
    browserGenRef.current += 1;
    setHapticsSheetOpen(false);
    setPendingHaptics(null);
    setHapticsError(null);
    setBrowserSheetOpen(false);
    setPendingBrowser(null);
    setBrowserError(null);
  }, [status]);

  const hapticsLock = useSubmitLock();
  const browserLock = useSubmitLock();

  const hapticsBusy =
    hapticsLock.isLocked ||
    Boolean(haptics?.saving) ||
    Boolean(haptics?.loading);
  const browserBusy =
    browserLock.isLocked ||
    Boolean(linkBrowser?.saving) ||
    Boolean(linkBrowser?.loading);

  const handleSelectHaptics = useCallback(
    (next: boolean) => {
      if (!onSaveHapticsEnabled || hapticsBusy || haptics === null) return;
      if (next === haptics.enabled && hapticsError === null) {
        setHapticsSheetOpen(false);
        return;
      }
      hapticsLock.run(async () => {
        const generation = ++hapticsGenRef.current;
        setHapticsError(null);
        setPendingHaptics(next);
        try {
          await onSaveHapticsEnabled(next);
          if (mountedRef.current && hapticsGenRef.current === generation) {
            setPendingHaptics(null);
            setHapticsSheetOpen(false);
          }
        } catch {
          if (mountedRef.current && hapticsGenRef.current === generation) {
            setPendingHaptics(null);
            setHapticsError(m.settingsHapticsError);
          }
        }
      });
    },
    [
      haptics,
      hapticsBusy,
      hapticsError,
      hapticsLock,
      m.settingsHapticsError,
      onSaveHapticsEnabled,
    ]
  );

  const handlePressHapticsRow = useCallback(() => {
    if (hapticsBusy || !haptics) return;
    if (haptics.enabled === null) {
      if (onRetryHaptics) {
        hapticsLock.run(async () => {
          const generation = ++hapticsGenRef.current;
          setHapticsError(null);
          try {
            await onRetryHaptics();
          } catch {
            if (mountedRef.current && hapticsGenRef.current === generation) {
              setHapticsError(m.settingsHapticsError);
            }
          }
        });
      }
      return;
    }
    if (!onSaveHapticsEnabled) return;
    setHapticsError(null);
    setHapticsSheetOpen(true);
  }, [
    haptics,
    hapticsBusy,
    hapticsLock,
    m.settingsHapticsError,
    onRetryHaptics,
    onSaveHapticsEnabled,
  ]);

  const handleSelectBrowser = useCallback(
    (next: LinkBrowserPreference) => {
      if (!onSaveLinkBrowser || browserBusy || linkBrowser === null) return;
      if (next === linkBrowser.preference && browserError === null) {
        setBrowserSheetOpen(false);
        return;
      }
      browserLock.run(async () => {
        const generation = ++browserGenRef.current;
        setBrowserError(null);
        setPendingBrowser(next);
        try {
          await onSaveLinkBrowser(next);
          if (mountedRef.current && browserGenRef.current === generation) {
            setPendingBrowser(null);
            setBrowserSheetOpen(false);
          }
        } catch {
          if (mountedRef.current && browserGenRef.current === generation) {
            setPendingBrowser(null);
            setBrowserError(m.settingsLinkBrowserError);
          }
        }
      });
    },
    [
      browserBusy,
      browserError,
      browserLock,
      linkBrowser,
      m.settingsLinkBrowserError,
      onSaveLinkBrowser,
    ]
  );

  const handlePressBrowserRow = useCallback(() => {
    if (browserBusy || !linkBrowser) return;
    if (linkBrowser.preference === null) {
      if (onRetryLinkBrowser) {
        browserLock.run(async () => {
          const generation = ++browserGenRef.current;
          setBrowserError(null);
          try {
            await onRetryLinkBrowser();
          } catch {
            if (mountedRef.current && browserGenRef.current === generation) {
              setBrowserError(m.settingsLinkBrowserError);
            }
          }
        });
      }
      return;
    }
    if (!onSaveLinkBrowser) return;
    setBrowserError(null);
    setBrowserSheetOpen(true);
  }, [
    browserBusy,
    browserLock,
    linkBrowser,
    m.settingsLinkBrowserError,
    onRetryLinkBrowser,
    onSaveLinkBrowser,
  ]);

  const displayedHaptics = pendingHaptics ?? haptics?.enabled ?? null;
  const hapticsFailed = Boolean(hapticsError) || Boolean(haptics?.failed);
  const hapticsValue =
    haptics === null || haptics.loading || hapticsBusy
      ? m.commonLoading
      : displayedHaptics === null
        ? hapticsFailed
          ? undefined
          : m.commonLoading
        : displayedHaptics
          ? m.commonOn
          : m.commonOff;

  const displayedBrowser = pendingBrowser ?? linkBrowser?.preference ?? null;
  const browserFailed = Boolean(browserError) || Boolean(linkBrowser?.failed);
  const browserValue =
    linkBrowser === null || linkBrowser.loading || browserBusy
      ? m.commonLoading
      : displayedBrowser === null
        ? browserFailed
          ? undefined
          : m.commonLoading
        : displayedBrowser === 'builtIn'
          ? m.settingsLinkBrowserBuiltIn
          : m.settingsLinkBrowserExternal;

  const hasSavedContent =
    Boolean(onOpenLanguage) ||
    timezone !== null ||
    haptics !== null ||
    linkBrowser !== null;
  const effectiveStatus: ScreenStatus =
    status === 'ready' && !hasSavedContent ? 'empty' : status;

  const hapticsChoices: readonly ChoiceItem<boolean>[] = [
    { value: true, label: m.commonOn, icon: 'phone-portrait-outline' },
    { value: false, label: m.commonOff, icon: 'notifications-off-outline' },
  ];

  const browserChoices: readonly ChoiceItem<LinkBrowserPreference>[] = [
    {
      value: 'builtIn',
      label: m.settingsLinkBrowserBuiltIn,
      icon: 'browsers-outline',
    },
    {
      value: 'external',
      label: m.settingsLinkBrowserExternal,
      icon: 'open-outline',
    },
  ];

  return (
    <Screen
      testID="general-settings-screen"
      title={m.settingsGeneralGroup}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={errorBanner}
        emptyIcon="options-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.settingsGeneralGroup,
          emptyDescription: m.settingsGeneralPreferencesDescription,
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
          {onOpenLanguage ? (
            <Section>
              <ListRow
                testID="settings-language-row"
                title={m.settingsLanguage}
                value={languageLabel}
                leadingIcon="globe-outline"
                showChevron
                onPress={onOpenLanguage}
              />
            </Section>
          ) : null}

          {timezone !== null ? (
            <TimezoneSettingsRows
              scopeKey={scopeKey}
              timezone={timezone}
              hasWorkspace={hasWorkspace}
              canManageWorkspaceTimezone={canManageWorkspaceTimezone}
              timezones={timezones}
              now={now}
              locale={locale}
              onSavePersonalTimezone={onSavePersonalTimezone}
              onSaveWorkspaceTimezone={onSaveWorkspaceTimezone}
              onRetryTimezone={onRetryTimezone}
            />
          ) : null}

          {haptics !== null || linkBrowser !== null ? (
            <Section title={m.settingsAppPreferences}>
              {haptics !== null ? (
                <ListRow
                  testID="settings-haptics-row"
                  title={m.settingsHaptics}
                  subtitle={hapticsFailed ? m.settingsHapticsError : undefined}
                  value={hapticsValue}
                  leadingIcon="phone-portrait-outline"
                  showChevron={Boolean(onSaveHapticsEnabled || onRetryHaptics)}
                  disabled={hapticsBusy}
                  divider={linkBrowser !== null}
                  onPress={
                    onSaveHapticsEnabled ||
                    (haptics.enabled === null && onRetryHaptics)
                      ? handlePressHapticsRow
                      : undefined
                  }
                />
              ) : null}

              {linkBrowser !== null ? (
                <ListRow
                  testID="settings-link-browser-row"
                  title={m.settingsLinkBrowser}
                  subtitle={
                    browserFailed ? m.settingsLinkBrowserError : undefined
                  }
                  value={browserValue}
                  leadingIcon="open-outline"
                  showChevron={Boolean(onSaveLinkBrowser || onRetryLinkBrowser)}
                  disabled={browserBusy}
                  onPress={
                    onSaveLinkBrowser ||
                    (linkBrowser.preference === null && onRetryLinkBrowser)
                      ? handlePressBrowserRow
                      : undefined
                  }
                />
              ) : null}
            </Section>
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      <Sheet
        testID="settings-haptics-sheet"
        visible={
          hapticsSheetOpen && haptics !== null && status !== 'no-permission'
        }
        onClose={() => {
          if (!hapticsBusy) {
            setHapticsSheetOpen(false);
            setPendingHaptics(null);
          }
        }}
        title={m.settingsHaptics}
        closeLabel={m.commonClose}
        dismissDisabled={hapticsBusy}
      >
        <View style={{ gap: theme.space['3'] }}>
          <Text variant="body-sm" tone="muted">
            {m.appearanceHapticsDescription}
          </Text>
          {hapticsError ? (
            <Banner
              testID="settings-haptics-error"
              tone="error"
              title={hapticsError}
            />
          ) : null}
          <View style={{ gap: theme.space['1'] }}>
            {hapticsChoices.map((choice) => {
              const selected = displayedHaptics === choice.value;
              return (
                <Pressable
                  key={String(choice.value)}
                  testID={`haptics-option-${choice.value ? 'on' : 'off'}`}
                  disabled={hapticsBusy}
                  accessibilityRole="radio"
                  accessibilityLabel={choice.label}
                  accessibilityState={{ selected, disabled: hapticsBusy }}
                  onPress={() => handleSelectHaptics(choice.value)}
                  style={({ pressed }) => [
                    styles.choiceRow,
                    {
                      minHeight: Math.max(
                        theme.mobile.listRowMinHeight,
                        theme.mobile.touchTarget
                      ),
                      paddingHorizontal: theme.space['3'],
                      paddingVertical: theme.space['2'],
                      borderRadius: theme.radius.md,
                      backgroundColor: selected
                        ? theme.colors.accent
                        : pressed
                          ? theme.colors.hover
                          : 'transparent',
                      opacity: hapticsBusy ? 0.55 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={choice.icon}
                    size={18}
                    color={theme.colors.foreground}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                  <Text variant="ui" style={styles.choiceLabel}>
                    {choice.label}
                  </Text>
                  {selected ? (
                    <Ionicons
                      name="checkmark"
                      size={18}
                      color={theme.colors.primary}
                      accessible={false}
                      importantForAccessibility="no"
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </Sheet>

      <Sheet
        testID="settings-link-browser-sheet"
        visible={
          browserSheetOpen && linkBrowser !== null && status !== 'no-permission'
        }
        onClose={() => {
          if (!browserBusy) {
            setBrowserSheetOpen(false);
            setPendingBrowser(null);
          }
        }}
        title={m.settingsLinkBrowser}
        closeLabel={m.commonClose}
        dismissDisabled={browserBusy}
      >
        <View style={{ gap: theme.space['3'] }}>
          <Text variant="body-sm" tone="muted">
            {m.settingsLinkBrowserDescription}
          </Text>
          {browserError ? (
            <Banner
              testID="settings-link-browser-error"
              tone="error"
              title={browserError}
            />
          ) : null}
          <View style={{ gap: theme.space['1'] }}>
            {browserChoices.map((choice) => {
              const selected = displayedBrowser === choice.value;
              return (
                <Pressable
                  key={choice.value}
                  testID={`link-browser-option-${choice.value}`}
                  disabled={browserBusy}
                  accessibilityRole="radio"
                  accessibilityLabel={choice.label}
                  accessibilityState={{ selected, disabled: browserBusy }}
                  onPress={() => handleSelectBrowser(choice.value)}
                  style={({ pressed }) => [
                    styles.choiceRow,
                    {
                      minHeight: Math.max(
                        theme.mobile.listRowMinHeight,
                        theme.mobile.touchTarget
                      ),
                      paddingHorizontal: theme.space['3'],
                      paddingVertical: theme.space['2'],
                      borderRadius: theme.radius.md,
                      backgroundColor: selected
                        ? theme.colors.accent
                        : pressed
                          ? theme.colors.hover
                          : 'transparent',
                      opacity: browserBusy ? 0.55 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={choice.icon}
                    size={18}
                    color={theme.colors.foreground}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                  <Text variant="ui" style={styles.choiceLabel}>
                    {choice.label}
                  </Text>
                  {selected ? (
                    <Ionicons
                      name="checkmark"
                      size={18}
                      color={theme.colors.primary}
                      accessible={false}
                      importantForAccessibility="no"
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  choiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  choiceLabel: {
    flex: 1,
  },
});
