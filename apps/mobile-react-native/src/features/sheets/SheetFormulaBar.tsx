import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Text, TextField, useTheme } from '../../ui';

export interface SheetFormulaBarProps {
  /** Canonical selected cell address such as `A1`. */
  reference: string;
  /** Raw source of the selected cell or pending formula-bar draft. */
  value: string;
  readOnly: boolean;
  /** Inline cell limit error when the typed draft exceeds server bounds. */
  errorText?: string | null;
  locale?: Locale;
  onChangeText: (text: string) => void;
  onSubmit: () => void;
}

export function SheetFormulaBar({
  reference,
  value,
  readOnly,
  errorText,
  locale = 'en',
  onChangeText,
  onSubmit,
}: SheetFormulaBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View
      testID="sheet-formula-bar"
      style={[
        styles.row,
        {
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['1.5'],
          gap: theme.space['2'],
        },
      ]}
    >
      <View
        testID="sheet-formula-bar-ref"
        accessible
        accessibilityLabel={`${m.sheetsNameBox}: ${reference}`}
        style={[
          styles.nameBox,
          {
            minHeight: theme.mobile.touchTarget,
            borderColor: theme.colors.border,
            borderRadius: theme.radius.sm,
            backgroundColor: theme.colors.surface,
          },
        ]}
      >
        <Text variant="numeric" tone="primary" numberOfLines={1}>
          {reference}
        </Text>
      </View>

      <View style={styles.inputWrap}>
        <TextField
          testID="sheet-formula-bar-input"
          value={value}
          onChangeText={onChangeText}
          placeholder={m.sheetsFormulaPlaceholder}
          accessibilityLabel={m.sheetsFormula}
          editable={!readOnly}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={onSubmit}
          errorText={errorText ?? undefined}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  nameBox: {
    width: 64,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  inputWrap: {
    flex: 1,
  },
});
