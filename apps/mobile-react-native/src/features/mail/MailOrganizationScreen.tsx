import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  BackHandler,
  FlatList,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Dialog,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { MailOrganizationEditorSheet } from './MailOrganizationEditorSheet';
import { resolveActionErrorMessage, resolveLabelHue } from './organizeHelpers';
import type {
  MailFolderRecord,
  MailFolderSavePayload,
  MailLabelRecord,
  MailLabelSavePayload,
} from './organizeTypes';

interface MailOrganizationScreenCommonProps {
  /** Account + workspace scope key; changing it resets sheets, dialogs, and late responses. */
  scopeKey: string;
  /** Mailbox identifier; changing it resets sheets, dialogs, and late responses. */
  mailboxId: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Permission from verified mailbox role (`owner` or `admin`). */
  canManage: boolean;
  /** True when loaded from a cached snapshot whose role could not be verified. */
  readOnlySnapshot?: boolean;
  saving?: boolean;
  onDelete?: (itemId: string) => void | Promise<void>;
  onRefresh?: () => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
}

export type MailOrganizationScreenProps =
  | (MailOrganizationScreenCommonProps & {
      kind: 'labels';
      items: readonly MailLabelRecord[];
      onSave: (payload: MailLabelSavePayload) => void | Promise<void>;
    })
  | (MailOrganizationScreenCommonProps & {
      kind: 'folders';
      items: readonly MailFolderRecord[];
      onSave: (payload: MailFolderSavePayload) => void | Promise<void>;
    });

type AnyOrgItem = MailLabelRecord | MailFolderRecord;

const keyExtractor = (item: AnyOrgItem) => item.id;

export function MailOrganizationScreen(props: MailOrganizationScreenProps) {
  const {
    scopeKey,
    mailboxId,
    status,
    offline = false,
    errorBanner,
    locale = 'en',
    canManage,
    readOnlySnapshot = false,
    saving = false,
    onDelete,
    onRefresh,
    onRetry,
    onBack,
    kind,
    items,
  } = props;

  const theme = useTheme();
  const m = getMessages(locale);

  const canEdit = status !== 'no-permission' && canManage && !readOnlySnapshot;
  const scopeIdentity = `${scopeKey}:${mailboxId}:${kind}`;
  const activeScopeRef = useRef(scopeIdentity);
  activeScopeRef.current = scopeIdentity;

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingSnapshot, setEditingSnapshot] = useState<AnyOrgItem | null>(
    null
  );
  const [deleteTarget, setDeleteTarget] = useState<AnyOrgItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    setEditorOpen(false);
    setEditingItemId(null);
    setEditingSnapshot(null);
    setDeleteTarget(null);
    setDeleteError(null);
  }, [scopeIdentity]);

  useEffect(() => {
    if (!canEdit) {
      setEditorOpen(false);
      setEditingItemId(null);
      setEditingSnapshot(null);
      setDeleteTarget(null);
      setDeleteError(null);
    }
  }, [canEdit]);

  const deleteLock = useSubmitLock();

  const refreshLock = useSubmitLock();

  useEffect(() => {
    if (!onBack) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (deleteLock.isLocked) return true;
      if (deleteTarget) {
        setDeleteTarget(null);
        setDeleteError(null);
        return true;
      }
      if (editorOpen) {
        return false;
      }
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [deleteLock.isLocked, deleteTarget, editorOpen, onBack]);

  const liveEditingItem = useMemo(() => {
    if (!editingItemId) return null;
    return items.find((entry) => entry.id === editingItemId) ?? null;
  }, [editingItemId, items]);

  useEffect(() => {
    if (liveEditingItem) {
      setEditingSnapshot(liveEditingItem);
    }
  }, [liveEditingItem]);

  const editingItem = editingItemId
    ? (liveEditingItem ?? editingSnapshot)
    : null;

  const handleOpenCreate = useCallback(() => {
    if (!canEdit || deleteLock.isLocked) return;
    setEditingItemId(null);
    setEditingSnapshot(null);
    setEditorOpen(true);
  }, [canEdit, deleteLock.isLocked]);

  const handleOpenEdit = useCallback(
    (item: AnyOrgItem) => {
      if (!canEdit || item.kind === 'system' || deleteLock.isLocked) return;
      setEditingItemId(item.id);
      setEditingSnapshot(item);
      setEditorOpen(true);
    },
    [canEdit, deleteLock.isLocked]
  );

  const handleConfirmDelete = useCallback(() => {
    if (!canEdit || !deleteTarget || !onDelete || deleteLock.isLocked) return;
    const targetId = deleteTarget.id;
    const targetScope = activeScopeRef.current;
    setDeleteError(null);
    deleteLock.run(async () => {
      try {
        await onDelete(targetId);
        if (activeScopeRef.current !== targetScope) return;
        setDeleteTarget(null);
        setDeleteError(null);
      } catch (error: unknown) {
        if (activeScopeRef.current !== targetScope) return;
        setDeleteError(
          resolveActionErrorMessage(error, m.commonSomethingWentWrong)
        );
      }
    });
  }, [canEdit, deleteLock, deleteTarget, m.commonSomethingWentWrong, onDelete]);

  const effectiveStatus: ScreenStatus =
    status === 'ready' && items.length === 0 ? 'empty' : status;

  const screenTitle =
    status === 'no-permission'
      ? m.mailTitle
      : kind === 'labels'
        ? m.mailLabels
        : m.mailFolders;

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<AnyOrgItem>) => {
      const isSystem = item.kind === 'system';
      const labelRecord = kind === 'labels' ? (item as MailLabelRecord) : null;
      const hue = labelRecord ? resolveLabelHue(labelRecord.color) : 'gray';
      const rowEditable = canEdit && !isSystem;

      const leading =
        kind === 'labels' ? (
          <View
            accessible={false}
            style={[
              styles.dotWrap,
              {
                backgroundColor: theme.hues[hue].calm,
                borderRadius: theme.radius.md,
              },
            ]}
          >
            <View
              style={[
                styles.colorDot,
                { backgroundColor: theme.hues[hue].ink },
              ]}
            />
          </View>
        ) : undefined;

      const trailing = isSystem ? (
        <Badge
          testID={`mail-org-system-badge-${item.id}`}
          label={m.mailSystemItem}
          tone="neutral"
          calm
        />
      ) : (
        <View style={[styles.rowTrailing, { gap: theme.space['1'] }]}>
          {labelRecord?.aiEnabled ? (
            <Badge
              testID={`mail-org-ai-badge-${item.id}`}
              label={m.mailSmartLabels}
              tone="blue"
              calm
            />
          ) : null}
          {canEdit && onDelete ? (
            <IconButton
              testID={`mail-org-delete-${item.id}`}
              icon="trash-outline"
              variant="ghost"
              accessibilityLabel={`${m.commonDelete} ${item.name}`}
              disabled={deleteLock.isLocked}
              onPress={() => {
                setDeleteError(null);
                setDeleteTarget(item);
              }}
            />
          ) : null}
        </View>
      );

      return (
        <ListRow
          testID={`mail-org-row-${item.id}`}
          title={item.name}
          subtitle={labelRecord?.description?.trim() || undefined}
          leading={leading}
          leadingIcon={kind === 'folders' ? 'folder-outline' : undefined}
          trailing={trailing}
          divider={index < items.length - 1}
          onPress={rowEditable ? () => handleOpenEdit(item) : undefined}
        />
      );
    },
    [
      canEdit,
      deleteLock.isLocked,
      handleOpenEdit,
      items.length,
      kind,
      m.commonDelete,
      m.mailSmartLabels,
      m.mailSystemItem,
      onDelete,
      theme.hues,
      theme.radius.md,
      theme.space,
    ]
  );

  const listHeader = useMemo(() => {
    if (!readOnlySnapshot || status === 'no-permission') return null;
    return (
      <View
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingTop: theme.space['3'],
          paddingBottom: theme.space['2'],
        }}
      >
        <Banner
          testID="mail-org-readonly-banner"
          tone="info"
          title={m.mailSettingsReadOnly}
        />
      </View>
    );
  }, [
    m.mailSettingsReadOnly,
    readOnlySnapshot,
    status,
    theme.mobile.gutter,
    theme.space,
  ]);

  const listContentStyle = useMemo(
    () => ({ paddingBottom: theme.space['8'] }),
    [theme.space]
  );

  const headerRight =
    status === 'no-permission' ? null : (
      <View style={styles.headerActions}>
        {onRefresh ? (
          <IconButton
            testID="mail-org-refresh"
            icon="refresh"
            accessibilityLabel={m.commonRefresh}
            disabled={refreshLock.isLocked || deleteLock.isLocked}
            onPress={() => refreshLock.run(() => onRefresh())}
          />
        ) : null}
        {canEdit ? (
          <IconButton
            testID="mail-org-create"
            icon="add"
            accessibilityLabel={m.commonCreate}
            disabled={deleteLock.isLocked}
            onPress={handleOpenCreate}
          />
        ) : null}
      </View>
    );

  return (
    <Screen
      title={screenTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={headerRight}
      testID={`mail-org-screen-${kind}`}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={items.length > 0}
        errorBanner={errorBanner}
        emptyIcon={kind === 'labels' ? 'pricetag-outline' : 'folder-outline'}
        onRetry={onRetry}
        onEmptyAction={canEdit ? handleOpenCreate : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle:
            kind === 'labels' ? m.mailNoCustomLabels : m.mailNoCustomFolders,
          emptyActionLabel: canEdit ? m.commonCreate : undefined,
          errorTitle: m.mailLoadFailed,
          errorDescription: m.mailLoadFailedDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.mailTitle,
          noPermissionDescription: m.mailAccessRequired,
        }}
      >
        <FlatList
          data={items}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          ListHeaderComponent={listHeader}
          contentContainerStyle={listContentStyle}
          keyboardShouldPersistTaps="handled"
        />
      </ScreenStateGate>

      {props.kind === 'labels' ? (
        <MailOrganizationEditorSheet
          scopeKey={scopeKey}
          mailboxId={mailboxId}
          kind="labels"
          visible={editorOpen && canEdit}
          editingItemId={editingItemId}
          item={editingItem as MailLabelRecord | null}
          locale={locale}
          canManage={canManage}
          readOnlySnapshot={readOnlySnapshot}
          saving={saving}
          onSave={props.onSave}
          onClose={() => {
            setEditorOpen(false);
            setEditingItemId(null);
            setEditingSnapshot(null);
          }}
        />
      ) : (
        <MailOrganizationEditorSheet
          scopeKey={scopeKey}
          mailboxId={mailboxId}
          kind="folders"
          visible={editorOpen && canEdit}
          editingItemId={editingItemId}
          item={editingItem as MailFolderRecord | null}
          locale={locale}
          canManage={canManage}
          readOnlySnapshot={readOnlySnapshot}
          saving={saving}
          onSave={props.onSave}
          onClose={() => {
            setEditorOpen(false);
            setEditingItemId(null);
            setEditingSnapshot(null);
          }}
        />
      )}

      <Dialog
        testID="mail-org-delete-dialog"
        visible={deleteTarget !== null && canEdit}
        title={
          deleteTarget
            ? formatMessage(
                m.mailDeleteItemTitle,
                { name: deleteTarget.name },
                locale
              )
            : m.commonDelete
        }
        description={m.mailDeleteConfirm}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={handleConfirmDelete}
      >
        {deleteError ? (
          <Banner
            testID="mail-org-delete-error"
            tone="error"
            title={deleteError}
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dotWrap: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  rowTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
