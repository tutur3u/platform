import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Button, IconButton, Text, useTheme, type IconName } from '../../ui';
import type {
  AssistantLocalDownloadPhase,
  AssistantLocalModelSpec,
} from './partsTypes';

export interface AssistantLocalModelActiveProgress {
  showPhase: boolean;
  phase: AssistantLocalDownloadPhase | string;
  receivedBytes: number;
  totalBytes: number;
  paused: boolean;
  showPauseResume: boolean;
  showCancel: boolean;
}

export interface AssistantLocalModelTileProps {
  model: AssistantLocalModelSpec;
  locale: Locale;
  installed: boolean;
  selected: boolean;
  primaryEnabled: boolean;
  controlsDisabled: boolean;
  divider?: boolean;
  activeProgress: AssistantLocalModelActiveProgress | null;
  onOpenActions: () => void;
  onPrimaryAction: () => void;
  onPause?: () => void;
  onResume?: () => void;
  onCancel?: () => void;
}

function resolveDownloadPhaseLabel(
  phase: AssistantLocalDownloadPhase | string,
  locale: Locale
): string {
  const m = getMessages(locale);
  switch (phase) {
    case 'pending':
      return m.assistantDownloadPhasePending;
    case 'queued':
      return m.assistantDownloadPhaseQueued;
    case 'transferring':
      return m.assistantDownloadPhaseTransferring;
    case 'retryWait':
      return m.assistantDownloadPhaseRetryWait;
    case 'paused':
      return m.assistantDownloadPhasePaused;
    case 'verifying':
      return m.assistantDownloadPhaseVerifying;
    default: {
      const text = typeof phase === 'string' ? phase.trim() : '';
      return text.length > 0 ? text : m.assistantDownloadPhasePending;
    }
  }
}

export function AssistantLocalModelTile({
  model,
  locale,
  installed,
  selected,
  primaryEnabled,
  controlsDisabled,
  divider = false,
  activeProgress,
  onOpenActions,
  onPrimaryAction,
  onPause,
  onResume,
  onCancel,
}: AssistantLocalModelTileProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const sizeMiB = Math.max(0, Math.ceil(model.bytes / (1024 * 1024)));
  const sizeLabel = formatMessage(
    m.assistantLocalSize,
    { size: sizeMiB },
    locale
  );
  const statusSubtitle = `${sizeLabel} · ${
    installed ? m.assistantLocalVerified : m.assistantLocalNotDownloaded
  }`;

  const primaryLabel = installed
    ? m.assistantLocalUse
    : model.requiresLicensedImport
      ? m.assistantLocalImport
      : m.assistantLocalDownload;

  const primaryIcon: IconName = installed
    ? 'checkmark-circle-outline'
    : model.requiresLicensedImport
      ? 'cloud-upload-outline'
      : 'download-outline';

  const progressPercent =
    activeProgress && activeProgress.totalBytes > 0
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round(
              (activeProgress.receivedBytes / activeProgress.totalBytes) * 100
            )
          )
        )
      : null;

  return (
    <View
      testID={`assistant-local-model-${model.id}`}
      style={[
        styles.wrapper,
        {
          borderBottomWidth: divider ? StyleSheet.hairlineWidth : 0,
          borderBottomColor: theme.colors.border,
          backgroundColor: selected ? theme.colors.accent : 'transparent',
        },
      ]}
    >
      <View style={styles.rowContainer}>
        <Pressable
          testID={`assistant-local-model-open-${model.id}`}
          accessibilityRole="button"
          accessibilityLabel={`${model.name}, ${statusSubtitle}`}
          accessibilityState={{ selected }}
          onPress={onOpenActions}
          style={({ pressed }) => [
            styles.rowPressable,
            {
              minHeight: theme.mobile.listRowMinHeight,
              paddingLeft: theme.space['4'],
              paddingRight: theme.space['2'],
              paddingVertical: theme.space['3'],
              gap: theme.space['3'],
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          <View
            style={[
              styles.iconTile,
              {
                backgroundColor: selected
                  ? theme.hues.blue.calm
                  : theme.colors.surfaceSunken,
                borderRadius: theme.radius.md,
              },
            ]}
            accessible={false}
          >
            <Ionicons
              name="hardware-chip-outline"
              size={18}
              color={selected ? theme.hues.blue.ink : theme.colors.foreground}
              accessible={false}
              importantForAccessibility="no"
            />
          </View>
          <View style={styles.body}>
            <Text variant="ui" numberOfLines={1}>
              {model.name}
            </Text>
            <Text variant="body-sm" tone="muted" numberOfLines={1}>
              {statusSubtitle}
            </Text>
          </View>
        </Pressable>

        <View style={{ paddingRight: theme.space['2'] }}>
          {selected ? (
            <View
              testID={`assistant-local-model-selected-${model.id}`}
              accessible
              accessibilityLabel={m.assistantLocalSelected}
              style={[
                styles.selectedBadge,
                {
                  minWidth: theme.mobile.touchTarget,
                  minHeight: theme.mobile.touchTarget,
                },
              ]}
            >
              <Ionicons
                name="checkmark"
                size={20}
                color={theme.colors.primary}
                accessible={false}
                importantForAccessibility="no"
              />
            </View>
          ) : (
            <IconButton
              testID={`assistant-local-model-action-${model.id}`}
              icon={primaryIcon}
              accessibilityLabel={`${primaryLabel}: ${model.name}`}
              disabled={!primaryEnabled}
              onPress={onPrimaryAction}
            />
          )}
        </View>
      </View>

      {activeProgress ? (
        <View
          testID={`assistant-local-progress-${model.id}`}
          style={{
            paddingLeft: theme.space['4'],
            paddingRight: theme.space['4'],
            paddingBottom: theme.space['3'],
            gap: theme.space['2'],
          }}
        >
          {activeProgress.showPhase ? (
            <Text
              testID={`assistant-local-phase-${model.id}`}
              variant="small"
              tone="muted"
            >
              {resolveDownloadPhaseLabel(activeProgress.phase, locale)}
            </Text>
          ) : null}

          <View
            accessibilityRole="progressbar"
            accessibilityLabel={m.assistantLocalLoading}
            accessibilityValue={
              progressPercent !== null
                ? { min: 0, max: 100, now: progressPercent }
                : undefined
            }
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
                  width:
                    progressPercent !== null ? `${progressPercent}%` : '35%',
                  backgroundColor: theme.colors.primary,
                  borderRadius: theme.radius.full,
                },
              ]}
            />
          </View>

          <View style={[styles.progressActions, { gap: theme.space['2'] }]}>
            {activeProgress.showPauseResume && (onPause || onResume) ? (
              <Button
                testID={`assistant-local-pause-resume-${model.id}`}
                label={
                  activeProgress.paused
                    ? m.assistantDownloadResume
                    : m.assistantDownloadPause
                }
                variant="ghost"
                size="sm"
                disabled={controlsDisabled}
                onPress={activeProgress.paused ? onResume : onPause}
              />
            ) : null}
            {activeProgress.showCancel && onCancel ? (
              <Button
                testID={`assistant-local-cancel-${model.id}`}
                label={m.commonCancel}
                variant="ghost"
                size="sm"
                disabled={controlsDisabled}
                onPress={onCancel}
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  rowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconTile: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    gap: 2,
  },
  selectedBadge: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    height: 6,
    width: '100%',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
  },
  progressActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});
