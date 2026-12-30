import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Tabs,
  Text,
  useTheme,
} from '../../ui';
import type {
  FinanceCategoryItem,
  FinanceCategoryKind,
  FinanceTagItem,
} from './types';

export interface FinanceCategoryListProps {
  locale: Locale;
  activeKind: FinanceCategoryKind;
  searchQuery: string;
  categories: readonly FinanceCategoryItem[];
  canManage: boolean;
  canCreate: boolean;
  deleteLocked: boolean;
  onKindChange: (kind: FinanceCategoryKind) => void;
  onCreate: () => void;
  onEdit?: (item: FinanceCategoryItem) => void;
  onDelete?: (item: FinanceCategoryItem) => void;
}

export function FinanceCategoryList({
  locale,
  activeKind,
  searchQuery,
  categories,
  canManage,
  canCreate,
  deleteLocked,
  onKindChange,
  onCreate,
  onEdit,
  onDelete,
}: FinanceCategoryListProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const hasSearch = searchQuery.trim().length > 0;

  return (
    <>
      <Tabs<FinanceCategoryKind>
        testID="finance-categories-tabs"
        value={activeKind}
        onChange={onKindChange}
        items={[
          { key: 'expense', label: m.financeExpense },
          { key: 'income', label: m.financeIncome },
        ]}
      />

      {categories.length === 0 ? (
        <EmptyState
          icon="pricetags-outline"
          title={hasSearch ? m.commonNoSearchResults : m.financeNoCategories}
          description={
            hasSearch ? undefined : m.financeManageCategoriesEmptyBody
          }
          actionLabel={
            !hasSearch && canCreate ? m.financeCreateCategory : undefined
          }
          onAction={!hasSearch && canCreate ? onCreate : undefined}
        />
      ) : (
        categories.map((item) => (
          <Card key={item.id} testID={`finance-category-${item.id}`}>
            <View style={{ gap: theme.space['2'] }}>
              <View style={[styles.row, { gap: theme.space['2'] }]}>
                <View
                  style={[
                    styles.colorDot,
                    { backgroundColor: theme.hues[item.tone].fill },
                  ]}
                />
                <View style={styles.flex}>
                  <Text variant="ui" numberOfLines={1}>
                    {item.name}
                  </Text>
                </View>
                <Badge
                  label={
                    item.kind === 'expense' ? m.financeExpense : m.financeIncome
                  }
                  tone={item.kind === 'expense' ? 'orange' : 'green'}
                />
              </View>

              {canManage ? (
                <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
                  {onEdit ? (
                    <Button
                      testID={`finance-category-edit-${item.id}`}
                      label={m.commonEdit}
                      size="sm"
                      variant="outline"
                      onPress={() => onEdit(item)}
                    />
                  ) : null}
                  {onDelete ? (
                    <Button
                      testID={`finance-category-delete-${item.id}`}
                      label={m.commonDelete}
                      size="sm"
                      variant="destructive"
                      disabled={deleteLocked}
                      onPress={() => onDelete(item)}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          </Card>
        ))
      )}
    </>
  );
}

export interface FinanceTagListProps {
  locale: Locale;
  searchQuery: string;
  tags: readonly FinanceTagItem[];
  canManage: boolean;
  canCreate: boolean;
  deleteLocked: boolean;
  onCreate: () => void;
  onEdit?: (item: FinanceTagItem) => void;
  onDelete?: (item: FinanceTagItem) => void;
}

export function FinanceTagList({
  locale,
  searchQuery,
  tags,
  canManage,
  canCreate,
  deleteLocked,
  onCreate,
  onEdit,
  onDelete,
}: FinanceTagListProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const hasSearch = searchQuery.trim().length > 0;

  if (tags.length === 0) {
    return (
      <EmptyState
        icon="pricetag-outline"
        title={hasSearch ? m.commonNoSearchResults : m.financeNoTags}
        description={hasSearch ? undefined : m.financeManageTagsEmptyBody}
        actionLabel={!hasSearch && canCreate ? m.financeCreateTag : undefined}
        onAction={!hasSearch && canCreate ? onCreate : undefined}
      />
    );
  }

  return (
    <>
      {tags.map((tag) => (
        <Card key={tag.id} testID={`finance-tag-${tag.id}`}>
          <View style={{ gap: theme.space['2'] }}>
            <View style={[styles.row, { gap: theme.space['2'] }]}>
              <View
                style={[
                  styles.colorDot,
                  { backgroundColor: theme.hues[tag.tone ?? 'blue'].fill },
                ]}
              />
              <View style={styles.flex}>
                <Text variant="ui" numberOfLines={1}>
                  {tag.name}
                </Text>
                {tag.description ? (
                  <Text variant="small" tone="muted" numberOfLines={2}>
                    {tag.description}
                  </Text>
                ) : null}
              </View>
            </View>

            {canManage ? (
              <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
                {onEdit ? (
                  <Button
                    testID={`finance-tag-edit-${tag.id}`}
                    label={m.commonEdit}
                    size="sm"
                    variant="outline"
                    onPress={() => onEdit(tag)}
                  />
                ) : null}
                {onDelete ? (
                  <Button
                    testID={`finance-tag-delete-${tag.id}`}
                    label={m.commonDelete}
                    size="sm"
                    variant="destructive"
                    disabled={deleteLocked}
                    onPress={() => onDelete(tag)}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        </Card>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  colorDot: { width: 14, height: 14, borderRadius: 7 },
  actionsRow: { flexDirection: 'row', justifyContent: 'flex-end' },
});
