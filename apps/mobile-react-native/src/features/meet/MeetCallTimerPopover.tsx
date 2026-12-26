import React, { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Badge, Card, Sheet, Text, useTheme, type BadgeTone } from '../../ui';
import {
  formatMeetCountdownClock,
  formatMeetLimitDuration,
  normalizeMeetWorkspaceTier,
  resolveMeetRoomTimerState,
  shouldShowMeetUpgradeHint,
} from './callHelpers';
import type { MeetCallAdmission, MeetWorkspaceTier } from './callTypes';
import { formatMeetLocalDateTime } from './meetHelpers';

export interface MeetCallTimerPopoverProps {
  scopeKey: string;
  admission: MeetCallAdmission;
  expiresAtIso?: string | null;
  maxRoomDurationSeconds?: number | null;
  workspaceTier?: string | null;
  workspaceName?: string | null;
  startedAtIso?: string | null;
  nowMs?: number;
  isApplePlatform?: boolean;
  locale?: Locale;
}

function tierBadgeTone(tier: MeetWorkspaceTier): BadgeTone {
  switch (tier) {
    case 'PLUS':
      return 'blue';
    case 'PRO':
    case 'MAX':
    case 'ULTRA':
      return 'purple';
    case 'ENTERPRISE':
      return 'yellow';
    default:
      return 'neutral';
  }
}

export function MeetCallTimerPopover({
  scopeKey,
  admission,
  expiresAtIso = null,
  maxRoomDurationSeconds = null,
  workspaceTier = null,
  workspaceName = null,
  startedAtIso = null,
  nowMs,
  isApplePlatform = Platform.OS === 'ios' || Platform.OS === 'macos',
  locale = 'en',
}: MeetCallTimerPopoverProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [scopeKey, admission]);

  if (admission !== 'admitted') {
    return null;
  }

  const normalizedTier = normalizeMeetWorkspaceTier(workspaceTier);
  const timerState = resolveMeetRoomTimerState({
    expiresAtIso,
    startedAtIso,
    nowMs,
  });

  if (!expiresAtIso && !normalizedTier) {
    return null;
  }

  const isVisible = timerState.isTimerVisible;
  const isWarning = isVisible && timerState.urgency === 'warning';
  const isCritical = isVisible && timerState.urgency === 'critical';
  const readout =
    isVisible && timerState.remainingSeconds !== null
      ? formatMeetCountdownClock(timerState.remainingSeconds)
      : null;

  const triggerColors = isCritical
    ? {
        bg: theme.hues.red.calm,
        fg: theme.hues.red.ink,
        border: theme.hues.red.fill,
      }
    : isWarning
      ? {
          bg: theme.hues.yellow.calm,
          fg: theme.hues.yellow.ink,
          border: theme.hues.yellow.fill,
        }
      : {
          bg: theme.colors.surface,
          fg: theme.colors.foreground,
          border: theme.colors.border,
        };

  const remainingSummary = (() => {
    const secs = timerState.remainingSeconds;
    if (secs === null) return m.meetTimeUnlimited;
    if (secs <= 0) return m.meetTimeExpired;
    if (secs < 60) {
      return formatMessage(
        m.meetTimeRemainingSeconds,
        { seconds: secs },
        locale
      );
    }
    const mins = Math.ceil(secs / 60);
    if (mins >= 60) {
      return formatMessage(
        m.meetTimeRemainingHours,
        { hours: Math.floor(mins / 60), minutes: mins % 60 },
        locale
      );
    }
    return formatMessage(m.meetTimeRemainingMinutes, { minutes: mins }, locale);
  })();

  const limitText = (() => {
    if (!expiresAtIso) return m.meetTimeLimitUnlimited;
    const parts = formatMeetLimitDuration(maxRoomDurationSeconds);
    if (!parts) return null;
    if (parts.unit === 'days') {
      return formatMessage(m.meetTimeLimitDays, { days: parts.value }, locale);
    }
    if (parts.unit === 'hours') {
      return formatMessage(
        m.meetTimeLimitHours,
        { hours: parts.value },
        locale
      );
    }
    return formatMessage(
      m.meetTimeLimitMinutes,
      { minutes: parts.value },
      locale
    );
  })();

  const localDeadline = formatMeetLocalDateTime(expiresAtIso, locale);
  const deadlineText = localDeadline
    ? formatMessage(m.meetTimeDeadline, { time: localDeadline }, locale)
    : null;
  const trimmedWorkspace = workspaceName?.trim() ?? '';
  const showUpgradeHint = shouldShowMeetUpgradeHint(normalizedTier);
  const triggerLabel = isVisible ? m.meetTimeRemaining : m.meetTimeInfoAction;

  return (
    <>
      <Pressable
        testID="meet-room-timer-trigger"
        accessibilityRole="button"
        accessibilityLabel={
          readout ? `${triggerLabel}: ${readout}` : triggerLabel
        }
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.trigger,
          {
            minWidth: theme.mobile.touchTarget,
            minHeight: theme.mobile.touchTarget,
            paddingHorizontal: readout ? theme.space['3'] : theme.space['2'],
            borderRadius: theme.radius.full,
            backgroundColor: triggerColors.bg,
            borderColor: triggerColors.border,
            gap: theme.space['1.5'],
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <Ionicons
          name="time-outline"
          size={16}
          color={triggerColors.fg}
          accessible={false}
          importantForAccessibility="no"
        />
        {readout ? (
          <Text
            testID="meet-room-timer-readout"
            variant="numeric"
            style={{ color: triggerColors.fg }}
          >
            {readout}
          </Text>
        ) : null}
      </Pressable>

      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        title={m.meetTimeInfoAction}
        closeLabel={m.commonClose}
        testID="meet-room-timer-popover"
      >
        <View style={{ gap: theme.space['3'] }}>
          {normalizedTier ? (
            <View style={{ gap: theme.space['1'] }}>
              <View style={styles.rowBetween}>
                <Text variant="ui">
                  {formatMessage(
                    m.meetTimePlanLabel,
                    { tier: normalizedTier },
                    locale
                  )}
                </Text>
                <Badge
                  testID="meet-room-timer-tier-pill"
                  label={normalizedTier}
                  tone={tierBadgeTone(normalizedTier)}
                  calm
                />
              </View>
              {trimmedWorkspace.length > 0 ? (
                <Text variant="body-sm" tone="muted">
                  {formatMessage(
                    m.meetTimePlanSource,
                    { workspace: trimmedWorkspace },
                    locale
                  )}
                </Text>
              ) : null}
            </View>
          ) : null}

          <Card>
            <View style={{ gap: theme.space['2'] }}>
              <View style={styles.rowBetween}>
                <Text variant="body-sm" tone="muted">
                  {m.meetTimeRemainingLabel}
                </Text>
                <Text
                  variant="numeric"
                  tone={isCritical ? 'red' : isWarning ? 'yellow' : 'default'}
                >
                  {remainingSummary}
                </Text>
              </View>
              {limitText ? (
                <View style={styles.rowBetween}>
                  <Text variant="body-sm" tone="muted">
                    {m.meetTimeLimitLabel}
                  </Text>
                  <Text variant="numeric">{limitText}</Text>
                </View>
              ) : null}
              {deadlineText ? (
                <Text variant="body-sm" tone="muted">
                  {deadlineText}
                </Text>
              ) : null}
            </View>
          </Card>

          {showUpgradeHint ? (
            <Card testID="meet-room-timer-upgrade-hint">
              <Text variant="body-sm" tone="muted">
                {isApplePlatform
                  ? m.meetTimePlanUpgradeHintApple
                  : m.meetTimePlanUpgradeHint}
              </Text>
            </Card>
          ) : null}
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
