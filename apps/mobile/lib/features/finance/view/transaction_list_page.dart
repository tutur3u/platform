import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/components/app_toast.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/data/models/finance/transaction.dart';
import 'package:mobile/data/models/finance/transaction_query.dart';
import 'package:mobile/data/repositories/finance_repository.dart';
import 'package:mobile/features/finance/cubit/transaction_list_cubit.dart';
import 'package:mobile/features/finance/finance_permissions.dart';
import 'package:mobile/features/finance/utils/finance_period.dart';
import 'package:mobile/features/finance/view/transaction_detail_action.dart';
import 'package:mobile/features/finance/view/transaction_export_sheet.dart';
import 'package:mobile/features/finance/view/transaction_import_sheet.dart';
import 'package:mobile/features/finance/view/transaction_list_body.dart';
import 'package:mobile/features/finance/widgets/finance_money.dart';
import 'package:mobile/features/finance/widgets/finance_shell_actions.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mobile/features/shell/view/shell_title_override.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/l10n/l10n.dart';

Future<void> _loadFromWorkspace(
  BuildContext context,
  TransactionListCubit cubit, {
  bool forceRefresh = false,
}) async {
  final ws = context.read<WorkspaceCubit>().state.currentWorkspace;
  if (ws == null) {
    return;
  }
  await cubit.load(ws.id, forceRefresh: forceRefresh);
}

/// Transactions: kind, month, wallet and category filters, their In/Out
/// totals, and every matching transaction grouped by day. It opens on the
/// current month.
class TransactionListPage extends StatelessWidget {
  const TransactionListPage({
    this.initialTransactionId,
    this.startInSearch = false,
    this.repository,
    this.now,
    super.key,
  });

  final bool startInSearch;

  final String? initialTransactionId;

  /// Injected in tests; the page builds its own otherwise.
  final FinanceRepository? repository;
  final DateTime? now;

  @override
  Widget build(BuildContext context) {
    return RepositoryProvider(
      create: (_) => repository ?? FinanceRepository(),
      child: BlocProvider(
        create: (context) {
          final wsId = context
              .read<WorkspaceCubit>()
              .state
              .currentWorkspace
              ?.id;
          final initialQuery = startInSearch
              ? const FinanceTransactionQuery()
              : FinanceTransactionQuery.month(now ?? DateTime.now());
          final cubit = TransactionListCubit(
            financeRepository: context.read<FinanceRepository>(),
            initialState: TransactionListState(query: initialQuery),
          );
          if (wsId != null) unawaited(_loadFromWorkspace(context, cubit));
          return cubit;
        },
        child: _TransactionListView(
          initialTransactionId: initialTransactionId,
          startInSearch: startInSearch,
          now: now,
        ),
      ),
    );
  }
}

class _TransactionListView extends StatefulWidget {
  const _TransactionListView({
    required this.startInSearch,
    this.initialTransactionId,
    this.now,
  });

  final bool startInSearch;
  final String? initialTransactionId;
  final DateTime? now;

  @override
  State<_TransactionListView> createState() => _TransactionListViewState();
}

class _TransactionListViewState extends State<_TransactionListView> {
  final _scrollController = ScrollController();
  final _searchController = TextEditingController();
  Timer? _debounce;
  bool _isSearchVisible = false;
  FinancePeriodKind _grouping = FinancePeriodKind.day;

  @override
  void initState() {
    super.initState();
    _isSearchVisible = widget.startInSearch;
    _scrollController.addListener(_onScroll);
    if (widget.initialTransactionId != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) unawaited(_openInitialTransaction());
      });
    }
  }

  Future<void> _openInitialTransaction() async {
    final transactionId = widget.initialTransactionId;
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (transactionId == null || wsId == null) return;
    final repository = context.read<FinanceRepository>();
    final state = context.read<TransactionListCubit>().state;
    final cached = state.transactions
        .where((transaction) => transaction.id == transactionId)
        .firstOrNull;
    final transaction =
        cached ??
        await repository.getTransactionById(
          wsId: wsId,
          transactionId: transactionId,
        );
    if (!mounted ||
        transaction == null ||
        context.read<WorkspaceCubit>().state.currentWorkspace?.id != wsId) {
      return;
    }
    await _openTransaction(transaction);
  }

  @override
  void dispose() {
    _scrollController
      ..removeListener(_onScroll)
      ..dispose();
    _searchController.dispose();
    _debounce?.cancel();
    super.dispose();
  }

  Future<void> _onRefresh() => _loadFromWorkspace(
    context,
    context.read<TransactionListCubit>(),
    forceRefresh: true,
  );

  void _onScroll() {
    if (!_scrollController.hasClients) return;
    final position = _scrollController.position;
    if (position.pixels >= position.maxScrollExtent - 240) {
      unawaited(context.read<TransactionListCubit>().loadMore());
    }
  }

  void _onSearchChanged(String query) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), () {
      unawaited(context.read<TransactionListCubit>().setSearch(query));
    });
  }

  void _closeSearch() {
    _debounce?.cancel();
    _searchController.clear();
    unawaited(context.read<TransactionListCubit>().setSearch(''));
    setState(() => _isSearchVisible = false);
  }

  Future<void> _openTransaction(Transaction transaction) async {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;
    final state = context.read<TransactionListCubit>().state;
    final changed = await openTransactionDetailSheet(
      context,
      wsId: wsId,
      transaction: transaction,
      repository: context.read<FinanceRepository>(),
      workspaceCurrency: state.workspaceCurrency,
      exchangeRates: state.exchangeRates,
    );
    if (mounted &&
        changed &&
        context.read<WorkspaceCubit>().state.currentWorkspace?.id == wsId) {
      await _onRefresh();
    }
  }

  Future<void> _onCreateTransaction() async {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;
    final state = context.read<TransactionListCubit>().state;
    final created = await openCreateTransactionSheet(
      context,
      wsId: wsId,
      repository: context.read<FinanceRepository>(),
      exchangeRates: state.exchangeRates,
      initialWalletId: state.walletId,
    );
    if (!mounted || !created) return;
    showAppToast(context, message: context.l10n.financeTransactionSaved);
    await _onRefresh();
  }

  /// Clears non-date filters and keeps the period and search.
  void _clearFilters() {
    final state = context.read<TransactionListCubit>().state;
    unawaited(
      context.read<TransactionListCubit>().setFilters(
        query: FinanceTransactionQuery(
          start: state.query.start,
          end: state.query.end,
          isCustomDateRange: state.query.isCustomDateRange,
        ),
        walletId: null,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final showAmounts = financeAmountsVisible(context);
    return BlocListener<WorkspaceCubit, WorkspaceState>(
      listenWhen: (prev, curr) =>
          prev.currentWorkspace?.id != curr.currentWorkspace?.id,
      listener: (context, _) {
        _debounce?.cancel();
        _searchController.clear();
        setState(() => _isSearchVisible = false);
        unawaited(_onRefresh());
      },
      child: Stack(
        fit: StackFit.expand,
        children: [
          ShellTitleOverride(
            ownerId: 'finance-transactions',
            locations: const {Routes.transactions},
            title: l10n.financeTransactions,
            showLeadingBrand: false,
            showAvatar: false,
          ),
          ShellChromeActions(
            ownerId: 'finance-transactions',
            locations: const {Routes.transactions},
            actions: [
              financeSearchAction(
                id: 'finance-transactions-search',
                active: _isSearchVisible,
                hint: l10n.financeSearchTransactions,
                controller: _searchController,
                onChanged: _onSearchChanged,
                hasQuery: context.select<TransactionListCubit, bool>(
                  (cubit) => cubit.state.search.isNotEmpty,
                ),
                onOpen: () => setState(() => _isSearchVisible = true),
                onClose: _closeSearch,
              ),
              financeAmountVisibilityAction(
                context,
                showAmounts: showAmounts,
                id: 'finance-transactions-amount-visibility',
              ),
              if (canManageFinance(context, 'manage_finance'))
                ShellActionSpec(
                  id: 'finance-import-transactions',
                  icon: LucideIcons.upload,
                  tooltip: l10n.financeImportMoneyLover,
                  onPressed: () =>
                      unawaited(openFinanceImport(context, _onRefresh)),
                ),
              if (canManageFinance(context, 'export_finance_data') &&
                  context.select<TransactionListCubit, bool>(
                    (cubit) =>
                        cubit.state.hasWorkspaceCurrency &&
                        cubit.state.query.kind !=
                            FinanceTransactionKind.transfer,
                  ))
                ShellActionSpec(
                  id: 'finance-export-transactions',
                  icon: LucideIcons.download,
                  tooltip: l10n.financeExportTransactions,
                  onPressed: () => unawaited(showTransactionExport(context)),
                ),
              if (canManageFinance(context, 'create_transactions'))
                financeCreateAction(
                  id: 'finance-transactions-create',
                  tooltip: l10n.financeNewTransaction,
                  onPressed: () => unawaited(_onCreateTransaction()),
                ),
            ],
          ),
          BlocBuilder<TransactionListCubit, TransactionListState>(
            builder: (context, state) => TransactionListBody(
              state: state,
              controller: _scrollController,
              grouping: _grouping,
              onGroupingChanged: (kind) => setState(() => _grouping = kind),
              workspaceId: context
                  .read<WorkspaceCubit>()
                  .state
                  .currentWorkspace
                  ?.id,
              now: widget.now,
              showTagFilter: canManageFinance(context, 'manage_finance'),
              showCreatorFilter: canManageFinance(context, 'view_transactions'),
              onRefresh: _onRefresh,
              onTransactionTap: (transaction) =>
                  unawaited(_openTransaction(transaction)),
              onFiltersChanged: (query, walletId) => unawaited(
                context.read<TransactionListCubit>().setFilters(
                  query: query,
                  walletId: walletId,
                ),
              ),
              onClearFilters: _clearFilters,
              onClearSearch: _closeSearch,
              onLoadMore: () =>
                  unawaited(context.read<TransactionListCubit>().loadMore()),
              onCreate: canManageFinance(context, 'create_transactions')
                  ? () => unawaited(_onCreateTransaction())
                  : null,
            ),
          ),
        ],
      ),
    );
  }
}
