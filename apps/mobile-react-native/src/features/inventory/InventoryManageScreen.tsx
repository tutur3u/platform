import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  SearchField,
  Section,
  Sheet,
  TextField,
  useTheme,
  type IconName,
  type ScreenStatus,
  useScopedSubmitLock,
} from '../../ui';
import type { InventoryCatalogSection, InventoryOption } from './types';

export interface InventoryManageScreenProps {
  /** Required account and workspace scope key; changing it resets active edits, search, sheets, and dialogs. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Null renders the catalog hub; a section renders its CRUD list. */
  section: InventoryCatalogSection | null;
  items?: readonly InventoryOption[];
  canManageSetup?: boolean;
  saving?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onSelectSection?: (section: InventoryCatalogSection) => void;
  onOpenSalesPeriods?: () => void;
  onOpenAuditLogs?: () => void;
  onSaveItem?: (
    section: InventoryCatalogSection,
    draft: { id?: string; name: string }
  ) => void | Promise<void>;
  onDeleteItem?: (
    section: InventoryCatalogSection,
    item: InventoryOption
  ) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

const HUB_SECTIONS: readonly {
  section: InventoryCatalogSection;
  icon: IconName;
}[] = [
  { section: 'owners', icon: 'people-outline' },
  { section: 'categories', icon: 'pricetag-outline' },
  { section: 'manufacturers', icon: 'business-outline' },
  { section: 'units', icon: 'resize-outline' },
  { section: 'warehouses', icon: 'home-outline' },
  { section: 'financeCategories', icon: 'wallet-outline' },
];

interface CatalogRowProps {
  item: InventoryOption;
  canEdit: boolean;
  editLabel: string;
  deleteLabel: string;
  onEdit: (item: InventoryOption) => void;
  onDelete: (item: InventoryOption) => void;
}

const CatalogItemRow = React.memo(function CatalogItemRow({
  item,
  canEdit,
  editLabel,
  deleteLabel,
  onEdit,
  onDelete,
}: CatalogRowProps) {
  const theme = useTheme();
  return (
    <Card
      padded={false}
      testID={`inventory-manage-item-${item.id}`}
      style={{ marginBottom: theme.space['2'] }}
    >
      <ListRow
        title={item.name}
        trailing={
          canEdit ? (
            <View style={styles.actions}>
              <IconButton
                icon="create-outline"
                accessibilityLabel={`${editLabel} ${item.name}`}
                onPress={() => onEdit(item)}
                testID={`inventory-manage-edit-${item.id}`}
              />
              <IconButton
                icon="trash-outline"
                variant="destructive"
                accessibilityLabel={`${deleteLabel} ${item.name}`}
                onPress={() => onDelete(item)}
                testID={`inventory-manage-delete-${item.id}`}
              />
            </View>
          ) : null
        }
      />
    </Card>
  );
});

export function InventoryManageScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  section,
  items = [],
  canManageSetup = false,
  saving = false,
  refreshing = false,
  onRefresh,
  onSelectSection,
  onOpenSalesPeriods,
  onOpenAuditLogs,
  onSaveItem,
  onDeleteItem,
  onSaveError,
  onRetry,
  onBack,
}: InventoryManageScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const [searchQuery, setSearchQuery] = useState('');
  const [editing, setEditing] = useState<{ id?: string; name: string } | null>(
    null
  );
  const [nameError, setNameError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<InventoryOption | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const lockScope = `${scopeKey}::${section ?? 'hub'}::${isNoPermission ? 'denied' : 'ok'}`;

  useEffect(() => {
    setSearchQuery('');
    setEditing(null);
    setNameError(null);
    setDeleting(null);
    setActionError(null);
  }, [lockScope]);

  const handleActionError = (error: unknown) => {
    setActionError(
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : m.commonSomethingWentWrong
    );
    onSaveError?.(error);
  };

  const { isLocked, run } = useScopedSubmitLock({
    scopeToken: lockScope,
    locked: saving,
    onError: handleActionError,
  });

  const { isLocked: isDeleting, run: runDelete } = useScopedSubmitLock({
    scopeToken: lockScope,
    locked: saving,
    onError: handleActionError,
  });

  const titleForSection = (sec: InventoryCatalogSection): string => {
    switch (sec) {
      case 'owners':
        return m.inventoryManageOwners;
      case 'categories':
        return m.inventoryManageCategories;
      case 'manufacturers':
        return m.inventoryManageManufacturers;
      case 'units':
        return m.inventoryManageUnits;
      case 'warehouses':
        return m.inventoryManageWarehouses;
      case 'financeCategories':
        return m.financeCategories;
    }
  };

  const addLabelForSection = (sec: InventoryCatalogSection): string => {
    switch (sec) {
      case 'owners':
        return m.inventoryAddOwner;
      case 'categories':
        return m.inventoryAddCategory;
      case 'manufacturers':
        return m.inventoryAddManufacturer;
      case 'units':
        return m.inventoryAddUnit;
      case 'warehouses':
        return m.inventoryAddWarehouse;
      case 'financeCategories':
        return m.commonCreate;
    }
  };

  const canMutateSection =
    section !== null &&
    section !== 'financeCategories' &&
    canManageSetup &&
    onSaveItem !== undefined;

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.name.toLowerCase().includes(q));
  }, [items, searchQuery]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<InventoryOption>) => (
      <CatalogItemRow
        item={item}
        canEdit={canMutateSection}
        editLabel={m.commonEdit}
        deleteLabel={m.commonDelete}
        onEdit={(target) => {
          setNameError(null);
          setActionError(null);
          setEditing({ id: target.id, name: target.name });
        }}
        onDelete={(target) => {
          setActionError(null);
          setDeleting(target);
        }}
      />
    ),
    [canMutateSection, m.commonDelete, m.commonEdit]
  );

  const handleSave = () => {
    if (
      isNoPermission ||
      !section ||
      !editing ||
      !onSaveItem ||
      !canMutateSection
    ) {
      return;
    }
    const trimmed = editing.name.trim();
    if (!trimmed) {
      setNameError(m.inventoryManageNameRequired);
      return;
    }
    const targetSection = section;
    const draft = { id: editing.id, name: trimmed };
    setNameError(null);
    setActionError(null);
    run(async (isCurrent) => {
      await onSaveItem(targetSection, draft);
      if (!isCurrent()) return;
      setEditing(null);
    });
  };

  return (
    <Screen
      title={
        isNoPermission
          ? m.inventoryManageLabel
          : section
            ? titleForSection(section)
            : m.inventoryManageLabel
      }
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission && section && canMutateSection ? (
          <IconButton
            icon="add"
            variant="primary"
            accessibilityLabel={addLabelForSection(section)}
            onPress={() => {
              setNameError(null);
              setActionError(null);
              setEditing({ name: '' });
            }}
            testID="inventory-manage-create"
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={
          !isNoPermission && (section === null || items.length > 0)
        }
        errorBanner={isNoPermission ? null : (actionError ?? errorBanner)}
        emptyIcon="settings-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.inventoryManageEmpty,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {section === null ? (
          <ScrollView
            key={scopeKey}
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
            <Section title={m.inventoryManageLabel}>
              {HUB_SECTIONS.map(({ section: sec, icon }) => (
                <ListRow
                  key={sec}
                  title={titleForSection(sec)}
                  leadingIcon={icon}
                  leadingTone="blue"
                  showChevron
                  divider
                  onPress={() => onSelectSection?.(sec)}
                  testID={`inventory-hub-${sec}`}
                />
              ))}
              <ListRow
                title={m.inventorySalesPeriodsTitle}
                leadingIcon="calendar-outline"
                leadingTone="purple"
                showChevron
                divider
                onPress={onOpenSalesPeriods}
                testID="inventory-hub-sales-periods"
              />
              <ListRow
                title={m.inventoryAuditLabel}
                leadingIcon="time-outline"
                leadingTone="orange"
                showChevron
                onPress={onOpenAuditLogs}
                testID="inventory-hub-audit-logs"
              />
            </Section>
          </ScrollView>
        ) : (
          <View style={styles.flex}>
            <View
              style={{
                paddingHorizontal: theme.mobile.gutter,
                paddingTop: theme.space['3'],
                paddingBottom: theme.space['2'],
              }}
            >
              <SearchField
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={m.commonSearch}
                clearLabel={m.commonClearSearch}
                testID="inventory-manage-search"
              />
            </View>
            <FlatList
              key={`${scopeKey}::${section}`}
              data={filteredItems}
              keyExtractor={(item) => item.id}
              renderItem={renderItem}
              refreshControl={
                onRefresh ? (
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefresh}
                  />
                ) : undefined
              }
              ListEmptyComponent={
                <EmptyState
                  icon="folder-open-outline"
                  title={m.inventoryManageEmpty}
                />
              }
              contentContainerStyle={{
                paddingHorizontal: theme.mobile.gutter,
                paddingBottom: theme.space['8'],
              }}
            />
          </View>
        )}
      </ScreenStateGate>

      <Sheet
        visible={
          !isNoPermission &&
          editing !== null &&
          section !== null &&
          canMutateSection
        }
        onClose={() => {
          if (!isLocked) setEditing(null);
        }}
        title={
          editing?.id
            ? m.commonEdit
            : section
              ? addLabelForSection(section)
              : m.commonCreate
        }
        closeLabel={m.commonClose}
        testID="inventory-manage-editor-sheet"
        footer={
          <Button
            label={m.commonSave}
            loading={isLocked}
            disabled={isLocked}
            onPress={handleSave}
            fullWidth
            testID="inventory-manage-save"
          />
        }
      >
        <TextField
          label={section ? titleForSection(section) : m.inventoryManageLabel}
          value={editing?.name ?? ''}
          onChangeText={(text) =>
            setEditing((prev) => (prev ? { ...prev, name: text } : null))
          }
          placeholder={m.inputPlaceholderInventoryName}
          errorText={nameError ?? undefined}
          testID="inventory-manage-name-input"
        />
      </Sheet>

      <Dialog
        visible={
          !isNoPermission &&
          deleting !== null &&
          section !== null &&
          canMutateSection
        }
        title={m.commonDelete}
        description={deleting?.name}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={isDeleting}
        onCancel={() => {
          if (!isDeleting) setDeleting(null);
        }}
        onConfirm={() => {
          const target = deleting;
          if (!target || !section || !onDeleteItem) return;
          const targetSection = section;
          setActionError(null);
          runDelete(async (isCurrent) => {
            await onDeleteItem(targetSection, target);
            if (!isCurrent()) return;
            setDeleting(null);
          });
        }}
        testID="inventory-manage-delete-dialog"
      >
        {actionError ? (
          <Banner
            tone="error"
            title={actionError}
            testID="inventory-manage-delete-error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center' },
});
