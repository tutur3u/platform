import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/finance/finance_delete_errors.dart';
import 'package:mobile/l10n/gen/app_localizations.dart';

void main() {
  Future<ApiException> refusal(String language, String? code) async {
    try {
      await runFinanceDelete(
        lookupAppLocalizations(Locale(language)),
        () async => throw ApiException(
          message: 'server message',
          statusCode: 409,
          code: code,
        ),
      );
    } on ApiException catch (error) {
      return error;
    }
    fail('The refusal was swallowed');
  }

  test('shows known refusals in the language of the app', () async {
    for (final language in ['en', 'vi']) {
      final l10n = lookupAppLocalizations(Locale(language));
      expect(
        (await refusal(language, 'TRANSACTION_CATEGORY_IN_USE')).message,
        l10n.financeDeleteCategoryInUse,
      );
      expect(
        (await refusal(language, 'WALLET_HAS_TRANSFERS')).message,
        l10n.financeDeleteWalletHasTransfers,
      );
      expect(
        (await refusal(language, 'WALLET_HAS_INVOICES')).message,
        l10n.financeDeleteWalletHasInvoices,
      );
      expect(
        (await refusal(language, 'WALLET_HAS_DEBT_PAYMENTS')).message,
        l10n.financeDeleteWalletHasDebtPayments,
      );
      expect(
        (await refusal(language, 'WALLET_HAS_SEPAY_EVENTS')).message,
        l10n.financeDeleteWalletHasSepayEvents,
      );
      expect(
        (await refusal(language, 'WALLET_IN_USE')).message,
        l10n.financeDeleteWalletInUse,
      );
      expect(
        (await refusal(language, 'PAYMENT_HAS_INVOICE')).message,
        l10n.financeDeletePaymentHasInvoice,
      );
    }
  });

  test('keeps the server message for other errors', () async {
    expect((await refusal('vi', null)).message, 'server message');
  });

  test('completes when the delete succeeds', () async {
    var deleted = false;
    await runFinanceDelete(
      lookupAppLocalizations(const Locale('en')),
      () async => deleted = true,
    );
    expect(deleted, isTrue);
  });
}
