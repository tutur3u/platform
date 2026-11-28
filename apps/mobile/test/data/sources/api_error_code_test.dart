import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/sources/api_error_code.dart';

void main() {
  test('reads the code from a JSON error body', () {
    expect(
      apiErrorCodeFromBody(
        '{"code":"ai_consent_required","message":"Update the app"}',
      ),
      'ai_consent_required',
    );
  });

  test('returns null without a usable code', () {
    expect(apiErrorCodeFromBody(''), isNull);
    expect(apiErrorCodeFromBody('not json'), isNull);
    expect(apiErrorCodeFromBody('["ai_consent_required"]'), isNull);
    expect(apiErrorCodeFromBody('{"message":"Failed"}'), isNull);
    expect(apiErrorCodeFromBody('{"code":"  "}'), isNull);
  });
}
