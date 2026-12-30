import React, { useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  EmptyState,
  ErrorState,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  SkeletonRows,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { TaskEstimateFormSheet } from '../tasks_estimates/TaskEstimateFormSheet';
import {
  estimationMethodLabel,
  type TaskEstimateBoard,
  type TaskEstimateUpdateDraft,
} from '../tasks_estimates/types';

export type TaskSettingsSectionKind = 'projects' | 'initiatives' | 'labels';

export interface TaskSettingsScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it closes sheets, drops drafts, and ignores late answers. */
  scopeKey: string;
  projectsCount?: number | null;
  initiativesCount?: number | null;
  labelsCount?: number | null;
  estimatesStatus: 'loading' | 'ready' | 'error';
  boards: readonly TaskEstimateBoard[];
  canManage?: boolean;
  saving?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onOpenSection: (section: TaskSettingsSectionKind) => void;
  onUpdateBoardEstimation?: (
    draft: TaskEstimateUpdateDraft
  ) => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface EstimateSettingRowProps {
  board: TaskEstimateBoard;
  locale: Locale;
  readOnly: boolean;
  divider: boolean;
  onPress?: () => void;
}

const TaskSettingsEstimateRow = React.memo(function TaskSettingsEstimateRow({
  board,
  locale,
  readOnly,
  divider,
  onPress,
}: EstimateSettingRowProps) {
  const m = getMessages(locale);
  const { estimationType } = board;
  const isUnset = estimationType === null;
  const methodText = isUnset
    ? m.taskSettingsEstimateNotSet
    : estimationMethodLabel(locale, estimationType);

  return (
    <ListRow
      testID={`task-settings-estimate-${board.id}`}
      title={board.name?.trim() || m.taskEstimatesUnnamedBoard}
      leadingIcon="grid-outline"
      leadingTone="blue"
      showChevron={!readOnly}
      divider={divider}
      onPress={readOnly ? undefined : onPress}
      trailing={
        <Text variant="body-sm" tone={isUnset ? 'destructive' : 'muted'}>
          {methodText}
        </Text>
      }
    />
  );
});

export function TaskSettingsScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey,
  projectsCount = null,
  initiativesCount = null,
  labelsCount = null,
  estimatesStatus,
  boards,
  canManage = false,
  saving = false,
  refreshing = false,
  onRefresh,
  onOpenSection,
  onUpdateBoardEstimation,
  onActionError,
  onRetry,
  onBack,
}: TaskSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);

  const editingBoard = useMemo(
    () =>
      editingBoardId
        ? (boards.find((board) => board.id === editingBoardId) ?? null)
        : null,
    [boards, editingBoardId]
  );

  useEffect(() => {
    setEditingBoardId(null);
  }, [scopeKey]);

  useEffect(() => {
    if (isNoPermission || !canManage) {
      setEditingBoardId(null);
    }
  }, [isNoPermission, canManage]);

  const hasSavedContent =
    boards.length > 0 ||
    projectsCount !== null ||
    initiativesCount !== null ||
    labelsCount !== null;

  return (
    <Screen title={m.taskSettingsTitle} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={errorBanner}
        emptyIcon="settings-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.taskEstimatesNoBoardsTitle,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.taskBoardsAccessDeniedTitle,
          noPermissionDescription: m.boardSharePermissionError,
        }}
      >
        <ScrollView
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['4'],
          }}
        >
          <Section title={m.taskSettingsOrganiseSection}>
            <ListRow
              title={m.taskPortfolioProjectsTab}
              leadingIcon="folder-outline"
              leadingTone="blue"
              value={projectsCount !== null ? String(projectsCount) : undefined}
              showChevron
              divider
              onPress={() => onOpenSection('projects')}
              testID="task-settings-projects"
            />
            <ListRow
              title={m.taskPortfolioInitiativesTab}
              leadingIcon="flag-outline"
              leadingTone="purple"
              value={
                initiativesCount !== null ? String(initiativesCount) : undefined
              }
              showChevron
              divider
              onPress={() => onOpenSection('initiatives')}
              testID="task-settings-initiatives"
            />
            <ListRow
              title={m.taskLabelsTab}
              leadingIcon="pricetag-outline"
              leadingTone="orange"
              value={labelsCount !== null ? String(labelsCount) : undefined}
              showChevron
              onPress={() => onOpenSection('labels')}
              testID="task-settings-labels"
            />
          </Section>

          <Section title={m.taskEstimatesTitle}>
            {boards.length === 0 && estimatesStatus === 'loading' ? (
              <View style={{ padding: theme.space['4'] }}>
                <SkeletonRows count={3} loadingLabel={m.commonLoading} />
              </View>
            ) : boards.length === 0 && estimatesStatus === 'error' ? (
              <ErrorState
                title={m.taskBoardsLoadError}
                retryLabel={onRetry ? m.commonRetry : undefined}
                onRetry={onRetry}
                testID="task-settings-estimates-error"
              />
            ) : boards.length === 0 ? (
              <EmptyState
                icon="grid-outline"
                title={m.taskEstimatesNoBoardsTitle}
                description={m.taskEstimatesNoBoardsDescription}
              />
            ) : (
              boards.map((board, idx) => (
                <TaskSettingsEstimateRow
                  key={board.id}
                  board={board}
                  locale={locale}
                  readOnly={!canManage || saving || !onUpdateBoardEstimation}
                  divider={idx < boards.length - 1}
                  onPress={() => setEditingBoardId(board.id)}
                />
              ))
            )}
          </Section>
        </ScrollView>
      </ScreenStateGate>

      {!isNoPermission && canManage ? (
        <TaskEstimateFormSheet
          board={editingBoard}
          locale={locale}
          scopeKey={scopeKey}
          canManage={canManage}
          saving={saving}
          onClose={() => setEditingBoardId(null)}
          onSave={onUpdateBoardEstimation}
          onSaveError={onActionError}
        />
      ) : null}
    </Screen>
  );
}
