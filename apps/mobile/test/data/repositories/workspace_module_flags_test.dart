import 'dart:async';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hive/hive.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/config/api_config.dart';
import 'package:mobile/data/repositories/workspace_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mocktail/mocktail.dart';

class _Storage extends Mock implements FlutterSecureStorage {}

class _Api extends Mock implements ApiClient {}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final path = WorkspaceEndpoints.mobileModuleFlags('team');
  late Directory directory;
  late CacheStore store;
  late _Api api;
  late WorkspaceRepository repository;
  Future<List<String>> read() => repository.getMobileHiddenModuleIds('team');

  setUp(() async {
    directory = await Directory.systemTemp.createTemp('module-flags-');
    final storage = _Storage();
    when(
      () => storage.read(key: any(named: 'key')),
    ).thenAnswer((_) async => null);
    when(
      () => storage.write(
        key: any(named: 'key'),
        value: any(named: 'value'),
      ),
    ).thenAnswer((_) async {});
    store = CacheStore.forTesting(
      secureStorage: storage,
      directoryResolver: () async => directory,
    );
    api = _Api();
    repository = WorkspaceRepository(
      apiClient: api,
      cacheStore: store,
      cacheUserId: () => 'user',
    );
    when(
      () => api.getJson(path),
    ).thenAnswer((_) async => {'hiddenModuleIds': <String>[]});
    expect(await read(), isEmpty);
  });

  tearDown(() async {
    await store.closeForTesting();
    await Hive.close();
    await directory.delete(recursive: true);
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
