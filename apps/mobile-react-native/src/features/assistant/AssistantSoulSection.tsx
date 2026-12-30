import React, { useMemo } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Section,
  Select,
  TextArea,
  TextField,
  useTheme,
  type SelectOption,
} from '../../ui';
import type {
  AssistantSoulRecord,
  AssistantToneOption,
  AssistantVerbosityOption,
} from './settingsTypes';

export interface AssistantSoulSectionProps {
  locale: Locale;
  values: AssistantSoulRecord;
  nameError: string | null;
  canManage: boolean;
  saving: boolean;
  canSave: boolean;
  onUpdateField: <K extends keyof AssistantSoulRecord>(
    key: K,
    value: AssistantSoulRecord[K]
  ) => void;
  onClearNameError: () => void;
  onSave: () => void;
}

export function AssistantSoulSection({
  locale,
  values,
  nameError,
  canManage,
  saving,
  canSave,
  onUpdateField,
  onClearNameError,
  onSave,
}: AssistantSoulSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const toneOptions = useMemo<readonly SelectOption<AssistantToneOption>[]>(
    () => [
      { value: 'balanced', label: m.assistantPersonalityBalanced },
      { value: 'warm', label: m.assistantPersonalityWarm },
      { value: 'friendly', label: m.assistantPersonalityFriendly },
      { value: 'casual', label: m.assistantPersonalityCasual },
      { value: 'formal', label: m.assistantPersonalityFormal },
      { value: 'playful', label: m.assistantPersonalityPlayful },
      { value: 'professional', label: m.assistantPersonalityProfessional },
    ],
    [m]
  );

  const verbosityOptions = useMemo<
    readonly SelectOption<AssistantVerbosityOption>[]
  >(
    () => [
      { value: 'thorough', label: m.assistantPersonalityThorough },
      { value: 'concise', label: m.assistantPersonalityConcise },
      { value: 'brief', label: m.assistantPersonalityBrief },
      { value: 'detailed', label: m.assistantPersonalityDetailed },
    ],
    [m]
  );

  return (
    <Section
      title={m.assistantPersonalityTitle}
      description={m.assistantPersonalityDescription}
    >
      <View style={{ gap: theme.space['3'] }}>
        <TextField
          testID="assistant-soul-name"
          label={m.assistantPersonalityName}
          placeholder={m.inputPlaceholderAssistantName}
          maxLength={50}
          editable={canManage}
          value={values.name}
          errorText={nameError ?? undefined}
          onChangeText={(next) => {
            onClearNameError();
            onUpdateField('name', next);
          }}
        />
        <Select<AssistantToneOption>
          testID="assistant-soul-tone"
          label={m.assistantPersonalityTone}
          placeholder={m.inputPlaceholderAssistantTone}
          closeLabel={m.commonClose}
          disabled={!canManage}
          value={values.tone}
          options={toneOptions}
          onChange={(next) => onUpdateField('tone', next)}
        />
        <Select<AssistantVerbosityOption>
          testID="assistant-soul-verbosity"
          label={m.assistantPersonalityVerbosity}
          placeholder={m.inputPlaceholderAssistantVerbosity}
          closeLabel={m.commonClose}
          disabled={!canManage}
          value={values.verbosity}
          options={verbosityOptions}
          onChange={(next) => onUpdateField('verbosity', next)}
        />
        <TextArea
          testID="assistant-soul-personality"
          label={m.assistantPersonalityTitle}
          placeholder={m.inputPlaceholderAssistantPersonality}
          maxLength={2000}
          editable={canManage}
          value={values.personality}
          onChangeText={(next) => onUpdateField('personality', next)}
        />
        <TextArea
          testID="assistant-soul-boundaries"
          label={m.assistantPersonalityBoundaries}
          placeholder={m.inputPlaceholderAssistantBoundaries}
          maxLength={2000}
          editable={canManage}
          value={values.boundaries}
          onChangeText={(next) => onUpdateField('boundaries', next)}
        />
        {canManage && canSave ? (
          <Button
            testID="assistant-soul-save"
            label={m.assistantSaveAction}
            variant="primary"
            loading={saving}
            disabled={saving}
            onPress={onSave}
            fullWidth
          />
        ) : null}
      </View>
    </Section>
  );
}
