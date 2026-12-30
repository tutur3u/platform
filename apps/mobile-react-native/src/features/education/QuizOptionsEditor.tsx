import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Button, Card, Switch, Text, TextField, useTheme } from '../../ui';

export interface OptionDraftState {
  key: string;
  id?: string;
  value: string;
  isCorrect: boolean;
  explanation: string;
}

export interface QuizOptionsEditorProps {
  locale?: Locale;
  editable?: boolean;
  options: readonly OptionDraftState[];
  onToggleCorrect: (key: string, next: boolean) => void;
  onChangeValue: (key: string, text: string) => void;
  onChangeExplanation: (key: string, text: string) => void;
  onRemoveOption: (key: string) => void;
  onAddOption: () => void;
}

export function QuizOptionsEditor({
  locale = 'en',
  editable = true,
  options,
  onToggleCorrect,
  onChangeValue,
  onChangeExplanation,
  onRemoveOption,
  onAddOption,
}: QuizOptionsEditorProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <>
      {options.map((opt, idx) => (
        <Card key={opt.key} testID={`quiz-option-card-${idx}`}>
          <View style={{ gap: theme.space['2'] }}>
            <View style={styles.optionHeader}>
              <Text variant="ui-sm">
                {formatMessage(
                  m.educationQuizOptionLabel,
                  { index: idx + 1 },
                  locale
                )}
              </Text>
              <Switch
                value={opt.isCorrect}
                disabled={!editable}
                accessibilityLabel={m.educationQuizCorrect}
                onValueChange={(next) => onToggleCorrect(opt.key, next)}
                testID={`quiz-option-correct-${idx}`}
              />
            </View>
            <TextField
              label={m.educationQuizOptionValueLabel}
              value={opt.value}
              editable={editable}
              onChangeText={(text) => onChangeValue(opt.key, text)}
              placeholder={m.inputPlaceholderQuizOption}
              testID={`quiz-option-value-${idx}`}
            />
            <TextField
              label={m.educationQuizOptionExplanationLabel}
              value={opt.explanation}
              editable={editable}
              onChangeText={(text) => onChangeExplanation(opt.key, text)}
              placeholder={m.inputPlaceholderQuizExplanation}
              testID={`quiz-option-explanation-${idx}`}
            />
            {editable && options.length > 2 ? (
              <Button
                label={m.commonDelete}
                variant="ghost"
                size="sm"
                onPress={() => onRemoveOption(opt.key)}
                testID={`quiz-option-remove-${idx}`}
              />
            ) : null}
          </View>
        </Card>
      ))}
      {editable ? (
        <Button
          label={m.educationAddOption}
          variant="outline"
          icon="add"
          onPress={onAddOption}
          testID="quiz-add-option"
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  optionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
