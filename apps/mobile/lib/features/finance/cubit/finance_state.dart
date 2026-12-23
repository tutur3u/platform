part of 'finance_cubit.dart';

enum FinanceStatus { initial, loading, loaded, error }

enum FinanceMonthStatus { loading, loaded, failed }

class FinanceState extends Equatable {
  const FinanceState({
    this.status = FinanceStatus.initial,
    this.isFromCache = false,
    this.isRefreshing = false,
    this.lastUpdatedAt,
    this.wallets = const [],
    this.recentTransactions = const [],
    this.workspaceCurrency = '',
    this.exchangeRates = const [],
    this.monthFlow,
    this.monthStatus = FinanceMonthStatus.loading,
    this.error,
  });

  final FinanceStatus status;
  final bool isFromCache;
  final bool isRefreshing;
  final DateTime? lastUpdatedAt;
  final List<Wallet> wallets;
  final List<Transaction> recentTransactions;
  final String workspaceCurrency;
  final List<ExchangeRate> exchangeRates;

  /// Income and expense of the current month in the workspace currency;
  /// null until it loads.
  final FinanceFlow? monthFlow;
  final FinanceMonthStatus monthStatus;
  final String? error;

  bool get hasWorkspaceCurrency => workspaceCurrency.trim().isNotEmpty;

  /// Wallets whose balance the server keeps from this member. [totalBalance]
  /// leaves them out.
  int get hiddenBalanceCount =>
      wallets.where((wallet) => wallet.isBalanceHidden).length;

  /// Whether no wallet is left to add up, so there is no total to show.
  bool get isTotalHidden =>
      wallets.isNotEmpty && hiddenBalanceCount == wallets.length;

  double get totalBalance {
    if (!hasWorkspaceCurrency) {
      return 0;
    }
    return wallets.fold(0, (sum, wallet) {
      final balance = wallet.balance ?? 0;
      final walletCurrency = (wallet.currency ?? workspaceCurrency)
          .toUpperCase();
      final targetCurrency = workspaceCurrency.toUpperCase();

      if (walletCurrency == targetCurrency) {
        return sum + balance;
      }

      final converted = convertCurrency(
        balance,
        walletCurrency,
        workspaceCurrency,
        exchangeRates,
      );
      if (converted == null) {
        return sum;
      }
      return sum + converted;
    });
  }

  bool get hasCrossCurrencyWallets {
    if (!hasWorkspaceCurrency) {
      return false;
    }
    final target = workspaceCurrency.toUpperCase();
    return wallets.any((wallet) {
      final walletCurrency = (wallet.currency ?? target).toUpperCase();
      return walletCurrency != target;
    });
  }

  FinanceState copyWith({
    FinanceStatus? status,
    bool? isFromCache,
    bool? isRefreshing,
    Object? lastUpdatedAt = _sentinel,
    List<Wallet>? wallets,
    List<Transaction>? recentTransactions,
    String? workspaceCurrency,
    List<ExchangeRate>? exchangeRates,
    FinanceFlow? monthFlow,
    FinanceMonthStatus? monthStatus,
    String? error,
    bool clearError = false,
  }) => FinanceState(
    status: status ?? this.status,
    isFromCache: isFromCache ?? this.isFromCache,
    isRefreshing: isRefreshing ?? this.isRefreshing,
    lastUpdatedAt: lastUpdatedAt == _sentinel
        ? this.lastUpdatedAt
        : lastUpdatedAt as DateTime?,
    wallets: wallets ?? this.wallets,
    recentTransactions: recentTransactions ?? this.recentTransactions,
    workspaceCurrency: workspaceCurrency ?? this.workspaceCurrency,
    exchangeRates: exchangeRates ?? this.exchangeRates,
    monthFlow: monthFlow ?? this.monthFlow,
    monthStatus: monthStatus ?? this.monthStatus,
    error: clearError ? null : (error ?? this.error),
  );

  @override
  List<Object?> get props => [
    status,
    isFromCache,
    isRefreshing,
    lastUpdatedAt,
    wallets,
    recentTransactions,
    workspaceCurrency,
    exchangeRates,
    monthFlow,
    monthStatus,
    error,
  ];
}
