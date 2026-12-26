import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  formatMoney,
  moneyAccessibilityLabel,
} from '../../logic/finance/decimal';
import {
  Card,
  EmptyState,
  IconButton,
  ListRow,
  Select,
  Tabs,
  Text,
  useTheme,
  type IconName,
  type SelectOption,
  type SorbetHueName,
  type TabItem,
} from '../../ui';
import {
  checkpointVarianceHue,
  checkpointVarianceTextTone,
  formatCheckpointDateParts,
  matchesCheckpointWalletFilter,
} from './checkpointLogic';
import type {
  CheckpointWalletEntry,
  CheckpointWalletFilter,
  CheckpointWalletSort,
} from './checkpointTypes';

export interface CheckpointWalletFiltersProps {
  entries: readonly CheckpointWalletEntry[];
  filter: CheckpointWalletFilter;
  sort: CheckpointWalletSort;
  locale: Locale;
  onFilterChange: (filter: CheckpointWalletFilter) => void;
  onSortChange: (sort: CheckpointWalletSort) => void;
}

export function CheckpointWalletFilters({
  entries,
  filter,
  sort,
  locale,
  onFilterChange,
  onSortChange,
}: CheckpointWalletFiltersProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const tabItems = useMemo<readonly TabItem<CheckpointWalletFilter>[]>(() => {
    const count = (target: CheckpointWalletFilter) =>
      entries.filter((entry) => matchesCheckpointWalletFilter(entry, target))
        .length;
    const archivedCount = count('archived');
    const items: TabItem<CheckpointWalletFilter>[] = [
      { key: 'all', label: m.financeAll, count: count('all') },
      {
        key: 'mismatched',
        label: m.financeCheckpointsMismatched,
        count: count('mismatched'),
      },
      {
        key: 'unchecked',
        label: m.financeCheckpointsUnchecked,
        count: count('unchecked'),
      },
    ];
    if (archivedCount > 0 || filter === 'archived') {
      items.push({
        key: 'archived',
        label: m.financeCheckpointsArchived,
        count: archivedCount,
      });
    }
    return items;
  }, [entries, filter, m]);

  const sortOptions = useMemo<readonly SelectOption<CheckpointWalletSort>[]>(
    () => [
      { value: 'name', label: m.financeCheckpointsSortName },
      { value: 'variance', label: m.financeCheckpointsSortVariance },
      { value: 'lastChecked', label: m.financeCheckpointsSortLastChecked },
    ],
    [m]
  );

  return (
    <View style={{ gap: theme.space['3'] }}>
      <Tabs<CheckpointWalletFilter>
        testID="checkpoint-filter-tabs"
        items={tabItems}
        value={filter}
        onChange={onFilterChange}
        scrollable
      />
      <Select<CheckpointWalletSort>
        testID="checkpoint-sort-select"
        label={m.financeCheckpointsSort}
        placeholder={m.financeCheckpointsSort}
        closeLabel={m.commonClose}
        value={sort}
        options={sortOptions}
        onChange={onSortChange}
      />
    </View>
  );
}

export interface CheckpointWalletListProps {
  entries: readonly CheckpointWalletEntry[];
  showAmounts: boolean;
  locale: Locale;
  canArchive: boolean;
  onOpen: (entry: CheckpointWalletEntry) => void;
  onArchive?: (entry: CheckpointWalletEntry, archived: boolean) => void;
}

export function CheckpointWalletList({
  entries,
  showAmounts,
  locale,
  canArchive,
  onOpen,
  onArchive,
}: CheckpointWalletListProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (entries.length === 0) {
    return (
      <Card>
        <EmptyState
          testID="checkpoint-wallets-no-matches"
          icon="filter-outline"
          title={m.financeCheckpointsNoMatches}
        />
      </Card>
    );
  }

  return (
    <Card padded={false} testID="checkpoint-wallet-list">
      {entries.map((entry, index) => {
        const { wallet, latest, status, isArchived } = entry;
        const walletName = wallet.name ?? m.financeWallet;
        const dateLabel = latest
          ? (latest.checkedDateLabel ??
            formatCheckpointDateParts(latest.checkedAt, locale)?.dateLabel ??
            latest.checkedAt)
          : null;
        const subtitle =
          latest === null
            ? m.financeCheckpointsNoCheckpoint
            : formatMessage(
                m.financeCheckpointsCheckedOn,
                { date: dateLabel ?? '' },
                locale
              );

        const leadingIcon: IconName = isArchived
          ? 'archive-outline'
          : status === 'balanced'
            ? 'checkmark-circle-outline'
            : status === 'mismatched'
              ? 'swap-vertical-outline'
              : 'wallet-outline';

        const leadingTone: SorbetHueName = isArchived
          ? 'gray'
          : status === 'balanced'
            ? 'green'
            : status === 'mismatched' && latest !== null
              ? checkpointVarianceHue(latest.currentVariance)
              : 'gray';

        let trailingText = '';
        let trailingA11y = '';
        let trailingTone: 'default' | 'destructive' | 'orange' | 'green' =
          'default';

        if (status === 'balanced') {
          trailingText = m.financeCheckpointsBalanced;
          trailingA11y = m.financeCheckpointsBalanced;
          trailingTone = isArchived ? 'default' : 'green';
        } else if (latest !== null) {
          trailingText = formatMoney(latest.currentVariance, latest.currency, {
            signed: true,
            showAmounts,
          });
          trailingA11y = moneyAccessibilityLabel(trailingText, {
            showAmounts,
            hiddenLabel: m.financeHiddenAmount,
            unreadableLabel: m.financeUnreadableAmount,
          });
          trailingTone =
            showAmounts && !isArchived
              ? checkpointVarianceTextTone(latest.currentVariance)
              : 'default';
        }

        const archiveActionLabel = isArchived
          ? m.financeWalletRestore
          : m.financeWalletArchive;

        return (
          <ListRow
            key={wallet.id}
            testID={`checkpoint-wallet-row-${wallet.id}`}
            title={walletName}
            subtitle={subtitle}
            leadingIcon={leadingIcon}
            leadingTone={leadingTone}
            divider={index < entries.length - 1}
            accessibilityLabel={[walletName, subtitle, trailingA11y]
              .filter(Boolean)
              .join(', ')}
            onPress={() => onOpen(entry)}
            trailing={
              <View style={[styles.trailingRow, { gap: theme.space['2'] }]}>
                {trailingText.length > 0 ? (
                  <Text
                    testID={`checkpoint-wallet-status-${wallet.id}`}
                    variant={status === 'balanced' ? 'small' : 'numeric'}
                    tone={trailingTone}
                    accessibilityLabel={trailingA11y}
                  >
                    {trailingText}
                  </Text>
                ) : null}
                {canArchive && onArchive ? (
                  <IconButton
                    testID={`checkpoint-archive-${wallet.id}`}
                    icon={isArchived ? 'refresh-outline' : 'archive-outline'}
                    accessibilityLabel={`${archiveActionLabel} ${walletName}`}
                    onPress={() => onArchive(entry, !isArchived)}
                  />
                ) : null}
              </View>
            }
          />
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  trailingRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
