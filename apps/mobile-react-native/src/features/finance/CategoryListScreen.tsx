import React, { useMemo, useState } from 'react';
import {
  FlatList,
  type RefreshControlProps,
  StyleSheet,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  Tabs,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { formatMoney, moneyAccessibilityLabel } from './formatMoney';
import type { FinanceCategory } from './types';

export type CategoryFilterTab = 'all' | 'expense' | 'income';

export interface CategoryListScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  categories: readonly FinanceCategory[];
  workspaceCurrency: string;
  filter: CategoryFilterTab;
  onFilterChange: (filter: CategoryFilterTab) => void;
  showAmounts?: boolean;
  canCreate?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  /** Left out where no totals are shown. */
  onToggleAmounts?: () => void;
  onCreateCategory?: () => void;
  onEditCategory?: (category: FinanceCategory) => void;
  onDeleteCategory?: (category: FinanceCategory) => void | Promise<void>;
  onDeleteError?: (error: unknown) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  /** Pull to refresh. */
  refreshControl?: React.ReactElement<RefreshControlProps>;
}

export function CategoryListScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  categories,
  workspaceCurrency,
  filter,
  onFilterChange,
  showAmounts = false,
  canCreate = true,
  canEdit = true,
  canDelete = true,
  onToggleAmounts,
  onCreateCategory,
  onEditCategory,
  onDeleteCategory,
  onDeleteError,
  onBack,
  onRetry,
  errorDescription,
  refreshControl,
}: CategoryListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [deleting, setDeleting] = useState<FinanceCategory | null>(null);
  const deleteLock = useSubmitLock({ onError: onDeleteError });

  const visible = useMemo(() => {
    switch (filter) {
      case 'expense':
        return categories.filter((c) => c.isExpense === true);
      case 'income':
        return categories.filter((c) => c.isExpense === false);
      default:
        return categories;
    }
  }, [categories, filter]);

  return (
    <Screen
      title={m.financeCategories}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
          {onToggleAmounts ? (
            <IconButton
              testID="categories-toggle-amounts"
              icon={showAmounts ? 'eye-off-outline' : 'eye-outline'}
              accessibilityLabel={
                showAmounts ? m.financeHideAmounts : m.financeShowAmounts
              }
              onPress={onToggleAmounts}
            />
          ) : null}
          {canCreate && onCreateCategory ? (
            <IconButton
              testID="categories-create"
              icon="add"
              variant="primary"
              accessibilityLabel={m.financeCreateCategory}
              onPress={onCreateCategory}
            />
          ) : null}
        </View>
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={categories.length > 0}
        errorBanner={errorBanner}
        emptyIcon="pricetag-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? onCreateCategory : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeNoCategories,
          emptyActionLabel: m.financeCreateCategory,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <FlatList
          data={visible}
          refreshControl={refreshControl}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
          ListHeaderComponent={
            <Tabs<CategoryFilterTab>
              testID="categories-filter-tabs"
              value={filter}
              onChange={onFilterChange}
              items={[
                { key: 'all', label: m.financeAll },
                { key: 'expense', label: m.financeExpense },
                { key: 'income', label: m.financeIncome },
              ]}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="pricetag-outline"
              title={m.financeNoCategories}
              actionLabel={
                canCreate && onCreateCategory
                  ? m.financeCreateCategory
                  : undefined
              }
              onAction={onCreateCategory}
            />
          }
          renderItem={({ item }) => (
            <Card testID={`category-card-${item.id}`}>
              <View style={[styles.row, { gap: theme.space['3'] }]}>
                <View style={[styles.flex, { gap: theme.space['1'] }]}>
                  <Text variant="ui">{item.name}</Text>
                  <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
                    {item.isExpense === null ? null : (
                      <Badge
                        label={
                          item.isExpense ? m.financeExpense : m.financeIncome
                        }
                        tone={item.isExpense ? 'red' : 'green'}
                        calm
                      />
                    )}
                    {item.totalAmount !== undefined && item.totalAmount !== null
                      ? (() => {
                          const totalText = formatMoney(
                            item.totalAmount,
                            workspaceCurrency,
                            {
                              showAmounts,
                            }
                          );
                          return (
                            <View
                              accessible
                              accessibilityLabel={moneyAccessibilityLabel(
                                totalText,
                                {
                                  showAmounts,
                                  hiddenLabel: m.financeHiddenAmount,
                                  unreadableLabel: m.financeUnreadableAmount,
                                }
                              )}
                            >
                              <Badge label={totalText} tone="neutral" calm />
                            </View>
                          );
                        })()
                      : null}
                  </View>
                </View>
                {canEdit && onEditCategory ? (
                  <IconButton
                    testID={`category-edit-${item.id}`}
                    icon="create-outline"
                    accessibilityLabel={`${m.commonEdit} ${item.name}`}
                    onPress={() => onEditCategory(item)}
                  />
                ) : null}
                {canDelete && onDeleteCategory ? (
                  <IconButton
                    testID={`category-delete-${item.id}`}
                    icon="trash-outline"
                    variant="destructive"
                    accessibilityLabel={`${m.financeDeleteCategory} ${item.name}`}
                    onPress={() => setDeleting(item)}
                  />
                ) : null}
              </View>
            </Card>
          )}
        />

        <Dialog
          testID="category-delete-dialog"
          visible={deleting !== null}
          title={m.financeDeleteCategory}
          description={m.financeDeleteCategoryConfirm}
          confirmLabel={m.commonDelete}
          cancelLabel={m.commonCancel}
          destructive
          confirmLoading={deleteLock.isLocked}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const target = deleting;
            if (!target || !onDeleteCategory) return;
            deleteLock.run(async () => {
              await onDeleteCategory(target);
              setDeleting(null);
            });
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  badges: { flexDirection: 'row', flexWrap: 'wrap' },
});
