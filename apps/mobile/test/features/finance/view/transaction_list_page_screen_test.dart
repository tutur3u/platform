import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/finance/transaction.dart';
import 'package:mobile/data/models/finance/transaction_query.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/finance/cubit/transaction_list_cubit.dart';
import 'package:mobile/features/finance/utils/finance_period.dart';
import 'package:mobile/features/finance/view/transaction_list_body.dart';
import 'package:mobile/features/finance/view/transaction_list_empty.dart';
import 'package:mobile/features/finance/view/transaction_list_page.dart';
import 'package:mobile/features/settings/cubit/finance_preferences_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';
import 'finance_scenes.dart';

class _ControllableFinanceRepository extends FinanceSceneRepository {
  _ControllableFinanceRepository({
    this.initialGate,
    this.failFirst = false,
    this.transactions,
  });

  final Completer<void>? initialGate;
  final bool failFirst;
  final List<Transaction>? transactions;
  int calls = 0;

  @override
  Future<InfiniteTransactionResponse> getTransactionsInfinite({
    required String wsId,
    int limit = 20,
    String? cursor,
    String? search,
    String? walletId,
    FinanceTransactionQuery query = const FinanceTransactionQuery(),
  }) async {
    calls++;
    if (calls == 1 && initialGate != null) {
      await initialGate!.future;
    }
    if (calls == 1 && failFirst) {
      throw Exception('Transactions ledger unavailable');
    }
    var list = transactions ?? financeSceneState.recentTransactions;
    if (query.kind == FinanceTransactionKind.expense) {
      list = list.where((tx) => (tx.amount ?? 0) < 0).toList();
    } else if (query.kind == FinanceTransactionKind.income) {
      list = list.where((tx) => (tx.amount ?? 0) > 0).toList();
    }
    if (search != null && search.trim().isNotEmpty) {
      final needle = search.trim().toLowerCase();
      list = list
          .where(
            (tx) =>
                (tx.description ?? '').toLowerCase().contains(needle) ||
                (tx.categoryName ?? '').toLowerCase().contains(needle),
          )
          .toList();
    }
    return InfiniteTransactionResponse(data: list, hasMore: false);
  }
}

class _FixedFinanceSettings extends SettingsRepository {
  @override
  Future<bool> getFinanceAmountsVisible() async => true;

  @override
  Future<void> setFinanceAmountsVisible({required bool value}) async {}
}

void main() {
  setUpAll(initScreenTestSupabase);

  var scopeCounter = 0;

  Future<ScreenShellHandle> pumpTransactions(
    WidgetTester tester, {
    required _ControllableFinanceRepository repository,
    Locale locale = const Locale('en'),
    Size surfaceSize = standardPhoneSize,
    double textScale = 1.0,
  }) async {
    final wsId = 'ws-finance-tx-${++scopeCounter}';
    final workspace = Workspace(id: wsId, name: 'Finance Studio');
    final financePrefs = FinancePreferencesCubit(
      settingsRepository: _FixedFinanceSettings(),
    );
    await financePrefs.setShowAmounts(value: true);
    addTearDown(financePrefs.close);

    return await pumpScreenInShell(
      tester,
      initialLocation: Routes.transactions,
      locale: locale,
      surfaceSize: surfaceSize,
      textScale: textScale,
      workspaceState: WorkspaceState(
        status: WorkspaceStatus.loaded,
        currentWorkspace: workspace,
        workspaces: [workspace],
      ),
      wrapProviders: (child) => BlocProvider<FinancePreferencesCubit>.value(
        value: financePrefs,
        child: child,
      ),
      routes: [
        GoRoute(
          path: Routes.transactions,
          builder: (_, _) => routedTestPage(
            TransactionListPage(repository: repository, now: financeSceneDate),
          ),
        ),
      ],
    );
  }

  test('a creator alone can hide matches and offer Clear filters', () {
    expect(
      transactionEmptyKindOf(
        const TransactionListState(
          query: FinanceTransactionQuery(creatorId: 'person'),
        ),
      ),
      TransactionEmptyKind.filtered,
    );
  });

  Future<void> checkGroupingAndFilters(WidgetTester tester) async {
    final repo = _ControllableFinanceRepository();
    final handle = await pumpTransactions(tester, repository: repo);
    await pumpUntilFound(tester, find.text('Market groceries'));
    final calls = repo.calls;
    final l10n = screenL10n(tester);
    final cubit = tester
        .element(find.byType(TransactionListBody))
        .read<TransactionListCubit>();
    final initial = cubit.state.query;
    for (final kind in [
      FinancePeriodKind.year,
      FinancePeriodKind.month,
      FinancePeriodKind.week,
    ]) {
      await tester.tap(find.byKey(const ValueKey('finance-group-by')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(ValueKey('finance-group-${kind.name}')));
      await tester.pumpAndSettle();
      final label = FinancePeriod.containing(
        kind,
        financeSceneDate,
      ).label('en');
      expect(find.text(label), findsWidgets);
      expect(find.text('(3)'), findsOneWidget);
      expect(repo.calls, calls);
      expect(cubit.state.query, initial);
    }
    final week = find.text('16 – 22 Nov 2026');
    await tester.tap(week);
    await tester.pumpAndSettle();
    expect(find.text('Market groceries'), findsNothing);
    expect(find.text('November payroll'), findsNothing);
    await tester.tap(week);
    await tester.pumpAndSettle();
    expect(find.text('Market groceries'), findsOneWidget);
    await tester.tap(find.text(l10n.financeExpense).first);
    await pumpUntilFound(tester, find.byTooltip(l10n.financeClearFilters));
    expect(find.text('November payroll'), findsNothing);
    await tester.tap(find.byTooltip(l10n.financeClearFilters));
    await pumpUntilFound(tester, find.text('November payroll'));
    expect(cubit.state.query, initial);
    expect(week, findsOneWidget);
    expectNoLayoutOrFrameworkErrors(tester);
    await handle.dispose(tester);
  }

  // Runs inside one test zone so CacheStore's shared Hive write queue never
  // spans a closed FakeAsync zone between phases.
  testWidgets(
    'covers states, actions, en/vi l10n, 320x568 1x/2x and dock clearance',
    (tester) async {
      // 1. Loading -> error -> retry recovery -> data.
      final gate = Completer<void>();
      final retryRepo = _ControllableFinanceRepository(
        initialGate: gate,
        failFirst: true,
      );
      final retryHandle = await pumpTransactions(tester, repository: retryRepo);
      expectSingleTopNavbarAndDockBack(tester);
      expect(find.byType(AppSkeletonRows), findsOneWidget);

      gate.complete();
      final retryL10n = screenL10n(tester);
      await pumpUntilFound(
        tester,
        find.text(retryL10n.commonSomethingWentWrong),
      );
      expect(find.text(retryL10n.commonSomethingWentWrong), findsOneWidget);
      expect(find.text(retryL10n.commonRetry), findsOneWidget);

      await tester.tap(find.text(retryL10n.commonRetry));
      await pumpUntilFound(tester, find.text('Market groceries'));
      expect(find.text('Market groceries'), findsOneWidget);
      expect(find.text('November payroll'), findsOneWidget);
      expectNoLayoutOrFrameworkErrors(tester);
      await retryHandle.dispose(tester);

      // 2. Empty state.
      final emptyRepo = _ControllableFinanceRepository(transactions: const []);
      final emptyHandle = await pumpTransactions(tester, repository: emptyRepo);
      final emptyL10n = screenL10n(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('finance-transactions-empty-none')),
      );
      expect(
        find.byKey(const ValueKey('finance-transactions-empty-none')),
        findsOneWidget,
      );
      expect(find.text(emptyL10n.financeAddFirstTransaction), findsOneWidget);
      expectSingleTopNavbarAndDockBack(tester);
      expectNoLayoutOrFrameworkErrors(tester);
      await emptyHandle.dispose(tester);

      // 3. Primary actions: Expense filter, detail sheet, dock back.
      final actionRepo = _ControllableFinanceRepository();
      final actionHandle = await pumpTransactions(
        tester,
        repository: actionRepo,
      );
      final actionL10n = screenL10n(tester);
      await pumpUntilFound(tester, find.text('Market groceries'));
      expect(find.text('Market groceries'), findsOneWidget);
      expect(find.text('November payroll'), findsOneWidget);

      await tester.tap(find.text(actionL10n.financeExpense).first);
      await pumpUntilCondition(
        tester,
        () =>
            find.text('Market groceries').evaluate().isNotEmpty &&
            find.text('November payroll').evaluate().isEmpty,
      );

      final cubit = tester
          .element(find.byType(TransactionListBody))
          .read<TransactionListCubit>();
      expect(cubit.state.query.kind, FinanceTransactionKind.expense);
      expect(find.text('Market groceries'), findsOneWidget);
      expect(find.text('November payroll'), findsNothing);

      await tester.tap(find.text('Market groceries'));
      await pumpUntilFound(tester, find.text(actionL10n.financeQuickActions));
      expect(find.text(actionL10n.financeQuickActions), findsOneWidget);
      expect(find.byTooltip(actionL10n.financeEditTransaction), findsOneWidget);

      await tester.binding.handlePopRoute();
      await pumpScreenFrames(tester);

      await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
      await pumpScreenFrames(tester);
      expect(actionHandle.currentPath, isNot(Routes.transactions));
      expect(actionHandle.currentPath, anyOf(Routes.apps, Routes.home));
      expectNoLayoutOrFrameworkErrors(tester);
      await actionHandle.dispose(tester);

      // 4. Localization in en and vi.
      final labelsByLocale = <String, (String, String)>{};
      for (final locale in const [Locale('en'), Locale('vi')]) {
        final l10nRepo = _ControllableFinanceRepository(transactions: const []);
        final handle = await pumpTransactions(
          tester,
          repository: l10nRepo,
          locale: locale,
        );
        final l10n = screenL10n(tester);
        await pumpUntilFound(
          tester,
          find.text(l10n.financeAddFirstTransaction),
        );
        expect(find.text(l10n.financeTransactions), findsOneWidget);
        expect(find.text(l10n.financeExpense), findsWidgets);
        expect(find.text(l10n.financeAddFirstTransaction), findsOneWidget);
        labelsByLocale[locale.languageCode] = (
          l10n.financeTransactions,
          l10n.financeAddFirstTransaction,
        );
        expectNoLayoutOrFrameworkErrors(tester);
        await handle.dispose(tester);
      }
      expect(labelsByLocale['en']!.$1, isNot(labelsByLocale['vi']!.$1));
      expect(labelsByLocale['en']!.$2, isNot(labelsByLocale['vi']!.$2));

      // 5. Compact 320x568 viewport at 1x and 2x text scale without overflow.
      for (final scale in const [1.0, 2.0]) {
        final scaleRepo = _ControllableFinanceRepository();
        final handle = await pumpTransactions(
          tester,
          repository: scaleRepo,
          surfaceSize: compactPhoneSize,
          textScale: scale,
        );
        await pumpUntilFound(tester, find.text('Market groceries'));
        expectSingleTopNavbarAndDockBack(tester);
        expect(find.text('Market groceries'), findsOneWidget);
        expectNoLayoutOrFrameworkErrors(tester);
        await handle.dispose(tester);
      }

      // 6. Scroll content reachable above the floating dock and opens detail.
      final manyTransactions = List.generate(
        14,
        (index) => Transaction(
          id: 'tx-$index',
          description: 'Ledger Entry ${index + 1}',
          amount: -(index + 1) * 25000,
          categoryName: 'Groceries',
          categoryIcon: 'ShoppingCart',
          walletName: 'Everyday',
          walletCurrency: 'VND',
          takenAt: financeSceneDate.subtract(Duration(days: index ~/ 2)),
        ),
      );
      final scrollRepo = _ControllableFinanceRepository(
        transactions: manyTransactions,
      );
      final scrollHandle = await pumpTransactions(
        tester,
        repository: scrollRepo,
        surfaceSize: compactPhoneSize,
      );
      final scrollL10n = screenL10n(tester);
      await pumpUntilFound(tester, find.text('Ledger Entry 1'));
      final lastTx = find.text('Ledger Entry 14');
      await expectReachableAboveFloatingDock(tester, lastTx);

      await tester.tap(lastTx);
      await pumpUntilFound(tester, find.text(scrollL10n.financeQuickActions));
      expect(find.text(scrollL10n.financeQuickActions), findsOneWidget);
      expectNoLayoutOrFrameworkErrors(tester);
      await scrollHandle.dispose(tester);
      await checkGroupingAndFilters(tester);
    },
  );
}
