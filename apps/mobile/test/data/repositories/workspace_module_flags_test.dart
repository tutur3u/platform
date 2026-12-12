import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/config/api_config.dart';
import 'package:mobile/data/repositories/workspace_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mocktail/mocktail.dart';

class _Api extends Mock implements ApiClient {}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final path = WorkspaceEndpoints.mobileModuleFlags('team');
  late _Api api;
  late WorkspaceRepository repository;
  Future<List<String>> read() => repository.getMobileHiddenModuleIds('team');

  late String? actor;
  setUp(() async {
    actor = 'user';
    api = _Api();
    repository = WorkspaceRepository(apiClient: api, cacheUserId: () => actor);
    when(
      () => api.getJson(path),
    ).thenAnswer((_) async => {'hiddenModuleIds': <String>[]});
    expect(await read(), isEmpty);
  });

  test(
    'A to B to A starts a separate read even while the first A is pending',
    () async {
      final first = Completer<Map<String, dynamic>>();
      final otherPath = WorkspaceEndpoints.mobileModuleFlags('other');
      when(
        () => api.getJson(otherPath),
      ).thenAnswer((_) async => {'hiddenModuleIds': <String>[]});
      when(() => api.getJson(path)).thenAnswer((_) => first.future);
      final original = read();
      expect(await repository.getMobileHiddenModuleIds('other'), isEmpty);
      when(() => api.getJson(path)).thenAnswer(
        (_) async => {
          'hiddenModuleIds': ['chat'],
        },
      );
      final latest = read();
      first.complete({'hiddenModuleIds': <String>[]});
      expect(await original, isEmpty);
      expect(await latest, ['chat']);
    },
  );

  test('an account switch invalidates outstanding flags', () async {
    final response = Completer<Map<String, dynamic>>();
    when(() => api.getJson(path)).thenAnswer((_) => response.future);
    final pending = read();
    actor = 'replacement';
    response.complete({'hiddenModuleIds': <String>[]});
    await expectLater(pending, throwsA(isA<ApiException>()));
  });

  test(
    'returning to a warm workspace waits for changed launch flags',
    () async {
      final started = Completer<void>();
      final response = Completer<Map<String, dynamic>>();
      when(() => api.getJson(path)).thenAnswer((_) {
        started.complete();
        return response.future;
      });
      var settled = false;
      final pending = read().whenComplete(() => settled = true);
      await started.future;
      await Future<void>.delayed(Duration.zero);
      expect(settled, isFalse);
      response.complete({
        'hiddenModuleIds': ['chat'],
      });
      expect(await pending, ['chat']);
    },
  );

  test('transport failure never reuses a cached launch permission', () async {
    when(() => api.getJson(path)).thenThrow(const SocketException('offline'));
    await expectLater(
      CacheStore.awaitRevalidation(read),
      throwsA(isA<SocketException>()),
    );
  });
}
