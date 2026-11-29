import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/finance/budget.dart';
import 'package:mobile/data/models/finance/wallet.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/finance_repository.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/finance/view/budgets_page.dart';
import 'package:mobile/features/finance/view/wallets_page.dart';
import 'package:mobile/features/finance/widgets/finance_states.dart';
import 'package:mobile/features/settings/cubit/finance_preferences_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';
import 'finance_scenes.dart';

class _WalletsRepository extends FinanceSceneRepository {
  final firstLoad = Completer<List<Wallet>>();
  final secondLoad = Completer<List<Wallet>>();
  int loads = 0;

  @override
  Future<List<Wallet>> getWallets(String wsId) async => switch (++loads) {
    1 => await firstLoad.future,
    2 => await secondLoad.future,
    _ => [
      ...await super.getWallets(wsId),
      for (var index = 1; index <= 10; index++)
        Wallet(
          id: 'travel-$index',
          name: 'Travel wallet $index',
          balance: index * 1000.0,
          currency: 'VND',
        ),
    ],
  };
}

class _BudgetsRepository extends FinanceSceneRepository {
  final firstLoad = Completer<FinanceBudgetList>();
  final secondLoad = Completer<FinanceBudgetList>();
  final refreshes = <bool>[];

  @override
  Future<FinanceBudgetList> getBudgets(
    String wsId, {
    bool forceRefresh = false,
  }) {
    refreshes.add(forceRefresh);
    return switch (refreshes.length) {
      1 => firstLoad.future,
      2 => secondLoad.future,
      _ => super.getBudgets(wsId, forceRefresh: forceRefresh),
    };
  }
}

Future<ScreenShellHandle> _pump(
  WidgetTester tester,
  String path,
  Widget page, {
  Locale locale = const Locale('en'),
}) {
  final workspace = Workspace(
    id: 'screen-test-${path.split('/').last}',
    name: 'Finance Studio',
    personal: true,
  );
  return pumpScreenInShell(
    tester,
    initialLocation: path,
    locale: locale,
    wrapProviders: (child) => BlocProvider(
      create: (_) =>
          FinancePreferencesCubit(settingsRepository: SettingsRepository()),
      child: child,
    ),
    workspaceState: WorkspaceState(
      status: WorkspaceStatus.loaded,
      currentWorkspace: workspace,
      workspaces: [workspace],
    ),
    routes: [GoRoute(path: path, builder: (_, _) => routedTestPage(page))],
  );
}

void main() {
  setUpAll(initScreenTestSupabase);

  testWidgets('Wallets recovers and filters with a localized shell search', (
    tester,
  ) async {
    final repo = _WalletsRepository();
    final handle = await _pump(
      tester,
      Routes.wallets,
      WalletsPage(repository: repo),
      locale: const Locale('vi'),
    );
    final l10n = screenL10n(tester);
    expect(l10n.localeName, 'vi');
    final loading = find.byType(FinanceListSkeleton);
    final retry = find.text(l10n.commonRetry);
    await pumpUntilFound(tester, loading);
    expect(loading, findsOneWidget);
    expect(find.text(l10n.financeNoWallets), findsNothing);
    repo.firstLoad.completeError(Exception('Wallets unavailable'));
    await pumpUntilFound(tester, retry);
    expect(retry, findsOneWidget);
    expect(loading, findsNothing);

    await tester.tap(retry);
    await pumpScreenFrames(tester);
    expect(retry, findsNothing);
    repo.secondLoad.complete(const []);
    final empty = find.text(l10n.financeNoWallets);
    await pumpUntilFound(tester, empty);
    expect(empty, findsOneWidget);
    expect(retry, findsNothing);

    final emptyList = find.byType(ListView);
    await tester.drag(emptyList, const Offset(0, 300));
    final savings = find.byKey(const ValueKey('finance-wallet-row-wallet-usd'));
    await pumpUntilFound(tester, savings);
    expect(savings, findsOneWidget);
    expect(repo.loads, 3);
    await expectPhoneScreenMatrix(tester);
    await expectReachableAboveFloatingDock(
      tester,
      find.byKey(const ValueKey('finance-wallet-row-credit-vnd')),
    );

    final search = find.byKey(const ValueKey('shell-search-query'));
    await tapScreenShellAction(
      tester,
      id: 'finance-wallet-search',
      label: l10n.financeSearchWallets,
    );
    expect(
      tester.widget<AppSearchField>(search).placeholder,
      l10n.financeSearchWallets,
    );
    expect(find.byType(EditableText), findsOneWidget);
    await tester.enterText(search, 'Savings');
    await pumpScreenFrames(tester);
    expect(savings, findsOneWidget);
    expect(find.text('Everyday'), findsNothing);

    await tester.enterText(search, 'No matching wallet');
    await pumpScreenFrames(tester);
    expect(find.text(l10n.financeWalletSearchEmpty), findsOneWidget);
    await tester.tap(find.text(l10n.financeActivityClearSearch));
    await pumpScreenFrames(tester);
    expect(search, findsNothing);
    expect(find.text('Everyday'), findsOneWidget);
    expect(savings, findsOneWidget);
    expectNoLayoutOrFrameworkErrors(tester);
    await handle.dispose(tester);
  });

  testWidgets('Budgets recovers, refreshes and opens the selected budget', (
    tester,
  ) async {
    final repo = _BudgetsRepository();
    final handle = await _pump(
      tester,
      Routes.financeBudgets,
      BudgetsPage(repository: repo, now: financeSceneDate),
    );
    final l10n = screenL10n(tester);
    final loading = find.byType(FinanceListSkeleton);
    final retry = find.text(l10n.commonRetry);
    expect(loading, findsOneWidget);
    repo.firstLoad.completeError(Exception('Budgets unavailable'));
    await pumpUntilFound(tester, retry);
    expect(find.text(l10n.commonSomethingWentWrong), findsOneWidget);
    expect(loading, findsNothing);

    await tester.tap(retry);
    await pumpScreenFrames(tester);
    expect(loading, findsOneWidget);
    repo.secondLoad.complete(const (
      budgets: <FinanceBudget>[],
      pendingIds: <String>{},
    ));
    await pumpScreenFrames(tester);
    expect(find.text(l10n.financeNoBudgets), findsOneWidget);
    expect(retry, findsNothing);

    await tester.drag(find.byType(Scrollable), const Offset(0, 300));
    await pumpScreenFrames(tester);
    expect(repo.refreshes, [false, true, true]);
    expect(find.text('Groceries'), findsWidgets);
    await expectPhoneScreenMatrix(tester);
    final transport = find.text('Transport').first;
    await expectReachableAboveFloatingDock(tester, transport);
    expect(find.byType(EditableText), findsNothing);
    await tester.tap(transport);
    await pumpScreenFrames(tester);
    final sheet = find.byType(AppSheetScaffold);
    expect(sheet, findsOneWidget);
    expect(
      find.descendant(of: sheet, matching: find.text('Transport')),
      findsWidgets,
    );
    await tester.binding.handlePopRoute();
    await pumpScreenFrames(tester);
    expect(sheet, findsNothing);
    expect(transport, findsOneWidget);
    expectSingleTopNavbarAndDockBack(tester);
    expectNoLayoutOrFrameworkErrors(tester);
    await handle.dispose(tester);
  });
}
