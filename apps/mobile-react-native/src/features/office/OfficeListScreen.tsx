import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  IconButton,
  ListRow,
  matchesSearchQuery,
  Screen,
  ScreenStateGate,
  SearchField,
  Select,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import type {
  OfficeCreatePayload,
  OfficeDateGroup,
  OfficeItemSummary,
  OfficeKind,
  OfficeRenamePayload,
  OfficeSort,
} from './types';

export interface OfficeListScreenProps {
  /** Account + workspace key; changing it clears search, sort, and open dialogs. */
  scopeKey: string;
  kind: OfficeKind;
  status: ScreenStatus;
  offline?: boolean;
  available?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  items: readonly OfficeItemSummary[];
  hasMore?: boolean;
  canCreate?: boolean;
  canManage?: boolean;
  onOpenItem: (item: OfficeItemSummary) => void;
  onCreateItem?: (payload: OfficeCreatePayload) => void | Promise<void>;
  onRenameItem?: (payload: OfficeRenamePayload) => void | Promise<void>;
  onArchiveItem?: (itemId: string) => void | Promise<void>;
  onLoadMore?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface OfficeSection {
  key: string;
  title: string | null;
  data: readonly OfficeItemSummary[];
}

const GROUP_ORDER: readonly OfficeDateGroup[] = [
  'today',
  'yesterday',
  'week',
  'earlier',
];

function resolveErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : fallback;
}

export function OfficeListScreen({
  scopeKey,
  kind,
  status,
  offline = false,
  available = true,
  errorBanner,
  locale = 'en',
  items,
  hasMore = false,
  canCreate = false,
  canManage = false,
  onOpenItem,
  onCreateItem,
  onRenameItem,
  onArchiveItem,
  onLoadMore,
  onBack,
  onRetry,
  errorDescription,
}: OfficeListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [searchQuery, setSearchQuery] = useState('');
  const [sort, setSort] = useState<OfficeSort>('edited');
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [createText, setCreateText] = useState('');
  const [createValidationError, setCreateValidationError] = useState<
    string | null
  >(null);
  const [createError, setCreateError] = useState<string | null>(null);

  const [renaming, setRenaming] = useState<OfficeItemSummary | null>(null);
  const [renameText, setRenameText] = useState('');
  const [renameValidationError, setRenameValidationError] = useState<
    string | null
  >(null);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [archiving, setArchiving] = useState<OfficeItemSummary | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const scopeToken = `${scopeKey}:${kind}`;
  const activeScopeRef = useRef(scopeToken);
  activeScopeRef.current = scopeToken;

  const actionLock = useSubmitLock();

  useEffect(() => {
    setSearchQuery('');
    setSort('edited');
    setCreatingOpen(false);
    setCreateText('');
    setCreateValidationError(null);
    setCreateError(null);
    setRenaming(null);
    setRenameText('');
    setRenameValidationError(null);
    setRenameError(null);
    setArchiving(null);
    setArchiveError(null);
  }, [scopeKey, kind]);

  useEffect(() => {
    if (status === 'no-permission' || !available || !canCreate) {
      setCreatingOpen(false);
      setCreateValidationError(null);
      setCreateError(null);
    }
    if (status === 'no-permission' || !available || !canManage) {
      setRenaming(null);
      setRenameValidationError(null);
      setRenameError(null);
      setArchiving(null);
      setArchiveError(null);
    }
  }, [status, available, canCreate, canManage]);

  const sortOptions = useMemo<readonly SelectOption<OfficeSort>[]>(
    () => [
      { value: 'edited', label: m.officeSortEdited },
      { value: 'title', label: m.officeSortTitle },
    ],
    [m]
  );

  const filtered = useMemo(() => {
    if (searchQuery.trim().length === 0) return items;
    return items.filter((item) => matchesSearchQuery(item.title, searchQuery));
  }, [items, searchQuery]);

  const sections = useMemo<readonly OfficeSection[]>(() => {
    if (filtered.length === 0) return [];
    if (sort === 'title') {
      const sorted = [...filtered].sort((a, b) => {
        const cmp = a.title.localeCompare(b.title, locale, {
          sensitivity: 'base',
        });
        return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
      });
      return [{ key: 'flat', title: null, data: sorted }];
    }
    const labels: Record<OfficeDateGroup, string> = {
      today: m.officeGroupToday,
      yesterday: m.officeGroupYesterday,
      week: m.officeGroupWeek,
      earlier: m.officeGroupEarlier,
    };
    const grouped: OfficeSection[] = [];
    for (const group of GROUP_ORDER) {
      const groupItems = filtered.filter((item) => item.dateGroup === group);
      if (groupItems.length > 0) {
        grouped.push({ key: group, title: labels[group], data: groupItems });
      }
    }
    return grouped;
  }, [filtered, sort, locale, m]);

  const screenTitle =
    kind === 'sheet' ? m.officeSheetsTitle : m.officeSlidesTitle;
  const newLabel = kind === 'sheet' ? m.officeSheetsNew : m.officeSlidesNew;
  const searchHint =
    kind === 'sheet' ? m.officeSheetsSearchHint : m.officeSlidesSearchHint;
  const emptyTitle =
    kind === 'sheet' ? m.officeSheetsEmptyTitle : m.officeSlidesEmptyTitle;
  const emptyDesc =
    kind === 'sheet'
      ? m.officeSheetsEmptyDescription
      : m.officeSlidesEmptyDescription;
  const moreLabel = kind === 'sheet' ? m.officeSheetsMore : m.officeSlidesMore;
  const titlePlaceholder =
    kind === 'sheet'
      ? m.officeSheetsTitlePlaceholder
      : m.officeSlidesTitlePlaceholder;

  const allowCreate =
    status !== 'no-permission' &&
    available &&
    canCreate &&
    Boolean(onCreateItem);
  const allowManage = status !== 'no-permission' && available && canManage;

  const openCreateDialog = () => {
    if (!allowCreate) return;
    setCreateText('');
    setCreateValidationError(null);
    setCreateError(null);
    setCreatingOpen(true);
  };

  const handleConfirmCreate = () => {
    if (!allowCreate || !onCreateItem) return;
    const trimmed = createText.trim();
    if (trimmed.length === 0) {
      setCreateValidationError(m.commonRequired);
      return;
    }
    setCreateValidationError(null);
    setCreateError(null);
    const capturedScope = scopeToken;
    actionLock.run(async () => {
      try {
        await onCreateItem({ kind, title: trimmed });
        if (activeScopeRef.current === capturedScope) {
          setCreatingOpen(false);
          setCreateText('');
        }
      } catch (error: unknown) {
        if (activeScopeRef.current === capturedScope) {
          setCreateError(
            resolveErrorMessage(error, m.commonSomethingWentWrong)
          );
        }
      }
    });
  };

  const handleConfirmRename = () => {
    if (!allowManage || !renaming || !onRenameItem) return;
    const trimmed = renameText.trim();
    if (trimmed.length === 0) {
      setRenameValidationError(m.commonRequired);
      return;
    }
    if (trimmed === renaming.title) {
      setRenameValidationError(null);
      setRenameError(null);
      setRenaming(null);
      return;
    }
    setRenameValidationError(null);
    setRenameError(null);
    const target = renaming;
    const capturedScope = scopeToken;
    const payload: OfficeRenamePayload = {
      id: target.id,
      title: trimmed,
      ...(target.extraFields !== undefined
        ? { extraFields: target.extraFields }
        : {}),
    };
    actionLock.run(async () => {
      try {
        await onRenameItem(payload);
        if (activeScopeRef.current === capturedScope) {
          setRenaming(null);
        }
      } catch (error: unknown) {
        if (activeScopeRef.current === capturedScope) {
          setRenameError(
            resolveErrorMessage(error, m.commonSomethingWentWrong)
          );
        }
      }
    });
  };

  const handleConfirmArchive = () => {
    if (!allowManage || !archiving || !onArchiveItem) return;
    setArchiveError(null);
    const id = archiving.id;
    const capturedScope = scopeToken;
    actionLock.run(async () => {
      try {
        await onArchiveItem(id);
        if (activeScopeRef.current === capturedScope) {
          setArchiving(null);
        }
      } catch (error: unknown) {
        if (activeScopeRef.current === capturedScope) {
          setArchiveError(
            resolveErrorMessage(error, m.commonSomethingWentWrong)
          );
        }
      }
    });
  };

  return (
    <Screen
      title={screenTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        allowCreate ? (
          <IconButton
            testID="office-list-create"
            icon="add"
            variant="primary"
            accessibilityLabel={newLabel}
            disabled={actionLock.isLocked}
            onPress={openCreateDialog}
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={items.length > 0}
        errorBanner={errorBanner}
        emptyIcon={kind === 'sheet' ? 'grid-outline' : 'easel-outline'}
        onRetry={onRetry}
        onEmptyAction={allowCreate ? openCreateDialog : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle,
          emptyDescription: emptyDesc,
          emptyActionLabel: allowCreate ? newLabel : undefined,
          errorTitle: m.officeLoadErrorTitle,
          errorDescription: errorDescription ?? m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {!available ? (
          <View style={styles.center}>
            <EmptyState
              icon={kind === 'sheet' ? 'grid-outline' : 'easel-outline'}
              title={m.officeUnavailableTitle}
              description={m.officeUnavailableDescription}
            />
          </View>
        ) : (
          <SectionList<OfficeItemSummary, OfficeSection>
            sections={sections}
            keyExtractor={(item) => item.id}
            stickySectionHeadersEnabled={false}
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['3'],
              gap: theme.space['2'],
            }}
            ListHeaderComponent={
              <View
                style={{
                  gap: theme.space['2'],
                  marginBottom: theme.space['2'],
                }}
              >
                <SearchField
                  testID="office-list-search"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder={searchHint}
                  clearLabel={m.commonClearSearch}
                />
                <Select<OfficeSort>
                  testID="office-list-sort"
                  label={m.officeSort}
                  placeholder={m.officeSort}
                  closeLabel={m.commonClose}
                  value={sort}
                  options={sortOptions}
                  onChange={setSort}
                />
              </View>
            }
            ListEmptyComponent={
              <EmptyState
                icon={kind === 'sheet' ? 'grid-outline' : 'easel-outline'}
                title={
                  searchQuery.trim().length > 0
                    ? m.officeSearchEmpty
                    : emptyTitle
                }
                description={
                  searchQuery.trim().length > 0 ? undefined : emptyDesc
                }
                actionLabel={
                  searchQuery.trim().length === 0 && allowCreate
                    ? newLabel
                    : undefined
                }
                onAction={
                  searchQuery.trim().length === 0 && allowCreate
                    ? openCreateDialog
                    : undefined
                }
              />
            }
            renderSectionHeader={({ section }) =>
              section.title ? (
                <View
                  testID={`office-group-${section.key}`}
                  style={{
                    paddingTop: theme.space['2'],
                    paddingBottom: theme.space['1'],
                  }}
                >
                  <Text variant="label" tone="muted">
                    {section.title}
                  </Text>
                </View>
              ) : null
            }
            renderItem={({ item, index, section }) => (
              <ListRow
                testID={`office-item-${item.id}`}
                title={item.title}
                subtitle={item.updatedAtLabel}
                leadingIcon={
                  kind === 'sheet' ? 'grid-outline' : 'easel-outline'
                }
                showChevron
                divider={index < section.data.length - 1}
                trailing={
                  allowManage && (onRenameItem || onArchiveItem) ? (
                    <View style={[styles.row, { gap: theme.space['1'] }]}>
                      {onRenameItem ? (
                        <Button
                          testID={`office-rename-${item.id}`}
                          label={m.officeRename}
                          size="sm"
                          variant="ghost"
                          onPress={() => {
                            setRenameValidationError(null);
                            setRenameError(null);
                            setRenaming(item);
                            setRenameText(item.title);
                          }}
                        />
                      ) : null}
                      {onArchiveItem ? (
                        <Button
                          testID={`office-archive-${item.id}`}
                          label={m.officeArchive}
                          size="sm"
                          variant="ghost"
                          onPress={() => {
                            setArchiveError(null);
                            setArchiving(item);
                          }}
                        />
                      ) : null}
                    </View>
                  ) : undefined
                }
                onPress={() => onOpenItem(item)}
              />
            )}
            ListFooterComponent={
              hasMore && onLoadMore ? (
                <View style={{ marginTop: theme.space['3'] }}>
                  <Button
                    testID="office-list-load-more"
                    label={moreLabel}
                    variant="outline"
                    onPress={onLoadMore}
                    fullWidth
                  />
                </View>
              ) : null
            }
          />
        )}
      </ScreenStateGate>

      <Dialog
        visible={creatingOpen}
        title={newLabel}
        confirmLabel={m.officeCreate}
        cancelLabel={m.commonCancel}
        confirmLoading={actionLock.isLocked}
        onConfirm={handleConfirmCreate}
        onCancel={() => {
          if (!actionLock.isLocked) {
            setCreatingOpen(false);
            setCreateValidationError(null);
            setCreateError(null);
          }
        }}
        testID="office-create-dialog"
      >
        {createError ? (
          <Banner
            testID="office-create-error"
            title={createError}
            tone="error"
          />
        ) : null}
        <TextField
          testID="office-create-input"
          label={m.officeTitleLabel}
          placeholder={titlePlaceholder}
          maxLength={200}
          errorText={createValidationError ?? undefined}
          value={createText}
          onChangeText={(next) => {
            setCreateValidationError(null);
            setCreateError(null);
            setCreateText(next);
          }}
        />
      </Dialog>

      <Dialog
        visible={renaming !== null}
        title={m.officeRename}
        confirmLabel={m.commonSave}
        cancelLabel={m.commonCancel}
        confirmLoading={actionLock.isLocked}
        onConfirm={handleConfirmRename}
        onCancel={() => {
          if (!actionLock.isLocked) {
            setRenaming(null);
            setRenameValidationError(null);
            setRenameError(null);
          }
        }}
        testID="office-rename-dialog"
      >
        {renameError ? (
          <Banner
            testID="office-rename-error"
            title={renameError}
            tone="error"
          />
        ) : null}
        <TextField
          testID="office-rename-input"
          label={m.officeTitleLabel}
          placeholder={titlePlaceholder}
          maxLength={200}
          errorText={renameValidationError ?? undefined}
          value={renameText}
          onChangeText={(next) => {
            setRenameValidationError(null);
            setRenameError(null);
            setRenameText(next);
          }}
        />
      </Dialog>

      <Dialog
        visible={archiving !== null}
        title={formatMessage(
          m.officeArchiveTitle,
          { title: archiving?.title ?? '' },
          locale
        )}
        description={m.officeArchiveMessage}
        confirmLabel={m.officeArchive}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={actionLock.isLocked}
        onConfirm={handleConfirmArchive}
        onCancel={() => {
          if (!actionLock.isLocked) {
            setArchiving(null);
            setArchiveError(null);
          }
        }}
        testID="office-archive-dialog"
      >
        {archiveError ? (
          <Banner
            testID="office-archive-error"
            title={archiveError}
            tone="error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
