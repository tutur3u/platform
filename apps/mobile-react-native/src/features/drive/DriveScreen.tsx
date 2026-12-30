import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  EmptyState,
  Screen,
  ScreenStateGate,
  SearchField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { DriveEntryMenus } from './DriveEntryMenus';
import { DriveEntryRow } from './DriveEntryRow';
import { DriveHeaderActions } from './DriveHeaderActions';
import {
  DriveMovePickerSheet,
  DriveMoveSummarySheet,
  DriveNameSheet,
  DriveSortSheet,
  DriveUsageSheet,
} from './DriveSheets';
import {
  driveChildPath,
  driveFolderBasename,
  driveParentPath,
  MAX_DRIVE_MOVE_ENTRIES,
  type DriveAnalytics,
  type DriveEntry,
  type DriveMoveItemResult,
  type DriveSortOption,
  type DriveViewMode,
} from './types';

export interface DriveScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  scopeKey?: string;
  workspaceId: string;
  currentPath: string;
  entries: readonly DriveEntry[];
  searchQuery: string;
  onSearchChange: (query: string) => void;
  sortBy: DriveSortOption;
  onSortChange: (sort: DriveSortOption) => void;
  viewMode: DriveViewMode;
  onViewModeChange: (mode: DriveViewMode) => void;
  canManageDrive?: boolean;
  analytics?: DriveAnalytics | null;
  analyticsLoading?: boolean;
  moveBrowsePath?: string;
  moveBrowseFolders?: readonly DriveEntry[];
  moveBrowseLoading?: boolean;
  moveBrowseError?: string | null;
  moveBrowseHasMore?: boolean;
  moveBrowseLoadingMore?: boolean;
  moveSummaryResults?: readonly DriveMoveItemResult[] | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  saving?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onNavigatePath: (path: string) => void;
  onOpenEntry: (entry: DriveEntry) => void;
  onCreateFolder?: (name: string) => void | Promise<void>;
  onUploadFiles?: () => void;
  onRenameEntry?: (entry: DriveEntry, nextName: string) => void | Promise<void>;
  onDeleteEntries?: (entries: readonly DriveEntry[]) => void | Promise<void>;
  onMoveBrowsePathChange?: (path: string) => void;
  onMoveBrowseRetry?: () => void;
  onMoveBrowseLoadMore?: () => void;
  onMoveEntries?: (
    entries: readonly DriveEntry[],
    destinationPath: string
  ) => void | Promise<void>;
  onCloseMoveSummary?: () => void;
  onCopyPath?: (fullPath: string) => void;
  onShareEntry?: (entry: DriveEntry) => void;
  onOpenExternal?: (entry: DriveEntry) => void;
  onExportLinks?: (entry: DriveEntry) => void;
  onLoadMore?: () => void;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

export function DriveScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey = 'default',
  workspaceId,
  currentPath,
  entries,
  searchQuery,
  onSearchChange,
  sortBy,
  onSortChange,
  viewMode,
  onViewModeChange,
  canManageDrive = false,
  analytics = null,
  analyticsLoading = false,
  moveBrowsePath = '',
  moveBrowseFolders = [],
  moveBrowseLoading = false,
  moveBrowseError = null,
  moveBrowseHasMore = false,
  moveBrowseLoadingMore = false,
  moveSummaryResults = null,
  hasMore = false,
  loadingMore = false,
  saving = false,
  refreshing = false,
  onRefresh,
  onNavigatePath,
  onOpenEntry,
  onCreateFolder,
  onUploadFiles,
  onRenameEntry,
  onDeleteEntries,
  onMoveBrowsePathChange,
  onMoveBrowseRetry,
  onMoveBrowseLoadMore,
  onMoveEntries,
  onCloseMoveSummary,
  onCopyPath,
  onShareEntry,
  onOpenExternal,
  onExportLinks,
  onLoadMore,
  onActionError,
  onRetry,
  onBack,
}: DriveScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [selectedNames, setSelectedNames] = useState<readonly string[]>([]);
  const [sortOpen, setSortOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [breadcrumbsOpen, setBreadcrumbsOpen] = useState(false);
  const [menuEntry, setMenuEntry] = useState<DriveEntry | null>(null);
  const [renamingEntry, setRenamingEntry] = useState<DriveEntry | null>(null);
  const [deletingEntries, setDeletingEntries] = useState<readonly DriveEntry[]>(
    []
  );
  const [movingEntries, setMovingEntries] = useState<readonly DriveEntry[]>([]);
  const [moveLimitError, setMoveLimitError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);

  // Clear selection when navigating folders or switching account/workspace scope.
  useEffect(() => {
    setSelectedNames([]);
    setMoveLimitError(null);
  }, [currentPath, scopeKey]);

  useEffect(() => {
    setSortOpen(false);
    setUsageOpen(false);
    setCreateMenuOpen(false);
    setCreateFolderOpen(false);
    setBreadcrumbsOpen(false);
    setMenuEntry(null);
    setRenamingEntry(null);
    setDeletingEntries([]);
    setMovingEntries([]);
    setDeleteError(null);
    setMoveError(null);
  }, [scopeKey]);

  useEffect(() => {
    if (!isNoPermission) return;
    setSelectedNames([]);
    setSortOpen(false);
    setUsageOpen(false);
    setCreateMenuOpen(false);
    setCreateFolderOpen(false);
    setBreadcrumbsOpen(false);
    setMenuEntry(null);
    setRenamingEntry(null);
    setDeletingEntries([]);
    setMovingEntries([]);
    setMoveLimitError(null);
    setDeleteError(null);
    setMoveError(null);
  }, [isNoPermission]);

  const { isLocked: isDeleting, run: runDelete } = useSubmitLock({
    locked: saving,
    onError: (error) => {
      setDeleteError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onActionError?.(error);
    },
  });

  const { isLocked: isMoving, run: runMove } = useSubmitLock({
    locked: saving,
    onError: (error) => {
      setMoveError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onActionError?.(error);
    },
  });

  const selecting = selectedNames.length > 0;
  const selectedSet = useMemo(() => new Set(selectedNames), [selectedNames]);
  const selectedEntryList = useMemo(
    () => entries.filter((e) => selectedSet.has(e.name)),
    [entries, selectedSet]
  );

  const toggleSelect = useCallback((entry: DriveEntry) => {
    setMoveLimitError(null);
    setSelectedNames((prev) =>
      prev.includes(entry.name)
        ? prev.filter((n) => n !== entry.name)
        : [...prev, entry.name]
    );
  }, []);

  const handleBack = () => {
    if (isNoPermission) {
      onBack?.();
      return;
    }
    if (selecting) {
      setSelectedNames([]);
      setMoveLimitError(null);
      return;
    }
    if (currentPath.trim().length > 0) {
      onNavigatePath(driveParentPath(currentPath));
      return;
    }
    onBack?.();
  };

  const startMove = useCallback(
    (targets: readonly DriveEntry[]) => {
      if (!canManageDrive || targets.length === 0) return;
      if (targets.length > MAX_DRIVE_MOVE_ENTRIES) {
        setMoveLimitError(
          formatMessage(
            m.driveMoveLimit,
            { limit: MAX_DRIVE_MOVE_ENTRIES },
            locale
          )
        );
        return;
      }
      setMoveLimitError(null);
      setMoveError(null);
      setMovingEntries(targets);
    },
    [canManageDrive, locale, m.driveMoveLimit]
  );

  const breadcrumbs = useMemo(() => {
    const clean = currentPath.replace(/^\/+|\/+$/g, '');
    const items = [{ label: m.driveTitle, path: '' }];
    if (!clean) return items;
    let acc = '';
    for (const seg of clean.split('/')) {
      acc = acc ? `${acc}/${seg}` : seg;
      items.push({ label: seg, path: acc });
    }
    return items;
  }, [currentPath, m.driveTitle]);

  const renderEntry = useCallback(
    ({ item }: ListRenderItemInfo<DriveEntry>) => (
      <DriveEntryRow
        entry={item}
        locale={locale}
        viewMode={viewMode}
        selecting={selecting}
        selected={selectedSet.has(item.name)}
        moreLabel={m.commonMoreOptions}
        onPress={(entry) => {
          if (selecting) toggleSelect(entry);
          else if (entry.isFolder)
            onNavigatePath(driveChildPath(currentPath, entry.name));
          else onOpenEntry(entry);
        }}
        onLongPress={toggleSelect}
        onMore={setMenuEntry}
      />
    ),
    [
      currentPath,
      locale,
      m.commonMoreOptions,
      onNavigatePath,
      onOpenEntry,
      selectedSet,
      selecting,
      toggleSelect,
      viewMode,
    ]
  );

  const foldersBeingMoved = useMemo(
    () =>
      movingEntries
        .filter((e) => e.isFolder)
        .map((e) => driveChildPath(currentPath, e.name)),
    [currentPath, movingEntries]
  );

  const title = isNoPermission
    ? m.driveTitle
    : driveFolderBasename(currentPath) || m.driveTitle;

  return (
    <Screen
      title={title}
      onBack={isNoPermission ? onBack : handleBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission ? undefined : (
          <DriveHeaderActions
            locale={locale}
            selecting={selecting}
            selectedCount={selectedEntryList.length}
            canManageDrive={canManageDrive}
            viewMode={viewMode}
            hasMove={Boolean(onMoveEntries)}
            hasDelete={Boolean(onDeleteEntries)}
            hasCreate={Boolean(onCreateFolder || onUploadFiles)}
            onMoveSelected={() => startMove(selectedEntryList)}
            onDeleteSelected={() => {
              setDeleteError(null);
              setDeletingEntries(selectedEntryList);
            }}
            onDoneSelecting={() => setSelectedNames([])}
            onToggleView={() =>
              onViewModeChange(viewMode === 'list' ? 'grid' : 'list')
            }
            onOpenSort={() => setSortOpen(true)}
            onOpenUsage={() => setUsageOpen(true)}
            onOpenCreate={() => setCreateMenuOpen(true)}
          />
        )
      }
    >
      {!isNoPermission ? (
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['2'],
            gap: theme.space['2'],
          }}
        >
          <SearchField
            value={searchQuery}
            onChangeText={onSearchChange}
            placeholder={m.driveSearchHint}
            clearLabel={m.commonClearSearch}
            testID="drive-search"
          />
          {currentPath.length > 0 ? (
            <Button
              label={m.driveFolderPath}
              variant="outline"
              size="sm"
              onPress={() => setBreadcrumbsOpen(true)}
              testID="drive-breadcrumbs-button"
            />
          ) : null}
          {moveLimitError ? (
            <Banner
              tone="error"
              title={moveLimitError}
              testID="drive-move-limit-banner"
            />
          ) : null}
        </View>
      ) : null}

      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={entries.length > 0}
        errorBanner={errorBanner}
        emptyIcon="folder-open-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.driveEmptyState,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.driveTitle,
          noPermissionDescription: m.drivePermissionDenied,
        }}
      >
        <FlatList
          key={viewMode}
          numColumns={viewMode === 'grid' ? 2 : 1}
          columnWrapperStyle={
            viewMode === 'grid' ? { gap: theme.space['2'] } : undefined
          }
          data={entries}
          keyExtractor={(item) => item.name}
          renderItem={renderEntry}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState icon="folder-open-outline" title={m.driveEmptyState} />
          }
          ListFooterComponent={
            hasMore && onLoadMore ? (
              <Button
                label={m.commonLoadMore}
                variant="outline"
                loading={loadingMore}
                onPress={onLoadMore}
                style={{ marginTop: theme.space['2'] }}
                testID="drive-load-more"
              />
            ) : null
          }
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
          testID="drive-entries-list"
        />
      </ScreenStateGate>

      <DriveEntryMenus
        locale={locale}
        workspaceId={workspaceId}
        currentPath={currentPath}
        canManageDrive={canManageDrive && !isNoPermission}
        createMenuOpen={createMenuOpen && !isNoPermission}
        onCloseCreateMenu={() => setCreateMenuOpen(false)}
        onOpenCreateFolder={() => setCreateFolderOpen(true)}
        onUploadFiles={onUploadFiles}
        breadcrumbsOpen={breadcrumbsOpen && !isNoPermission}
        breadcrumbs={breadcrumbs}
        onCloseBreadcrumbs={() => setBreadcrumbsOpen(false)}
        onNavigatePath={onNavigatePath}
        menuEntry={isNoPermission ? null : menuEntry}
        onCloseMenuEntry={() => setMenuEntry(null)}
        onStartMove={startMove}
        onStartRename={setRenamingEntry}
        onStartDelete={(targets) => {
          setDeleteError(null);
          setDeletingEntries(targets);
        }}
        onCopyPath={onCopyPath}
        onShareEntry={onShareEntry}
        onOpenExternal={onOpenExternal}
        onExportLinks={onExportLinks}
        hasCreateFolder={Boolean(onCreateFolder)}
        hasMove={Boolean(onMoveEntries)}
        hasRename={Boolean(onRenameEntry)}
        hasDelete={Boolean(onDeleteEntries)}
        deletingEntries={isNoPermission ? [] : deletingEntries}
        deletingLoading={isDeleting}
        deleteError={deleteError}
        onCancelDelete={() => {
          if (!isDeleting) setDeletingEntries([]);
        }}
        onConfirmDelete={(targets) => {
          if (!onDeleteEntries || targets.length === 0) return;
          setDeleteError(null);
          runDelete(async () => {
            await onDeleteEntries(targets);
            setDeletingEntries([]);
            setSelectedNames([]);
          });
        }}
      />
      <DriveNameSheet
        visible={createFolderOpen && canManageDrive && !isNoPermission}
        mode="createFolder"
        locale={locale}
        scopeKey={scopeKey}
        canManage={canManageDrive && !isNoPermission}
        saving={saving}
        onClose={() => setCreateFolderOpen(false)}
        onSubmit={(name) => onCreateFolder?.(name)}
        onError={onActionError}
      />
      <DriveNameSheet
        visible={renamingEntry !== null && canManageDrive && !isNoPermission}
        mode="rename"
        initialName={renamingEntry?.name ?? ''}
        locale={locale}
        scopeKey={scopeKey}
        canManage={canManageDrive && !isNoPermission}
        saving={saving}
        onClose={() => setRenamingEntry(null)}
        onSubmit={(nextName) =>
          renamingEntry ? onRenameEntry?.(renamingEntry, nextName) : undefined
        }
        onError={onActionError}
      />
      <DriveSortSheet
        visible={sortOpen && !isNoPermission}
        value={sortBy}
        locale={locale}
        onSelect={onSortChange}
        onClose={() => setSortOpen(false)}
      />
      <DriveUsageSheet
        visible={usageOpen && !isNoPermission}
        analytics={analytics}
        loading={analyticsLoading}
        locale={locale}
        onClose={() => setUsageOpen(false)}
      />
      <DriveMovePickerSheet
        visible={movingEntries.length > 0 && canManageDrive && !isNoPermission}
        sourcePath={currentPath}
        browsePath={moveBrowsePath}
        folders={moveBrowseFolders}
        foldersBeingMoved={foldersBeingMoved}
        loading={moveBrowseLoading}
        error={moveBrowseError}
        hasMore={moveBrowseHasMore}
        loadingMore={moveBrowseLoadingMore}
        moving={isMoving}
        moveError={moveError}
        locale={locale}
        onBrowsePathChange={(next) => onMoveBrowsePathChange?.(next)}
        onRetry={onMoveBrowseRetry}
        onLoadMore={onMoveBrowseLoadMore}
        onConfirmMove={(dest) => {
          const targets = movingEntries;
          if (!onMoveEntries || targets.length === 0) return;
          setMoveError(null);
          runMove(async () => {
            await onMoveEntries(targets, dest);
            setMovingEntries([]);
            setSelectedNames([]);
          });
        }}
        onClose={() => {
          if (!isMoving) setMovingEntries([]);
        }}
      />
      <DriveMoveSummarySheet
        results={isNoPermission ? null : moveSummaryResults}
        locale={locale}
        onClose={() => onCloseMoveSummary?.()}
      />
    </Screen>
  );
}
