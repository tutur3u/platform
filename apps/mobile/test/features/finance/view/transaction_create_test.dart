import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/finance/category.dart';
import 'package:mobile/features/finance/view/transaction_detail_sheet.dart';
import 'package:mobile/features/finance/widgets/finance_ui.dart';
import 'package:mobile/features/shell/view/persistent_shell_dock.dart';
import 'package:mobile/l10n/l10n.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';
import '../../../helpers/screen_overlay_harness.dart';
import 'finance_scenes.dart';

typedef _TransactionDraft = ({
  double amount,
  String? walletId,
  String? categoryId,
  bool? reportOptIn,
});

typedef _TransferDraft = ({
  String from,
  String to,
  double amount,
  bool? reportOptIn,
});

class _FormRepository extends FinanceSceneRepository {
  _TransferDraft? transfer;

  @override
  Future<String?> createTransfer({
    required String wsId,
    required String originWalletId,
    required String destinationWalletId,
    required double amount,
    DateTime? takenAt,
    String? description,
    double? destinationAmount,
    bool? reportOptIn,
    List<String>? tagIds,
  }) async {
    transfer = (
      from: originWalletId,
      to: destinationWalletId,
      amount: amount,
      reportOptIn: reportOptIn,
    );
    return 'new-transfer';
  }
}

Future<bool> _showForm(
  BuildContext context,
  _FormRepository repository,
  ValueChanged<_TransactionDraft> onSave,
) => showCreateTransactionSheet(
  context,
  wsId: 'workspace',
  repository: repository,
  initialWalletId: 'wallet-vnd',
  onCreate:
      ({
        required amount,
        description,
        takenAt,
        walletId,
        categoryId,
        tagIds,
        reportOptIn,
        isAmountConfidential,
        isDescriptionConfidential,
        isCategoryConfidential,
      }) async {
        onSave((
          amount: amount,
          walletId: walletId,
          categoryId: categoryId,
          reportOptIn: reportOptIn,
        ));
        return 'new-transaction';
      },
);

class _CategoriesRepository extends _FormRepository {
  final categories = Completer<List<TransactionCategory>>();

  @override
  Future<List<TransactionCategory>> getCategories(String wsId) =>
      categories.future;
}

Future<void> _openForm(
  WidgetTester tester, {
  required ValueChanged<_TransactionDraft> onSave,
  _FormRepository? repository,
}) async {
  tester.view
    ..physicalSize = const Size(390, 844)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final finance = repository ?? _FormRepository();
  await tester.pumpApp(
    Builder(
      builder: (context) => Center(
        child: ElevatedButton(
          onPressed: () => unawaited(_showForm(context, finance, onSave)),
          child: const Text('Open form'),
        ),
      ),
    ),
  );
  await _tap(tester, find.text('Open form'));
}

Finder _key(String name) => find.byKey(ValueKey('money-key-$name'));

Future<void> _tap(WidgetTester tester, Finder control) async {
  await tester.tap(control);
  await tester.pumpAndSettle();
}

Future<void> _enterAmount(WidgetTester tester) async {
  await _tap(tester, find.byKey(const ValueKey('money-source-surface')));
  await _tap(tester, _key('2'));
  await _tap(tester, _key('000'));
  expect(find.text('2,000'), findsOneWidget);
  await _tap(
    tester,
    _key(lookupAppLocalizations(const Locale('en')).commonDone),
  );
  expect(find.text('2,000'), findsNothing);
  expect(find.text('••••••'), findsWidgets);
}

void main() {
  for (final locale in const [Locale('en'), Locale('vi')]) {
    testWidgets('composer layout and invalid save (${locale.languageCode})', (
      tester,
    ) async {
      final l10n = lookupAppLocalizations(locale);
      final repository = _CategoriesRepository();
      bool? created;
      await openScreenOverlay(
        tester,
        path: Routes.transactions,
        locale: locale,
        open: (context) async {
          created = await _showForm(
            context,
            repository,
            (_) => fail('Invalid transaction submitted'),
          );
        },
      );

      expect(find.byType(FinanceSkeletonBlock), findsOneWidget);
      repository.categories.complete(const []);
      await pumpScreenFrames(tester);
      expect(find.text(l10n.financeNoCategories), findsOneWidget);

      final close = find.byTooltip(l10n.financeCloseTransactionForm);
      final save = find.text(l10n.commonSave);
      await expectPhoneViewportMatrix(
        tester,
        checkViewport: () {
          expect(find.text(l10n.financeNewTransaction), findsOneWidget);
          expect(findSingleTopNavbar(), findsNothing);
          expect(find.byType(PersistentShellDock), findsNothing);
          expectOverlayControlInViewport(tester, close);
          expectOverlayControlInViewport(tester, save);
        },
      );
      await _tap(tester, _key(l10n.commonDone));

      expect(find.text(l10n.financeAmount), findsOneWidget);
      expect(find.text(l10n.financeCategory), findsOneWidget);
      final wallet = find.ancestor(
        of: find.text(l10n.financeWallet),
        matching: find.byType(AppGroupedRow),
      );
      expect(
        find.descendant(of: wallet, matching: find.text('Everyday')),
        findsOneWidget,
      );
      final note = find.byWidgetPredicate(
        (widget) =>
            widget is Semantics &&
            widget.properties.label == l10n.financeTransactionNote,
      );
      final noteField = find.descendant(
        of: note,
        matching: find.byType(TextField),
      );
      expect(noteField, findsOneWidget);
      expect(
        tester.widget<TextField>(noteField).decoration?.hintText,
        l10n.financeTransactionNotePlaceholder,
      );

      await _tap(tester, save);
      expect(
        find.text(l10n.financeSelectWalletAndCategoryFirst),
        findsOneWidget,
      );
      expect(created, isNull);
      await tester.drainShadToastTimers();

      await tapVisibleScreenControl(tester, find.text(l10n.financeTransfer));
      final destination = find.ancestor(
        of: find.text(l10n.financeDestinationWallet),
        matching: find.byType(AppGroupedRow),
      );
      expect(
        find.descendant(
          of: destination,
          matching: find.text(l10n.financeSelectDestinationWallet),
        ),
        findsOneWidget,
      );
      expect(find.text('—'), findsNothing);
      await _tap(tester, close);
      expect(created, isFalse);
      expectSingleTopNavbarAndDockBack(tester);
      expectNoLayoutOrFrameworkErrors(tester);
    });
  }

  testWidgets('composer shows option load errors inline', (tester) async {
    final repository = _CategoriesRepository();
    await openScreenOverlay(
      tester,
      path: Routes.transactions,
      locale: const Locale('en'),
      open: (context) async {
        await _showForm(context, repository, (_) => fail('Unexpected save'));
      },
    );
    repository.categories.completeError(Exception('Unavailable categories'));
    await pumpScreenFrames(tester);
    final l10n = lookupAppLocalizations(const Locale('en'));
    expect(find.text(l10n.commonSomethingWentWrong), findsOneWidget);
    expect(find.byType(FinanceSkeletonBlock), findsNothing);
    expectNoLayoutOrFrameworkErrors(tester);
  });

  testWidgets('the keypad opens on create and dismisses on scroll', (
    tester,
  ) async {
    await _openForm(tester, onSave: (_) => fail('Unexpected save'));
    expect(_key('Done'), findsOneWidget);

    await tester.drag(
      find.byKey(const ValueKey('money-source-surface')),
      const Offset(0, -80),
    );
    await tester.pumpAndSettle();
    expect(_key('Done'), findsNothing);
  });

  testWidgets('Expense saves a negative amount', (tester) async {
    _TransactionDraft? saved;
    await _openForm(tester, onSave: (draft) => saved = draft);
    await _tap(tester, _key('Done'));
    await _tap(tester, find.text('Groceries'));
    await _enterAmount(tester);
    await _tap(tester, find.text('Save'));

    expect(saved, (
      amount: -2000.0,
      walletId: 'wallet-vnd',
      categoryId: 'food',
      reportOptIn: true,
    ));
    expect(find.text('Open form'), findsOneWidget);
  });

  testWidgets('Income restores its report default after Transfer', (
    tester,
  ) async {
    _TransactionDraft? saved;
    await _openForm(tester, onSave: (draft) => saved = draft);
    await _tap(tester, find.text('Transfer'));
    expect(find.text('Groceries'), findsNothing);
    expect(find.text('Destination wallet'), findsOneWidget);
    await _tap(tester, find.text('Income'));
    await _tap(tester, find.text('Salary'));
    await _enterAmount(tester);
    await _tap(tester, find.text('Save'));

    expect(saved, (
      amount: 2000.0,
      walletId: 'wallet-vnd',
      categoryId: 'salary',
      reportOptIn: true,
    ));
    expect(find.text('Open form'), findsOneWidget);
  });

  testWidgets('Transfer saves the selected wallets and positive amount', (
    tester,
  ) async {
    final repository = _FormRepository();
    await _openForm(
      tester,
      repository: repository,
      onSave: (_) => fail('Transfer sent through transaction creation'),
    );
    await _tap(tester, find.text('Transfer'));
    await _tap(tester, find.text('Destination wallet'));
    await _tap(tester, find.text('Credit'));
    await _enterAmount(tester);
    await _tap(tester, find.text('Save'));

    expect(repository.transfer, (
      from: 'wallet-vnd',
      to: 'credit-vnd',
      amount: 2000.0,
      reportOptIn: false,
    ));
    expect(find.text('Open form'), findsOneWidget);
  });

  testWidgets('validation shows the missing category, amount and wallet', (
    tester,
  ) async {
    final repository = _FormRepository();
    await _openForm(
      tester,
      repository: repository,
      onSave: (_) => fail('Invalid transaction submitted'),
    );

    await _tap(tester, find.text('Save'));
    expect(find.text('Choose a wallet and category first'), findsOneWidget);
    await tester.drainShadToastTimers();
    await _tap(tester, find.text('Groceries'));
    await _tap(tester, find.text('Save'));
    expect(find.text('Enter a valid amount'), findsOneWidget);
    await tester.drainShadToastTimers();
    await _tap(tester, find.text('Transfer'));
    await _tap(tester, find.text('Save'));
    expect(
      find.text('Choose source and destination wallets first'),
      findsOneWidget,
    );

    expect(repository.transfer, isNull);
    expect(find.text('New transaction'), findsOneWidget);
    await tester.drainShadToastTimers();
  });
}
