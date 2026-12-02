import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/cache/cache_key.dart';
import 'package:mobile/core/cache/cache_policy.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/cache/cached_resource_record.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/data/models/finance/exchange_rate.dart';
import 'package:mobile/data/models/finance/transaction.dart';
import 'package:mobile/data/models/finance/transaction_query.dart';
import 'package:mobile/data/models/finance/transaction_stats.dart';
import 'package:mobile/data/models/finance/wallet.dart';
import 'package:mobile/data/repositories/finance_repository.dart';
import 'package:mobile/features/finance/cubit/finance_cubit.dart';
import 'package:mocktail/mocktail.dart';

class _MockFinanceRepository extends Mock implements FinanceRepository {}

class _UnwritableFinanceCache extends Fake implements CacheStore {
  @override
  Future<CacheReadResult<T>> read<T>({
    required CacheKey key,
    required CacheJsonDecoder<T> decode,
  }) async => CacheReadResult<T>(state: CacheEntryState.missing);

  @override
  Future<void> write({
    required CacheKey key,
    required CachePolicy policy,
    required Object? payload,
    String? etag,
    List<String> tags = const [],
    int? expectedRevision,
    void Function()? checkScope,
    bool requirePublication = false,
  }) async => throw StateError('Synthetic cache write failure');
}

void main() {
  group('FinanceCubit', () {
    late _MockFinanceRepository repository;

    setUp(() {
      repository = _MockFinanceRepository();
      when(
        () => repository.mutationQueue,
      ).thenReturn(OfflineMutationQueue.instance);
    });

    blocTest<FinanceCubit, FinanceState>(
      'uses the recent endpoint and loads the current month separately',
      build: () {
        when(() => repository.getWallets('ws_1')).thenAnswer(
          (_) async => const [
            Wallet(id: 'wallet_1', name: 'Main wallet', currency: 'USD'),
          ],
        );
        when(
          () => repository.getTransactionsInfinite(wsId: 'ws_1', limit: 10),
        ).thenAnswer(
          (_) async => const InfiniteTransactionResponse(
            data: [
              Transaction(
                id: 'tx_1',
                amount: 42,
                description: 'Lunch',
                walletId: 'wallet_1',
              ),
            ],
            hasMore: false,
          ),
        );
        when(
          () => repository.getWorkspaceDefaultCurrency('ws_1'),
        ).thenAnswer((_) async => 'USD');
        when(() => repository.getExchangeRates()).thenAnswer(
          (_) async => const [
            ExchangeRate(
              baseCurrency: 'USD',
              targetCurrency: 'EUR',
              rate: 0.92,
              date: '2026-03-25',
            ),
          ],
        );

        final now = DateTime(2026, 11, 18);
        when(
          () => repository.getTransactionStats(
            wsId: 'ws_1',
            walletId: 'wallet_1',
            filters: FinanceTransactionQuery.month(now),
          ),
        ).thenAnswer(
          (_) async => const TransactionStats(
            totalTransactions: 2,
            totalIncome: 240,
            totalExpense: -60,
            netTotal: 180,
          ),
        );
        return FinanceCubit(financeRepository: repository, now: () => now);
      },
      act: (cubit) => cubit.loadFinanceData('ws_1'),
      expect: () => [
        const FinanceState(status: FinanceStatus.loading),
        isA<FinanceState>()
            .having((state) => state.status, 'status', FinanceStatus.loaded)
            .having(
              (state) => state.monthStatus,
              'month status',
              FinanceMonthStatus.loading,
            )
            .having(
              (state) => state.recentTransactions.single.id,
              'recent transaction',
              'tx_1',
            ),
        isA<FinanceState>()
            .having(
              (state) => state.monthStatus,
              'month status',
              FinanceMonthStatus.loaded,
            )
            .having(
              (state) => state.monthFlow?.currency,
              'flow currency',
              'USD',
            )
            .having((state) => state.monthFlow?.income, 'income', 240)
            .having((state) => state.monthFlow?.expense, 'expense', -60),
      ],
      verify: (_) {
        verify(() => repository.getWallets('ws_1')).called(1);
        verify(() => repository.getWorkspaceDefaultCurrency('ws_1')).called(1);
        verify(
          () => repository.getTransactionsInfinite(wsId: 'ws_1', limit: 10),
        ).called(1);
        verifyNever(
          () => repository.getTransactions(
            walletIds: any(named: 'walletIds'),
            limit: any(named: 'limit'),
            offset: any(named: 'offset'),
          ),
        );
      },
    );

    test('keeps finance visible during a forced background refresh', () async {
      final pendingWallets = Completer<List<Wallet>>();
      var calls = 0;
      const wallets = [Wallet(id: 'wallet_2', name: 'Main', currency: 'USD')];
      when(() => repository.getWallets('ws_refresh')).thenAnswer((_) {
        calls++;
        return calls == 1 ? Future.value(wallets) : pendingWallets.future;
      });
      when(
        () => repository.getTransactionsInfinite(wsId: 'ws_refresh', limit: 10),
      ).thenAnswer(
        (_) async =>
            const InfiniteTransactionResponse(data: [], hasMore: false),
      );
      when(
        () => repository.getWorkspaceDefaultCurrency('ws_refresh'),
      ).thenAnswer((_) async => 'USD');
      when(
        () => repository.getExchangeRates(),
      ).thenAnswer((_) async => const []);

      final cubit = FinanceCubit(financeRepository: repository);
      addTearDown(cubit.close);
      await cubit.loadFinanceData('ws_refresh');

      final refresh = cubit.loadFinanceData('ws_refresh', forceRefresh: true);
      await Future<void>.delayed(Duration.zero);
      expect(cubit.state.status, FinanceStatus.loaded);
      expect(cubit.state.isRefreshing, isTrue);
      expect(cubit.state.wallets, wallets);

      pendingWallets.complete(wallets);
      await refresh;
      expect(cubit.state.isRefreshing, isFalse);
    });

    test(
      'a cache write failure leaves the overview and month request active',
      () async {
        const wsId = 'ws_cache_write_failure';
        final now = DateTime(2030, 4, 3);
        final month = Completer<TransactionStats>();
        const wallets = [
          Wallet(id: 'wallet_cache', name: 'Main', currency: 'USD'),
        ];
        when(
          () => repository.getWallets(wsId),
        ).thenAnswer((_) async => wallets);
        when(
          () => repository.getTransactionsInfinite(wsId: wsId, limit: 10),
        ).thenAnswer(
          (_) async =>
              const InfiniteTransactionResponse(data: [], hasMore: false),
        );
        when(
          () => repository.getWorkspaceDefaultCurrency(wsId),
        ).thenAnswer((_) async => 'USD');
        when(
          () => repository.getExchangeRates(),
        ).thenAnswer((_) async => const []);
        when(
          () => repository.getTransactionStats(
            wsId: wsId,
            walletId: 'wallet_cache',
            filters: FinanceTransactionQuery.month(now),
          ),
        ).thenAnswer((_) => month.future);
        final cubit = FinanceCubit(
          financeRepository: repository,
          cacheStore: _UnwritableFinanceCache(),
          now: () => now,
        );
        addTearDown(cubit.close);

        await cubit.loadFinanceData(wsId);
        expect(cubit.state.status, FinanceStatus.loaded);
        expect(cubit.state.monthStatus, FinanceMonthStatus.loading);
        expect(cubit.state.wallets, wallets);

        final loaded = cubit.stream.firstWhere(
          (state) => state.monthStatus == FinanceMonthStatus.loaded,
        );
        month.complete(
          const TransactionStats(
            totalTransactions: 1,
            totalIncome: 100,
            totalExpense: 0,
            netTotal: 100,
          ),
        );
        expect((await loaded).monthFlow?.income, 100);
        expect(cubit.state.status, FinanceStatus.loaded);
      },
    );

    test('shows a disk snapshot for a cold forced refresh', () async {
      const wsId = 'ws_cold_force';
      const wallets = [
        Wallet(id: 'wallet_cold', name: 'Saved', currency: 'USD'),
      ];
      final pendingWallets = Completer<List<Wallet>>();
      var calls = 0;
      when(() => repository.getWallets(wsId)).thenAnswer((_) {
        calls++;
        return calls == 1 ? Future.value(wallets) : pendingWallets.future;
      });
      when(
        () => repository.getTransactionsInfinite(wsId: wsId, limit: 10),
      ).thenAnswer(
        (_) async =>
            const InfiniteTransactionResponse(data: [], hasMore: false),
      );
      when(
        () => repository.getWorkspaceDefaultCurrency(wsId),
      ).thenAnswer((_) async => 'USD');
      when(
        () => repository.getExchangeRates(),
      ).thenAnswer((_) async => const []);

      final first = FinanceCubit(financeRepository: repository);
      await first.loadFinanceData(wsId);
      await first.close();
      FinanceCubit.clearWorkspaceCache(wsId);

      final cold = FinanceCubit(financeRepository: repository);
      addTearDown(cold.close);
      final refresh = cold.loadFinanceData(wsId, forceRefresh: true);
      await Future<void>.delayed(Duration.zero);
      expect(cold.state.status, FinanceStatus.loaded);
      expect(cold.state.wallets, wallets);
      expect(cold.state.isRefreshing, isTrue);

      pendingWallets.complete(wallets);
      await refresh;
    });
  });
}
