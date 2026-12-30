import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  SearchField,
  Section,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  projectHealthLabel,
  projectPriorityLabel,
  projectStatusLabel,
} from './TaskPortfolioCards';
import { TaskProjectUpdatesPanel } from './TaskProjectUpdatesPanel';
import {
  filterAvailableTasksForLinking,
  formatPortfolioTimeline,
  projectCompletionPercent,
  type TaskLinkOption,
  type TaskProjectSummary,
  type TaskProjectUpdate,
} from './types';

export interface TaskProjectDetailScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it closes sheets/dialogs, drops drafts, and ignores late answers. */
  scopeKey: string;
  project: TaskProjectSummary | null;
  availableTasks: readonly TaskLinkOption[];
  updates?: readonly TaskProjectUpdate[];
  currentUserId?: string | null;
  canManage?: boolean;
  mutating?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onEditProject?: (project: TaskProjectSummary) => void;
  onDeleteProject?: (project: TaskProjectSummary) => void | Promise<void>;
  onLinkTask?: (taskId: string) => void | Promise<void>;
  onUnlinkTask?: (taskId: string) => void | Promise<void>;
  onPostUpdate?: (content: string) => void | Promise<void>;
  onEditUpdate?: (updateId: string, content: string) => void | Promise<void>;
  onDeleteUpdate?: (updateId: string) => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

export function TaskProjectDetailScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey,
  project,
  availableTasks,
  updates = [],
  currentUserId,
  canManage = false,
  mutating = false,
  refreshing = false,
  onRefresh,
  onEditProject,
  onDeleteProject,
  onLinkTask,
  onUnlinkTask,
  onPostUpdate,
  onEditUpdate,
  onDeleteUpdate,
  onActionError,
  onRetry,
  onBack,
}: TaskProjectDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [linkSheetOpen, setLinkSheetOpen] = useState(false);
  const [taskSearch, setTaskSearch] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const scopeEpochRef = useRef(0);
  const pendingEpochRef = useRef(0);
  const projectId = project?.id ?? null;

  useEffect(() => {
    scopeEpochRef.current += 1;
    setConfirmDelete(false);
    setLinkSheetOpen(false);
    setTaskSearch('');
    setSelectedTaskId(null);
    setActionError(null);
  }, [scopeKey, projectId]);

  useEffect(() => {
    if (isNoPermission || !canManage) {
      setConfirmDelete(false);
      setLinkSheetOpen(false);
      setTaskSearch('');
      setSelectedTaskId(null);
      setActionError(null);
    }
  }, [isNoPermission, canManage]);

  useEffect(
    () => () => {
      scopeEpochRef.current += 1;
    },
    []
  );

  const { isLocked, run } = useSubmitLock({
    locked: mutating,
    onError: (error) => {
      if (pendingEpochRef.current !== scopeEpochRef.current) return;
      setActionError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onActionError?.(error);
    },
  });

  const linkedTaskIds = useMemo(
    () => new Set((project?.linkedTasks ?? []).map((t) => t.id)),
    [project]
  );

  const filteredTasks = useMemo(
    () =>
      filterAvailableTasksForLinking(availableTasks, linkedTaskIds, taskSearch),
    [availableTasks, linkedTaskIds, taskSearch]
  );

  const effectiveStatus: ScreenStatus =
    status === 'ready' && !project ? 'empty' : status;

  const health = project?.healthStatus
    ? projectHealthLabel(locale, project.healthStatus)
    : null;
  const completionPct = project
    ? projectCompletionPercent(project.completedTasksCount, project.tasksCount)
    : 0;
  const timeline = project
    ? formatPortfolioTimeline(project.startDate, project.endDate, locale)
    : null;
  const projectName = project?.name.trim() ?? '';
  const deleteDescription =
    projectName.length > 0
      ? formatMessage(
          m.taskPortfolioDeleteProjectConfirmNamed,
          { name: projectName },
          locale
        )
      : m.taskPortfolioDeleteProjectConfirm;

  return (
    <Screen
      title={
        isNoPermission
          ? m.taskPortfolioTitle
          : projectName || m.taskPortfolioTitle
      }
      subtitle={
        isNoPermission
          ? undefined
          : project
            ? projectStatusLabel(locale, project.status)
            : undefined
      }
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission && project && canManage ? (
          <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
            {onEditProject ? (
              <IconButton
                icon="create-outline"
                disabled={isLocked}
                accessibilityLabel={m.taskPortfolioEditProject}
                onPress={() => onEditProject(project)}
                testID="project-detail-edit"
              />
            ) : null}
            {onDeleteProject ? (
              <IconButton
                icon="trash-outline"
                variant="destructive"
                disabled={isLocked}
                accessibilityLabel={m.taskPortfolioDeleteProject}
                onPress={() => {
                  setActionError(null);
                  setConfirmDelete(true);
                }}
                testID="project-detail-delete"
              />
            ) : null}
          </View>
        ) : null
      }
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={project !== null}
        errorBanner={actionError ?? errorBanner}
        emptyIcon="folder-open-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.taskPortfolioProjectNotFoundTitle,
          emptyDescription: m.taskPortfolioProjectNotFoundDescription,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.taskPortfolioAccessDeniedTitle,
          noPermissionDescription: m.taskPortfolioAccessDeniedDescription,
        }}
      >
        {project ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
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
            <Card>
              <View style={{ gap: theme.space['2'] }}>
                <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
                  <Badge
                    label={projectStatusLabel(locale, project.status)}
                    tone="blue"
                    calm
                  />
                  {project.priority ? (
                    <Badge
                      label={projectPriorityLabel(locale, project.priority)}
                      tone="neutral"
                      calm
                    />
                  ) : null}
                  {health ? (
                    <Badge label={health.label} tone={health.tone} calm />
                  ) : null}
                </View>
                <Text variant="body">
                  {project.description?.trim() || m.taskPortfolioNoDescription}
                </Text>
                <ListRow
                  title={m.taskPortfolioProjectLead}
                  value={
                    project.lead?.displayName ?? m.taskPortfolioProjectNoLead
                  }
                  leading={
                    project.lead ? (
                      <Avatar
                        name={project.lead.displayName}
                        uri={project.lead.avatarUrl}
                        size={36}
                      />
                    ) : undefined
                  }
                  leadingIcon={project.lead ? undefined : 'person-outline'}
                />
                {timeline ? (
                  <ListRow
                    title={m.taskPortfolioProjectTimeline}
                    value={timeline}
                    leadingIcon="calendar-outline"
                  />
                ) : null}
              </View>
            </Card>

            <Section
              title={m.taskPortfolioLinkedTasks}
              trailing={
                canManage && onLinkTask ? (
                  <Button
                    label={m.taskPortfolioLinkTask}
                    variant="outline"
                    size="sm"
                    disabled={isLocked}
                    onPress={() => {
                      setTaskSearch('');
                      setSelectedTaskId(null);
                      setLinkSheetOpen(true);
                    }}
                    testID="project-detail-link-task"
                  />
                ) : null
              }
            >
              {project.linkedTasks.length === 0 ? (
                <View style={{ padding: theme.space['4'] }}>
                  <Text variant="body-sm" tone="muted">
                    {m.taskPortfolioNoLinkedTasks}
                  </Text>
                </View>
              ) : (
                project.linkedTasks.map((task, idx) => (
                  <ListRow
                    key={task.id}
                    title={task.name}
                    subtitle={task.listName ?? undefined}
                    divider={idx < project.linkedTasks.length - 1}
                    trailing={
                      canManage && onUnlinkTask ? (
                        <IconButton
                          icon="unlink-outline"
                          disabled={isLocked}
                          accessibilityLabel={m.taskPortfolioUnlinkTask}
                          onPress={() => {
                            const epoch = scopeEpochRef.current;
                            pendingEpochRef.current = epoch;
                            setActionError(null);
                            run(() => onUnlinkTask(task.id));
                          }}
                          testID={`project-detail-unlink-${task.id}`}
                        />
                      ) : null
                    }
                  />
                ))
              )}
            </Section>

            {project.linkedTasks.length > 0 ? (
              <Section title={m.taskPortfolioProjectStats} grouped={false}>
                <View style={[styles.statsRow, { gap: theme.space['2'] }]}>
                  <Card style={styles.flex}>
                    <Text variant="heading">{`${completionPct}%`}</Text>
                    <Text variant="small" tone="muted">
                      {m.taskPortfolioProjectCompletion}
                    </Text>
                  </Card>
                  <Card style={styles.flex}>
                    <Text variant="heading">
                      {`${project.completedTasksCount}/${project.tasksCount}`}
                    </Text>
                    <Text variant="small" tone="muted">
                      {m.taskPortfolioProjectTasks}
                    </Text>
                  </Card>
                </View>
              </Section>
            ) : null}

            {currentUserId ? (
              <TaskProjectUpdatesPanel
                locale={locale}
                scopeKey={scopeKey}
                currentUserId={currentUserId}
                updates={updates}
                onPostUpdate={onPostUpdate}
                onEditUpdate={onEditUpdate}
                onDeleteUpdate={onDeleteUpdate}
                onUpdateError={onActionError}
              />
            ) : null}
          </ScrollView>
        ) : null}
      </ScreenStateGate>

      {!isNoPermission && canManage ? (
        <Sheet
          visible={linkSheetOpen}
          dismissDisabled={isLocked}
          onClose={() => {
            if (!isLocked) setLinkSheetOpen(false);
          }}
          title={m.taskPortfolioLinkTask}
          closeLabel={m.commonClose}
          testID="project-detail-link-task-sheet"
          footer={
            <Button
              label={m.taskPortfolioLinkTask}
              loading={isLocked}
              disabled={isLocked || !selectedTaskId}
              onPress={() => {
                if (!selectedTaskId || !onLinkTask) return;
                const taskId = selectedTaskId;
                const epoch = scopeEpochRef.current;
                pendingEpochRef.current = epoch;
                setActionError(null);
                run(async () => {
                  await onLinkTask(taskId);
                  if (epoch !== scopeEpochRef.current) return;
                  setLinkSheetOpen(false);
                });
              }}
              fullWidth
              testID="project-detail-link-task-confirm"
            />
          }
        >
          <View style={{ gap: theme.space['3'] }}>
            <SearchField
              value={taskSearch}
              onChangeText={setTaskSearch}
              placeholder={m.taskPortfolioSearchTasksHint}
              clearLabel={m.commonClearSearch}
              testID="project-detail-link-task-search"
            />
            {filteredTasks.length === 0 ? (
              <Text variant="body-sm" tone="muted">
                {taskSearch.trim().length > 0
                  ? m.taskPortfolioNoMatchingTasks
                  : m.taskPortfolioNoAvailableTasks}
              </Text>
            ) : (
              filteredTasks.map((task) => (
                <ListRow
                  key={task.id}
                  title={task.name}
                  subtitle={[task.listName, task.boardName]
                    .filter(Boolean)
                    .join(' · ')}
                  selected={selectedTaskId === task.id}
                  onPress={() => setSelectedTaskId(task.id)}
                  testID={`project-detail-link-option-${task.id}`}
                />
              ))
            )}
          </View>
        </Sheet>
      ) : null}

      <Dialog
        visible={
          !isNoPermission && confirmDelete && project !== null && canManage
        }
        title={m.taskPortfolioDeleteProject}
        description={deleteDescription}
        confirmLabel={m.taskPortfolioDeleteProject}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={isLocked}
        onCancel={() => {
          if (!isLocked) setConfirmDelete(false);
        }}
        onConfirm={() => {
          if (!project || !onDeleteProject) return;
          const target = project;
          const epoch = scopeEpochRef.current;
          pendingEpochRef.current = epoch;
          setActionError(null);
          run(async () => {
            await onDeleteProject(target);
            if (epoch !== scopeEpochRef.current) return;
            setConfirmDelete(false);
          });
        }}
        testID="project-detail-delete-dialog"
      >
        {actionError ? (
          <Banner
            tone="error"
            title={actionError}
            testID="project-detail-delete-error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  badges: { flexDirection: 'row', flexWrap: 'wrap' },
  statsRow: { flexDirection: 'row' },
});
