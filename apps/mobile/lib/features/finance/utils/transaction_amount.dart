import 'package:mobile/core/utils/currency_conversion.dart';
import 'package:mobile/data/models/finance/exchange_rate.dart';
import 'package:mobile/data/models/finance/transaction.dart';

/// The amount of a transaction whose wallet uses [source], in [target]. The
/// server converts at the rate of the day of the transaction; any other
/// currency uses the latest of [rates]. Null when the amount is hidden or has
/// no rate.
double? transactionAmountIn(
  Transaction transaction, {
  required String source,
  required String target,
  required List<ExchangeRate> rates,
}) {
  final amount = transaction.amount;
  if (amount == null || source.toUpperCase() == target.toUpperCase()) {
    return amount;
  }
  if (transaction.reportCurrency?.toUpperCase() == target.toUpperCase()) {
    return transaction.reportAmount;
  }
  return convertCurrency(amount, source, target, rates);
}
