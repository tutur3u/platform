import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  ListRow,
  ScreenStateGate,
  Section,
  Sheet,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';

export interface AssistantLocalStatusSheetProps {
  /** Account + workspace key; changing it fences actions against stale scopes. */
  scopeKey: string;
  /** Active conversation identifier; changing it fences actions against stale conversations. */
  conversationId?: string | null;
  visible: boolean;
  onClose: () => void;
  status?: ScreenStatus;
  offline?: boolean;
  canManage?: boolean;
  locale?: Locale;
  modelLabel?: string | null;
  notice?: string | null;
  preparing?: boolean;
  errorDescription?: string;
  onManage?: () => void;
  onRetry?: () => void;
}

export function AssistantLocalStatusSheet({
  scopeKey,
  conversationId = null,
  visible,
  onClose,
  status = 'ready',
  offline = false,
  canManage = false,
  locale = 'en',
  modelLabel = null,
  notice = null,
  preparing = false,
  errorDescription,
  onManage,
  onRetry,
}: AssistantLocalStatusSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const epochRef = useRef(0);
  useEffect(() => {
    epochRef.current += 1;
  }, [scopeKey, conversationId]);

  const resolvedModelTitle = preparing
    ? m.assistantLocalLoading
    : modelLabel && modelLabel.trim().length > 0
      ? modelLabel.trim()
      : m.assistantLocalSelectionUnknown;

  const trimmedNotice =
    typeof notice === 'string' && notice.trim().length > 0
      ? notice.trim()
      : null;

  const handleManage = () => {
    if (isNoPermission || !canManage || !onManage) return;
    const capturedEpoch = epochRef.current;
    if (epochRef.current !== capturedEpoch) return;
    onManage();
  };

  return (
    <Sheet
      testID="assistant-local-status-sheet"
      visible={visible}
      onClose={onClose}
      title={m.assistantLocalHeaderReady}
      closeLabel={m.commonClose}
      footer={
        !isNoPermission && status === 'ready' && canManage && onManage ? (
          <Button
            testID="assistant-local-status-manage"
            label={m.assistantLocalModeAction}
            variant="primary"
            onPress={handleManage}
            fullWidth
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={status === 'ready'}
        emptyIcon="hardware-chip-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.assistantLocalSelectionUnknown,
          errorTitle: m.assistantLocalUnavailable,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View style={{ gap: theme.space['3'] }}>
          <Section>
            <ListRow
              testID="assistant-local-status-model"
              leadingIcon="hardware-chip-outline"
              leadingTone="blue"
              title={resolvedModelTitle}
            />
          </Section>

          {trimmedNotice ? (
            <Banner
              testID="assistant-local-status-notice"
              tone="warning"
              title={trimmedNotice}
            />
          ) : null}

          <Text variant="small" tone="muted">
            {m.assistantLocalHelp}
          </Text>
        </View>
      </ScreenStateGate>
    </Sheet>
  );
}
