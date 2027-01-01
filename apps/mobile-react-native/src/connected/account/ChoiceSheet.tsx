import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { getMessages, type Locale } from '../../l10n';
import { Banner, ListRow, Sheet, useTheme } from '../../ui';

export interface Choice<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly description?: string;
}

export const labelOf = <T extends string>(
  choices: readonly Choice<T>[],
  value: T
) => choices.find((choice) => choice.value === value)?.label;

/** Chooses one of a few values. It stays open until the choice is saved. */
export function ChoiceSheet<T extends string>({
  visible,
  title,
  choices,
  selected,
  saving,
  problem,
  locale,
  onChoose,
  onClose,
}: {
  readonly visible: boolean;
  readonly title: string;
  readonly choices: readonly Choice<T>[];
  readonly selected: T;
  readonly saving: boolean;
  readonly problem: string | null;
  readonly locale: Locale;
  readonly onChoose: (value: T) => void;
  readonly onClose: () => void;
}) {
  const theme = useTheme();
  return (
    <Sheet
      visible={visible}
      title={title}
      closeLabel={getMessages(locale).commonClose}
      dismissDisabled={saving}
      onClose={onClose}
    >
      {problem ? <Banner tone="error" title={problem} /> : null}
      {choices.map(({ value, label, description }, index) => (
        <ListRow
          key={value}
          testID={`choice-${value}`}
          title={label}
          subtitle={description}
          selected={value === selected}
          disabled={saving}
          divider={index < choices.length - 1}
          trailing={
            value === selected ? (
              <Ionicons
                name="checkmark"
                size={18}
                color={theme.colors.primary}
                accessible={false}
              />
            ) : null
          }
          onPress={() => onChoose(value)}
        />
      ))}
    </Sheet>
  );
}
