import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/finance/exchange_rate.dart';
import 'package:mobile/data/models/finance/transaction.dart';
import 'package:mobile/features/finance/utils/transaction_amount.dart';

void main() {
  const rates = [
    ExchangeRate(
      baseCurrency: 'USD',
      targetCurrency: 'VND',
      rate: 25000,
      date: '2026-11-20',
    ),
  ];
  final dollars = Transaction.fromJson(const {
    'id': 'dollars',
    'amount': 2,
    'wallet_currency': 'USD',
    'report_amount': 48000,
    'report_currency': 'VND',
  });

  double? inVnd(Transaction transaction) => transactionAmountIn(
    transaction,
    source: 'USD',
    target: 'vnd',
    rates: rates,
  );

  test('prefers the day rate of the server', () {
    expect(inVnd(dollars), 48000);
    expect(inVnd(Transaction.fromJson(dollars.toJson())), 48000);
    expect(
      inVnd(
        const Transaction(id: 'no-rate', amount: 2, reportCurrency: 'VND'),
      ),
      isNull,
    );
  });

  test('uses the latest rate when the server names no currency', () {
    expect(inVnd(const Transaction(id: 'plain', amount: 2)), 50000);
    expect(inVnd(const Transaction(id: 'hidden')), isNull);
  });

  test('drops the day rate once the amount changes', () {
    expect(inVnd(dollars.copyWith(description: 'Lunch')), 48000);
    expect(inVnd(dollars.copyWith(amount: 4)), 100000);
  });
}
