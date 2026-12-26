import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  DateField,
  Dialog,
  Screen,
  ScreenStateGate,
  Select,
  Switch,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import {
  projectHealthLabel,
  projectPriorityLabel,
  projectStatusLabel,
} from './TaskPortfolioCards';
import {
  clampEndDateToStart,
  clampPickedEndDate,
  formatPortfolioDate,
  resolveValidLeadId,
  type TaskPortfolioUserOption,
  type TaskProjectDraft,
  type TaskProjectHealth,
  type TaskProjectPriority,
  type TaskProjectStatus,
  type TaskProjectSummary,
} from './types';

export interface TaskProjectFormScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it resets all form state and ignores late answers. */
  scopeKey: string;
  canManage?: boolean;
  initialProject?: TaskProjectSummary | null;
  workspaceUsers?: readonly TaskPortfolioUserOption[];
  saving?: boolean;
  onSave: (draft: TaskProjectDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onPickDate?: (
    field: 'startDate' | 'endDate',
    current: string | null,
    apply: (isoDate: string) => void
  ) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface ProjectDraftState {
  name: string;
  description: string;
  projectStatus: TaskProjectStatus;
  priority: TaskProjectPriority;
  healthStatus: TaskProjectHealth | null;
  leadId: string | null;
  startDate: string | null;
  endDate: string | null;
  archived: boolean;
}

const KNOWN_PROJECT_KEYS = new Set([
  'id',
  'name',
  'description',
  'status',
  'priority',
  'healthStatus',
  'leadId',
  'lead',
  'startDate',
  'endDate',
  'archived',
  'tasksCount',
  'completedTasksCount',
  'linkedTasks',
]);

function extractHiddenProjectFields(
  project?: TaskProjectSummary | null
): Record<string, unknown> {
  if (!project) return {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(project)) {
    if (!KNOWN_PROJECT_KEYS.has(key) && value !== undefined) {
      extra[key] = value;
    }
  }
  return extra;
}

const PROJECT_STATUSES: readonly TaskProjectStatus[] = [
  'active',
  'backlog',
  'planned',
  'in_progress',
  'in_review',
  'in_testing',
  'completed',
  'cancelled',
  'on_hold',
];

const PROJECT_PRIORITIES: readonly TaskProjectPriority[] = [
  'critical',
  'high',
  'normal',
  'low',
];

const PROJECT_HEALTHS: readonly TaskProjectHealth[] = [
  'on_track',
  'at_risk',
  'off_track',
];

function buildSourceProject(
  project: TaskProjectSummary | null | undefined,
  users: readonly TaskPortfolioUserOption[]
): ProjectDraftState {
  const initialLead =
    users.length > 0
      ? resolveValidLeadId(project?.leadId, users)
      : (project?.leadId ?? null);
  return {
    name: project?.name ?? '',
    description: project?.description ?? '',
    projectStatus: project?.status ?? 'active',
    priority: project?.priority ?? 'normal',
    healthStatus: project?.healthStatus ?? null,
    leadId: initialLead,
    startDate: project?.startDate ?? null,
    endDate: project?.endDate ?? null,
    archived: project?.archived ?? false,
  };
}

function projectDraftsEqual(
  a: ProjectDraftState,
  b: ProjectDraftState
): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
    a.projectStatus === b.projectStatus &&
    a.priority === b.priority &&
    a.healthStatus === b.healthStatus &&
    a.leadId === b.leadId &&
    a.startDate === b.startDate &&
    a.endDate === b.endDate &&
    a.archived === b.archived
  );
}

export function TaskProjectFormScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey,
  canManage = true,
  initialProject,
  workspaceUsers = [],
  saving = false,
  onSave,
  onSaveError,
  onPickDate,
  onRetry,
  onBack,
}: TaskProjectFormScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isEditing = Boolean(initialProject);
  const isNoPermission = status === 'no-permission';

  const sourceDraft = useMemo(
    () => buildSourceProject(initialProject, workspaceUsers),
    [initialProject, workspaceUsers]
  );
  const identity = `${scopeKey}::${initialProject?.id ?? 'new'}`;

  const { values, isDirty, setValues, updateField, reset } =
    useHydratedDraft<ProjectDraftState>({
      source: sourceDraft,
      ready: status !== 'loading',
      identity,
      isEqual: projectDraftsEqual,
    });

  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const epochRef = useRef(0);
  const pendingEpochRef = useRef(0);
  const latestValuesRef = useRef(values);
  latestValuesRef.current = values;
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;
  const statusRef = useRef(status);
  statusRef.current = status;
  const hasWorkspaceUsersRef = useRef(workspaceUsers.length > 0);
  hasWorkspaceUsersRef.current = workspaceUsers.length > 0;
  const leadTouchedRef = useRef(false);
  const leadHydratedForIdentityRef = useRef<string | null>(
    workspaceUsers.length > 0 ? identity : null
  );

  useEffect(() => {
    epochRef.current += 1;
    setNameError(null);
    setSubmitError(null);
    setConfirmDiscardOpen(false);
    leadTouchedRef.current = false;
    leadHydratedForIdentityRef.current = hasWorkspaceUsersRef.current
      ? identity
      : null;
    if (statusRef.current === 'loading') {
      reset(buildSourceProject(null, []));
    }
  }, [identity, reset]);

  useEffect(() => {
    if (isNoPermission || !canManage) {
      setConfirmDiscardOpen(false);
    }
  }, [isNoPermission, canManage]);

  useEffect(
    () => () => {
      epochRef.current += 1;
    },
    []
  );

  // Hydrate leadId separately once workspaceUsers arrives so late user lists never drop an existing lead.
  useEffect(() => {
    if (
      !initialProject ||
      workspaceUsers.length === 0 ||
      leadTouchedRef.current ||
      leadHydratedForIdentityRef.current === identity
    ) {
      return;
    }
    leadHydratedForIdentityRef.current = identity;
    const resolved = resolveValidLeadId(initialProject.leadId, workspaceUsers);
    if (!isDirtyRef.current) {
      reset({ ...latestValuesRef.current, leadId: resolved });
      return;
    }
    setValues((prev) => ({ ...prev, leadId: resolved }));
  }, [identity, initialProject, reset, setValues, workspaceUsers]);

  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: (error) => {
      if (pendingEpochRef.current !== epochRef.current) return;
      setSubmitError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onSaveError?.(error);
    },
  });

  const handleBack = useCallback(() => {
    if (!onBack || isLocked) return;
    if (confirmDiscardOpen) {
      setConfirmDiscardOpen(false);
      return;
    }
    if (!isNoPermission && canManage && isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  }, [
    canManage,
    confirmDiscardOpen,
    isDirty,
    isLocked,
    isNoPermission,
    onBack,
  ]);

  useEffect(() => {
    if (!onBack || confirmDiscardOpen) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (isLocked) return true;
        if (!isNoPermission && canManage && isDirty) {
          setConfirmDiscardOpen(true);
          return true;
        }
        onBack();
        return true;
      }
    );
    return () => subscription.remove();
  }, [
    canManage,
    confirmDiscardOpen,
    isDirty,
    isLocked,
    isNoPermission,
    onBack,
  ]);

  const statusOptions = useMemo<readonly SelectOption<TaskProjectStatus>[]>(
    () =>
      PROJECT_STATUSES.map((value) => ({
        value,
        label: projectStatusLabel(locale, value),
      })),
    [locale]
  );

  const priorityOptions = useMemo<readonly SelectOption<TaskProjectPriority>[]>(
    () =>
      PROJECT_PRIORITIES.map((value) => ({
        value,
        label: projectPriorityLabel(locale, value),
      })),
    [locale]
  );

  const healthOptions = useMemo<readonly SelectOption<TaskProjectHealth>[]>(
    () =>
      PROJECT_HEALTHS.map((value) => ({
        value,
        label: projectHealthLabel(locale, value).label,
      })),
    [locale]
  );

  const leadOptions = useMemo<readonly SelectOption<string>[]>(
    () => workspaceUsers.map((u) => ({ value: u.id, label: u.displayName })),
    [workspaceUsers]
  );

  const handleSave = () => {
    if (!canManage || isNoPermission) return;
    setSubmitError(null);
    const submitted = latestValuesRef.current;
    const trimmedName = submitted.name.trim();
    if (trimmedName.length === 0) {
      setNameError(m.taskPortfolioProjectNameRequired);
      return;
    }
    setNameError(null);
    const trimmedDescription = submitted.description.trim();
    const normalizedDescription =
      trimmedDescription.length > 0 ? trimmedDescription : null;
    const normalizedEndDate = clampPickedEndDate(
      submitted.startDate,
      submitted.endDate
    );

    const hiddenFields = extractHiddenProjectFields(initialProject);
    const epoch = epochRef.current;
    pendingEpochRef.current = epoch;
    run(async () => {
      await onSave({
        ...hiddenFields,
        id: initialProject?.id,
        name: trimmedName,
        description: normalizedDescription,
        status: isEditing ? submitted.projectStatus : null,
        priority: isEditing ? submitted.priority : null,
        healthStatus: isEditing ? submitted.healthStatus : null,
        leadId: isEditing ? submitted.leadId : null,
        startDate: isEditing ? submitted.startDate : null,
        endDate: isEditing ? normalizedEndDate : null,
        archived: isEditing ? submitted.archived : null,
      });
      if (epoch !== epochRef.current) return;
      if (projectDraftsEqual(latestValuesRef.current, submitted)) {
        reset(submitted);
      }
    });
  };

  return (
    <Screen
      title={
        isNoPermission
          ? m.taskPortfolioTitle
          : isEditing
            ? m.taskPortfolioEditProject
            : m.taskPortfolioCreateProject
      }
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={initialProject != null}
        errorBanner={submitError ?? errorBanner}
        emptyIcon="folder-open-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.taskPortfolioProjectsEmptyTitle,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.taskPortfolioAccessDeniedTitle,
          noPermissionDescription: m.taskPortfolioAccessDeniedDescription,
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['3'],
          }}
        >
          <TextField
            label={m.taskPortfolioProjectName}
            value={values.name}
            editable={canManage}
            onChangeText={(next) => updateField('name', next)}
            placeholder={m.taskPortfolioProjectName}
            errorText={nameError ?? undefined}
            testID="project-form-name"
          />

          <TextArea
            label={m.financeDescription}
            value={values.description}
            editable={canManage}
            onChangeText={(next) => updateField('description', next)}
            placeholder={m.taskPortfolioProjectDescriptionHint}
            testID="project-form-description"
          />

          {isEditing ? (
            <>
              <Select<TaskProjectStatus>
                label={m.taskPortfolioProjectStatus}
                value={values.projectStatus}
                options={statusOptions}
                placeholder={m.taskPortfolioProjectStatusActive}
                closeLabel={m.commonClose}
                disabled={!canManage}
                onChange={(next) => updateField('projectStatus', next)}
                testID="project-form-status"
              />

              <Select<TaskProjectPriority>
                label={m.taskPortfolioProjectPriority}
                value={values.priority}
                options={priorityOptions}
                placeholder={m.taskPortfolioProjectPriorityNormal}
                closeLabel={m.commonClose}
                disabled={!canManage}
                onChange={(next) => updateField('priority', next)}
                testID="project-form-priority"
              />

              <View style={{ gap: theme.space['1'] }}>
                <Select<TaskProjectHealth>
                  label={m.taskPortfolioProjectHealth}
                  value={values.healthStatus}
                  options={healthOptions}
                  placeholder={m.taskPortfolioProjectNoHealth}
                  closeLabel={m.commonClose}
                  disabled={!canManage}
                  onChange={(next) => updateField('healthStatus', next)}
                  testID="project-form-health"
                />
                {values.healthStatus && canManage ? (
                  <Button
                    label={m.taskPortfolioClearSelection}
                    variant="ghost"
                    size="sm"
                    onPress={() => updateField('healthStatus', null)}
                    testID="project-form-clear-health"
                  />
                ) : null}
              </View>

              <View style={{ gap: theme.space['1'] }}>
                <Select<string>
                  label={m.taskPortfolioProjectLead}
                  value={values.leadId}
                  options={leadOptions}
                  placeholder={m.taskPortfolioProjectNoLead}
                  closeLabel={m.commonClose}
                  disabled={!canManage}
                  onChange={(next) => {
                    leadTouchedRef.current = true;
                    updateField('leadId', next);
                  }}
                  testID="project-form-lead"
                />
                {values.leadId && canManage ? (
                  <Button
                    label={m.taskPortfolioClearSelection}
                    variant="ghost"
                    size="sm"
                    onPress={() => {
                      leadTouchedRef.current = true;
                      updateField('leadId', null);
                    }}
                    testID="project-form-clear-lead"
                  />
                ) : null}
              </View>

              <View style={{ gap: theme.space['1'] }}>
                <DateField
                  label={m.taskPortfolioProjectStartDate}
                  value={formatPortfolioDate(values.startDate, locale)}
                  placeholder={m.taskPortfolioPickDate}
                  disabled={!canManage}
                  onPress={() => {
                    const epoch = epochRef.current;
                    onPickDate?.('startDate', values.startDate, (nextStart) => {
                      if (epoch !== epochRef.current) return;
                      setValues((prev) => ({
                        ...prev,
                        startDate: nextStart,
                        endDate: clampEndDateToStart(nextStart, prev.endDate),
                      }));
                    });
                  }}
                  testID="project-form-start-date"
                />
                {values.startDate && canManage ? (
                  <Button
                    label={m.taskPortfolioClearSelection}
                    variant="ghost"
                    size="sm"
                    onPress={() => updateField('startDate', null)}
                    testID="project-form-clear-start-date"
                  />
                ) : null}
              </View>

              <View style={{ gap: theme.space['1'] }}>
                <DateField
                  label={m.taskPortfolioProjectEndDate}
                  value={formatPortfolioDate(values.endDate, locale)}
                  placeholder={m.taskPortfolioPickDate}
                  disabled={!canManage}
                  onPress={() => {
                    const epoch = epochRef.current;
                    onPickDate?.('endDate', values.endDate, (nextEnd) => {
                      if (epoch !== epochRef.current) return;
                      setValues((prev) => ({
                        ...prev,
                        endDate: clampPickedEndDate(prev.startDate, nextEnd),
                      }));
                    });
                  }}
                  testID="project-form-end-date"
                />
                {values.endDate && canManage ? (
                  <Button
                    label={m.taskPortfolioClearSelection}
                    variant="ghost"
                    size="sm"
                    onPress={() => updateField('endDate', null)}
                    testID="project-form-clear-end-date"
                  />
                ) : null}
              </View>

              <Card>
                <Switch
                  label={m.taskPortfolioProjectArchived}
                  description={m.taskPortfolioProjectArchivedHint}
                  value={values.archived}
                  disabled={!canManage}
                  onValueChange={(next) => updateField('archived', next)}
                  testID="project-form-archived"
                />
              </Card>
            </>
          ) : null}

          {canManage ? (
            <Button
              label={isEditing ? m.timerSave : m.taskPortfolioCreateProject}
              loading={isLocked}
              disabled={isLocked}
              onPress={handleSave}
              fullWidth
              testID="project-form-save"
            />
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      <Dialog
        visible={confirmDiscardOpen && !isNoPermission && canManage}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          reset(sourceDraft);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="project-form-discard-dialog"
      />
    </Screen>
  );
}
