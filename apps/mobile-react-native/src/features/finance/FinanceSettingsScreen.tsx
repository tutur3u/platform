import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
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
  type ScreenStatus,
} from '../../ui';

export interface FinanceSettingsScreenProps {
  /** Required account and workspace scope key; changing it closes open sheets, clears errors, and ignores late saves. */
  scopeKey: string;
  status: ScreenStatus;
  /** Current device amount visibility; defaults to hidden (`false`) matching Flutter. */
  showAmounts?: boolean;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  onChangeShowAmounts?: (showAmounts: boolean) => void | Promise<void>;
  onOpenOfflineData?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  describeError?: (error: unknown) => string | null | undefined;
}

export function FinanceSettingsScreen({
  scopeKey,
  status,
  showAmounts = false,
  offline = false,
  errorBanner,
  locale = 'en',
  onChangeShowAmounts,
  onOpenOfflineData,
  onBack,
  onRetry,
  errorDescription,
  describeError,
}: FinanceSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [amountsSheetOpen, setAmountsSheetOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [attemptedValue, setAttemptedValue] = useState<boolean | null>(null);

  const generationRef = useRef(0);
  const prevScopeRef = useRef(scopeKey);
  const onChangeRef = useRef(onChangeShowAmounts);
  onChangeRef.current = onChangeShowAmounts;

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    generationRef.current += 1;
    setAmountsSheetOpen(false);
    setSaveError(null);
    setAttemptedValue(null);
  }, [scopeKey]);

  useEffect(() => {
    if (status === 'no-permission') {
      setAmountsSheetOpen(false);
      setSaveError(null);
      setAttemptedValue(null);
    }
  }, [status]);

  const saveLock = useSubmitLock();

  const handleSelectShowAmounts = useCallback(
    (nextValue: boolean) => {
      const handler = onChangeRef.current;
      if (!handler || status === 'no-permission') return;
      if (nextValue === showAmounts && saveError === null) {
        setAmountsSheetOpen(false);
        return;
      }
      saveLock.run(async () => {
        const generation = ++generationRef.current;
        setSaveError(null);
        setAttemptedValue(nextValue);
        try {
          await handler(nextValue);
          if (generationRef.current !== generation) return;
          setAttemptedValue(null);
          setAmountsSheetOpen(false);
        } catch (error: unknown) {
          if (generationRef.current !== generation) return;
          setAttemptedValue(null);
          const described = describeError?.(error)?.trim();
          setSaveError(
            described && described.length > 0
              ? described
              : m.commonSomethingWentWrong
          );
        }
      });
    },
    [
      describeError,
      m.commonSomethingWentWrong,
      saveError,
      saveLock,
      showAmounts,
      status,
    ]
  );

  const screenTitle = formatMessage(
    m.settingsAppSettingsFor,
    { app: m.navFinance },
    locale
  );

  const visibilityLabel = showAmounts
    ? m.settingsFinanceAmountsShown
    : m.settingsFinanceAmountsHidden;

  const selectedInSheet = attemptedValue ?? showAmounts;

  const options = [
    {
      value: true,
      label: m.financeShowAmounts,
      icon: 'eye-outline' as const,
      testID: 'finance-settings-option-show',
    },
    {
      value: false,
      label: m.financeHideAmounts,
      icon: 'eye-off-outline' as const,
      testID: 'finance-settings-option-hide',
    },
  ];

  return (
    <Screen
      testID="finance-settings-screen"
      title={screenTitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={status === 'ready'}
        errorBanner={errorBanner}
        emptyIcon="settings-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeSettingsEmpty,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.financeNoAccessTitle,
          noPermissionDescription: m.financeNoAccessBody,
        }}
      >
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['5'],
          }}
        >
          <Section
            title={m.settingsAppPrivacyGroup}
            description={m.settingsFooterDevice}
          >
            <ListRow
              testID="finance-settings-amounts-row"
              title={m.settingsFinanceAmounts}
              leadingIcon={showAmounts ? 'eye-outline' : 'eye-off-outline'}
              value={visibilityLabel}
              showChevron={Boolean(onChangeShowAmounts)}
              onPress={
                onChangeShowAmounts
                  ? () => {
                      setSaveError(null);
                      setAttemptedValue(null);
                      setAmountsSheetOpen(true);
                    }
                  : undefined
              }
            />
          </Section>

          {onOpenOfflineData ? (
            <Section
              title={m.offlineSectionTitle}
              description={m.settingsFooterOffline}
            >
              <ListRow
                testID="finance-settings-offline-row"
                title={m.settingsAppOfflineData}
                subtitle={m.settingsAppOfflineDataDescription}
                leadingIcon="cloud-download-outline"
                showChevron
                onPress={onOpenOfflineData}
              />
            </Section>
          ) : null}
        </ScrollView>

        <Sheet
          testID="finance-settings-amounts-sheet"
          visible={amountsSheetOpen && status !== 'no-permission'}
          onClose={() => {
            if (!saveLock.isLocked) {
              setAmountsSheetOpen(false);
              setSaveError(null);
              setAttemptedValue(null);
            }
          }}
          title={m.settingsFinanceAmounts}
          closeLabel={m.commonClose}
          dismissDisabled={saveLock.isLocked}
        >
          <View style={{ gap: theme.space['3'] }}>
            <Text variant="body-sm" tone="muted">
              {m.settingsFinanceAmountsDescription}
            </Text>

            {saveError ? (
              <Banner
                testID="finance-settings-save-error"
                tone="error"
                title={saveError}
              />
            ) : null}

            <View style={{ gap: theme.space['1'] }}>
              {options.map((option) => {
                const isSelected = selectedInSheet === option.value;
                return (
                  <Pressable
                    key={String(option.value)}
                    testID={option.testID}
                    disabled={saveLock.isLocked}
                    accessibilityRole="radio"
                    accessibilityLabel={option.label}
                    accessibilityState={{
                      selected: isSelected,
                      disabled: saveLock.isLocked,
                    }}
                    onPress={() => handleSelectShowAmounts(option.value)}
                    style={({ pressed }) => [
                      styles.choiceRow,
                      {
                        minHeight: Math.max(
                          theme.mobile.listRowMinHeight,
                          theme.mobile.touchTarget
                        ),
                        paddingHorizontal: theme.space['3'],
                        paddingVertical: theme.space['2'] + theme.space['0.5'],
                        borderRadius: theme.radius.md,
                        backgroundColor: isSelected
                          ? theme.colors.accent
                          : pressed
                            ? theme.colors.hover
                            : 'transparent',
                        opacity: saveLock.isLocked ? 0.6 : 1,
                      },
                    ]}
                  >
                    <Ionicons
                      name={option.icon}
                      size={20}
                      color={theme.colors.foreground}
                      accessible={false}
                      importantForAccessibility="no"
                    />
                    <Text variant="ui" style={styles.flex}>
                      {option.label}
                    </Text>
                    {isSelected ? (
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
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  choiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
});
