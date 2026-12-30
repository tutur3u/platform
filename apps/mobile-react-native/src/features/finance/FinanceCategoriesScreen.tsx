import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  IconButton,
  matchesSearchQuery,
  Screen,
  ScreenStateGate,
  SearchField,
  Tabs,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
  type SorbetHueName,
} from '../../ui';
import { FinanceCategoryList, FinanceTagList } from './FinanceCategoryList';
import {
  FinanceCategorySheet,
  FinanceTagSheet,
  type CategoryDraft,
  type TagDraft,
} from './FinanceCategorySheet';
import { FinanceConfirmDialogs } from './FinanceDialogs';
import {
  normalizeColorHex,
  resolveErrorMessage,
  useScopedDraft,
} from './financeHelpers';
import type {
  FinanceCategoryItem,
  FinanceCategoryKind,
  FinanceCategorySavePayload,
  FinanceTagItem,
  FinanceTagSavePayload,
} from './types';

type TaxonomySection = 'categories' | 'tags';

export interface FinanceCategoriesScreenProps {
  scopeKey?: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  categories: readonly FinanceCategoryItem[];
  tags?: readonly FinanceTagItem[];
  canManage?: boolean;
  canManageCategories?: boolean;
  canManageTags?: boolean;
  describeError?: (error: unknown) => string | null | undefined;
  onSaveCategory?: (
    payload: FinanceCategorySavePayload
  ) => void | Promise<void>;
  onDeleteCategory?: (categoryId: string) => void | Promise<void>;
  onSaveTag?: (payload: FinanceTagSavePayload) => void | Promise<void>;
  onDeleteTag?: (tagId: string) => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function FinanceCategoriesScreen({
  scopeKey = 'default',
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  categories,
  tags,
  canManage = true,
  canManageCategories,
  canManageTags,
  describeError,
  onSaveCategory,
  onDeleteCategory,
  onSaveTag,
  onDeleteTag,
  onBack,
  onRetry,
  errorDescription,
}: FinanceCategoriesScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const hasTagsSupport = tags !== undefined || Boolean(onSaveTag);
  const allowManageCategories = canManageCategories ?? canManage;
  const allowManageTags = canManageTags ?? canManage;
  const isNoPermission = status === 'no-permission';

  const [section, setSection] = useState<TaxonomySection>('categories');
  const [activeKind, setActiveKind] = useState<FinanceCategoryKind>('expense');
  const [searchQuery, setSearchQuery] = useState('');
  const [catSheetOpen, setCatSheetOpen] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatSnapshot, setEditingCatSnapshot] =
    useState<FinanceCategoryItem | null>(null);
  const [deletingCat, setDeletingCat] = useState<FinanceCategoryItem | null>(
    null
  );
  const [tagSheetOpen, setTagSheetOpen] = useState(false);
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editingTagSnapshot, setEditingTagSnapshot] =
    useState<FinanceTagItem | null>(null);
  const [deletingTag, setDeletingTag] = useState<FinanceTagItem | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const scopeEpochRef = useRef(0);

  useEffect(() => {
    scopeEpochRef.current += 1;
    setSection('categories');
    setActiveKind('expense');
    setSearchQuery('');
    setCatSheetOpen(false);
    setEditingCatId(null);
    setEditingCatSnapshot(null);
    setDeletingCat(null);
    setTagSheetOpen(false);
    setEditingTagId(null);
    setEditingTagSnapshot(null);
    setDeletingTag(null);
    setConfirmDiscardOpen(false);
    setNameError(null);
    setFormError(null);
    setActionError(null);
  }, [scopeKey]);

  const editingCat = useMemo(
    () =>
      editingCatId
        ? (categories.find((i) => i.id === editingCatId) ?? editingCatSnapshot)
        : null,
    [categories, editingCatId, editingCatSnapshot]
  );
  const editingTag = useMemo(
    () =>
      editingTagId
        ? ((tags ?? []).find((i) => i.id === editingTagId) ??
          editingTagSnapshot)
        : null,
    [tags, editingTagId, editingTagSnapshot]
  );

  const catSourceDraft = useMemo<CategoryDraft>(
    () =>
      editingCat
        ? {
            name: editingCat.name,
            kind: editingCat.kind,
            tone: editingCat.tone,
            icon: editingCat.icon ?? null,
            color: normalizeColorHex(editingCat.color),
          }
        : {
            name: '',
            kind: activeKind,
            tone: 'blue',
            icon: null,
            color: theme.hues.blue.ink.toUpperCase(),
          },
    [editingCat, activeKind, theme.hues.blue.ink]
  );

  const tagSourceDraft = useMemo<TagDraft>(
    () =>
      editingTag
        ? {
            name: editingTag.name,
            tone: editingTag.tone ?? 'blue',
            color: normalizeColorHex(editingTag.color),
            description: editingTag.description ?? '',
          }
        : {
            name: '',
            tone: 'blue',
            color: theme.hues.blue.ink.toUpperCase(),
            description: '',
          },
    [editingTag, theme.hues.blue.ink]
  );

  const catDraft = useScopedDraft({
    source: catSourceDraft,
    ready: catSheetOpen,
    identity: `${scopeKey}:cat:${catSheetOpen ? (editingCatId ?? 'new') : 'closed'}`,
  });
  const tagDraft = useScopedDraft({
    source: tagSourceDraft,
    ready: tagSheetOpen,
    identity: `${scopeKey}:tag:${tagSheetOpen ? (editingTagId ?? 'new') : 'closed'}`,
  });

  const latestCatRef = useRef(catDraft.values);
  latestCatRef.current = catDraft.values;
  const latestTagRef = useRef(tagDraft.values);
  latestTagRef.current = tagDraft.values;

  const saveLock = useSubmitLock({
    onError: (err) =>
      setFormError(
        resolveErrorMessage(err, describeError, m.commonSomethingWentWrong)
      ),
  });
  const deleteLock = useSubmitLock({
    onError: (err) => {
      const code = err instanceof Error ? err.message : '';
      const fallback =
        code === 'TRANSACTION_CATEGORY_IN_USE'
          ? m.financeDeleteCategoryInUse
          : m.commonSomethingWentWrong;
      setActionError(resolveErrorMessage(err, describeError, fallback));
      setDeletingCat(null);
      setDeletingTag(null);
    },
  });

  useEffect(() => {
    if ((isNoPermission || !allowManageCategories) && catSheetOpen)
      setCatSheetOpen(false);
    if ((isNoPermission || !allowManageTags) && tagSheetOpen)
      setTagSheetOpen(false);
  }, [
    isNoPermission,
    allowManageCategories,
    allowManageTags,
    catSheetOpen,
    tagSheetOpen,
  ]);

  const toneLabels: Record<SorbetHueName, string> = {
    blue: m.taskBoardDetailColorBlue,
    gray: m.taskBoardDetailColorGray,
    green: m.taskBoardDetailColorGreen,
    orange: m.taskBoardDetailColorOrange,
    pink: m.taskBoardDetailColorPink,
    purple: m.taskBoardDetailColorPurple,
    red: m.taskBoardDetailColorRed,
    teal: m.appearanceAccentTeal,
    yellow: m.taskBoardDetailColorYellow,
  };
  const kindOptions = useMemo<readonly SelectOption<FinanceCategoryKind>[]>(
    () => [
      { value: 'expense', label: m.financeExpense },
      { value: 'income', label: m.financeIncome },
    ],
    [m]
  );

  const visibleCategories = useMemo(
    () =>
      categories.filter(
        (i) => i.kind === activeKind && matchesSearchQuery(i.name, searchQuery)
      ),
    [categories, activeKind, searchQuery]
  );
  const visibleTags = useMemo(
    () =>
      (tags ?? []).filter((i) =>
        matchesSearchQuery(`${i.name} ${i.description ?? ''}`, searchQuery)
      ),
    [tags, searchQuery]
  );

  const openCreate = () => {
    if (isNoPermission) return;
    setNameError(null);
    setFormError(null);
    if (section === 'tags') {
      if (!allowManageTags || !onSaveTag) return;
      setEditingTagId(null);
      setEditingTagSnapshot(null);
      setTagSheetOpen(true);
      return;
    }
    if (!allowManageCategories || !onSaveCategory) return;
    setEditingCatId(null);
    setEditingCatSnapshot(null);
    setCatSheetOpen(true);
  };

  const openEditCategory = (item: FinanceCategoryItem) => {
    if (isNoPermission || !allowManageCategories) return;
    setEditingCatId(item.id);
    setEditingCatSnapshot(item);
    setNameError(null);
    setFormError(null);
    setCatSheetOpen(true);
  };

  const openEditTag = (item: FinanceTagItem) => {
    if (isNoPermission || !allowManageTags) return;
    setEditingTagId(item.id);
    setEditingTagSnapshot(item);
    setNameError(null);
    setFormError(null);
    setTagSheetOpen(true);
  };

  const handleCloseSheet = () => {
    if (saveLock.isLocked) return;
    if (catSheetOpen ? catDraft.isDirty : tagDraft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    setCatSheetOpen(false);
    setTagSheetOpen(false);
  };

  const handleSaveCategory = () => {
    if (isNoPermission || !allowManageCategories || !onSaveCategory) return;
    const submitted = latestCatRef.current;
    const trimmedName = submitted.name.trim();
    if (trimmedName.length === 0) {
      setNameError(m.financeCategoryNameRequired);
      return;
    }
    const epoch = scopeEpochRef.current;
    setNameError(null);
    setFormError(null);
    saveLock.run(async () => {
      await onSaveCategory({
        id: editingCat?.id,
        name: trimmedName,
        isExpense: submitted.kind === 'expense',
        kind: submitted.kind,
        tone: submitted.tone,
        icon: submitted.icon,
        color:
          normalizeColorHex(submitted.color) ??
          theme.hues[submitted.tone].ink.toUpperCase(),
      });
      if (
        scopeEpochRef.current === epoch &&
        latestCatRef.current === submitted
      ) {
        catDraft.reset(submitted);
        setCatSheetOpen(false);
      }
    });
  };

  const handleSaveTag = () => {
    if (isNoPermission || !allowManageTags || !onSaveTag) return;
    const submitted = latestTagRef.current;
    const trimmedName = submitted.name.trim();
    if (trimmedName.length === 0) {
      setNameError(m.financeTagNameRequired);
      return;
    }
    const epoch = scopeEpochRef.current;
    setNameError(null);
    setFormError(null);
    saveLock.run(async () => {
      await onSaveTag({
        id: editingTag?.id,
        name: trimmedName,
        color:
          normalizeColorHex(submitted.color) ??
          theme.hues[submitted.tone].ink.toUpperCase(),
        description: submitted.description.trim() || null,
      });
      if (
        scopeEpochRef.current === epoch &&
        latestTagRef.current === submitted
      ) {
        tagDraft.reset(submitted);
        setTagSheetOpen(false);
      }
    });
  };

  const handleDelete = () => {
    if (isNoPermission) return;
    const epoch = scopeEpochRef.current;
    if (deletingCat && allowManageCategories && onDeleteCategory) {
      const id = deletingCat.id;
      setActionError(null);
      deleteLock.run(async () => {
        await onDeleteCategory(id);
        if (scopeEpochRef.current === epoch) setDeletingCat(null);
      });
      return;
    }
    if (deletingTag && allowManageTags && onDeleteTag) {
      const id = deletingTag.id;
      setActionError(null);
      deleteLock.run(async () => {
        await onDeleteTag(id);
        if (scopeEpochRef.current === epoch) setDeletingTag(null);
      });
    }
  };

  const canCreateCurrent =
    !isNoPermission &&
    (section === 'tags'
      ? allowManageTags && Boolean(onSaveTag)
      : allowManageCategories && Boolean(onSaveCategory));

  return (
    <Screen
      title={m.financeCategories}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        canCreateCurrent ? (
          <IconButton
            testID="finance-categories-create"
            icon="add"
            variant="primary"
            accessibilityLabel={
              section === 'tags' ? m.financeCreateTag : m.financeCreateCategory
            }
            onPress={openCreate}
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={categories.length > 0 || (tags?.length ?? 0) > 0}
        errorBanner={errorBanner}
        emptyIcon="pricetags-outline"
        onRetry={onRetry}
        onEmptyAction={canCreateCurrent ? openCreate : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeNoCategories,
          emptyDescription: m.financeManageCategoriesEmptyBody,
          emptyActionLabel: canCreateCurrent
            ? m.financeCreateCategory
            : undefined,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.financeNoAccessTitle,
          noPermissionDescription: m.financeNoAccessBody,
        }}
      >
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            gap: theme.space['3'],
          }}
        >
          {actionError ? (
            <Banner
              testID="finance-categories-action-error"
              title={actionError}
              tone="error"
            />
          ) : null}
          {hasTagsSupport ? (
            <Tabs<TaxonomySection>
              testID="finance-taxonomy-tabs"
              value={section}
              onChange={setSection}
              items={[
                { key: 'categories', label: m.financeCategories },
                { key: 'tags', label: m.financeTags },
              ]}
            />
          ) : null}
          <SearchField
            testID="finance-categories-search"
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={m.financeSearchCategories}
            clearLabel={m.commonClearSearch}
          />
          {section === 'categories' ? (
            <FinanceCategoryList
              locale={locale}
              activeKind={activeKind}
              searchQuery={searchQuery}
              categories={visibleCategories}
              canManage={allowManageCategories && !isNoPermission}
              canCreate={canCreateCurrent}
              deleteLocked={deleteLock.isLocked}
              onKindChange={setActiveKind}
              onCreate={openCreate}
              onEdit={onSaveCategory ? openEditCategory : undefined}
              onDelete={onDeleteCategory ? setDeletingCat : undefined}
            />
          ) : (
            <FinanceTagList
              locale={locale}
              searchQuery={searchQuery}
              tags={visibleTags}
              canManage={allowManageTags && !isNoPermission}
              canCreate={canCreateCurrent}
              deleteLocked={deleteLock.isLocked}
              onCreate={openCreate}
              onEdit={onSaveTag ? openEditTag : undefined}
              onDelete={onDeleteTag ? setDeletingTag : undefined}
            />
          )}
        </ScrollView>
      </ScreenStateGate>

      <FinanceCategorySheet
        visible={catSheetOpen}
        isEditing={editingCat !== null}
        locale={locale}
        values={catDraft.values}
        kindOptions={kindOptions}
        toneLabels={toneLabels}
        nameError={nameError}
        formError={formError}
        saving={saveLock.isLocked}
        onClose={handleCloseSheet}
        onUpdateField={catDraft.updateField}
        onClearNameError={() => setNameError(null)}
        onSave={handleSaveCategory}
      />

      <FinanceTagSheet
        visible={tagSheetOpen}
        isEditing={editingTag !== null}
        locale={locale}
        values={tagDraft.values}
        toneLabels={toneLabels}
        nameError={nameError}
        formError={formError}
        saving={saveLock.isLocked}
        onClose={handleCloseSheet}
        onUpdateField={tagDraft.updateField}
        onClearNameError={() => setNameError(null)}
        onSave={handleSaveTag}
      />

      <FinanceConfirmDialogs
        locale={locale}
        deleteVisible={deletingCat !== null || deletingTag !== null}
        deleteTitle={deletingTag ? m.financeDeleteTag : m.financeDeleteCategory}
        deleteDescription={
          deletingTag
            ? m.financeDeleteTagConfirm
            : m.financeDeleteCategoryConfirm
        }
        deleteLoading={deleteLock.isLocked}
        deleteTestID="finance-category-delete-dialog"
        discardVisible={confirmDiscardOpen}
        discardTestID="finance-category-discard-dialog"
        onConfirmDelete={handleDelete}
        onCancelDelete={() => {
          setDeletingCat(null);
          setDeletingTag(null);
        }}
        onConfirmDiscard={() => {
          catDraft.reset(catSourceDraft);
          tagDraft.reset(tagSourceDraft);
          setConfirmDiscardOpen(false);
          setCatSheetOpen(false);
          setTagSheetOpen(false);
        }}
        onCancelDiscard={() => setConfirmDiscardOpen(false)}
      />
    </Screen>
  );
}
