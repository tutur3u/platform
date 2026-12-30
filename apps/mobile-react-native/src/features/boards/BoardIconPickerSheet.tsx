import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  EmptyState,
  matchesSearchQuery,
  SearchField,
  Sheet,
  Text,
  useTheme,
} from '../../ui';
import {
  DEFAULT_BOARD_ICON_OPTIONS,
  type BoardIconOption,
} from './boardFormTypes';

export interface BoardIconPickerSheetProps {
  visible: boolean;
  /** Account and workspace scope key; changing it resets search and closes. */
  scopeKey: string;
  selectedKey: string | null;
  options?: readonly BoardIconOption[];
  locale?: Locale;
  onSelect: (iconKey: string) => void;
  onClose: () => void;
}

export function BoardIconPickerSheet({
  visible,
  scopeKey,
  selectedKey,
  options = DEFAULT_BOARD_ICON_OPTIONS,
  locale = 'en',
  onSelect,
  onClose,
}: BoardIconPickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [query, setQuery] = useState('');
  const prevScopeRef = useRef(scopeKey);
  const prevVisibleRef = useRef(visible);

  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const wasVisible = prevVisibleRef.current;
    prevScopeRef.current = scopeKey;
    prevVisibleRef.current = visible;

    if (scopeChanged) {
      setQuery('');
      if (wasVisible && visible) {
        onClose();
      }
      return;
    }

    if (!visible) {
      setQuery('');
    }
  }, [scopeKey, visible, onClose]);

  const filtered = useMemo(() => {
    const trimmed = query.trim();
    if (trimmed.length === 0) return options;
    return options.filter((opt) =>
      matchesSearchQuery([opt.label, opt.key], trimmed)
    );
  }, [options, query]);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.taskBoardsIconPickerTitle}
      closeLabel={m.commonClose}
      testID="board-icon-picker-sheet"
    >
      <View style={{ gap: theme.space['3'] }}>
        <SearchField
          testID="board-icon-picker-search"
          value={query}
          onChangeText={setQuery}
          placeholder={m.taskBoardsIconPickerSearch}
          clearLabel={m.commonClearSearch}
        />

        {filtered.length === 0 ? (
          <EmptyState
            testID="board-icon-picker-empty"
            icon="search-outline"
            tone="gray"
            title={m.taskBoardsIconPickerEmpty}
          />
        ) : (
          <View
            testID="board-icon-picker-grid"
            style={[styles.grid, { gap: theme.space['2'] }]}
          >
            {filtered.map((option) => {
              const isSelected = option.key === selectedKey;
              return (
                <Pressable
                  key={option.key}
                  testID={`board-icon-option-${option.key}`}
                  accessibilityRole="radio"
                  accessibilityLabel={option.label}
                  accessibilityState={{
                    checked: isSelected,
                    selected: isSelected,
                  }}
                  onPress={() => {
                    onSelect(option.key);
                    onClose();
                  }}
                  style={({ pressed }) => [
                    styles.cell,
                    {
                      minWidth: theme.mobile.touchTarget,
                      minHeight: theme.mobile.touchTarget,
                      borderRadius: theme.radius.md,
                      paddingHorizontal: theme.space['2'],
                      paddingVertical: theme.space['2'],
                      borderWidth: 1,
                      borderColor: isSelected
                        ? theme.colors.primary
                        : theme.colors.border,
                      backgroundColor: isSelected
                        ? theme.colors.accent
                        : pressed
                          ? theme.colors.hover
                          : theme.colors.surface,
                      gap: theme.space['1'],
                    },
                  ]}
                >
                  <Ionicons
                    name={option.icon}
                    size={20}
                    color={
                      isSelected
                        ? theme.colors.primary
                        : theme.colors.foreground
                    }
                    accessible={false}
                    importantForAccessibility="no"
                  />
                  <Text
                    variant="small"
                    tone={isSelected ? 'primary' : 'muted'}
                    numberOfLines={1}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  cell: {
    width: '30%',
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
