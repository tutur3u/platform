import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Select,
  Sheet,
  Text,
  TextField,
  useTheme,
  type SelectOption,
  type SorbetHueName,
} from '../../ui';
import type { FinanceCategoryKind } from './types';

export const CATEGORY_TONES: readonly SorbetHueName[] = [
  'blue',
  'teal',
  'green',
  'orange',
  'yellow',
  'red',
  'purple',
  'pink',
  'gray',
];

export interface CategoryDraft {
  name: string;
  kind: FinanceCategoryKind;
  tone: SorbetHueName;
  icon: string | null;
  color: string | null;
}

export interface TagDraft {
  name: string;
  tone: SorbetHueName;
  color: string | null;
  description: string;
}

export interface FinanceCategorySheetProps {
  visible: boolean;
  isEditing: boolean;
  locale: Locale;
  values: CategoryDraft;
  kindOptions: readonly SelectOption<FinanceCategoryKind>[];
  toneLabels: Record<SorbetHueName, string>;
  nameError: string | null;
  formError: string | null;
  saving: boolean;
  onClose: () => void;
  onUpdateField: <K extends keyof CategoryDraft>(
    key: K,
    value: CategoryDraft[K]
  ) => void;
  onClearNameError: () => void;
  onSave: () => void;
}

export function FinanceCategorySheet({
  visible,
  isEditing,
  locale,
  values,
  kindOptions,
  toneLabels,
  nameError,
  formError,
  saving,
  onClose,
  onUpdateField,
  onClearNameError,
  onSave,
}: FinanceCategorySheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      dismissDisabled={saving}
      title={isEditing ? m.financeEditCategory : m.financeCreateCategory}
      closeLabel={m.commonClose}
      testID="finance-category-sheet"
    >
      <View style={{ gap: theme.space['3'] }}>
        {formError ? (
          <Banner
            testID="finance-category-form-error"
            title={formError}
            tone="error"
          />
        ) : null}

        <Text variant="small" tone="muted">
          {m.financeCategoryDialogSubtitle}
        </Text>

        <TextField
          testID="finance-category-name-input"
          label={m.timerCategoryName}
          placeholder={m.timerCategoryName}
          editable={!saving}
          value={values.name}
          errorText={nameError ?? undefined}
          onChangeText={(next) => {
            onClearNameError();
            onUpdateField('name', next);
          }}
        />

        <Select<FinanceCategoryKind>
          testID="finance-category-kind-select"
          label={m.financeType}
          placeholder={m.financeType}
          closeLabel={m.commonClose}
          disabled={saving}
          value={values.kind}
          options={kindOptions}
          onChange={(next) => onUpdateField('kind', next)}
        />

        <View style={{ gap: theme.space['1'] }}>
          <Text variant="label" tone="muted">
            {m.calendarEventColor}
          </Text>
          <View style={[styles.swatchRow, { gap: theme.space['2'] }]}>
            {CATEGORY_TONES.map((tone) => {
              const selected = values.tone === tone;
              return (
                <Pressable
                  key={tone}
                  testID={`finance-category-tone-${tone}`}
                  disabled={saving}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: saving }}
                  accessibilityLabel={toneLabels[tone]}
                  onPress={() => {
                    onUpdateField('tone', tone);
                    onUpdateField('color', theme.hues[tone].ink.toUpperCase());
                  }}
                  style={[
                    styles.swatchTouch,
                    {
                      borderColor: selected
                        ? theme.colors.foreground
                        : 'transparent',
                      borderRadius: theme.radius.full,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.swatchCircle,
                      {
                        backgroundColor: theme.hues[tone].fill,
                        borderRadius: theme.radius.full,
                      },
                    ]}
                  />
                </Pressable>
              );
            })}
          </View>
        </View>

        <Button
          testID="finance-category-save"
          label={m.commonSave}
          variant="primary"
          loading={saving}
          disabled={saving}
          onPress={onSave}
          fullWidth
        />
      </View>
    </Sheet>
  );
}

export interface FinanceTagSheetProps {
  visible: boolean;
  isEditing: boolean;
  locale: Locale;
  values: TagDraft;
  toneLabels: Record<SorbetHueName, string>;
  nameError: string | null;
  formError: string | null;
  saving: boolean;
  onClose: () => void;
  onUpdateField: <K extends keyof TagDraft>(key: K, value: TagDraft[K]) => void;
  onClearNameError: () => void;
  onSave: () => void;
}

export function FinanceTagSheet({
  visible,
  isEditing,
  locale,
  values,
  toneLabels,
  nameError,
  formError,
  saving,
  onClose,
  onUpdateField,
  onClearNameError,
  onSave,
}: FinanceTagSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      dismissDisabled={saving}
      title={isEditing ? m.financeEditTag : m.financeCreateTag}
      closeLabel={m.commonClose}
      testID="finance-tag-sheet"
    >
      <View style={{ gap: theme.space['3'] }}>
        {formError ? (
          <Banner
            testID="finance-tag-form-error"
            title={formError}
            tone="error"
          />
        ) : null}

        <Text variant="small" tone="muted">
          {m.financeTagDialogSubtitle}
        </Text>

        <TextField
          testID="finance-tag-name-input"
          label={m.financeTagName}
          placeholder={m.financeTagName}
          editable={!saving}
          value={values.name}
          errorText={nameError ?? undefined}
          onChangeText={(next) => {
            onClearNameError();
            onUpdateField('name', next);
          }}
        />

        <View style={{ gap: theme.space['1'] }}>
          <Text variant="label" tone="muted">
            {m.calendarEventColor}
          </Text>
          <View style={[styles.swatchRow, { gap: theme.space['2'] }]}>
            {CATEGORY_TONES.map((tone) => {
              const selected = values.tone === tone;
              return (
                <Pressable
                  key={tone}
                  testID={`finance-tag-tone-${tone}`}
                  disabled={saving}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: saving }}
                  accessibilityLabel={toneLabels[tone]}
                  onPress={() => {
                    onUpdateField('tone', tone);
                    onUpdateField('color', theme.hues[tone].ink.toUpperCase());
                  }}
                  style={[
                    styles.swatchTouch,
                    {
                      borderColor: selected
                        ? theme.colors.foreground
                        : 'transparent',
                      borderRadius: theme.radius.full,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.swatchCircle,
                      {
                        backgroundColor: theme.hues[tone].fill,
                        borderRadius: theme.radius.full,
                      },
                    ]}
                  />
                </Pressable>
              );
            })}
          </View>
        </View>

        <TextField
          testID="finance-tag-description-input"
          label={m.financeDescription}
          placeholder={m.financeDescription}
          editable={!saving}
          value={values.description}
          onChangeText={(next) => onUpdateField('description', next)}
        />

        <Button
          testID="finance-tag-save"
          label={m.commonSave}
          variant="primary"
          loading={saving}
          disabled={saving}
          onPress={onSave}
          fullWidth
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  swatchRow: { flexDirection: 'row', flexWrap: 'wrap' },
  swatchTouch: {
    width: 44,
    height: 44,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchCircle: { width: 28, height: 28 },
});
