import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Select,
  TextField,
  useTheme,
  type SelectOption,
} from '../../ui';
import type { AssistantMessageItem } from './types';

export interface AssistantComposerBarProps {
  locale: Locale;
  isLocalMode: boolean;
  offline: boolean;
  isStreaming: boolean;
  sending: boolean;
  sendDisabled: boolean;
  askPlaceholder: string;
  draftText: string;
  replyTarget: AssistantMessageItem | null;
  modelOptions: readonly SelectOption<string>[];
  chosenModelId: string | null;
  onChangeDraft: (text: string) => void;
  onCancelReply: () => void;
  onSelectModel: (modelId: string) => void;
  onSend: () => void;
  onStopStreaming?: () => void;
}

export function AssistantComposerBar({
  locale,
  isLocalMode,
  offline,
  isStreaming,
  sending,
  sendDisabled,
  askPlaceholder,
  draftText,
  replyTarget,
  modelOptions,
  chosenModelId,
  onChangeDraft,
  onCancelReply,
  onSelectModel,
  onSend,
  onStopStreaming,
}: AssistantComposerBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View
      testID="assistant-composer-dock"
      style={[
        styles.composer,
        {
          borderTopColor: theme.colors.border,
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['2'],
          gap: theme.space['2'],
        },
      ]}
    >
      {replyTarget && !isLocalMode ? (
        <Banner
          testID="assistant-reply-banner"
          title={replyTarget.content}
          tone="info"
          actionLabel={m.assistantCancelAction}
          onAction={onCancelReply}
        />
      ) : null}

      {modelOptions.length > 0 && !isLocalMode ? (
        <Select<string>
          testID="assistant-model-select"
          label={m.assistantModelLabel}
          placeholder={m.assistantSearchModels}
          closeLabel={m.commonClose}
          disabled={sending || offline}
          value={chosenModelId}
          options={modelOptions}
          onChange={onSelectModel}
        />
      ) : null}

      <TextField
        testID="assistant-composer-input"
        placeholder={askPlaceholder}
        accessibilityLabel={m.assistantInputLabel}
        value={draftText}
        onChangeText={onChangeDraft}
      />

      {isStreaming && onStopStreaming ? (
        <Button
          testID="assistant-stop-button"
          label={m.assistantLocalStop}
          variant="destructive"
          onPress={onStopStreaming}
          fullWidth
        />
      ) : (
        <Button
          testID="assistant-send-button"
          label={m.assistantSendAction}
          variant="primary"
          loading={sending}
          disabled={sending || sendDisabled || draftText.trim().length === 0}
          onPress={onSend}
          fullWidth
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  composer: { borderTopWidth: StyleSheet.hairlineWidth },
});
