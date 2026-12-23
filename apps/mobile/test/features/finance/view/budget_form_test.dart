import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/finance/budget.dart';
import 'package:mobile/data/models/finance/transaction_query.dart';
import 'package:mobile/data/models/finance/transaction_stats.dart';
import 'package:mobile/data/models/finance/wallet.dart';
import 'package:mobile/data/repositories/finance_repository.dart';
import 'package:mobile/features/finance/cubit/budgets_cubit.dart';
import 'package:mobile/features/finance/view/budget_form_page.dart';
import 'package:mobile/features/finance/view/budget_widgets.dart';
import 'package:mobile/features/finance/view/budgets_page.dart';

import '../../../helpers/pump_app.dart';
import 'finance_scenes.dart';

class _BudgetRepository extends FinanceSceneRepository {
  FinanceBudget? created;
  String? workspace;

  @override
  Future<FinanceBudgetWrite> createBudget({
    required String wsId,
    required FinanceBudget budget,
  }) async {
    workspace = wsId;
    created = budget;
    return FinanceBudgetWrite.synced;
  }
}

class _MixedBudgetRepository extends _BudgetRepository {
  @override
  Future<FinanceBudgetList> getBudgets(
    String wsId, {
    bool forceRefresh = false,
  }) async => (
    budgets: [
      for (final currency in ['VND', 'USD', 'VND'])
        FinanceBudget(
          id: UniqueKey().toString(),
          name: currency,
          amount: 100,
          currency: currency,
          startDate: DateTime(2026, 11),
        ),
    ],
    pendingIds: const <String>{},
  );
}

class _FirstBudgetRepository extends _BudgetRepository {
  _FirstBudgetRepository(this.statsCurrency);

  final String? statsCurrency;

  @override
  Future<FinanceBudgetList> getBudgets(
    String wsId, {
    bool forceRefresh = false,
  }) async => (budgets: const <FinanceBudget>[], pendingIds: const <String>{});

  @override
  Future<TransactionStats> getTransactionStats({
    required String wsId,
    String? walletId,
    String? search,
    FinanceTransactionQuery filters = const FinanceTransactionQuery(),
  }) async => TransactionStats(
    totalTransactions: 0,
    totalIncome: 0,
    totalExpense: 0,
    netTotal: 0,
    currency: statsCurrency,
  );
}

void main() {
  test('parses a budget limit with the local separators', () {
    expect(parseBudgetAmount('1,234.50'), 1234.5);
    expect(parseBudgetAmount('1.234,50', decimalSeparator: ','), 1234.5);
    expect(parseBudgetAmount(''), isNull);
  });

  test('summary takes only active monthly budgets in workspace currency', () {
    final now = DateTime(2026, 11, 18);
    FinanceBudget budget(
      String id, {
      String? walletId,
      FinanceBudgetPeriod period = FinanceBudgetPeriod.monthly,
      DateTime? start,
      DateTime? end,
    }) => FinanceBudget(
      id: id,
      name: id,
      amount: 10,
      startDate: start ?? DateTime(2026, 11),
      endDate: end,
      period: period,
      walletId: walletId,
    );
    final state = BudgetsState(
      workspaceCurrency: 'VND',
      wallets: const [
        Wallet(id: 'vnd', name: 'Local', currency: 'VND'),
        Wallet(id: 'usd', name: 'Foreign', currency: 'USD'),
      ],
      budgets: [
        budget('workspace'),
        budget('local', walletId: 'vnd'),
        budget('foreign', walletId: 'usd'),
        budget('unknown', walletId: 'missing'),
        budget('yearly', walletId: 'vnd', period: FinanceBudgetPeriod.yearly),
        budget('ended', walletId: 'vnd', end: DateTime(2026, 11, 10)),
        budget('future', walletId: 'vnd', start: DateTime(2026, 11, 25)),
      ],
    );
    expect(state.activeMonthlyBudgets(now).map((budget) => budget.id), [
      'local',
    ]);
    expect(
      state
          .copyWith(wallets: [state.wallets.first])
          .activeMonthlyBudgets(now)
          .map((budget) => budget.id),
      ['workspace', 'local'],
    );
  });

  test('budgets are in the currency the server names', () {
    final now = DateTime(2026, 11, 18);
    final budgets = [
      for (final walletId in ['vnd', 'usd', null])
        FinanceBudget.fromJson({
          'id': walletId ?? 'workspace',
          'amount': 100,
          'spent': 25,
          'currency': 'USD',
          'period': 'monthly',
          'start_date': '2026-11-01',
          'wallet_id': walletId,
        }),
    ];
    final state = BudgetsState(
      workspaceCurrency: 'VND',
      wallets: const [
        Wallet(id: 'vnd', name: 'Local', currency: 'VND'),
        Wallet(id: 'usd', name: 'Foreign', currency: 'USD'),
      ],
      budgets: budgets,
    );
    expect(state.currency, 'USD');
    expect(state.activeMonthlyBudgets(now), budgets);
    expect(budgets.first.toPayload(), containsPair('currency', 'USD'));
    expect(state.copyWith(budgets: const []).currency, 'VND');
  });

  test('every budget keeps its own currency', () {
    FinanceBudget budget(String currency) => FinanceBudget.fromJson({
      'id': currency,
      'amount': 100,
      'currency': currency,
      'is_incomplete': currency == 'VND',
      'start_date': '2026-11-01',
    });
    final state = BudgetsState(
      statsCurrency: 'USD',
      budgets: [budget('VND'), budget('USD')],
    );
    expect(state.budgets.map(state.currencyOf), ['VND', 'USD']);
    expect(state.budgets.map((budget) => budget.isIncomplete), [true, false]);
    // A new limit is asked in the currency of the report, as on the web.
    expect(state.currency, 'USD');
  });

  testWidgets('limits of different currencies are not added up', (
    tester,
  ) async {
    FinanceBudget budget(String id, double amount, String currency) =>
        FinanceBudget(
          id: id,
          name: id,
          amount: amount,
          currency: currency,
          isIncomplete: currency == 'VND',
          startDate: DateTime(2026, 11),
        );
    await tester.pumpThemedHome(
      SingleChildScrollView(
        child: Column(
          children: [
            for (final (currency, incomplete) in [
              ('VND', true),
              ('USD', false),
            ])
              BudgetSummaryCard(
                spent: 0,
                limit: 100,
                currency: currency,
                incomplete: incomplete,
                month: DateTime(2026, 11, 18),
              ),
            BudgetCard(
              budget: budget('Food', 100, 'VND'),
              currency: 'VND',
              now: DateTime(2026, 11, 18),
              onTap: null,
            ),
          ],
        ),
      ),
    );
    expect(find.textContaining('· VND'), findsNWidgets(2));
    expect(find.textContaining('· USD'), findsOneWidget);
    expect(find.byType(BudgetIncompleteNote), findsNWidgets(2));
  });

  testWidgets('the page has one summary for each currency', (tester) async {
    await tester.pumpThemedHome(
      FinanceScreenScene(
        scene: FinanceScene.budgets,
        showAmounts: true,
        page: BudgetsPage(
          repository: _MixedBudgetRepository(),
          now: financeSceneDate,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(BudgetSummaryCard), findsNWidgets(2));
  });

  testWidgets('validates the limit and saves to the form workspace', (
    tester,
  ) async {
    final repo = _BudgetRepository();
    final cubit = BudgetsCubit(repository: repo, currentUserId: () => 'actor');
    addTearDown(cubit.close);
    await cubit.load('source-workspace');
    await tester.pumpThemedHome(
      BudgetFormPage(
        cubit: cubit,
        wsId: 'source-workspace',
        now: DateTime(2026, 11, 18),
      ),
    );
    const name = ValueKey('finance-budget-name');
    const amount = ValueKey('finance-budget-amount');
    const save = ValueKey('finance-form-save');
    await tester.tap(find.byKey(save));
    await tester.pumpAndSettle();
    expect(find.text('Enter a budget name'), findsOneWidget);
    expect(find.text('Enter a limit greater than zero'), findsOneWidget);
    expect(repo.created, isNull);

    await tester.enterText(
      find.descendant(of: find.byKey(name), matching: find.byType(TextField)),
      'Office',
    );
    final limit = find.descendant(
      of: find.byKey(amount),
      matching: find.byType(TextField),
    );
    expect(tester.widget<TextField>(limit).obscureText, isTrue);
    await tester.enterText(limit, '1,250.50');
    await tester.pump();
    expect(tester.widget<TextField>(limit).obscureText, isFalse);
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pump();
    expect(tester.widget<TextField>(limit).obscureText, isTrue);
    await tester.tap(find.byKey(save));
    await tester.pumpAndSettle();
    expect(repo.workspace, 'source-workspace');
    expect(repo.created?.name, 'Office');
    expect(repo.created?.amount, 1250.5);
    expect(repo.created?.currency, cubit.state.currency);
    expect(repo.created?.startDate, DateTime(2026, 11));
  });

  for (final (stats, shown) in [('USD', 'USD'), (null, 'VND')]) {
    testWidgets('asks for the first limit in $shown', (tester) async {
      final cubit = BudgetsCubit(
        repository: _FirstBudgetRepository(stats),
        currentUserId: () => 'actor',
      );
      addTearDown(cubit.close);
      await cubit.load('workspace');
      await tester.pumpThemedHome(
        BudgetFormPage(cubit: cubit, wsId: 'workspace'),
      );
      expect(find.text('Limit ($shown)'), findsOneWidget);
    });
  }

  test('a form from another workspace fails before mutation', () async {
    final repo = _BudgetRepository();
    final cubit = BudgetsCubit(repository: repo, currentUserId: () => 'actor');
    addTearDown(cubit.close);
    await cubit.load('new-workspace');
    await expectLater(
      cubit.save(
        FinanceBudget(
          id: '',
          name: 'Office',
          amount: 10,
          startDate: DateTime(2026, 11),
        ),
        isNew: true,
        wsId: 'source-workspace',
      ),
      throwsStateError,
    );
    expect(repo.created, isNull);
  });
}
