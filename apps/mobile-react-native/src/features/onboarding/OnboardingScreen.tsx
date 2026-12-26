import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Button,
  Screen,
  ScreenStateGate,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  DoneStepBody,
  InterestsStepBody,
  ProfileStepBody,
  SpaceStepBody,
  type OnboardingInterestId,
  type OnboardingNextAction,
  type OnboardingPendingInvite,
  type OnboardingStepIndex,
  type OnboardingValues,
} from './OnboardingSteps';

export type {
  OnboardingInterestId,
  OnboardingNextAction,
  OnboardingPendingInvite,
  OnboardingSpaceChoice,
  OnboardingStepIndex,
  OnboardingValues,
} from './OnboardingSteps';

export interface OnboardingScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  step: OnboardingStepIndex;
  values: OnboardingValues;
  invite?: OnboardingPendingInvite | null;
  busy?: boolean;
  nameError?: string | null;
  photoError?: string | null;
  spaceError?: string | null;
  onChange: (next: OnboardingValues) => void;
  onChangePhoto?: () => void;
  onJoinInvite?: () => void | Promise<void>;
  onPrimary: () => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  onSkip: () => void;
  onSelectNext: (action: OnboardingNextAction) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function OnboardingScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  step,
  values,
  invite,
  busy = false,
  nameError,
  photoError,
  spaceError,
  onChange,
  onChangePhoto,
  onJoinInvite,
  onPrimary,
  onActionError,
  onSkip,
  onSelectNext,
  onBack,
  onRetry,
  errorDescription,
}: OnboardingScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const primaryLock = useSubmitLock({ locked: busy, onError: onActionError });
  const inviteLock = useSubmitLock({
    locked: Boolean(invite?.joining),
    onError: onActionError,
  });
  const isBusy = primaryLock.isLocked;

  const primaryLabel =
    step === 3
      ? m.onboardingOpenApp
      : step === 2
        ? m.onboardingFinish
        : m.onboardingContinue;

  const headerTitle =
    step < 3
      ? formatMessage(m.connectedOnboardingStep, { step: step + 1, total: 3 })
      : m.onboardingDoneTitleNoName;

  const toggleInterest = (id: OnboardingInterestId) => {
    const exists = values.interests.includes(id);
    const interests = exists
      ? values.interests.filter((x) => x !== id)
      : [...values.interests, id];
    onChange({ ...values, interests });
  };

  return (
    <Screen
      title={headerTitle}
      onBack={step > 0 && !isBusy ? onBack : undefined}
      backLabel={m.navBack}
      headerRight={
        step < 3 ? (
          <Button
            testID="onboarding-skip"
            label={m.onboardingSkip}
            size="sm"
            variant="ghost"
            disabled={isBusy}
            onPress={onSkip}
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.onboardingDoneTitleNoName,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View style={styles.flex}>
          {step < 3 ? (
            <View
              style={[
                styles.progressRow,
                {
                  paddingHorizontal: theme.mobile.gutter,
                  paddingTop: theme.space['3'],
                  gap: theme.space['1.5'],
                },
              ]}
              accessible={false}
            >
              {[0, 1, 2].map((index) => (
                <View
                  key={index}
                  style={[
                    styles.progressSegment,
                    {
                      borderRadius: theme.radius.full,
                      backgroundColor:
                        index <= step
                          ? theme.colors.primary
                          : theme.colors.border,
                    },
                  ]}
                />
              ))}
            </View>
          ) : null}

          <ScrollView
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
            }}
          >
            {step === 0 ? (
              <ProfileStepBody
                locale={locale}
                values={values}
                nameError={nameError}
                photoError={photoError}
                disabled={isBusy}
                onChange={onChange}
                onChangePhoto={onChangePhoto}
              />
            ) : step === 1 ? (
              <SpaceStepBody
                locale={locale}
                values={values}
                invite={
                  invite ? { ...invite, joining: inviteLock.isLocked } : invite
                }
                spaceError={spaceError}
                disabled={isBusy}
                onChange={onChange}
                onJoinInvite={
                  onJoinInvite
                    ? () => inviteLock.run(() => onJoinInvite())
                    : undefined
                }
              />
            ) : step === 2 ? (
              <InterestsStepBody
                locale={locale}
                selected={values.interests}
                onToggle={toggleInterest}
              />
            ) : (
              <DoneStepBody
                locale={locale}
                displayName={values.displayName}
                readyWorkspaceName={values.readyWorkspaceName}
                onSelectNext={onSelectNext}
              />
            )}
          </ScrollView>

          <View
            style={[
              styles.footer,
              {
                paddingHorizontal: theme.mobile.gutter,
                paddingVertical: theme.space['3'],
                borderTopColor: theme.colors.border,
                backgroundColor: theme.colors.background,
              },
            ]}
          >
            <Button
              testID="onboarding-primary"
              label={primaryLabel}
              variant="primary"
              size="lg"
              loading={isBusy}
              disabled={isBusy}
              onPress={() => primaryLock.run(() => onPrimary())}
              fullWidth
            />
          </View>
        </View>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  progressRow: { flexDirection: 'row' },
  progressSegment: { flex: 1, height: 4 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth },
});
