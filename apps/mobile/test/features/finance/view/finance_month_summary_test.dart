import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/finance/utils/finance_flow.dart';
import 'package:mobile/features/finance/view/finance_overview_month.dart';
import 'package:mobile/features/finance/widgets/finance_states.dart';
import 'package:mobile/l10n/l10n.dart';

import '../../../helpers/pump_app.dart';

void main() {
  testWidgets('monthly totals wait, offer retry on failure and show data', (
    tester,
  ) async {
    final month = DateTime(2030, 4);
    var retries = 0;

    Future<void> pumpSummary({FinanceFlow? flow, bool failed = false}) =>
        tester.pumpThemedHome(
          Scaffold(
            body: FinanceMonthSummary(
              flow: flow,
              month: month,
              failed: failed,
              onRetry: () => retries++,
            ),
          ),
        );

    await pumpSummary();
    final l10n = tester.element(find.byType(FinanceMonthSummary)).l10n;
    expect(find.byType(FinanceSkeleton), findsOneWidget);
    expect(find.text(l10n.financeMonthUnavailable), findsNothing);

    await pumpSummary(failed: true);
    expect(find.byType(FinanceSkeleton), findsNothing);
    expect(find.text(l10n.financeMonthUnavailable), findsOneWidget);
    await tester.tap(find.text(l10n.commonRetry));
    expect(retries, 1);

    await pumpSummary(
      flow: const FinanceFlow(currency: 'USD', income: 240, expense: -60),
      failed: true,
    );
    expect(find.text(l10n.financeMonthUnavailable), findsNothing);
    expect(find.text(l10n.financeIncome), findsOneWidget);
    expect(find.text(l10n.financeExpense), findsOneWidget);
  });
}
