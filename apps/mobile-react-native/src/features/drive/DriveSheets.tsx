import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  ListRow,
  Sheet,
  SkeletonRows,
  Text,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
} from '../../ui';
import {
  driveChildPath,
  driveParentPath,
  formatDriveBytes,
  formatDriveCount,
  isExcludedMoveDestination,
  type DriveAnalytics,
  type DriveEntry,
  type DriveMoveItemResult,
  type DriveSortOption,
} from './types';

export interface DriveNameSheetProps {
  visible: boolean;
  mode: 'createFolder' | 'rename';
  initialName?: string;
  locale?: Locale;
  scopeKey?: string;
  canManage?: boolean;
  saving?: boolean;
  onClose: () => void;
  onSubmit: (name: string) => void | Promise<void>;
  onError?: (error: unknown) => void;
}

export function DriveNameSheet({
  visible,
  mode,
  initialName = '',
  locale = 'en',
  scopeKey = 'default',
  canManage = true,
  saving = false,
  onClose,
  onSubmit,
  onError,
}: DriveNameSheetProps) {
  const m = getMessages(locale);
  const sourceDraft = useMemo(() => ({ name: initialName }), [initialName]);
  const identity = `${scopeKey}::${mode}::${visible ? initialName : 'closed'}`;
  const { values, updateField } = useHydratedDraft<{ name: string }>({
    source: sourceDraft,
    ready: visible,
    identity,
  });
  const { isLocked, run } = useSubmitLock({ locked: saving, onError });

  const handleSubmit = () => {
    if (!canManage) return;
    const trimmed = values.name.trim();
    if (!trimmed) return;
    run(async () => {
      await onSubmit(trimmed);
      onClose();
    });
  };

  return (
    <Sheet
      visible={visible}
      onClose={() => {
        if (!isLocked) onClose();
      }}
      title={mode === 'createFolder' ? m.driveCreateFolder : m.commonRename}
      closeLabel={m.commonClose}
      testID={`drive-name-sheet-${mode}`}
      footer={
        canManage ? (
          <Button
            label={mode === 'createFolder' ? m.commonCreate : m.commonSave}
            loading={isLocked}
            disabled={isLocked}
            onPress={handleSubmit}
            fullWidth
            testID="drive-name-submit"
          />
        ) : undefined
      }
    >
      <TextField
        value={values.name}
        editable={canManage && !isLocked}
        onChangeText={(next) => updateField('name', next)}
        placeholder={
          mode === 'createFolder' ? m.driveFolderName : m.driveRenameHint
        }
        testID="drive-name-input"
      />
    </Sheet>
  );
}

export interface DriveSortSheetProps {
  visible: boolean;
  value: DriveSortOption;
  locale?: Locale;
  onSelect: (sort: DriveSortOption) => void;
  onClose: () => void;
}

export function DriveSortSheet({
  visible,
  value,
  locale = 'en',
  onSelect,
  onClose,
}: DriveSortSheetProps) {
  const m = getMessages(locale);
  const options: readonly { value: DriveSortOption; label: string }[] = [
    { value: 'nameAsc', label: m.driveSortNameAsc },
    { value: 'nameDesc', label: m.driveSortNameDesc },
    { value: 'updated', label: m.driveSortUpdated },
    { value: 'size', label: m.driveSortSize },
  ];

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.sortBy}
      closeLabel={m.commonClose}
      testID="drive-sort-sheet"
    >
      {options.map((opt, idx) => (
        <ListRow
          key={opt.value}
          title={opt.label}
          selected={opt.value === value}
          divider={idx < options.length - 1}
          onPress={() => {
            onSelect(opt.value);
            onClose();
          }}
          testID={`drive-sort-${opt.value}`}
        />
      ))}
    </Sheet>
  );
}

export interface DriveUsageSheetProps {
  visible: boolean;
  analytics: DriveAnalytics | null;
  loading?: boolean;
  locale?: Locale;
  onClose: () => void;
}

export function DriveUsageSheet({
  visible,
  analytics,
  loading = false,
  locale = 'en',
  onClose,
}: DriveUsageSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const clampedPct = analytics
    ? Math.max(0, Math.min(100, analytics.usagePercentage))
    : 0;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.driveStorageUsage}
      closeLabel={m.commonClose}
      testID="drive-usage-sheet"
    >
      {loading ? (
        <SkeletonRows count={3} loadingLabel={m.commonLoading} />
      ) : analytics ? (
        <View style={{ gap: theme.space['3'] }}>
          <ListRow
            title={m.driveUsedLabel}
            value={formatDriveBytes(analytics.totalSize, locale)}
            divider
          />
          {analytics.storageLimit > 0 ? (
            <View style={{ gap: theme.space['2'] }}>
              <ListRow
                title={m.driveLimitLabel}
                value={formatDriveBytes(analytics.storageLimit, locale)}
              />
              <View
                style={[
                  styles.barTrack,
                  {
                    backgroundColor: theme.colors.surfaceSunken,
                    borderRadius: theme.radius.full,
                  },
                ]}
              >
                <View
                  style={[
                    styles.barFill,
                    {
                      width: `${clampedPct}%`,
                      backgroundColor: theme.colors.primary,
                      borderRadius: theme.radius.full,
                    },
                  ]}
                />
              </View>
            </View>
          ) : null}
          <ListRow
            title={m.driveFilesLabel}
            value={formatDriveCount(analytics.fileCount, locale)}
          />
        </View>
      ) : (
        <EmptyState
          icon="pie-chart-outline"
          title={m.driveStorageUsage}
          description={m.driveEmptyState}
        />
      )}
    </Sheet>
  );
}

export interface DriveMovePickerSheetProps {
  visible: boolean;
  sourcePath: string;
  browsePath: string;
  folders: readonly DriveEntry[];
  foldersBeingMoved: readonly string[];
  loading?: boolean;
  error?: string | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  moving?: boolean;
  moveError?: string | null;
  locale?: Locale;
  onBrowsePathChange: (nextPath: string) => void;
  onRetry?: () => void;
  onLoadMore?: () => void;
  onConfirmMove: (destinationPath: string) => void;
  onClose: () => void;
}

export function DriveMovePickerSheet({
  visible,
  sourcePath,
  browsePath,
  folders,
  foldersBeingMoved,
  loading = false,
  error = null,
  hasMore = false,
  loadingMore = false,
  moving = false,
  moveError = null,
  locale = 'en',
  onBrowsePathChange,
  onRetry,
  onLoadMore,
  onConfirmMove,
  onClose,
}: DriveMovePickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const visibleFolders = folders.filter(
    (entry) =>
      entry.isFolder &&
      !isExcludedMoveDestination(
        driveChildPath(browsePath, entry.name),
        foldersBeingMoved
      )
  );
  const canMoveHere =
    !loading &&
    !error &&
    !moving &&
    browsePath !== sourcePath &&
    !isExcludedMoveDestination(browsePath, foldersBeingMoved);

  const currentPathLabel =
    browsePath.trim().length > 0 ? browsePath : m.driveRootLabel;

  return (
    <Sheet
      visible={visible}
      onClose={() => {
        if (!moving) onClose();
      }}
      title={m.driveMoveTitle}
      closeLabel={m.commonClose}
      testID="drive-move-picker-sheet"
      footer={
        <Button
          label={m.driveMoveHere}
          loading={moving}
          disabled={!canMoveHere}
          onPress={() => onConfirmMove(browsePath)}
          fullWidth
          testID="drive-move-here"
        />
      }
    >
      <View style={{ gap: theme.space['2'] }}>
        <Text
          variant="small"
          tone="muted"
          testID="drive-move-current-path"
          numberOfLines={2}
        >
          {currentPathLabel}
        </Text>
        {moveError ? (
          <Banner
            tone="error"
            title={moveError}
            testID="drive-move-error-banner"
          />
        ) : null}
        {browsePath.length > 0 ? (
          <Button
            label={m.driveGoUp}
            variant="outline"
            size="sm"
            disabled={moving}
            onPress={() => onBrowsePathChange(driveParentPath(browsePath))}
            testID="drive-move-go-up"
          />
        ) : null}
        {loading ? (
          <SkeletonRows count={3} loadingLabel={m.commonLoading} />
        ) : error ? (
          <ErrorState
            title={error}
            retryLabel={onRetry ? m.commonRetry : undefined}
            onRetry={onRetry}
          />
        ) : visibleFolders.length === 0 ? (
          <Text variant="body-sm" tone="muted">
            {m.driveMoveNoFolders}
          </Text>
        ) : (
          <>
            {visibleFolders.map((folder, idx) => (
              <ListRow
                key={folder.name}
                title={folder.name}
                leadingIcon="folder-outline"
                leadingTone="blue"
                showChevron
                disabled={moving}
                divider={idx < visibleFolders.length - 1}
                onPress={() =>
                  onBrowsePathChange(driveChildPath(browsePath, folder.name))
                }
                testID={`drive-move-folder-${folder.name}`}
              />
            ))}
            {hasMore && onLoadMore ? (
              <Button
                label={m.commonLoadMore}
                variant="outline"
                loading={loadingMore}
                onPress={onLoadMore}
                testID="drive-move-load-more"
              />
            ) : null}
          </>
        )}
      </View>
    </Sheet>
  );
}

export interface DriveMoveSummarySheetProps {
  results: readonly DriveMoveItemResult[] | null;
  locale?: Locale;
  onClose: () => void;
}

export function DriveMoveSummarySheet({
  results,
  locale = 'en',
  onClose,
}: DriveMoveSummarySheetProps) {
  const m = getMessages(locale);
  const movedCount = results
    ? results.filter((r) => r.status === 'moved').length
    : 0;
  const failures = results ? results.filter((r) => r.status !== 'moved') : [];

  const detailText = (item: DriveMoveItemResult): string => {
    const reason = (() => {
      switch (item.status) {
        case 'conflict':
          return m.driveMoveConflict;
        case 'missing':
          return m.driveMoveMissing;
        case 'uncertain':
          return m.driveMoveUncertain;
        case 'skipped':
          return m.driveMoveSkipped;
        case 'moved':
          return '';
      }
    })();

    if ((item.totalFiles ?? 0) > 0) {
      return formatMessage(
        m.driveMovePartial,
        {
          moved: item.movedFiles ?? 0,
          total: item.totalFiles ?? 0,
          reason: item.reason ?? reason,
        },
        locale
      );
    }
    return reason;
  };

  return (
    <Sheet
      visible={results !== null && failures.length > 0}
      onClose={onClose}
      title={formatMessage(
        m.driveMoveSummary,
        {
          moved: movedCount,
          total: results?.length ?? 0,
        },
        locale
      )}
      closeLabel={m.commonClose}
      testID="drive-move-summary-sheet"
    >
      {failures.map((item, idx) => (
        <ListRow
          key={item.name}
          title={item.name}
          subtitle={detailText(item)}
          divider={idx < failures.length - 1}
        />
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  barTrack: { height: 8, width: '100%', overflow: 'hidden' },
  barFill: { height: '100%' },
});
