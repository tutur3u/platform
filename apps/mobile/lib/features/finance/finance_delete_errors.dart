import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/l10n/gen/app_localizations.dart';

/// Runs [delete] and puts a refusal in the user's language. Other errors keep
/// the server's message.
Future<void> runFinanceDelete(
  AppLocalizations l10n,
  Future<void> Function() delete,
) async {
  try {
    await delete();
  } on ApiException catch (error) {
    final message = switch (error.code) {
      'TRANSACTION_CATEGORY_IN_USE' => l10n.financeDeleteCategoryInUse,
      'WALLET_HAS_TRANSFERS' => l10n.financeDeleteWalletHasTransfers,
      'WALLET_HAS_INVOICES' => l10n.financeDeleteWalletHasInvoices,
      'WALLET_HAS_DEBT_PAYMENTS' => l10n.financeDeleteWalletHasDebtPayments,
      'WALLET_HAS_SEPAY_EVENTS' => l10n.financeDeleteWalletHasSepayEvents,
      'WALLET_IN_USE' => l10n.financeDeleteWalletInUse,
      'PAYMENT_HAS_INVOICE' => l10n.financeDeletePaymentHasInvoice,
      'DELETE_CHECK_FAILED' => l10n.commonSomethingWentWrong,
      _ => null,
    };
    if (message == null) rethrow;
    throw ApiException(
      message: message,
      statusCode: error.statusCode,
      code: error.code,
    );
  }
}
