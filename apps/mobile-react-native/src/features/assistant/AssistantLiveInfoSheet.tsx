import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  ListRow,
  Section,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
  type BadgeTone,
} from '../../ui';
import {
  ASSISTANT_LIVE_DEFAULT_MODEL_LABEL,
  ASSISTANT_LIVE_STARTUP_PHASES,
  normalizeLiveWorkspaceTier,
  resolveLiveUiDetailLabel,
  resolveLiveUiStatusLabel,
  type AssistantLivePlatform,
  type AssistantLiveStartupPhase,
  type AssistantLiveStartupTimings,
  type AssistantLiveUiState,
  type AssistantLiveUiTone,
} from './callTypes';

export interface AssistantLiveInfoSheetProps {
  /** Account + workspace key; changing it resets local error and ignores late answers. */
  scopeKey: string;
  visible: boolean;
  liveUiState: AssistantLiveUiState;
  isMicrophoneActive?: boolean;
  modelLabel?: string;
  startupTimings?: AssistantLiveStartupTimings;
  offline?: boolean;
  locale?: Locale;
  platform?: AssistantLivePlatform;
  onPrimaryAction?: () => void | Promise<void>;
  onClose: () => void;
}

function mapUiToneToBadgeTone(tone: AssistantLiveUiTone): BadgeTone {
  switch (tone) {
    case 'positive':
      return 'green';
    case 'warning':
      return 'orange';
    case 'error':
      return 'destructive';
    case 'neutral':
    default:
      return 'neutral';
  }
}

function phaseLabel(phase: AssistantLiveStartupPhase, locale: Locale): string {
  const m = getMessages(locale);
  switch (phase) {
    case 'token':
      return m.assistantLiveStartupToken;
    case 'history':
      return m.assistantLiveStartupHistory;
    case 'audio':
      return m.assistantLiveStartupAudio;
    case 'socket':
      return m.assistantLiveStartupSocket;
    case 'ready':
      return m.assistantLiveStartupReady;
    case 'total':
      return m.assistantLiveStartupTotal;
  }
}

/**
 * Live connection status, access summary, and on-device startup timing
 * diagnostics (durations only; omitted when no attempt has been recorded).
 */
export function AssistantLiveInfoSheet({
  scopeKey,
  visible,
  liveUiState,
  isMicrophoneActive = false,
  modelLabel,
  startupTimings,
  offline = false,
  locale = 'en',
  platform,
  onPrimaryAction,
  onClose,
}: AssistantLiveInfoSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [actionError, setActionError] = useState<string | null>(null);
  const epochRef = useRef(0);
  const prevScopeRef = useRef(scopeKey);
  const visibleRef = useRef(visible);
  const onCloseRef = useRef(onClose);
  visibleRef.current = visible;
  onCloseRef.current = onClose;
  const actionLock = useSubmitLock();

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    epochRef.current += 1;
    setActionError(null);
    if (visibleRef.current) {
      onCloseRef.current();
    }
  }, [scopeKey]);

  const workspaceTier = normalizeLiveWorkspaceTier(liveUiState.workspaceTier);
  const statusLabel = resolveLiveUiStatusLabel(liveUiState.kind, locale);
  const detailLabel = resolveLiveUiDetailLabel(
    liveUiState,
    isMicrophoneActive,
    locale,
    platform
  );
  const resolvedModelLabel =
    modelLabel && modelLabel.trim().length > 0
      ? modelLabel.trim()
      : m.assistantLiveModelBadge || ASSISTANT_LIVE_DEFAULT_MODEL_LABEL;

  const timingEntries = ASSISTANT_LIVE_STARTUP_PHASES.flatMap((phase) => {
    const value = startupTimings?.[phase];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return [];
    }
    return [{ phase, milliseconds: Math.trunc(value) }];
  });

  const handlePrimaryAction = () => {
    if (!onPrimaryAction || offline) return;
    const capturedEpoch = epochRef.current;
    setActionError(null);
    actionLock.run(async () => {
      try {
        await onPrimaryAction();
      } catch {
        if (epochRef.current !== capturedEpoch) return;
        setActionError(m.assistantLiveDescriptionError);
      }
    });
  };

  return (
    <Sheet
      testID="assistant-live-info-sheet"
      visible={visible}
      title={m.assistantLiveInfoTitle}
      closeLabel={m.commonClose}
      dismissDisabled={actionLock.isLocked}
      onClose={onClose}
      footer={
        onPrimaryAction ? (
          <Button
            testID="assistant-live-info-primary"
            label={m.assistantLiveConnect}
            variant="primary"
            fullWidth
            loading={actionLock.isLocked}
            disabled={offline}
            onPress={handlePrimaryAction}
          />
        ) : (
          <Button
            testID="assistant-live-info-dismiss"
            label={m.assistantLiveInfoDismiss}
            variant="secondary"
            fullWidth
            onPress={onClose}
          />
        )
      }
    >
      <View style={{ gap: theme.space['4'] }}>
        <View style={{ gap: theme.space['2'] }}>
          <Badge
            testID="assistant-live-info-status"
            label={statusLabel}
            tone={mapUiToneToBadgeTone(liveUiState.tone)}
          />
          <Text
            testID="assistant-live-info-detail"
            variant="body-sm"
            tone="muted"
          >
            {detailLabel}
          </Text>
        </View>

        {actionError ? (
          <Banner
            testID="assistant-live-info-error"
            tone="error"
            title={actionError}
          />
        ) : null}

        <Section title={m.assistantLiveInfoAccessHeading}>
          <ListRow
            testID="assistant-live-info-tier"
            title={formatMessage(
              m.assistantLiveWorkspaceTierLabel,
              { tier: workspaceTier },
              locale
            )}
            trailing={<Badge label={workspaceTier} tone="neutral" />}
            divider
          />
          <ListRow
            testID="assistant-live-info-source"
            title={m.assistantSourceLabel}
            subtitle={
              liveUiState.creditSource === 'personal'
                ? m.assistantSourcePersonal
                : m.assistantSourceWorkspace
            }
            divider
          />
          <ListRow
            testID="assistant-live-info-model"
            title={m.assistantModelLabel}
            subtitle={resolvedModelLabel}
          />
        </Section>

        {timingEntries.length > 0 ? (
          <View
            testID="assistant-live-startup-diagnostics"
            style={{ gap: theme.space['2'] }}
          >
            <Text variant="ui">{m.assistantLiveStartupTitle}</Text>
            <Text variant="body-sm" tone="muted">
              {m.assistantLiveStartupNote}
            </Text>
            <View style={{ gap: theme.space['1.5'] }}>
              {timingEntries.map(({ phase, milliseconds }) => (
                <View
                  key={phase}
                  testID={`live-startup-${phase}`}
                  style={styles.timingRow}
                >
                  <Text variant="body-sm" style={styles.timingLabel}>
                    {phaseLabel(phase, locale)}
                  </Text>
                  <Text variant="numeric" tone="muted">
                    {formatMessage(
                      m.assistantLiveStartupDuration,
                      { milliseconds },
                      locale
                    )}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  timingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  timingLabel: {
    flex: 1,
  },
});
