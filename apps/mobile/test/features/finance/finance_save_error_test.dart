import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/finance/finance_save_error.dart';
import 'package:mobile/l10n/gen/app_localizations.dart';

void main() {
  String message(
    String language,
    String? code, [
    String text = ' server message ',
  ]) => financeSaveErrorMessage(
    lookupAppLocalizations(Locale(language)),
    ApiException(message: text, statusCode: 409, code: code),
  );

  test('shows a refused currency in the language of the app', () {
    const code = 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED';
    expect(message('en', code), contains('same currency'));
    expect(message('vi', code), contains('cùng loại tiền tệ'));
  });

  test('keeps the server message for other errors', () {
    expect(message('vi', null), 'server message');
    expect(message('vi', 'INVOICE_TOTAL_MISMATCH'), 'server message');
    expect(message('en', null, ' '), 'Something went wrong');
  });
}
