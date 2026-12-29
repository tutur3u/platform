import React, { useEffect, useMemo, useRef } from 'react';
import { BackHandler, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Banner, ListRow, Sheet, useTheme, type ScreenStatus } from '../../ui';
import { BoardSheetStateBody } from './BoardSheetStateBody';
import {
  BOARD_DETAIL_SORT_FIELDS,
  toggleBoardSortField,
  type BoardDetailSortField,
  type BoardDetailSortValue,
} from './boardFormTypes';

export interface BoardSortSheetProps {
  visible: boolean;
  /** Required account + workspace key; changing it closes the sheet. */
  scopeKey: string;
  /** Current board id; changing it closes the sheet. */
  boardId: string;
  value: BoardDetailSortValue;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  canView?: boolean;
  locale?: Locale;
  onApply: (next: BoardDetailSortValue) => void;
  onClose: () => void;
  onRetry?: () => void;
}

export function BoardSortSheet({
  visible,
  scopeKey,
  boardId,
  value,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  canView = true,
  locale = 'en',
  onApply,
  onClose,
  onRetry,
}: BoardSortSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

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

    if ((scopeChanged || boardChanged) && wasVisible && visible) {
      onClose();
    }
  }, [scopeKey, boardId, visible, onClose]);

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

  const effectiveStatus: ScreenStatus = !canView ? 'no-permission' : status;

  const options = useMemo<
    readonly { field: BoardDetailSortField; label: string }[]
  >(
    () =>
      BOARD_DETAIL_SORT_FIELDS.map((field) => {
        switch (field) {
          case 'name':
            return { field, label: m.taskBoardDetailTaskTitleLabel };
          case 'priority':
            return { field, label: m.taskBoardDetailPriority };
          case 'end_date':
            return { field, label: m.taskBoardDetailTaskEndDate };
          case 'assignees':
            return { field, label: m.taskBoardDetailTaskAssignees };
          case 'created_at':
            return { field, label: m.taskBoardsCreatedAt };
        }
      }),
    [m]
  );

  const sheetTitle =
    effectiveStatus === 'no-permission' ? m.taskBoardsTitle : m.sortBy;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={sheetTitle}
      closeLabel={m.commonClose}
      testID="board-sort-sheet"
    >
      {effectiveStatus !== 'ready' ? (
        <BoardSheetStateBody
          status={effectiveStatus}
          offline={offline}
          locale={locale}
          testIDPrefix="board-sort"
          errorTitle={m.taskBoardDetailLoadError}
          errorDescription={errorDescription}
          emptyTitle={m.taskBoardDetailNoFilterOptions}
          skeletonCount={4}
          onRetry={onRetry}
        />
      ) : (
        <View style={{ gap: theme.space['2'] }}>
          {offline ? (
            <Banner
              testID="board-sort-offline-banner"
              tone="offline"
              title={m.screenOfflineTitle}
              description={m.screenOfflineDescription}
            />
          ) : null}

          {errorBanner ? (
            <Banner
              testID="board-sort-error-banner"
              tone="error"
              title={errorBanner}
            />
          ) : null}

          <View>
            {options.map((option, index) => {
              const isSelected = value.field === option.field;
              const directionLabel = value.ascending
                ? m.taskBoardSortAscending
                : m.taskBoardSortDescending;

              return (
                <ListRow
                  key={option.field}
                  testID={`board-sort-option-${option.field}`}
                  title={option.label}
                  selected={isSelected}
                  divider={index < options.length - 1}
                  accessibilityLabel={
                    isSelected
                      ? `${option.label}, ${directionLabel}`
                      : option.label
                  }
                  trailing={
                    isSelected ? (
                      <Ionicons
                        testID={`board-sort-dir-${option.field}-${value.ascending ? 'asc' : 'desc'}`}
                        name={value.ascending ? 'arrow-up' : 'arrow-down'}
                        size={18}
                        color={theme.colors.primary}
                        accessible={false}
                        importantForAccessibility="no"
                      />
                    ) : null
                  }
                  onPress={() => {
                    onApply(toggleBoardSortField(value, option.field));
                    onClose();
                  }}
                />
              );
            })}
          </View>
        </View>
      )}
    </Sheet>
  );
}
