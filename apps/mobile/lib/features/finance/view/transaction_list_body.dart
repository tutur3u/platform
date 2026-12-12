import 'package:flutter/material.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/kit/app_grouped_slice.dart';
import 'package:mobile/data/models/finance/transaction.dart';
import 'package:mobile/features/finance/cubit/transaction_list_cubit.dart';
import 'package:mobile/features/finance/utils/finance_period.dart';
import 'package:mobile/features/finance/view/transaction_custom_range_sheet.dart';
import 'package:mobile/features/finance/view/transaction_list_empty.dart';
import 'package:mobile/features/finance/view/transaction_list_filters.dart';
import 'package:mobile/features/finance/widgets/finance_period_bar.dart';
import 'package:mobile/features/finance/widgets/finance_transaction_row.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/nova_loading_indicator.dart';
import 'package:mobile/widgets/pending_sync_frame.dart';

class TransactionListBody extends StatelessWidget {
  const TransactionListBody({
    required this.state,
    required this.controller,
    required this.onRefresh,
    required this.onTransactionTap,
    required this.onFiltersChanged,
    required this.onClearFilters,
    required this.onCreate,
    this.grouping = FinancePeriodKind.day,
    this.onGroupingChanged,
    this.onClearSearch,
    this.onLoadMore,
    this.workspaceId,
    this.showTagFilter = false,
    this.showCreatorFilter = false,
    this.now,
    super.key,
  });

  final TransactionListState state;
  final FinancePeriodKind grouping;
  final ValueChanged<FinancePeriodKind>? onGroupingChanged;
  final ScrollController controller;
  final Future<void> Function() onRefresh;
  final ValueChanged<Transaction> onTransactionTap;
  final TransactionFiltersChanged onFiltersChanged;
  final VoidCallback onClearFilters;

  /// Clears the query; defaults to [onClearFilters].
  final VoidCallback? onClearSearch;
  final VoidCallback? onCreate;
  final VoidCallback? onLoadMore;
  final String? workspaceId;
  final bool showTagFilter;
  final bool showCreatorFilter;
  final DateTime? now;

  Future<void> _pickDateRange(BuildContext context, DateTime today) async {
    final selection = await showTransactionDateRange(
      context,
      state.query,
      today,
    );
    if (!context.mounted || selection == null) return;
    onFiltersChanged(
      state.query.withDateRange(selection.start, selection.end),
      state.walletId,
    );
  }

  @override
  Widget build(BuildContext context) {
    final groups = groupTransactionsByPeriod(state.transactions, grouping);
    final today = now ?? DateTime.now();
    final query = state.query;
    final start = query.start;
    final end = query.inclusiveEnd;
    final dates = MaterialLocalizations.of(context);
    final customLabel = query.isCustomDateRange && start != null && end != null
        ? '${dates.formatCompactDate(start)} – ${dates.formatCompactDate(end)}'
        : null;
    return NovaRefreshIndicator(
      onRefresh: onRefresh,
      child: CustomScrollView(
        controller: controller,
        physics: const AlwaysScrollableScrollPhysics(),
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        slivers: [
          SliverAppPage(
            includeBottom: false,
            sliver: SliverPersistentHeader(
              pinned: true,
              delegate: FinancePinnedHeaderDelegate(
                extent: financePeriodBarExtent(context),
                child: FinancePeriodBar(
                  key: const ValueKey('finance-transactions-period'),
                  period: customLabel == null ? financePeriodOf(query) : null,
                  customLabel: customLabel,
                  kinds: financeAllPeriodKinds,
                  onCustomRange: () => _pickDateRange(context, today),
                  now: today,
                  onChanged: (period) => onFiltersChanged(
                    query.copyWith(
                      start: period.start,
                      end: period.end,
                      isCustomDateRange: false,
                    ),
                    state.walletId,
                  ),
                  onAllTime: () => onFiltersChanged(
                    query.copyWith(
                      start: null,
                      end: null,
                      isCustomDateRange: false,
                    ),
                    state.walletId,
                  ),
                ),
              ),
            ),
          ),
          SliverToBoxAdapter(
            child: TransactionListFilters(
              state: state,
              onChanged: onFiltersChanged,
              grouping: grouping,
              onGroupingChanged: onGroupingChanged,
              onClearFilters: onClearFilters,
              showTagFilter: showTagFilter,
              showCreatorFilter: showCreatorFilter,
            ),
          ),
          SliverAppPage(
            includeTop: false,
            sliver: _GroupedLedger(
              key: ValueKey((workspaceId, state.scopeKey, grouping)),
              groups: groups,
              grouping: grouping,
              currency: state.workspaceCurrency,
              hasMore: state.hasMore,
              now: now,
              row: _row,
              footer: _footer(context, groups.isEmpty),
            ),
          ),
        ],
      ),
    );
  }

  Widget _footer(BuildContext context, bool empty) {
    final l10n = context.l10n;
    if (state.status == TransactionListStatus.loading ||
        state.status == TransactionListStatus.initial) {
      return const Padding(
        padding: EdgeInsets.only(top: AppSpacing.lg),
        child: AppSkeletonRows(count: 3),
      );
    }
    if (state.status == TransactionListStatus.error) {
      return Padding(
        padding: const EdgeInsets.only(top: AppSpacing.lg),
        child: AppStateMessage(
          icon: Icons.error_outline,
          title: l10n.commonSomethingWentWrong,
          message: state.error,
          actionLabel: l10n.commonRetry,
          onAction: onRefresh,
        ),
      );
    }
    if (state.hasMore && onLoadMore != null) {
      return Center(
        child: TextButton(
          onPressed: onLoadMore,
          child: Text(l10n.commonLoadMore),
        ),
      );
    }
    return empty
        ? Padding(
            padding: const EdgeInsets.only(top: AppSpacing.lg),
            child: TransactionListEmptyState(
              state: state,
              onCreate: onCreate,
              onClearFilters: onClearFilters,
              onClearSearch: onClearSearch ?? onClearFilters,
            ),
          )
        : const SizedBox.shrink();
  }

  Widget _row(Transaction transaction) {
    final row = FinanceTransactionRow(
      transaction: transaction,
      showDate: grouping != FinancePeriodKind.day,
      fallbackCurrency: state.workspaceCurrency,
      exchangeRates: state.exchangeRates,
      onTap: () => onTransactionTap(transaction),
    );
    final scope = workspaceId;
    return scope == null
        ? row
        : PendingSyncFrame(
            workspaceId: scope,
            entityId: transaction.id,
            feature: 'finance',
            child: row,
          );
  }
}

class _GroupedLedger extends StatefulWidget {
  const _GroupedLedger({
    required this.groups,
    required this.hasMore,
    required this.grouping,
    required this.currency,
    required this.now,
    required this.row,
    required this.footer,
    super.key,
  });

  final List<FinanceDayGroup> groups;
  final bool hasMore;
  final FinancePeriodKind grouping;
  final String currency;
  final DateTime? now;
  final Widget Function(Transaction) row;
  final Widget footer;

  @override
  State<_GroupedLedger> createState() => _GroupedLedgerState();
}

class _GroupedLedgerState extends State<_GroupedLedger> {
  final _collapsed = <DateTime>{};

  @override
  Widget build(BuildContext context) {
    final entries = [
      for (final group in widget.groups) ...[
        (group, -1),
        if (!_collapsed.contains(group.day))
          for (var i = 0; i < group.transactions.length; i++) (group, i),
      ],
    ];
    return SliverList.builder(
      itemCount: entries.length + 1,
      itemBuilder: (context, index) {
        if (index == entries.length) return widget.footer;
        final (group, position) = entries[index];
        if (position == -1) return _header(context, group);
        return AppGroupedSlice(
          position: AppSlicePosition.of(position, group.transactions.length),
          dividerInset: 64,
          child: widget.row(group.transactions[position]),
        );
      },
    );
  }

  Widget _header(BuildContext context, FinanceDayGroup group) {
    final expanded = !_collapsed.contains(group.day);
    final period = FinancePeriod.containing(widget.grouping, group.day);
    return Semantics(
      expanded: expanded,
      button: true,
      child: InkWell(
        key: ValueKey('finance-group-header-${group.day.toIso8601String()}'),
        onTap: () => setState(() {
          if (!_collapsed.remove(group.day)) _collapsed.add(group.day);
        }),
        child: ConstrainedBox(
          constraints: const BoxConstraints(
            minHeight: kMinInteractiveDimension,
          ),
          child: Row(
            children: [
              Icon(
                expanded ? Icons.expand_more : Icons.chevron_right,
                size: 18,
              ),
              Expanded(
                child: FinanceDayHeader(
                  group: group,
                  label: widget.grouping == FinancePeriodKind.day
                      ? null
                      : period.label(
                          Localizations.localeOf(context).toString(),
                        ),
                  showNet: !widget.hasMore || group != widget.groups.last,
                  fallbackCurrency: widget.currency,
                  now: widget.now,
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: AppSpacing.sm),
                child: Text(
                  '(${group.transactions.length})',
                  style: Theme.of(context).textTheme.labelSmall,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
