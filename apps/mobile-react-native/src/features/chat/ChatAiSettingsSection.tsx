import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Section,
  SkeletonRows,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { isServerConversationId } from './peopleSafety';
import {
  CHAT_AI_MODEL_ID_MAX_LENGTH,
  CHAT_AI_SYSTEM_PROMPT_MAX_LENGTH,
  type ChatAiCreditSource,
  type ChatAiObservabilityData,
  type ChatAiSettingsData,
  type ChatAiSettingsDraft,
  type ChatAiThinkingMode,
} from './peopleTypes';

export interface AiSettingsFormState {
  modelId: string;
  systemPrompt: string;
  thinkingMode: ChatAiThinkingMode;
}

export interface ChatAiDraftCache {
  identity: string;
  values: AiSettingsFormState;
  baseline: AiSettingsFormState;
  touched: Set<keyof AiSettingsFormState>;
}

function isValidCreditSource(value: unknown): value is ChatAiCreditSource {
  return value === 'personal' || value === 'workspace';
}

function extractAllowedAiFields(
  settings: ChatAiSettingsData
): Pick<ChatAiSettingsDraft, 'creditSource' | 'creditWsId'> {
  const preserved: Pick<ChatAiSettingsDraft, 'creditSource' | 'creditWsId'> =
    {};
  if (isValidCreditSource(settings.creditSource)) {
    preserved.creditSource = settings.creditSource;
  }
  if (settings.creditWsId === null) {
    preserved.creditWsId = null;
  } else if (
    typeof settings.creditWsId === 'string' &&
    isServerConversationId(settings.creditWsId.trim())
  ) {
    preserved.creditWsId = settings.creditWsId.trim();
  }
  return preserved;
}

function buildAiFormSource(
  settings: ChatAiSettingsData | null
): AiSettingsFormState {
  return {
    modelId: settings?.modelId ?? '',
    systemPrompt: settings?.systemPrompt ?? '',
    thinkingMode: settings?.thinkingMode ?? 'fast',
  };
}

export interface ChatAiSettingsSectionProps {
  /** Account and workspace scope key; changing it resets all form state. */
  scopeKey: string;
  conversationId: string;
  locale: Locale;
  settings: ChatAiSettingsData | null;
  canEdit: boolean;
  /** Optional parent-owned cache preserving touched draft across transient reloads for the same identity. */
  draftCacheRef?: React.MutableRefObject<ChatAiDraftCache | null>;
  onSave?: (draft: ChatAiSettingsDraft) => void | Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}

export function ChatAiSettingsSection({
  scopeKey,
  conversationId,
  locale,
  settings,
  canEdit,
  draftCacheRef,
  onSave,
  onDirtyChange,
}: ChatAiSettingsSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const identity = `${scopeKey}::${conversationId}`;
  const source = useMemo(() => buildAiFormSource(settings), [settings]);

  const cachedForIdentity =
    draftCacheRef?.current?.identity === identity
      ? draftCacheRef.current
      : null;
  const initialSource = cachedForIdentity ? cachedForIdentity.values : source;

  const { values, baseline, setValues, reset } =
    useHydratedDraft<AiSettingsFormState>({
      source: initialSource,
      ready: cachedForIdentity !== null || settings !== null,
      identity,
    });

  const touchedRef = useRef<Set<keyof AiSettingsFormState>>(
    cachedForIdentity ? new Set(cachedForIdentity.touched) : new Set()
  );
  const baselineRef = useRef<AiSettingsFormState>(
    cachedForIdentity ? cachedForIdentity.baseline : baseline
  );
  if (settings !== null && touchedRef.current.size === 0) {
    baselineRef.current = source;
  }
  const generationRef = useRef(0);
  const prevIdentityRef = useRef(identity);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const effectiveBaseline = settings !== null ? source : baselineRef.current;

  const isDirty =
    (touchedRef.current.has('modelId') &&
      values.modelId !== effectiveBaseline.modelId) ||
    (touchedRef.current.has('systemPrompt') &&
      values.systemPrompt !== effectiveBaseline.systemPrompt) ||
    (touchedRef.current.has('thinkingMode') &&
      values.thinkingMode !== effectiveBaseline.thinkingMode);

  useEffect(() => {
    if (prevIdentityRef.current === identity) return;
    prevIdentityRef.current = identity;
    generationRef.current += 1;
    touchedRef.current.clear();
    baselineRef.current = buildAiFormSource(settings);
    if (draftCacheRef && draftCacheRef.current?.identity !== identity) {
      draftCacheRef.current = null;
    }
    setSaveError(null);
    setSavedNotice(false);
    reset(buildAiFormSource(settings));
    // Reset only on scope or conversation change; fresh data handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);

  // Keep touched fields while updating untouched ones when fresh data arrives.
  useEffect(() => {
    if (settings === null) return;
    baselineRef.current = source;
    const touched = touchedRef.current;
    if (touched.size === 0) {
      reset(source);
      return;
    }
    setValues((prev) => ({
      modelId: touched.has('modelId') ? prev.modelId : source.modelId,
      systemPrompt: touched.has('systemPrompt')
        ? prev.systemPrompt
        : source.systemPrompt,
      thinkingMode: touched.has('thinkingMode')
        ? prev.thinkingMode
        : source.thinkingMode,
    }));
  }, [settings, source, reset, setValues]);

  useEffect(() => {
    if (!draftCacheRef) return;
    draftCacheRef.current = {
      identity,
      values,
      baseline: baselineRef.current,
      touched: new Set(touchedRef.current),
    };
  }, [draftCacheRef, identity, values]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const { isLocked, run } = useSubmitLock();

  const modelTooLong =
    values.modelId.trim().length > CHAT_AI_MODEL_ID_MAX_LENGTH;
  const promptTooLong =
    values.systemPrompt.trim().length > CHAT_AI_SYSTEM_PROMPT_MAX_LENGTH;
  const modelError = modelTooLong
    ? formatMessage(
        m.chatTextLimitExceeded,
        { limit: CHAT_AI_MODEL_ID_MAX_LENGTH },
        locale
      )
    : undefined;
  const promptError = promptTooLong
    ? formatMessage(
        m.chatTextLimitExceeded,
        { limit: CHAT_AI_SYSTEM_PROMPT_MAX_LENGTH },
        locale
      )
    : undefined;

  const updateTouched = <K extends keyof AiSettingsFormState>(
    field: K,
    nextValue: AiSettingsFormState[K]
  ) => {
    touchedRef.current.add(field);
    setSaveError(null);
    setSavedNotice(false);
    setValues((prev) => ({ ...prev, [field]: nextValue }));
  };

  const handleSave = () => {
    if (!canEdit || !onSave || settings === null || isLocked) return;
    if (modelTooLong) {
      setSaveError(modelError ?? m.chatActionFailed);
      return;
    }
    if (promptTooLong) {
      setSaveError(promptError ?? m.chatActionFailed);
      return;
    }
    setSaveError(null);
    setSavedNotice(false);
    const generation = generationRef.current;
    const trimmedModel = values.modelId.trim();
    const trimmedPrompt = values.systemPrompt.trim();
    const preserved = extractAllowedAiFields(settings);

    const draft: ChatAiSettingsDraft = {
      ...preserved,
      modelId: trimmedModel.length > 0 ? trimmedModel : null,
      systemPrompt: trimmedPrompt,
      thinkingMode: values.thinkingMode,
    };

    run(async () => {
      try {
        await onSave(draft);
        if (generationRef.current !== generation) return;
        touchedRef.current.clear();
        const savedState: AiSettingsFormState = {
          modelId: trimmedModel,
          systemPrompt: trimmedPrompt,
          thinkingMode: values.thinkingMode,
        };
        baselineRef.current = savedState;
        if (draftCacheRef) {
          draftCacheRef.current = {
            identity,
            values: savedState,
            baseline: savedState,
            touched: new Set(),
          };
        }
        reset(savedState);
        setSavedNotice(true);
      } catch {
        if (generationRef.current !== generation) return;
        setSaveError(m.chatActionFailed);
      }
    });
  };

  if (settings === null) {
    return (
      <Section title={m.chatAiSettings}>
        <View style={{ padding: theme.space['3'] }}>
          <SkeletonRows
            count={2}
            loadingLabel={m.commonLoading}
            testID="chat-ai-settings-loading"
          />
        </View>
      </Section>
    );
  }

  return (
    <Section title={m.chatAiSettings}>
      <View style={{ padding: theme.space['3'], gap: theme.space['3'] }}>
        <TextField
          label={m.chatAiModel}
          placeholder={m.chatAiModel}
          value={values.modelId}
          errorText={modelError}
          editable={canEdit && !isLocked}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(next) => updateTouched('modelId', next)}
          testID="chat-ai-model-input"
        />

        <TextArea
          label={m.chatSystemPrompt}
          placeholder={m.chatSystemPrompt}
          value={values.systemPrompt}
          errorText={promptError}
          editable={canEdit && !isLocked}
          minHeight={88}
          onChangeText={(next) => updateTouched('systemPrompt', next)}
          testID="chat-ai-prompt-input"
        />

        <View
          style={[styles.modeRow, { gap: theme.space['2'] }]}
          accessibilityRole="radiogroup"
        >
          {(['fast', 'thinking'] as const).map((mode) => {
            const selected = values.thinkingMode === mode;
            const label =
              mode === 'fast' ? m.assistantModeFast : m.assistantModeThinking;
            return (
              <Button
                key={mode}
                label={label}
                size="sm"
                variant={selected ? 'primary' : 'outline'}
                disabled={!canEdit || isLocked}
                onPress={() => updateTouched('thinkingMode', mode)}
                testID={`chat-ai-mode-${mode}`}
              />
            );
          })}
        </View>

        {saveError ? (
          <Banner
            tone="error"
            title={saveError}
            testID="chat-ai-settings-error"
          />
        ) : null}

        {savedNotice ? (
          <Banner
            tone="success"
            title={m.chatAiSettingsSaved}
            testID="chat-ai-settings-saved"
          />
        ) : null}

        {canEdit && onSave ? (
          <Button
            label={m.chatSaveSettings}
            variant="primary"
            loading={isLocked}
            disabled={isLocked}
            onPress={handleSave}
            fullWidth
            testID="chat-ai-settings-save"
          />
        ) : null}
      </View>
    </Section>
  );
}

export interface ChatAiObservabilitySectionProps {
  locale: Locale;
  observability: ChatAiObservabilityData | null;
}

export function ChatAiObservabilitySection({
  locale,
  observability,
}: ChatAiObservabilitySectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (observability === null) {
    return (
      <Section title={m.chatObservability}>
        <View style={{ padding: theme.space['3'] }}>
          <SkeletonRows
            count={2}
            loadingLabel={m.commonLoading}
            testID="chat-ai-observability-loading"
          />
        </View>
      </Section>
    );
  }

  return (
    <Section title={m.chatObservability}>
      <View
        style={{ padding: theme.space['3'], gap: theme.space['1.5'] }}
        testID="chat-ai-observability-content"
      >
        <Text variant="body">
          {`${m.chatTokens}: ${observability.totals.totalTokens}`}
        </Text>
        <Text variant="body">
          {`${m.chatCost}: $${observability.totals.costUsd.toFixed(4)}`}
        </Text>
        {observability.messages.slice(0, 5).map((entry) => (
          <Text key={entry.id} variant="small" tone="muted">
            {`${entry.role}: ${entry.usage.totalTokens} ${m.chatTokens}`}
          </Text>
        ))}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  modeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
