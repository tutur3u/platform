import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/assistant/consent/mira_ai_consent.dart';
import 'package:mobile/features/chat/data/chat_repository.dart';
import 'package:mocktail/mocktail.dart';

class _Api extends Mock implements ApiClient {}

http.StreamedResponse _refusal(Map<String, Object?> body) =>
    http.StreamedResponse(
      Stream.value(utf8.encode(jsonEncode(body))),
      403,
      headers: {'content-type': 'application/json'},
    );

void main() {
  late _Api api;
  late ChatRepository repository;

  setUp(() {
    api = _Api();
    repository = ChatRepository(
      apiClient: api,
      deviceTimezone: () async => 'UTC',
    );
  });

  Future<Object?> sendAndCatch() async {
    try {
      await repository
          .sendMessageStream('ws', 'conversation', content: 'Hello')
          .toList();
    } on Object catch (error) {
      return error;
    }
    return null;
  }

  test(
    'a consent refusal is recognised by its code, whatever the message',
    () async {
      when(
        () => api.sendJsonStream(
          any(),
          any(),
          any(),
          accept: any(named: 'accept'),
        ),
      ).thenAnswer(
        (_) async => _refusal({
          'code': miraAiConsentRequiredCode,
          'message': 'Update the app to keep using Mira.',
        }),
      );

      final error = await sendAndCatch();

      expect(error, isA<ApiException>());
      final exception = error! as ApiException;
      expect(exception.statusCode, 403);
      expect(exception.code, miraAiConsentRequiredCode);
      expect(isMiraAiConsentRequired(exception), isTrue);
    },
  );

  test('another 403 keeps its message and no consent code', () async {
    when(
      () =>
          api.sendJsonStream(any(), any(), any(), accept: any(named: 'accept')),
    ).thenAnswer((_) async => _refusal({'message': 'Forbidden'}));

    final error = await sendAndCatch() as ApiException?;

    expect(error?.message, 'Forbidden');
    expect(error?.code, isNull);
    expect(isMiraAiConsentRequired(error), isFalse);
  });
}
