import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  useSubmitLock,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';
import {
  TaskInitiativeCard,
  TaskProjectCard,
} from '../task_portfolio/TaskPortfolioCards';
import type {
  TaskInitiativeSummary,
  TaskProjectSummary,
} from '../task_portfolio/types';
import { TaskLabelFormSheet } from '../tasks_estimates/TaskLabelFormSheet';
import {
  normalizeTaskLabelColor,
  type TaskLabel,
  type TaskLabelDraft,
} from '../tasks_estimates/types';
import type { TaskSettingsSectionKind } from './TaskSettingsScreen';

export interface TaskSettingsSectionScreenProps {
  section: TaskSettingsSectionKind;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it closes sheets/dialogs, drops drafts, and ignores late answers. */
  scopeKey: string;
  projects?: readonly TaskProjectSummary[];
  initiatives?: readonly TaskInitiativeSummary[];
  labels?: readonly TaskLabel[];
  canManage?: boolean;
  saving?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onSelectProject?: (project: TaskProjectSummary) => void;
  onCreateProject?: () => void;
  onEditProject?: (project: TaskProjectSummary) => void;
  onDeleteProject?: (project: TaskProjectSummary) => void | Promise<void>;
  onCreateInitiative?: () => void;
  onEditInitiative?: (initiative: TaskInitiativeSummary) => void;
  onDeleteInitiative?: (
    initiative: TaskInitiativeSummary
  ) => void | Promise<void>;
  onManageInitiativeProjects?: (initiative: TaskInitiativeSummary) => void;
  onSaveLabel?: (draft: TaskLabelDraft) => void | Promise<void>;
  onDeleteLabel?: (label: TaskLabel) => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface LabelCardProps {
  label: TaskLabel;
  canManage: boolean;
  editLabel: string;
  deleteLabel: string;
  onEdit: (label: TaskLabel) => void;
  onDelete: (label: TaskLabel) => void;
}

const SettingsLabelRow = React.memo(function SettingsLabelRow({
  label,
  canManage,
  editLabel,
  deleteLabel,
  onEdit,
  onDelete,
}: LabelCardProps) {
  const theme = useTheme();
  const dotColor = normalizeTaskLabelColor(label.color) ?? theme.colors.primary;
  return (
    <Card
      testID={`task-settings-label-${label.id}`}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={[styles.labelRow, { gap: theme.space['3'] }]}>
        <View
          style={[
            styles.dot,
            { backgroundColor: dotColor, borderColor: theme.colors.border },
          ]}
        />
        <Text variant="ui" numberOfLines={1} style={styles.flex}>
          {label.name}
        </Text>
        {canManage ? (
          <View style={styles.actions}>
            <IconButton
              icon="create-outline"
              accessibilityLabel={`${editLabel} ${label.name}`}
              onPress={() => onEdit(label)}
              testID={`task-settings-label-edit-${label.id}`}
            />
            <IconButton
              icon="trash-outline"
              variant="destructive"
              accessibilityLabel={`${deleteLabel} ${label.name}`}
              onPress={() => onDelete(label)}
              testID={`task-settings-label-delete-${label.id}`}
            />
          </View>
        ) : null}
      </View>
    </Card>
  );
});

export function TaskSettingsSectionScreen({
  section,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey,
  projects = [],
  initiatives = [],
  labels = [],
  canManage = false,
  saving = false,
  refreshing = false,
  onRefresh,
  onSelectProject,
  onCreateProject,
  onEditProject,
  onDeleteProject,
  onCreateInitiative,
  onEditInitiative,
  onDeleteInitiative,
  onManageInitiativeProjects,
  onSaveLabel,
  onDeleteLabel,
  onActionError,
  onRetry,
  onBack,
}: TaskSettingsSectionScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [labelSheetOpen, setLabelSheetOpen] = useState(false);
  const [editingLabel, setEditingLabel] = useState<TaskLabel | null>(null);
  const [deletingProject, setDeletingProject] =
    useState<TaskProjectSummary | null>(null);
  const [deletingInitiative, setDeletingInitiative] =
    useState<TaskInitiativeSummary | null>(null);
  const [deletingLabel, setDeletingLabel] = useState<TaskLabel | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const scopeEpochRef = useRef(0);
  const pendingEpochRef = useRef(0);

  useEffect(() => {
    scopeEpochRef.current += 1;
    setLabelSheetOpen(false);
    setEditingLabel(null);
    setDeletingProject(null);
    setDeletingInitiative(null);
    setDeletingLabel(null);
    setDeleteError(null);
  }, [scopeKey, section]);

  useEffect(() => {
    if (isNoPermission || !canManage) {
      setLabelSheetOpen(false);
      setEditingLabel(null);
      setDeletingProject(null);
      setDeletingInitiative(null);
      setDeletingLabel(null);
      setDeleteError(null);
    }
  }, [isNoPermission, canManage]);

  useEffect(
    () => () => {
      scopeEpochRef.current += 1;
    },
    []
  );

  const { isLocked: isDeleting, run: runDelete } = useSubmitLock({
    locked: saving,
    onError: (error) => {
      if (pendingEpochRef.current !== scopeEpochRef.current) return;
      setDeleteError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onActionError?.(error);
    },
  });

  const title =
    section === 'projects'
      ? m.taskPortfolioProjectsTab
      : section === 'initiatives'
        ? m.taskPortfolioInitiativesTab
        : m.taskLabelsTab;

  const emptyConfig: {
    icon: IconName;
    title: string;
    description: string;
  } =
    section === 'projects'
      ? {
          icon: 'folder-open-outline',
          title: m.taskPortfolioProjectsEmptyTitle,
          description: m.taskPortfolioProjectsEmptyDescription,
        }
      : section === 'initiatives'
        ? {
            icon: 'git-branch-outline',
            title: m.taskPortfolioInitiativesEmptyTitle,
            description: m.taskPortfolioInitiativesEmptyDescription,
          }
        : {
            icon: 'pricetag-outline',
            title: m.taskLabelsEmptyTitle,
            description: m.taskLabelsEmptyDescription,
          };

  const hasSavedContent =
    section === 'projects'
      ? projects.length > 0
      : section === 'initiatives'
        ? initiatives.length > 0
        : labels.length > 0;

  const createAction =
    section === 'projects'
      ? onCreateProject
      : section === 'initiatives'
        ? onCreateInitiative
        : onSaveLabel
          ? () => {
              setEditingLabel(null);
              setLabelSheetOpen(true);
            }
          : undefined;

  const createLabel =
    section === 'projects'
      ? m.taskPortfolioCreateProject
      : section === 'initiatives'
        ? m.taskPortfolioCreateInitiative
        : m.taskLabelsCreate;

  const renderProject = useCallback(
    ({ item }: ListRenderItemInfo<TaskProjectSummary>) => (
      <TaskProjectCard
        project={item}
        locale={locale}
        canManage={canManage}
        onPress={onSelectProject}
        onEdit={onEditProject}
        onDelete={
          onDeleteProject
            ? (target) => {
                setDeleteError(null);
                setDeletingProject(target);
              }
            : undefined
        }
      />
    ),
    [canManage, locale, onDeleteProject, onEditProject, onSelectProject]
  );

  const renderInitiative = useCallback(
    ({ item }: ListRenderItemInfo<TaskInitiativeSummary>) => (
      <TaskInitiativeCard
        initiative={item}
        locale={locale}
        canManage={canManage}
        onEdit={onEditInitiative}
        onDelete={
          onDeleteInitiative
            ? (target) => {
                setDeleteError(null);
                setDeletingInitiative(target);
              }
            : undefined
        }
        onManageProjects={onManageInitiativeProjects}
      />
    ),
    [
      canManage,
      locale,
      onDeleteInitiative,
      onEditInitiative,
      onManageInitiativeProjects,
    ]
  );

  const renderLabel = useCallback(
    ({ item }: ListRenderItemInfo<TaskLabel>) => (
      <SettingsLabelRow
        label={item}
        canManage={canManage}
        editLabel={m.taskLabelsEdit}
        deleteLabel={m.taskLabelsDelete}
        onEdit={(target) => {
          setEditingLabel(target);
          setLabelSheetOpen(true);
        }}
        onDelete={(target) => {
          setDeleteError(null);
          setDeletingLabel(target);
        }}
      />
    ),
    [canManage, m.taskLabelsDelete, m.taskLabelsEdit]
  );

  const paddingStyle = {
    padding: theme.mobile.gutter,
    paddingBottom: theme.space['8'],
  };

  const refreshControl = onRefresh ? (
    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
  ) : undefined;

  const deletingProjectName = deletingProject?.name.trim() ?? '';
  const deleteProjectDescription =
    deletingProjectName.length > 0
      ? formatMessage(
          m.taskPortfolioDeleteProjectConfirmNamed,
          { name: deletingProjectName },
          locale
        )
      : m.taskPortfolioDeleteProjectConfirm;

  const deletingInitiativeName = deletingInitiative?.name.trim() ?? '';
  const deleteInitiativeDescription =
    deletingInitiativeName.length > 0
      ? formatMessage(
          m.taskPortfolioDeleteInitiativeConfirmNamed,
          { name: deletingInitiativeName },
          locale
        )
      : m.taskPortfolioDeleteInitiativeConfirm;

  const deletingLabelName = deletingLabel?.name.trim() ?? '';
  const deleteLabelDescription =
    deletingLabelName.length > 0
      ? formatMessage(
          m.taskLabelsDeleteConfirmNamed,
          { name: deletingLabelName },
          locale
        )
      : m.taskLabelsDeleteConfirm;

  return (
    <Screen
      title={title}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission && canManage && createAction ? (
          <IconButton
            icon="add"
            variant="primary"
            accessibilityLabel={createLabel}
            onPress={createAction}
            testID="task-settings-section-create"
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={deleteError ?? errorBanner}
        emptyIcon={emptyConfig.icon}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: emptyConfig.title,
          emptyDescription: emptyConfig.description,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.taskPortfolioAccessDeniedTitle,
          noPermissionDescription: m.taskPortfolioAccessDeniedDescription,
        }}
      >
        {section === 'projects' ? (
          <FlatList
            data={projects}
            keyExtractor={(item) => item.id}
            renderItem={renderProject}
            refreshControl={refreshControl}
            ListEmptyComponent={
              <EmptyState
                icon="folder-open-outline"
                title={m.taskPortfolioProjectsEmptyTitle}
                description={m.taskPortfolioProjectsEmptyDescription}
              />
            }
            contentContainerStyle={paddingStyle}
          />
        ) : section === 'initiatives' ? (
          <FlatList
            data={initiatives}
            keyExtractor={(item) => item.id}
            renderItem={renderInitiative}
            refreshControl={refreshControl}
            ListEmptyComponent={
              <EmptyState
                icon="git-branch-outline"
                title={m.taskPortfolioInitiativesEmptyTitle}
                description={m.taskPortfolioInitiativesEmptyDescription}
              />
            }
            contentContainerStyle={paddingStyle}
          />
        ) : (
          <FlatList
            data={labels}
            keyExtractor={(item) => item.id}
            renderItem={renderLabel}
            refreshControl={refreshControl}
            ListEmptyComponent={
              <EmptyState
                icon="pricetag-outline"
                title={m.taskLabelsEmptyTitle}
                description={m.taskLabelsEmptyDescription}
              />
            }
            contentContainerStyle={paddingStyle}
          />
        )}
      </ScreenStateGate>

      {!isNoPermission && canManage && section === 'projects' ? (
        <Dialog
          visible={deletingProject !== null}
          title={m.taskPortfolioDeleteProject}
          description={deleteProjectDescription}
          confirmLabel={m.taskPortfolioDeleteProject}
          cancelLabel={m.commonCancel}
          destructive
          confirmLoading={isDeleting}
          onCancel={() => {
            if (!isDeleting) setDeletingProject(null);
          }}
          onConfirm={() => {
            const target = deletingProject;
            if (!target || !onDeleteProject) return;
            const epoch = scopeEpochRef.current;
            pendingEpochRef.current = epoch;
            setDeleteError(null);
            runDelete(async () => {
              await onDeleteProject(target);
              if (epoch !== scopeEpochRef.current) return;
              setDeletingProject(null);
            });
          }}
          testID="task-settings-project-delete-dialog"
        >
          {deleteError ? (
            <Banner
              tone="error"
              title={deleteError}
              testID="task-settings-project-delete-error"
            />
          ) : null}
        </Dialog>
      ) : null}

      {!isNoPermission && canManage && section === 'initiatives' ? (
        <Dialog
          visible={deletingInitiative !== null}
          title={m.taskPortfolioDeleteInitiative}
          description={deleteInitiativeDescription}
          confirmLabel={m.taskPortfolioDeleteInitiative}
          cancelLabel={m.commonCancel}
          destructive
          confirmLoading={isDeleting}
          onCancel={() => {
            if (!isDeleting) setDeletingInitiative(null);
          }}
          onConfirm={() => {
            const target = deletingInitiative;
            if (!target || !onDeleteInitiative) return;
            const epoch = scopeEpochRef.current;
            pendingEpochRef.current = epoch;
            setDeleteError(null);
            runDelete(async () => {
              await onDeleteInitiative(target);
              if (epoch !== scopeEpochRef.current) return;
              setDeletingInitiative(null);
            });
          }}
          testID="task-settings-initiative-delete-dialog"
        >
          {deleteError ? (
            <Banner
              tone="error"
              title={deleteError}
              testID="task-settings-initiative-delete-error"
            />
          ) : null}
        </Dialog>
      ) : null}

      {!isNoPermission && canManage && section === 'labels' ? (
        <>
          <TaskLabelFormSheet
            visible={labelSheetOpen}
            initialLabel={editingLabel}
            locale={locale}
            scopeKey={scopeKey}
            canManage={canManage}
            saving={saving}
            onClose={() => setLabelSheetOpen(false)}
            onSave={onSaveLabel}
            onSaveError={onActionError}
          />
          <Dialog
            visible={deletingLabel !== null}
            title={m.taskLabelsDelete}
            description={deleteLabelDescription}
            confirmLabel={m.taskLabelsDelete}
            cancelLabel={m.commonCancel}
            destructive
            confirmLoading={isDeleting}
            onCancel={() => {
              if (!isDeleting) setDeletingLabel(null);
            }}
            onConfirm={() => {
              const target = deletingLabel;
              if (!target || !onDeleteLabel) return;
              const epoch = scopeEpochRef.current;
              pendingEpochRef.current = epoch;
              setDeleteError(null);
              runDelete(async () => {
                await onDeleteLabel(target);
                if (epoch !== scopeEpochRef.current) return;
                setDeletingLabel(null);
              });
            }}
            testID="task-settings-label-delete-dialog"
          >
            {deleteError ? (
              <Banner
                tone="error"
                title={deleteError}
                testID="task-settings-label-delete-error"
              />
            ) : null}
          </Dialog>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  labelRow: { flexDirection: 'row', alignItems: 'center' },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 1 },
  actions: { flexDirection: 'row', alignItems: 'center' },
});
