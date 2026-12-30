import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { useSubmitLock, useTheme, type ScreenStatus } from '../../ui';
import type { MailLabelRecord, MailSystemFolderKey } from './organizeTypes';
import { MailBulkOverflowSheet } from './MailBulkOverflowSheet';
import { MailBulkBanners, MailBulkInactiveState } from './MailBulkStateViews';
import { MailBulkToolbar } from './MailBulkToolbar';
import { MailLabelPickerSheet } from './MailLabelPickerSheet';
import { MailSnoozeSheet } from './MailSnoozeSheet';
import {
  executeBulkInChunks,
  filterEditableCustomLabels,
  formatBulkOutcomeNotice,
  intersectLoadedIds,
  isSelectableItemUnread,
  MAIL_BULK_MAX_CHUNK_SIZE,
  sanitizeMailError,
  selectionMatchesSnapshot,
  selectLoadedByPreset,
  type MailBulkOutcomeNotice,
} from './restHelpers';
import type {
  MailBulkAction,
  MailBulkExecutionSummary,
  MailBulkSelectPreset,
  MailBulkStepExecutor,
  MailBulkTargetKind,
  MailLabelChange,
  MailLabelTarget,
  MailSelectableItem,
} from './restTypes';

export interface MailBulkActionBarProps {
  /** Account + workspace scope key; changing it clears selection and ignores late steps. */
  scopeKey: string;
  mailboxId: string | null;
  /** Person's IANA time zone (required, no default) forwarded to the snooze sheet. */
  timeZone: string;
  systemFolder: MailSystemFolderKey;
  customFolderId?: string | null;
  labelId?: string | null;
  searchQuery: string;
  targetKind: MailBulkTargetKind;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Currently loaded list items; unloaded messages are never selected or sent. */
  items: readonly MailSelectableItem[];
  selectedIds: readonly string[];
  labels?: readonly MailLabelRecord[];
  /** Verified permission to select and mutate items (`_canSelect` in Flutter). */
  canSelect?: boolean;
  /** Verified permission to add or remove labels (`owner`, `admin`, or `sender`). */
  canEditLabels?: boolean;
  readOnlySnapshot?: boolean;
  /** Optional clock provider passed to the snooze picker for deterministic tests. */
  nowProvider?: () => Date;
  onSelectionChange: (nextSelectedIds: string[]) => void;
  onExecuteBulkStep: MailBulkStepExecutor;
  onActionComplete?: (summary: MailBulkExecutionSummary) => void;
  onRetry?: () => void;
}

export function MailBulkActionBar({
  scopeKey,
  mailboxId,
  timeZone,
  systemFolder,
  customFolderId = null,
  labelId = null,
  searchQuery,
  targetKind,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  items,
  selectedIds,
  labels = [],
  canSelect = false,
  canEditLabels = false,
  readOnlySnapshot = false,
  nowProvider,
  onSelectionChange,
  onExecuteBulkStep,
  onActionComplete,
  onRetry,
}: MailBulkActionBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const contextKey = `${scopeKey}|${mailboxId ?? ''}|${systemFolder}|${customFolderId ?? ''}|${labelId ?? ''}|${searchQuery}`;
  const activeContextRef = useRef(contextKey);
  const previousContextRef = useRef(contextKey);
  const operationGenRef = useRef(0);
  const selectedIdsRef = useRef(selectedIds);
  const onSelectionChangeRef = useRef(onSelectionChange);
  const menuSnapshotRef = useRef<string[] | null>(null);
  const snoozeSnapshotRef = useRef<string[] | null>(null);
  const labelsSnapshotRef = useRef<string[] | null>(null);
  const labelsRunningRef = useRef(false);
  activeContextRef.current = contextKey;
  selectedIdsRef.current = selectedIds;
  onSelectionChangeRef.current = onSelectionChange;

  const [menuOpen, setMenuOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [labelsRunning, setLabelsRunning] = useState(false);
  const [outcome, setOutcome] = useState<MailBulkOutcomeNotice | null>(null);

  const actionLock = useSubmitLock({ locked: labelsRunning });

  useEffect(() => {
    if (previousContextRef.current === contextKey) return;
    previousContextRef.current = contextKey;
    operationGenRef.current += 1;
    menuSnapshotRef.current = null;
    snoozeSnapshotRef.current = null;
    labelsSnapshotRef.current = null;
    setMenuOpen(false);
    setSnoozeOpen(false);
    setLabelsOpen(false);
    setOutcome(null);
    if (selectedIdsRef.current.length > 0) {
      onSelectionChangeRef.current([]);
    }
  }, [contextKey]);

  const loadedSelectedIds = useMemo(
    () => intersectLoadedIds(selectedIds, items),
    [items, selectedIds]
  );
  const loadedSelectedIdsRef = useRef(loadedSelectedIds);
  loadedSelectedIdsRef.current = loadedSelectedIds;

  const chosenItems = useMemo(() => {
    const selectedSet = new Set(loadedSelectedIds);
    return items.filter((item) => selectedSet.has(item.id));
  }, [items, loadedSelectedIds]);

  const editableCustomLabels = useMemo(
    () => filterEditableCustomLabels(labels),
    [labels]
  );

  const labelTargets: MailLabelTarget[] = useMemo(
    () =>
      chosenItems.map((item) => ({
        id: item.id,
        labelIds: item.labelIds ?? [],
      })),
    [chosenItems]
  );

  const selectionAllowed =
    status === 'ready' &&
    canSelect &&
    !readOnlySnapshot &&
    mailboxId !== null &&
    systemFolder !== 'drafts';

  const runBulkAction = useCallback(
    (
      action: MailBulkAction,
      options?: {
        snoozedUntil?: string;
        labelId?: string;
        expectedIds?: readonly string[] | null;
      }
    ) => {
      if (
        !selectionAllowed ||
        actionLock.isLocked ||
        labelsRunningRef.current
      ) {
        return;
      }
      const liveIds = loadedSelectedIdsRef.current;
      if (
        options?.expectedIds !== undefined &&
        !selectionMatchesSnapshot(options.expectedIds, liveIds)
      ) {
        setMenuOpen(false);
        setSnoozeOpen(false);
        return;
      }
      const idsToRun = options?.expectedIds
        ? [...options.expectedIds]
        : [...liveIds];
      if (idsToRun.length === 0) return;

      const opContext = activeContextRef.current;
      const opGen = ++operationGenRef.current;
      setMenuOpen(false);
      setOutcome(null);

      actionLock.run(async () => {
        const summary = await executeBulkInChunks({
          ids: idsToRun,
          action,
          targetKind,
          snoozedUntil: options?.snoozedUntil,
          labelId: options?.labelId,
          chunkSize: MAIL_BULK_MAX_CHUNK_SIZE,
          executeStep: onExecuteBulkStep,
          isCurrent: () =>
            activeContextRef.current === opContext &&
            operationGenRef.current === opGen,
        });

        if (
          summary.cancelled ||
          activeContextRef.current !== opContext ||
          operationGenRef.current !== opGen
        ) {
          return;
        }

        setOutcome(formatBulkOutcomeNotice(summary, m, locale));
        onSelectionChange([...summary.failedIds]);
        onActionComplete?.(summary);
      });
    },
    [
      actionLock,
      locale,
      m,
      onActionComplete,
      onExecuteBulkStep,
      onSelectionChange,
      selectionAllowed,
      targetKind,
    ]
  );

  const handleApplyLabelChanges = useCallback(
    async (changes: readonly MailLabelChange[]) => {
      const snapshot = labelsSnapshotRef.current;
      if (!selectionMatchesSnapshot(snapshot, loadedSelectedIdsRef.current)) {
        labelsSnapshotRef.current = null;
        setLabelsOpen(false);
        return;
      }
      if (
        !selectionAllowed ||
        !canEditLabels ||
        !snapshot ||
        changes.length === 0 ||
        actionLock.isLocked ||
        labelsRunningRef.current
      ) {
        return;
      }
      const opContext = activeContextRef.current;
      const opGen = ++operationGenRef.current;
      const idsToRun = [...snapshot];
      const failedSet = new Set<string>();
      const isCurrent = () =>
        activeContextRef.current === opContext &&
        operationGenRef.current === opGen;

      labelsRunningRef.current = true;
      setLabelsRunning(true);
      try {
        for (const change of changes) {
          const stepSummary = await executeBulkInChunks({
            ids: idsToRun,
            action: change.action,
            targetKind,
            labelId: change.labelId,
            chunkSize: MAIL_BULK_MAX_CHUNK_SIZE,
            executeStep: onExecuteBulkStep,
            isCurrent,
          });
          if (stepSummary.cancelled || !isCurrent()) return;
          for (const failedId of stepSummary.failedIds) {
            failedSet.add(failedId);
          }
        }
        if (!isCurrent()) return;
        const failedIds = idsToRun.filter((id) => failedSet.has(id));
        const summary: MailBulkExecutionSummary = {
          action: changes[0]?.action ?? 'add_label',
          total: idsToRun.length,
          succeededCount: idsToRun.length - failedIds.length,
          failedIds,
          cancelled: false,
        };
        setOutcome(formatBulkOutcomeNotice(summary, m, locale));
        onSelectionChange(failedIds);
        onActionComplete?.(summary);
      } finally {
        labelsRunningRef.current = false;
        setLabelsRunning(false);
      }
    },
    [
      actionLock.isLocked,
      canEditLabels,
      locale,
      m,
      onActionComplete,
      onExecuteBulkStep,
      onSelectionChange,
      selectionAllowed,
      targetKind,
    ]
  );

  const handleSelectPreset = (preset: MailBulkSelectPreset) => {
    if (!selectionAllowed || actionLock.isLocked) return;
    setMenuOpen(false);
    setOutcome(null);
    onSelectionChange(selectLoadedByPreset(items, preset));
  };

  const safeErrorBanner = errorBanner
    ? sanitizeMailError(errorBanner, m.mailActionFailed)
    : null;

  if (
    status === 'no-permission' ||
    status === 'loading' ||
    status === 'error' ||
    systemFolder === 'drafts' ||
    !selectionAllowed ||
    loadedSelectedIds.length === 0
  ) {
    return (
      <MailBulkInactiveState
        status={status}
        systemFolder={systemFolder}
        selectionAllowed={selectionAllowed}
        safeErrorBanner={safeErrorBanner}
        outcome={outcome}
        m={m}
        onDismissOutcome={() => setOutcome(null)}
        onRetry={onRetry}
      />
    );
  }

  const allRead = !chosenItems.some(isSelectableItemUnread);
  const allStarred =
    chosenItems.length > 0 &&
    chosenItems.every((item) => item.starred === true);
  const hasAnyRead = chosenItems.some((item) => !isSelectableItemUnread(item));
  const hasAnyStarred = chosenItems.some((item) => item.starred === true);
  const isRestore = systemFolder === 'archive' || systemFolder === 'trash';
  const selectionLabel = formatMessage(
    m.mailSelectionCount,
    { count: loadedSelectedIds.length },
    locale
  );
  const controlsDisabled = actionLock.isLocked;

  return (
    <View
      testID="mail-bulk-container"
      style={{
        paddingHorizontal: theme.mobile.gutter,
        paddingVertical: theme.space['2'],
        gap: theme.space['2'],
      }}
    >
      <MailBulkBanners
        offline={offline}
        safeErrorBanner={safeErrorBanner}
        outcome={outcome}
        m={m}
        onDismissOutcome={() => setOutcome(null)}
      />

      <MailBulkToolbar
        selectionLabel={selectionLabel}
        systemFolder={systemFolder}
        isRestore={isRestore}
        allRead={allRead}
        allStarred={allStarred}
        controlsDisabled={controlsDisabled}
        m={m}
        onClearSelection={() => {
          setOutcome(null);
          onSelectionChange([]);
        }}
        onRunAction={(action) => runBulkAction(action)}
        onOpenMenu={() => {
          menuSnapshotRef.current = [...loadedSelectedIdsRef.current];
          setMenuOpen(true);
        }}
      />

      <MailBulkOverflowSheet
        visible={menuOpen}
        title={selectionLabel}
        systemFolder={systemFolder}
        targetKind={targetKind}
        hasCustomLabels={editableCustomLabels.length > 0}
        canEditLabels={canEditLabels}
        allRead={allRead}
        hasAnyRead={hasAnyRead}
        allStarred={allStarred}
        hasAnyStarred={hasAnyStarred}
        disabled={controlsDisabled}
        m={m}
        onSelectPreset={handleSelectPreset}
        onOpenLabels={() => {
          const snapshot = menuSnapshotRef.current;
          menuSnapshotRef.current = null;
          setMenuOpen(false);
          if (
            !selectionMatchesSnapshot(snapshot, loadedSelectedIdsRef.current)
          ) {
            return;
          }
          labelsSnapshotRef.current = [...snapshot!];
          setLabelsOpen(true);
        }}
        onOpenSnooze={() => {
          const snapshot = menuSnapshotRef.current;
          menuSnapshotRef.current = null;
          setMenuOpen(false);
          if (
            !selectionMatchesSnapshot(snapshot, loadedSelectedIdsRef.current)
          ) {
            return;
          }
          snoozeSnapshotRef.current = [...snapshot!];
          setSnoozeOpen(true);
        }}
        onRunAction={(action) => {
          const snapshot = menuSnapshotRef.current;
          menuSnapshotRef.current = null;
          runBulkAction(action, { expectedIds: snapshot });
        }}
        onClose={() => {
          menuSnapshotRef.current = null;
          setMenuOpen(false);
        }}
      />

      <MailSnoozeSheet
        scopeKey={scopeKey}
        mailboxId={mailboxId ?? ''}
        timeZone={timeZone}
        visible={snoozeOpen}
        status={status}
        offline={offline}
        canSnooze={selectionAllowed && !controlsDisabled}
        locale={locale}
        nowProvider={nowProvider}
        onSelectDeadline={(snoozedUntil) => {
          const snapshot = snoozeSnapshotRef.current;
          snoozeSnapshotRef.current = null;
          runBulkAction('snooze', { snoozedUntil, expectedIds: snapshot });
        }}
        onRetry={onRetry}
        onClose={() => {
          snoozeSnapshotRef.current = null;
          setSnoozeOpen(false);
        }}
      />

      <MailLabelPickerSheet
        scopeKey={scopeKey}
        mailboxId={mailboxId ?? ''}
        visible={labelsOpen}
        status={status}
        offline={offline}
        locale={locale}
        labels={labels}
        targets={labelTargets}
        canEditLabels={canEditLabels && selectionAllowed && !controlsDisabled}
        readOnlySnapshot={readOnlySnapshot}
        onApplyChanges={handleApplyLabelChanges}
        onRetry={onRetry}
        onClose={() => {
          labelsSnapshotRef.current = null;
          setLabelsOpen(false);
        }}
      />
    </View>
  );
}
