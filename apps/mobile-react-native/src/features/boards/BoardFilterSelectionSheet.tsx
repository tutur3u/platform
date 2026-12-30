import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Avatar, Badge, Button, Sheet, Text, useTheme } from '../../ui';
import type { BoardFilterOptionItem } from './boardFormTypes';

export interface BoardFilterSelectionSheetProps {
  visible: boolean;
  /** Required account + workspace key; changing it resets selection and closes. */
  scopeKey: string;
  /** Current board id; changing it resets selection and closes. */
  boardId: string;
  title: string;
  options: readonly BoardFilterOptionItem[];
  selectedIds: readonly string[];
  locale?: Locale;
  onApply: (nextIds: readonly string[]) => void;
  onClose: () => void;
}

export function BoardFilterSelectionSheet({
  visible,
  scopeKey,
  boardId,
  title,
  options,
  selectedIds,
  locale = 'en',
  onApply,
  onClose,
}: BoardFilterSelectionSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [draftIds, setDraftIds] = useState<readonly string[]>(() => [
    ...selectedIds,
  ]);
  const prevScopeRef = useRef(scopeKey);
  const prevBoardIdRef = useRef(boardId);
  const prevVisibleRef = useRef(visible);

  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const boardChanged = prevBoardIdRef.current !== boardId;
    const wasVisible = prevVisibleRef.current;

    prevScopeRef.current = scopeKey;
    prevBoardIdRef.current = boardId;
    prevVisibleRef.current = visible;

    if (scopeChanged || boardChanged) {
      setDraftIds([]);
      if (wasVisible && visible) {
        onClose();
      }
      return;
    }

    if (visible && !wasVisible) {
      setDraftIds([...selectedIds]);
    }
  }, [scopeKey, boardId, visible, selectedIds, onClose]);

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onClose();
        return true;
      }
    );
    return () => subscription.remove();
  }, [visible, onClose]);

  const toggleOption = (id: string) => {
    setDraftIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const renderOptionContent = (option: BoardFilterOptionItem) => {
    if (option.kind === 'assignee') {
      return (
        <View style={[styles.assigneeRow, { gap: theme.space['2'] }]}>
          <Avatar name={option.label} uri={option.avatarUrl} size={24} />
          <Text variant="body" numberOfLines={1} style={styles.flex}>
            {option.label}
          </Text>
        </View>
      );
    }

    if (
      option.kind === 'status' ||
      option.kind === 'priority' ||
      option.kind === 'label'
    ) {
      return (
        <Badge label={option.label} tone={option.tone ?? 'neutral'} calm />
      );
    }

    return (
      <Text variant="body" numberOfLines={1} style={styles.flex}>
        {option.label}
      </Text>
    );
  };

  const noneSelected = draftIds.length === 0;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={title}
      closeLabel={m.commonClose}
      testID="board-filter-selection-sheet"
      footer={
        <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
          <Button
            testID="board-filter-selection-clear"
            label={m.taskBoardDetailClearFilters}
            variant="outline"
            disabled={noneSelected}
            onPress={() => setDraftIds([])}
            style={styles.flex}
          />
          <Button
            testID="board-filter-selection-apply"
            label={m.taskBoardDetailApplyFilters}
            variant="primary"
            onPress={() => {
              onApply([...draftIds]);
              onClose();
            }}
            style={styles.flex}
          />
        </View>
      }
    >
      {options.length === 0 ? (
        <Text variant="body-sm" tone="muted">
          {m.taskBoardDetailNoFilterOptions}
        </Text>
      ) : (
        <View>
          <Pressable
            testID="board-filter-selection-none"
            accessibilityRole="checkbox"
            accessibilityLabel={m.taskBoardDetailNone}
            accessibilityState={{ checked: noneSelected }}
            onPress={() => setDraftIds([])}
            style={({ pressed }) => [
              styles.optionRow,
              {
                minHeight: theme.mobile.listRowMinHeight,
                paddingVertical: theme.space['2'],
                gap: theme.space['3'],
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.colors.border,
                backgroundColor: pressed ? theme.colors.hover : 'transparent',
              },
            ]}
          >
            <View style={styles.checkSlot} accessible={false}>
              {noneSelected ? (
                <Ionicons
                  name="checkmark"
                  size={18}
                  color={theme.colors.primary}
                />
              ) : null}
            </View>
            <Text variant="body">{m.taskBoardDetailNone}</Text>
          </Pressable>

          {options.map((option, index) => {
            const checked = draftIds.includes(option.id);
            return (
              <Pressable
                key={option.id}
                testID={`board-filter-option-${option.id}`}
                accessibilityRole="checkbox"
                accessibilityLabel={option.label}
                accessibilityState={{ checked }}
                onPress={() => toggleOption(option.id)}
                style={({ pressed }) => [
                  styles.optionRow,
                  {
                    minHeight: theme.mobile.listRowMinHeight,
                    paddingVertical: theme.space['2'],
                    gap: theme.space['3'],
                    borderBottomWidth:
                      index < options.length - 1 ? StyleSheet.hairlineWidth : 0,
                    borderBottomColor: theme.colors.border,
                    backgroundColor: pressed
                      ? theme.colors.hover
                      : 'transparent',
                  },
                ]}
              >
                <View style={styles.checkSlot} accessible={false}>
                  {checked ? (
                    <Ionicons
                      name="checkmark"
                      size={18}
                      color={theme.colors.primary}
                    />
                  ) : null}
                </View>
                <View style={styles.flex}>{renderOptionContent(option)}</View>
              </Pressable>
            );
          })}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', alignItems: 'center' },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  checkSlot: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  assigneeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
