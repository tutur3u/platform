import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
  Button,
  Dialog,
  EmptyState,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  Select,
  Sheet,
  Tabs,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
  type TabItem,
} from '../../ui';
import { TaskInitiativeCard, TaskProjectCard } from './TaskPortfolioCards';
import type {
  TaskInitiativeSummary,
  TaskPortfolioTab,
  TaskProjectSummary,
} from './types';

export interface TaskPortfolioScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it closes sheets/dialogs, drops drafts, and ignores late answers. */
  scopeKey: string;
  activeTab: TaskPortfolioTab;
  onTabChange: (tab: TaskPortfolioTab) => void;
  projects: readonly TaskProjectSummary[];
  initiatives: readonly TaskInitiativeSummary[];
  /** Gates create, edit, delete, and initiative project linking controls. */
  canManage?: boolean;
  mutating?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onSelectProject: (project: TaskProjectSummary) => void;
  onCreateProject?: () => void;
  onEditProject?: (project: TaskProjectSummary) => void;
  onDeleteProject?: (project: TaskProjectSummary) => void | Promise<void>;
  onCreateInitiative?: () => void;
  onEditInitiative?: (initiative: TaskInitiativeSummary) => void;
  onDeleteInitiative?: (
    initiative: TaskInitiativeSummary
  ) => void | Promise<void>;
  onLinkInitiativeProject?: (
    initiativeId: string,
    projectId: string
  ) => void | Promise<void>;
  onUnlinkInitiativeProject?: (
    initiativeId: string,
    projectId: string
  ) => void | Promise<void>;
  onLinkError?: (error: unknown) => void;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

export function TaskPortfolioScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey,
  activeTab,
  onTabChange,
  projects,
  initiatives,
  canManage = false,
  mutating = false,
  refreshing = false,
  onRefresh,
  onSelectProject,
  onCreateProject,
  onEditProject,
  onDeleteProject,
  onCreateInitiative,
  onEditInitiative,
  onDeleteInitiative,
  onLinkInitiativeProject,
  onUnlinkInitiativeProject,
  onLinkError,
  onActionError,
  onRetry,
  onBack,
}: TaskPortfolioScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [deletingProject, setDeletingProject] =
    useState<TaskProjectSummary | null>(null);
  const [deletingInitiative, setDeletingInitiative] =
    useState<TaskInitiativeSummary | null>(null);
  const [managingInitiativeId, setManagingInitiativeId] = useState<
    string | null
  >(null);
  const [selectedLinkProjectId, setSelectedLinkProjectId] = useState<
    string | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const scopeEpochRef = useRef(0);
  const pendingEpochRef = useRef(0);

  useEffect(() => {
    scopeEpochRef.current += 1;
    setDeletingProject(null);
    setDeletingInitiative(null);
    setManagingInitiativeId(null);
    setSelectedLinkProjectId(null);
    setActionError(null);
  }, [scopeKey]);

  useEffect(() => {
    if (isNoPermission || !canManage) {
      setDeletingProject(null);
      setDeletingInitiative(null);
      setManagingInitiativeId(null);
      setSelectedLinkProjectId(null);
      setActionError(null);
    }
  }, [isNoPermission, canManage]);

  useEffect(
    () => () => {
      scopeEpochRef.current += 1;
    },
    []
  );

  const handleError = (error: unknown) => {
    if (pendingEpochRef.current !== scopeEpochRef.current) return;
    setActionError(
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : m.commonSomethingWentWrong
    );
    onActionError?.(error);
    onLinkError?.(error);
  };

  const { isLocked, run } = useSubmitLock({
    locked: mutating,
    onError: handleError,
  });

  const tabs = useMemo<readonly TabItem<TaskPortfolioTab>[]>(
    () => [
      { key: 'projects', label: m.taskPortfolioProjectsTab },
      { key: 'initiatives', label: m.taskPortfolioInitiativesTab },
    ],
    [m.taskPortfolioInitiativesTab, m.taskPortfolioProjectsTab]
  );

  // Resolve the live initiative from current props so link/unlink updates immediately.
  const managingInitiative = useMemo(
    () => initiatives.find((item) => item.id === managingInitiativeId) ?? null,
    [initiatives, managingInitiativeId]
  );

  const availableProjectsToLink = useMemo<
    readonly SelectOption<string>[]
  >(() => {
    if (!managingInitiative) return [];
    const linkedIds = new Set(
      managingInitiative.linkedProjects.map((p) => p.id)
    );
    return projects
      .filter((p) => !linkedIds.has(p.id))
      .map((p) => ({ value: p.id, label: p.name }));
  }, [managingInitiative, projects]);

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
                setActionError(null);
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
                setActionError(null);
                setDeletingInitiative(target);
              }
            : undefined
        }
        onManageProjects={
          onLinkInitiativeProject || onUnlinkInitiativeProject
            ? (target) => {
                setActionError(null);
                setSelectedLinkProjectId(null);
                setManagingInitiativeId(target.id);
              }
            : undefined
        }
      />
    ),
    [
      canManage,
      locale,
      onDeleteInitiative,
      onEditInitiative,
      onLinkInitiativeProject,
      onUnlinkInitiativeProject,
    ]
  );

  const createAction =
    activeTab === 'projects' ? onCreateProject : onCreateInitiative;
  const createLabel =
    activeTab === 'projects'
      ? m.taskPortfolioCreateProject
      : m.taskPortfolioCreateInitiative;
  const isInitiativesTab = activeTab === 'initiatives';
  const hasSavedContent = isInitiativesTab
    ? initiatives.length > 0
    : projects.length > 0;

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

  return (
    <Screen
      title={m.taskPortfolioTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission && canManage && createAction ? (
          <IconButton
            icon="add"
            variant="primary"
            accessibilityLabel={createLabel}
            onPress={createAction}
            testID="portfolio-create-button"
          />
        ) : null
      }
    >
      {!isNoPermission ? (
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['2'],
          }}
        >
          <Tabs<TaskPortfolioTab>
            items={tabs}
            value={activeTab}
            onChange={onTabChange}
            testID="portfolio-tabs"
          />
        </View>
      ) : null}

      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={actionError ?? errorBanner}
        emptyIcon={
          isInitiativesTab ? 'git-branch-outline' : 'folder-open-outline'
        }
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: isInitiativesTab
            ? m.taskPortfolioInitiativesEmptyTitle
            : m.taskPortfolioProjectsEmptyTitle,
          emptyDescription: isInitiativesTab
            ? m.taskPortfolioInitiativesEmptyDescription
            : m.taskPortfolioProjectsEmptyDescription,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.taskPortfolioAccessDeniedTitle,
          noPermissionDescription: m.taskPortfolioAccessDeniedDescription,
        }}
      >
        {activeTab === 'projects' ? (
          <FlatList
            data={projects}
            keyExtractor={(item) => item.id}
            renderItem={renderProject}
            refreshControl={
              onRefresh ? (
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
              ) : undefined
            }
            ListEmptyComponent={
              <EmptyState
                icon="folder-open-outline"
                title={m.taskPortfolioProjectsEmptyTitle}
                description={m.taskPortfolioProjectsEmptyDescription}
              />
            }
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
            }}
          />
        ) : (
          <FlatList
            data={initiatives}
            keyExtractor={(item) => item.id}
            renderItem={renderInitiative}
            refreshControl={
              onRefresh ? (
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
              ) : undefined
            }
            ListEmptyComponent={
              <EmptyState
                icon="git-branch-outline"
                title={m.taskPortfolioInitiativesEmptyTitle}
                description={m.taskPortfolioInitiativesEmptyDescription}
              />
            }
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
            }}
          />
        )}
      </ScreenStateGate>

      {!isNoPermission && canManage ? (
        <Sheet
          visible={managingInitiative !== null}
          dismissDisabled={isLocked}
          onClose={() => {
            if (!isLocked) setManagingInitiativeId(null);
          }}
          title={managingInitiative?.name ?? m.taskPortfolioManageProjects}
          closeLabel={m.commonClose}
          testID="portfolio-manage-projects-sheet"
          footer={
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              <Button
                label={m.commonCancel}
                variant="outline"
                disabled={isLocked}
                onPress={() => setManagingInitiativeId(null)}
                style={styles.flex}
              />
              <Button
                label={m.taskPortfolioLinkProject}
                loading={isLocked}
                disabled={isLocked || !selectedLinkProjectId}
                onPress={() => {
                  if (
                    !managingInitiative ||
                    !selectedLinkProjectId ||
                    !onLinkInitiativeProject
                  ) {
                    return;
                  }
                  const initId = managingInitiative.id;
                  const projId = selectedLinkProjectId;
                  const epoch = scopeEpochRef.current;
                  pendingEpochRef.current = epoch;
                  setActionError(null);
                  run(async () => {
                    await onLinkInitiativeProject(initId, projId);
                    if (epoch !== scopeEpochRef.current) return;
                    setSelectedLinkProjectId(null);
                  });
                }}
                style={styles.flex}
                testID="portfolio-link-project-confirm"
              />
            </View>
          }
        >
          {managingInitiative ? (
            <View style={{ gap: theme.space['3'] }}>
              <Text variant="label" tone="muted">
                {m.taskPortfolioLinkedProjects}
              </Text>
              {managingInitiative.linkedProjects.length === 0 ? (
                <Text variant="body-sm" tone="muted">
                  {m.taskPortfolioNoLinkedProjects}
                </Text>
              ) : (
                managingInitiative.linkedProjects.map((proj) => (
                  <ListRow
                    key={proj.id}
                    title={proj.name}
                    divider
                    trailing={
                      onUnlinkInitiativeProject ? (
                        <IconButton
                          icon="unlink-outline"
                          disabled={isLocked}
                          accessibilityLabel={`${m.commonRemove} ${proj.name}`}
                          onPress={() => {
                            const epoch = scopeEpochRef.current;
                            pendingEpochRef.current = epoch;
                            setActionError(null);
                            run(() =>
                              onUnlinkInitiativeProject(
                                managingInitiative.id,
                                proj.id
                              )
                            );
                          }}
                          testID={`portfolio-unlink-project-${proj.id}`}
                        />
                      ) : null
                    }
                  />
                ))
              )}

              <Text variant="label" tone="muted">
                {m.taskPortfolioLinkProject}
              </Text>
              {availableProjectsToLink.length === 0 ? (
                <Text variant="body-sm" tone="muted">
                  {m.taskPortfolioAllProjectsLinked}
                </Text>
              ) : (
                <Select<string>
                  value={selectedLinkProjectId}
                  options={availableProjectsToLink}
                  placeholder={m.taskPortfolioNoAvailableProjects}
                  closeLabel={m.commonClose}
                  onChange={setSelectedLinkProjectId}
                  testID="portfolio-link-project-select"
                />
              )}
            </View>
          ) : null}
        </Sheet>
      ) : null}

      <Dialog
        visible={!isNoPermission && deletingProject !== null && canManage}
        title={m.taskPortfolioDeleteProject}
        description={deleteProjectDescription}
        confirmLabel={m.taskPortfolioDeleteProject}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={isLocked}
        onCancel={() => {
          if (!isLocked) setDeletingProject(null);
        }}
        onConfirm={() => {
          const target = deletingProject;
          if (!target || !onDeleteProject) return;
          const epoch = scopeEpochRef.current;
          pendingEpochRef.current = epoch;
          setActionError(null);
          run(async () => {
            await onDeleteProject(target);
            if (epoch !== scopeEpochRef.current) return;
            setDeletingProject(null);
          });
        }}
        testID="portfolio-delete-project-dialog"
      >
        {actionError ? (
          <Banner
            tone="error"
            title={actionError}
            testID="portfolio-delete-project-error"
          />
        ) : null}
      </Dialog>

      <Dialog
        visible={!isNoPermission && deletingInitiative !== null && canManage}
        title={m.taskPortfolioDeleteInitiative}
        description={deleteInitiativeDescription}
        confirmLabel={m.taskPortfolioDeleteInitiative}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={isLocked}
        onCancel={() => {
          if (!isLocked) setDeletingInitiative(null);
        }}
        onConfirm={() => {
          const target = deletingInitiative;
          if (!target || !onDeleteInitiative) return;
          const epoch = scopeEpochRef.current;
          pendingEpochRef.current = epoch;
          setActionError(null);
          run(async () => {
            await onDeleteInitiative(target);
            if (epoch !== scopeEpochRef.current) return;
            setDeletingInitiative(null);
          });
        }}
        testID="portfolio-delete-initiative-dialog"
      >
        {actionError ? (
          <Banner
            tone="error"
            title={actionError}
            testID="portfolio-delete-initiative-error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', alignItems: 'center' },
});
