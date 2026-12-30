import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  getTaskPriorityMeta,
  SUPPORTED_TASK_PRIORITIES,
} from '../../logic/tasks/board-detail';
import {
  Banner,
  Button,
  Card,
  Section,
  Sheet,
  Switch,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { BoardAssignee, BoardLabel } from './types';
import { BoardFilterSelectionSheet } from './BoardFilterSelectionSheet';
import { BoardSheetStateBody } from './BoardSheetStateBody';
import {
  cloneBoardFilterValues,
  DEFAULT_BOARD_DISPLAY_SETTINGS,
  EMPTY_BOARD_FILTER_VALUES,
  formatFilterSelectionSummary,
  getAvailableListStatuses,
  getBoardListStatusMeta,
  isDefaultListExclusionOverridden,
  type BoardDisplaySettings,
  type BoardFilterListOption,
  type BoardFilterOptionItem,
  type BoardFilterProjectOption,
  type BoardFilterValues,
  type BoardUnavailablePart,
} from './boardFormTypes';

type FilterDimensionKey =
  | 'listIds'
  | 'statuses'
  | 'priorities'
  | 'assigneeIds'
  | 'labelIds'
  | 'projectIds';

const ORDERED_DIMENSIONS: readonly FilterDimensionKey[] = [
  'listIds',
  'statuses',
  'priorities',
  'assigneeIds',
  'labelIds',
  'projectIds',
];

export interface BoardFilterSheetProps {
  visible: boolean;
  /** Required account + workspace key; changing it resets drafts and closes. */
  scopeKey: string;
  /** Current board id; changing it resets drafts and closes. */
  boardId: string;
  initialFilters: BoardFilterValues;
  initialSettings: BoardDisplaySettings;
  lists: readonly BoardFilterListOption[];
  members: readonly BoardAssignee[];
  labels: readonly BoardLabel[];
  projects: readonly BoardFilterProjectOption[];
  unavailableParts?: readonly BoardUnavailablePart[];
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  canView?: boolean;
  locale?: Locale;
  onApply: (filters: BoardFilterValues, settings: BoardDisplaySettings) => void;
  onClose: () => void;
  onRetry?: () => void;
}

export function BoardFilterSheet({
  visible,
  scopeKey,
  boardId,
  initialFilters,
  initialSettings,
  lists,
  members,
  labels,
  projects,
  unavailableParts = [],
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  canView = true,
  locale = 'en',
  onApply,
  onClose,
  onRetry,
}: BoardFilterSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [draftFilters, setDraftFilters] = useState<BoardFilterValues>(() =>
    cloneBoardFilterValues(initialFilters)
  );
  const [draftSettings, setDraftSettings] = useState<BoardDisplaySettings>(
    () => ({ ...initialSettings })
  );
  const [activeDimension, setActiveDimension] =
    useState<FilterDimensionKey | null>(null);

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
      setActiveDimension(null);
      setDraftFilters(EMPTY_BOARD_FILTER_VALUES);
      setDraftSettings(DEFAULT_BOARD_DISPLAY_SETTINGS);
      if (wasVisible && visible) {
        onClose();
      }
      return;
    }

    if (!visible && wasVisible) {
      setActiveDimension(null);
      return;
    }

    if (visible && !wasVisible) {
      setActiveDimension(null);
      setDraftFilters(cloneBoardFilterValues(initialFilters));
      setDraftSettings({ ...initialSettings });
    }
  }, [scopeKey, boardId, visible, initialFilters, initialSettings, onClose]);

  useEffect(() => {
    if (!visible || activeDimension !== null) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onClose();
        return true;
      }
    );
    return () => subscription.remove();
  }, [visible, activeDimension, onClose]);

  const effectiveStatus: ScreenStatus = !canView ? 'no-permission' : status;
  const canInteract = effectiveStatus === 'ready';

  const dimensionConfig = useMemo<
    Record<
      FilterDimensionKey,
      {
        readonly title: string;
        readonly options: readonly BoardFilterOptionItem[];
      }
    >
  >(
    () => ({
      listIds: {
        title: m.taskBoardDetailFilterLists,
        options: lists.map((list) => ({
          id: list.id,
          label: list.name?.trim() || m.taskBoardDetailUntitledList,
          kind: 'plain',
        })),
      },
      statuses: {
        title: m.taskBoardDetailFilterStatuses,
        options: getAvailableListStatuses(lists).map((st) => {
          const meta = getBoardListStatusMeta(st, locale);
          return { id: st, label: meta.label, kind: 'status', tone: meta.tone };
        }),
      },
      priorities: {
        title: m.taskBoardDetailPriority,
        options: SUPPORTED_TASK_PRIORITIES.map((priority) => {
          const meta = getTaskPriorityMeta(priority);
          return {
            id: priority,
            label: m[meta.labelKey],
            kind: 'priority',
            tone: meta.tone,
          };
        }),
      },
      assigneeIds: {
        title: m.taskBoardDetailFilterAssignees,
        options: members.map((member) => ({
          id: member.id,
          label: member.name,
          kind: 'assignee',
          avatarUrl: member.avatarUrl,
        })),
      },
      labelIds: {
        title: m.taskBoardDetailFilterLabels,
        options: labels.map((label) => ({
          id: label.id,
          label: label.name.trim().length > 0 ? label.name.trim() : label.id,
          kind: 'label',
          tone: label.tone,
        })),
      },
      projectIds: {
        title: m.taskBoardDetailFilterProjects,
        options: projects.map((project) => ({
          id: project.id,
          label:
            project.name.trim().length > 0 ? project.name.trim() : project.id,
          kind: 'plain',
        })),
      },
    }),
    [lists, members, labels, projects, locale, m]
  );

  const isOverridden = isDefaultListExclusionOverridden(draftFilters);
  const sheetTitle =
    effectiveStatus === 'no-permission'
      ? m.taskBoardsTitle
      : m.taskBoardDetailFilters;

  const activeConfig =
    activeDimension !== null ? dimensionConfig[activeDimension] : null;
  const activeSelectedIds =
    activeDimension !== null ? draftFilters[activeDimension] : [];

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        title={sheetTitle}
        closeLabel={m.commonClose}
        testID="board-filter-sheet"
        footer={
          canInteract ? (
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              <Button
                testID="board-filter-clear"
                label={m.taskBoardDetailClearFilters}
                variant="outline"
                onPress={() => setDraftFilters(EMPTY_BOARD_FILTER_VALUES)}
                style={styles.flex}
              />
              <Button
                testID="board-filter-apply"
                label={m.taskBoardDetailApplyFilters}
                variant="primary"
                onPress={() => {
                  onApply(cloneBoardFilterValues(draftFilters), {
                    ...draftSettings,
                  });
                  onClose();
                }}
                style={styles.flex}
              />
            </View>
          ) : undefined
        }
      >
        {effectiveStatus !== 'ready' ? (
          <BoardSheetStateBody
            status={effectiveStatus}
            offline={offline}
            locale={locale}
            testIDPrefix="board-filter"
            errorTitle={m.taskBoardDetailLoadError}
            errorDescription={errorDescription}
            emptyTitle={m.taskBoardDetailNoFilterOptions}
            skeletonCount={5}
            onRetry={onRetry}
          />
        ) : (
          <View style={{ gap: theme.space['3'] }}>
            {offline ? (
              <Banner
                testID="board-filter-offline-banner"
                tone="offline"
                title={m.screenOfflineTitle}
                description={m.screenOfflineDescription}
              />
            ) : null}

            {errorBanner ? (
              <Banner
                testID="board-filter-error-banner"
                tone="error"
                title={errorBanner}
              />
            ) : null}

            {unavailableParts.length > 0 ? (
              <Banner
                testID="board-filter-partial-banner"
                tone="warning"
                title={m.taskBoardFilterPartialUnavailable}
                actionLabel={onRetry ? m.commonRetry : undefined}
                onAction={onRetry}
              />
            ) : null}

            <Section title={m.taskBoardViewSettingsTitle}>
              <View style={{ paddingHorizontal: theme.space['3'] }}>
                <Switch
                  testID="board-setting-show-completed"
                  label={m.taskBoardViewSettingsShowCompleted}
                  description={m.taskBoardViewSettingsShowCompletedDescription}
                  value={draftSettings.showCompleted}
                  onValueChange={(showCompleted) =>
                    setDraftSettings((prev) => ({ ...prev, showCompleted }))
                  }
                />
                <Switch
                  testID="board-setting-hide-empty"
                  label={m.taskBoardViewSettingsHideEmptyLists}
                  description={m.taskBoardViewSettingsHideEmptyListsDescription}
                  value={draftSettings.hideEmptyLists}
                  onValueChange={(hideEmptyLists) =>
                    setDraftSettings((prev) => ({ ...prev, hideEmptyLists }))
                  }
                />
                <Switch
                  testID="board-setting-compact"
                  label={m.taskBoardViewSettingsCompactCards}
                  description={m.taskBoardViewSettingsCompactCardsDescription}
                  value={draftSettings.compactCards}
                  onValueChange={(compactCards) =>
                    setDraftSettings((prev) => ({ ...prev, compactCards }))
                  }
                />
              </View>
            </Section>

            <Banner
              testID="board-filter-hidden-lists-notice"
              tone={isOverridden ? 'success' : 'info'}
              icon={isOverridden ? 'eye-outline' : 'eye-off-outline'}
              title={
                isOverridden
                  ? m.taskBoardDetailDefaultHiddenListsOverrideTitle
                  : m.taskBoardDetailDefaultHiddenListsTitle
              }
              description={
                isOverridden
                  ? m.taskBoardDetailDefaultHiddenListsOverrideDescription
                  : m.taskBoardDetailDefaultHiddenListsDescription
              }
            />

            {ORDERED_DIMENSIONS.map((key) => {
              const { title, options } = dimensionConfig[key];
              const selected = draftFilters[key];
              const summary = formatFilterSelectionSummary(
                selected,
                options,
                m.taskBoardDetailNone
              );

              return (
                <View key={key} style={{ gap: theme.space['1.5'] }}>
                  <Text variant="ui-sm">{title}</Text>
                  {options.length === 0 ? (
                    <Text
                      testID={`board-filter-empty-${key}`}
                      variant="body-sm"
                      tone="muted"
                    >
                      {m.taskBoardDetailNoFilterOptions}
                    </Text>
                  ) : (
                    <Pressable
                      testID={`board-filter-trigger-${key}`}
                      accessibilityRole="button"
                      accessibilityLabel={title}
                      accessibilityValue={{ text: summary }}
                      onPress={() => setActiveDimension(key)}
                      style={({ pressed }) => [
                        styles.dropdownTrigger,
                        {
                          minHeight: Math.max(
                            theme.control.lg,
                            theme.mobile.touchTarget
                          ),
                          paddingHorizontal: theme.space['3'],
                          paddingVertical: theme.space['2'],
                          borderRadius: theme.radius.md,
                          borderColor: theme.colors.fieldStroke,
                          backgroundColor: pressed
                            ? theme.colors.hover
                            : theme.colors.surface,
                          gap: theme.space['2'],
                        },
                      ]}
                    >
                      <Text
                        variant="body"
                        tone={selected.length > 0 ? 'default' : 'muted'}
                        numberOfLines={1}
                        style={styles.flex}
                      >
                        {summary}
                      </Text>
                      <Ionicons
                        name="chevron-down"
                        size={18}
                        color={theme.colors.mutedForeground}
                        accessible={false}
                        importantForAccessibility="no"
                      />
                    </Pressable>
                  )}
                </View>
              );
            })}

            <Card>
              <Switch
                testID="board-filter-undated"
                label={m.taskBoardDetailFilterUndated}
                value={draftFilters.undatedOnly}
                onValueChange={(undatedOnly) =>
                  setDraftFilters((prev) => ({ ...prev, undatedOnly }))
                }
              />
            </Card>
          </View>
        )}
      </Sheet>

      <BoardFilterSelectionSheet
        visible={visible && canInteract && activeDimension !== null}
        scopeKey={scopeKey}
        boardId={boardId}
        title={activeConfig?.title ?? ''}
        options={activeConfig?.options ?? []}
        selectedIds={activeSelectedIds}
        locale={locale}
        onApply={(nextIds) => {
          if (activeDimension === null) return;
          setDraftFilters((prev) => ({
            ...prev,
            [activeDimension]: [...nextIds],
          }));
        }}
        onClose={() => setActiveDimension(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', alignItems: 'center' },
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
});
