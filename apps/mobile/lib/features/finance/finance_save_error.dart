import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/l10n/gen/app_localizations.dart';

/// The reason a save was refused. A known refusal is in the language of the
/// app; other errors keep the server's message.
String financeSaveErrorMessage(AppLocalizations l10n, ApiException error) =>
    switch (error.code) {
      'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED' =>
        l10n.financeInvoiceCurrencyRefused,
      _ when error.message.trim().isEmpty => l10n.commonSomethingWentWrong,
      _ => error.message.trim(),
    };
