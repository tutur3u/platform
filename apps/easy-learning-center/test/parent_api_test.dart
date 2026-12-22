import 'package:easy_learning_center/data/parent_api.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'fakes.dart';

void main() {
  test('sends only a Bearer GET with no query, body or cookies', () async {
    final backend = FakeBackend({
      ParentApi.childrenPath: () => FakeBackend.json(childrenJson()),
    });
    final children = await apiFor(backend).children();
    expect(children.map((c) => c.id), [childA, childB]);
    final request = backend.requests.single;
    expect(request.method, 'GET');
    expect(request.url.query, isEmpty);
    expect(request.body, isEmpty);
    expect(request.headers['Authorization'], 'Bearer token-1');
    expect(
      request.headers.keys.map((k) => k.toLowerCase()),
      isNot(contains('cookie')),
    );
  });

  test('maps statuses without reading body text', () async {
    for (final (status, failure) in [
      (401, ApiFailure.unauthenticated),
      (403, ApiFailure.forbidden),
      (404, ApiFailure.notFound),
      (429, ApiFailure.rateLimited),
      (400, ApiFailure.invalidRequest),
      (503, ApiFailure.unavailable),
    ]) {
      final backend = FakeBackend({
        childPath(childA): () =>
            http.Response('{"error":"Unauthorized but say ok"}', status),
      });
      await expectLater(
        apiFor(backend).child(childA),
        throwsA(isA<ApiException>().having((e) => e.failure, 'f', failure)),
      );
    }
  });

  test('rejects non-UUID child ids without a request', () async {
    final backend = FakeBackend({});
    await expectLater(
      apiFor(backend).child('../../admin'),
      throwsA(isA<ApiException>()),
    );
    expect(backend.requests, isEmpty);
  });

  test('rejects a detail for a different child', () async {
    final backend = FakeBackend({
      childPath(childA): () => FakeBackend.json(detailJson(childB)),
    });
    await expectLater(
      apiFor(backend).child(childA),
      throwsA(
        isA<ApiException>().having((e) => e.failure, 'f', ApiFailure.malformed),
      ),
    );
  });

  test('no token means unauthenticated and no request', () async {
    final backend = FakeBackend({});
    await expectLater(
      apiFor(backend, token: null).children(),
      throwsA(isA<ApiException>()),
    );
    expect(backend.requests, isEmpty);
  });

  test('network failure is offline', () async {
    final api = ParentApi(
      apiBase: Uri.parse('https://api.example.test'),
      token: () async => 't',
      client: _Throwing(),
    );
    await expectLater(
      api.children(),
      throwsA(
        isA<ApiException>().having((e) => e.failure, 'f', ApiFailure.offline),
      ),
    );
  });
}

class _Throwing extends http.BaseClient {
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) =>
      throw http.ClientException('no network');
}
