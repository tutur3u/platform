import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/finance/exchange_rate.dart';
import 'package:mobile/data/models/finance/transaction_query.dart';
import 'package:mobile/data/models/finance/transaction_stats.dart';
import 'package:mobile/data/models/finance/wallet.dart';
import 'package:mobile/data/repositories/finance_repository.dart';
import 'package:mobile/features/finance/utils/finance_flow.dart';
import 'package:mocktail/mocktail.dart';

class _Repository extends Mock implements FinanceRepository {}

TransactionStats _stats(
  double income,
  double expense, {
  String? currency,
  bool converted = false,
}) => TransactionStats(
  totalTransactions: 1,
  totalIncome: income,
  totalExpense: expense,
  netTotal: income + expense,
  currency: currency,
  hasRedactedAmounts: converted,
);

void main() {
  const query = FinanceTransactionQuery(categoryId: 'food');
  const wallets = [
    Wallet(id: 'usd', name: 'Main', currency: 'USD'),
    Wallet(id: 'vnd', name: 'Cash', currency: 'VND'),
  ];
  const rates = [
    ExchangeRate(
      baseCurrency: 'USD',
      targetCurrency: 'VND',
      rate: 25000,
      date: '2026-11-20',
    ),
  ];
  late _Repository repository;

  setUp(() => repository = _Repository());

  void answer(String? walletId, TransactionStats stats) => when(
    () => repository.getTransactionStats(
      wsId: 'ws',
      walletId: walletId,
      filters: query,
    ),
  ).thenAnswer((_) async => stats);

  Future<FinanceFlow> load({String? walletId, List<Wallet>? of}) =>
      loadFinanceFlow(
        repository: repository,
        wsId: 'ws',
        currency: 'VND',
        rates: rates,
        wallets: of ?? wallets,
        query: query,
        walletId: walletId,
      );

  test('keeps workspace totals in the currency the server names', () async {
    answer(null, _stats(100, -40, currency: 'USD', converted: true));
    expect(
      await load(),
      const FinanceFlow(
        currency: 'USD',
        income: 100,
        expense: -40,
        approximate: true,
      ),
    );
    verify(
      () => repository.getTransactionStats(wsId: 'ws', filters: query),
    ).called(1);
    verifyNoMoreInteractions(repository);
  });

  test('converts each wallet when the server names no currency', () async {
    answer(null, _stats(50100, 0));
    answer('usd', _stats(2, -1));
    answer('vnd', _stats(50000, 0));
    expect(
      await load(),
      const FinanceFlow(
        currency: 'VND',
        income: 100000,
        expense: -25000,
        approximate: true,
      ),
    );
  });

  test('reads one selected wallet, and nothing without wallets', () async {
    answer('vnd', _stats(50000, -10000, currency: 'VND'));
    expect(
      await load(walletId: 'vnd'),
      const FinanceFlow(currency: 'VND', income: 50000, expense: -10000),
    );
    expect(await load(of: const []), const FinanceFlow(currency: 'VND'));
    verify(
      () => repository.getTransactionStats(
        wsId: 'ws',
        walletId: 'vnd',
        filters: query,
      ),
    ).called(1);
    verifyNoMoreInteractions(repository);
  });
}
