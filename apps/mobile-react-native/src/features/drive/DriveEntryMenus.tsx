import React from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Banner, Dialog, ListRow, Sheet } from '../../ui';
import { buildDriveCopyPath, type DriveEntry } from './types';

export interface DriveBreadcrumbItem {
  label: string;
  path: string;
}

export interface DriveEntryMenusProps {
  locale?: Locale;
  workspaceId: string;
  currentPath: string;
  canManageDrive: boolean;
  createMenuOpen: boolean;
  onCloseCreateMenu: () => void;
  onOpenCreateFolder: () => void;
  onUploadFiles?: () => void;
  breadcrumbsOpen: boolean;
  breadcrumbs: readonly DriveBreadcrumbItem[];
  onCloseBreadcrumbs: () => void;
  onNavigatePath: (path: string) => void;
  menuEntry: DriveEntry | null;
  onCloseMenuEntry: () => void;
  onStartMove: (entries: readonly DriveEntry[]) => void;
  onStartRename: (entry: DriveEntry) => void;
  onStartDelete: (entries: readonly DriveEntry[]) => void;
  onCopyPath?: (fullPath: string) => void;
  onShareEntry?: (entry: DriveEntry) => void;
  onOpenExternal?: (entry: DriveEntry) => void;
  onExportLinks?: (entry: DriveEntry) => void;
  hasCreateFolder: boolean;
  hasMove: boolean;
  hasRename: boolean;
  hasDelete: boolean;
  deletingEntries: readonly DriveEntry[];
  deletingLoading?: boolean;
  deleteError?: string | null;
  onCancelDelete: () => void;
  onConfirmDelete: (entries: readonly DriveEntry[]) => void;
}

export function DriveEntryMenus({
  locale = 'en',
  workspaceId,
  currentPath,
  canManageDrive,
  createMenuOpen,
  onCloseCreateMenu,
  onOpenCreateFolder,
  onUploadFiles,
  breadcrumbsOpen,
  breadcrumbs,
  onCloseBreadcrumbs,
  onNavigatePath,
  menuEntry,
  onCloseMenuEntry,
  onStartMove,
  onStartRename,
  onStartDelete,
  onCopyPath,
  onShareEntry,
  onOpenExternal,
  onExportLinks,
  hasCreateFolder,
  hasMove,
  hasRename,
  hasDelete,
  deletingEntries,
  deletingLoading = false,
  deleteError = null,
  onCancelDelete,
  onConfirmDelete,
}: DriveEntryMenusProps) {
  const m = getMessages(locale);

  return (
    <>
      <Sheet
        visible={createMenuOpen && canManageDrive}
        onClose={onCloseCreateMenu}
        title={m.commonCreate}
        closeLabel={m.commonClose}
      >
        {hasCreateFolder ? (
          <ListRow
            title={m.driveCreateFolder}
            leadingIcon="folder-outline"
            leadingTone="blue"
            divider={Boolean(onUploadFiles)}
            onPress={() => {
              onCloseCreateMenu();
              onOpenCreateFolder();
            }}
            testID="drive-action-create-folder"
          />
        ) : null}
        {onUploadFiles ? (
          <ListRow
            title={m.driveUploadFiles}
            leadingIcon="cloud-upload-outline"
            leadingTone="green"
            onPress={() => {
              onCloseCreateMenu();
              onUploadFiles();
            }}
            testID="drive-action-upload"
          />
        ) : null}
      </Sheet>

      <Sheet
        visible={breadcrumbsOpen}
        onClose={onCloseBreadcrumbs}
        title={m.driveFolderPath}
        closeLabel={m.commonClose}
      >
        {breadcrumbs.map((crumb, idx) => (
          <ListRow
            key={crumb.path || 'root'}
            title={crumb.label}
            divider={idx < breadcrumbs.length - 1}
            onPress={() => {
              onCloseBreadcrumbs();
              onNavigatePath(crumb.path);
            }}
          />
        ))}
      </Sheet>

      <Sheet
        visible={menuEntry !== null}
        onClose={onCloseMenuEntry}
        title={menuEntry?.name ?? m.commonMoreOptions}
        closeLabel={m.commonClose}
        testID="drive-entry-actions-sheet"
      >
        {menuEntry ? (
          <View>
            {canManageDrive && hasMove ? (
              <ListRow
                title={m.driveMoveTitle}
                leadingIcon="folder-open-outline"
                divider
                onPress={() => {
                  const target = menuEntry;
                  onCloseMenuEntry();
                  onStartMove([target]);
                }}
                testID="drive-entry-action-move"
              />
            ) : null}
            {canManageDrive && hasRename ? (
              <ListRow
                title={m.commonRename}
                leadingIcon="create-outline"
                divider
                onPress={() => {
                  const target = menuEntry;
                  onCloseMenuEntry();
                  onStartRename(target);
                }}
                testID="drive-entry-action-rename"
              />
            ) : null}
            {onCopyPath ? (
              <ListRow
                title={m.driveCopyPath}
                leadingIcon="copy-outline"
                divider
                onPress={() => {
                  const target = menuEntry;
                  onCloseMenuEntry();
                  onCopyPath(
                    buildDriveCopyPath(workspaceId, currentPath, target.name)
                  );
                }}
                testID="drive-entry-action-copy-path"
              />
            ) : null}
            {menuEntry.isFolder && canManageDrive && onExportLinks ? (
              <ListRow
                title={m.driveExportLinksTitle}
                leadingIcon="link-outline"
                divider={canManageDrive}
                onPress={() => {
                  const target = menuEntry;
                  onCloseMenuEntry();
                  onExportLinks(target);
                }}
                testID="drive-entry-action-export"
              />
            ) : null}
            {!menuEntry.isFolder && onShareEntry ? (
              <ListRow
                title={m.commonShare}
                leadingIcon="share-outline"
                divider
                onPress={() => {
                  const target = menuEntry;
                  onCloseMenuEntry();
                  onShareEntry(target);
                }}
              />
            ) : null}
            {!menuEntry.isFolder && onOpenExternal ? (
              <ListRow
                title={m.commonOpen}
                leadingIcon="open-outline"
                divider={canManageDrive}
                onPress={() => {
                  const target = menuEntry;
                  onCloseMenuEntry();
                  onOpenExternal(target);
                }}
              />
            ) : null}
            {canManageDrive && hasDelete ? (
              <ListRow
                title={m.commonDelete}
                leadingIcon="trash-outline"
                destructive
                onPress={() => {
                  const target = menuEntry;
                  onCloseMenuEntry();
                  onStartDelete([target]);
                }}
                testID="drive-entry-action-delete"
              />
            ) : null}
          </View>
        ) : null}
      </Sheet>

      <Dialog
        visible={deletingEntries.length > 0 && canManageDrive}
        title={m.commonDelete}
        description={
          deletingEntries.length === 1
            ? m.driveDeleteSingleConfirm
            : formatMessage(
                m.driveDeleteManyConfirm,
                { count: deletingEntries.length },
                locale
              )
        }
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deletingLoading}
        onCancel={onCancelDelete}
        onConfirm={() => onConfirmDelete(deletingEntries)}
        testID="drive-delete-dialog"
      >
        {deleteError ? (
          <Banner
            tone="error"
            title={deleteError}
            testID="drive-delete-error"
          />
        ) : null}
      </Dialog>
    </>
  );
}
