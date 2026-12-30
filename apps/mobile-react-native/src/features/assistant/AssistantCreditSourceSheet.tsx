import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  ScreenStateGate,
  Sheet,
  Text,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';
import { useScopedActionLock } from './useScopedActionLock';
import {
  computeCreditMetrics,
  formatCompactCreditCount,
  type AssistantCreditSource,
  type AssistantCreditSummary,
} from './partsTypes';

export interface AssistantCreditSourceSheetProps {
  /** Account + workspace key; changing it resets errors and ignores late answers. */
  scopeKey: string;
  /** Active conversation identifier; changing it resets transient error state and fences late answers. */
  conversationId?: string | null;
  visible: boolean;
  onClose: () => void;
  status: ScreenStatus;
  offline?: boolean;
  canManage?: boolean;
  locale?: Locale;
  isPersonalWorkspace: boolean;
  creditSource: AssistantCreditSource | string | null;
  personalCredits?: AssistantCreditSummary | null;
  workspaceCredits?: AssistantCreditSummary | null;
  workspaceCreditLocked?: boolean;
  errorDescription?: string;
  onSelectCreditSource?: (
    source: AssistantCreditSource
  ) => void | boolean | Promise<void | boolean>;
  onRetry?: () => void;
}

interface CreditOptionCardProps {
  testID: string;
  icon: IconName;
  title: string;
  subtitle: string;
  credits: AssistantCreditSummary;
  selected: boolean;
  locked: boolean;
  disabled: boolean;
  onPress: () => void;
}

function CreditOptionCard({
  testID,
  icon,
  title,
  subtitle,
  credits,
  selected,
  locked,
  disabled,
  onPress,
}: CreditOptionCardProps) {
  const theme = useTheme();
  const metrics = computeCreditMetrics(credits);
  const remainingLabel = formatCompactCreditCount(metrics.remaining);
  const totalLabel = formatCompactCreditCount(metrics.total);
  const countText =
    metrics.total > 0 ? `${remainingLabel} / ${totalLabel}` : remainingLabel;

  const progressColor =
    metrics.barTone === 'primary'
      ? theme.colors.primary
      : metrics.barTone === 'warning'
        ? theme.hues.orange.ink
        : theme.colors.destructive;

  const isDisabled = locked || disabled;
  const trailingIcon: IconName = locked
    ? 'lock-closed-outline'
    : selected
      ? 'checkmark-circle'
      : 'chevron-forward';
  const trailingColor =
    !locked && selected ? theme.colors.primary : theme.colors.mutedForeground;

  return (
    <Pressable
      testID={testID}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${subtitle}, ${countText}`}
      accessibilityState={{ disabled: isDisabled, selected }}
      onPress={isDisabled ? undefined : onPress}
      style={({ pressed }) => [
        styles.card,
        {
          minHeight: theme.mobile.touchTarget,
          borderRadius: theme.radius.lg,
          padding: theme.space['4'],
          backgroundColor: selected
            ? theme.colors.accent
            : theme.colors.surface,
          borderColor: selected ? theme.colors.ring : theme.colors.border,
          opacity: locked ? 0.56 : isDisabled ? 0.65 : pressed ? 0.84 : 1,
          gap: theme.space['3'],
        },
      ]}
    >
      <View style={[styles.cardHeader, { gap: theme.space['3'] }]}>
        <View
          style={[
            styles.iconTile,
            {
              backgroundColor: theme.colors.surfaceSunken,
              borderRadius: theme.radius.md,
            },
          ]}
          accessible={false}
        >
          <Ionicons
            name={icon}
            size={18}
            color={
              locked ? theme.colors.mutedForeground : theme.colors.foreground
            }
            accessible={false}
            importantForAccessibility="no"
          />
        </View>
        <View style={styles.flex}>
          <Text variant="ui" tone={locked ? 'muted' : 'default'}>
            {title}
          </Text>
          <Text variant="body-sm" tone="muted">
            {subtitle}
          </Text>
        </View>
        <Ionicons
          name={trailingIcon}
          size={20}
          color={trailingColor}
          accessible={false}
          importantForAccessibility="no"
        />
      </View>

      <View style={[styles.progressRow, { gap: theme.space['3'] }]}>
        <View
          testID={`${testID}-progress`}
          accessibilityRole="progressbar"
          accessibilityValue={{
            min: 0,
            max: 100,
            now: Math.round(metrics.percentRemaining),
          }}
          style={[
            styles.progressTrack,
            {
              backgroundColor: theme.colors.surfaceSunken,
              borderRadius: theme.radius.full,
            },
          ]}
        >
          <View
            style={[
              styles.progressFill,
              {
                width: `${metrics.percentRemaining}%`,
                backgroundColor: progressColor,
                borderRadius: theme.radius.full,
              },
            ]}
          />
        </View>
        <Text
          testID={`${testID}-count`}
          variant="ui-sm"
          tone={locked ? 'muted' : 'default'}
        >
          {countText}
        </Text>
      </View>
    </Pressable>
  );
}

export function AssistantCreditSourceSheet({
  scopeKey,
  conversationId = null,
  visible,
  onClose,
  status,
  offline = false,
  canManage = false,
  locale = 'en',
  isPersonalWorkspace,
  creditSource,
  personalCredits = null,
  workspaceCredits = null,
  workspaceCreditLocked = false,
  errorDescription,
  onSelectCreditSource,
  onRetry,
}: AssistantCreditSourceSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [selectionError, setSelectionError] = useState<string | null>(null);
  const epochRef = useRef(0);
  const selectLock = useScopedActionLock({ scopeKey, conversationId });

  useEffect(() => {
    epochRef.current += 1;
    setSelectionError(null);
  }, [scopeKey, conversationId]);

  const showWorkspaceOption = !isPersonalWorkspace && workspaceCredits !== null;
  const hasSavedContent = personalCredits !== null || showWorkspaceOption;
  const unknownCreditSource =
    typeof creditSource === 'string' &&
    creditSource.trim().length > 0 &&
    creditSource !== 'personal' &&
    creditSource !== 'workspace'
      ? creditSource.trim()
      : null;

  const handleSelect = (source: AssistantCreditSource) => {
    if (
      isNoPermission ||
      !canManage ||
      offline ||
      !onSelectCreditSource ||
      (source === 'workspace' && workspaceCreditLocked)
    ) {
      return;
    }
    const capturedEpoch = epochRef.current;
    setSelectionError(null);
    selectLock.run(async () => {
      try {
        const accepted = await onSelectCreditSource(source);
        if (epochRef.current !== capturedEpoch) return;
        if (accepted === false) {
          setSelectionError(m.assistantSettingsSelectionDenied);
          return;
        }
        onClose();
      } catch {
        if (epochRef.current !== capturedEpoch) return;
        setSelectionError(m.assistantSettingsSelectionUnconfirmed);
      }
    });
  };

  const canInteract =
    !isNoPermission &&
    canManage &&
    !offline &&
    Boolean(onSelectCreditSource) &&
    !selectLock.isLocked;

  return (
    <Sheet
      testID="assistant-credit-source-sheet"
      visible={visible}
      onClose={onClose}
      title={m.assistantSourceLabel}
      closeLabel={m.commonClose}
      dismissDisabled={selectLock.isLocked}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        emptyIcon="wallet-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.assistantCreditsUnavailable,
          errorTitle: m.assistantCreditsUnavailable,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View style={{ gap: theme.space['3'] }}>
          {selectionError ? (
            <Banner
              testID="assistant-credit-source-error"
              tone="error"
              title={selectionError}
            />
          ) : null}

          {unknownCreditSource ? (
            <Banner
              testID="assistant-credit-source-unknown"
              tone="info"
              title={unknownCreditSource}
            />
          ) : null}

          {personalCredits ? (
            <CreditOptionCard
              testID="assistant-credit-source-personal"
              icon="person-outline"
              title={m.assistantSourcePersonal}
              subtitle={m.assistantCreditsTitle}
              credits={personalCredits}
              selected={creditSource === 'personal'}
              locked={false}
              disabled={!canInteract}
              onPress={() => handleSelect('personal')}
            />
          ) : null}

          {showWorkspaceOption && workspaceCredits ? (
            <CreditOptionCard
              testID="assistant-credit-source-workspace"
              icon="business-outline"
              title={m.assistantSourceWorkspace}
              subtitle={m.assistantCreditsTitle}
              credits={workspaceCredits}
              selected={creditSource === 'workspace'}
              locked={workspaceCreditLocked}
              disabled={!canInteract}
              onPress={() => handleSelect('workspace')}
            />
          ) : null}
        </View>
      </ScreenStateGate>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: {
    borderWidth: 1,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconTile: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  progressTrack: {
    flex: 1,
    height: 6,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
  },
});
