import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/io_client.dart';
import 'package:http/testing.dart';
import 'package:mobile/core/cache/cache_context.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/core/config/api_config.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/library_kind.dart';
import 'package:mobile/features/guest/sync/guest_delivery.dart';
import 'package:mobile/features/guest/sync/guest_sync.dart';
import 'package:mobile/l10n/gen/app_localizations_en.dart';
import 'package:mocktail/mocktail.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

class _Api extends Mock implements ApiClient {}

class _Client extends Mock implements SupabaseClient {}

class _Auth extends Mock implements GoTrueClient {}

class _Session extends Mock implements Session {}

class _Loopback extends HttpOverrides {}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final queue = OfflineMutationQueue.instance;
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  const connectivity = MethodChannel('dev.fluttercommunity.plus/connectivity');
  const changes = MethodChannel(
    'dev.fluttercommunity.plus/connectivity_status',
  );
  setUpAll(() async {
    FlutterSecureStorage.setMockInitialValues({});
    debugCacheUserIdOverride = () => 'actor';
    messenger
      ..setMockMethodCallHandler(connectivity, (_) async => ['wifi'])
      ..setMockMethodCallHandler(changes, (_) async => null);
    await queue.init();
  });

  tearDownAll(() async {
    await queue.dispose();
    messenger
      ..setMockMethodCallHandler(connectivity, null)
      ..setMockMethodCallHandler(changes, null);
    await CacheStore.instance.closeForTesting();
    debugCacheUserIdOverride = null;
  });

  test(
    'a rejected CMS POST can be retried but a 500 requires review',
    () async {
      final store = await GuestStore.inMemory();
      addTearDown(store.close);
      final client = _Client();
      final auth = _Auth();
      final session = _Session();
      when(() => client.auth).thenReturn(auth);
      when(() => auth.currentUser).thenReturn(
        const User(
          id: 'actor',
          appMetadata: {},
          userMetadata: {},
          aud: 'authenticated',
          createdAt: '2026-01-01',
        ),
      );
      when(() => auth.currentSession).thenReturn(session);
      when(() => session.accessToken).thenReturn('fixture');
      when(() => session.expiresAt).thenReturn(
        DateTime.now().add(const Duration(hours: 1)).millisecondsSinceEpoch ~/
            1000,
      );

      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      final requests = <Map<String, dynamic>>[];
      server.listen((request) async {
        expect(request.method, 'POST');
        expect(request.uri.path, CmsEndpoints.entries('ws'));
        final body = await utf8.decoder.bind(request).join();
        requests.add(jsonDecode(body) as Map<String, dynamic>);
        final status = [400, 201, 500, 400, 400][requests.length - 1];
        request.response
          ..statusCode = status
          ..headers.contentType = ContentType.json
          ..write(switch (requests.length) {
            2 => '{"id":"created"}',
            4 => '',
            5 => '{"error":"Unknown outcome"}',
            _ => '{"error":"Invalid payload"}',
          });
        await request.response.close();
      });
      final socket = IOClient(_Loopback().createHttpClient(null));
      addTearDown(socket.close);
      final sync = GuestSync(
        store,
        (user: 'actor', workspace: 'ws'),
        l10n: AppLocalizationsEn(),
        active: () => true,
        deliver: (attempt) => deliverGuestRecord(
          attempt,
          authClient: client,
          httpClient: MockClient(
            (request) => socket.post(
              Uri.http('127.0.0.1:${server.port}', request.url.path),
              headers: request.headers,
              body: request.bodyBytes,
            ),
          ),
        ),
      );
      const target = (
        id: '11111111-1111-4111-8111-111111111111',
        label: 'News',
      );
      final text = 'x' * 1000;
      await store.put('cms', 'one', {'title': 'Draft', 'body': text});
      final row = GuestRecord(LibraryKind.cms, store.entry('cms', 'one')!);
      expect(await sync.copy(row, target: target), GuestSyncState.retry);
      expect(sync.wasRejected(row), isTrue);
      expect(requests.single['summary'], text);
      expect(await sync.copy(row, target: target), GuestSyncState.copied);
      expect(sync.wasRejected(row), isFalse);
      await store.put('cms', 'two', {'title': 'Uncertain'});
      final next = GuestRecord(LibraryKind.cms, store.entry('cms', 'two')!);
      expect(await sync.copy(next, target: target), GuestSyncState.review);
      expect(await sync.copy(next, target: target), GuestSyncState.review);
      expect(sync.wasRejected(next), isFalse);
      for (final id in ['empty', 'unknown']) {
        await store.put('cms', id, {'title': 'Uncertain'});
        final item = GuestRecord(LibraryKind.cms, store.entry('cms', id)!);
        expect(await sync.copy(item, target: target), GuestSyncState.review);
        expect(await sync.copy(item, target: target), GuestSyncState.review);
        expect(sync.wasRejected(item), isFalse);
      }
      expect(requests, hasLength(5));
      expect(store.entry('cms', 'one'), row.data);
      expect(await queue.listPending(), isEmpty);
    },
  );

  test('a wallet currency change stops the write without queuing', () async {
    final store = await GuestStore.inMemory();
    addTearDown(store.close);
    final api = _Api();
    final transfer = MockClient((_) async => fail('Unexpected upload'));
    addTearDown(transfer.close);
    await store.put('finance', 'one', {
      'title': 'Lunch',
      'date': '2026-03-11T11:00:00.000Z',
      'amount': -501,
      'currency': 'USD',
    });
    when(() => api.getJsonList(FinanceEndpoints.wallets('ws'))).thenAnswer(
      (_) async => [
        {'id': 'target', 'ws_id': 'ws', 'name': 'Wallet', 'currency': 'VND'},
      ],
    );
    final sync = GuestSync(
      store,
      (user: 'actor', workspace: 'ws'),
      l10n: AppLocalizationsEn(),
      active: () => true,
      deliver: (attempt) => OfflineMutationQueue.requireImmediateResponse(
        () => createGuestCopy(attempt, api, transfer),
      ),
    );
    final row = GuestRecord(
      GuestProduct.finance,
      store.entries('finance').single,
    );
    expect(
      await sync.copy(row, target: (id: 'target', label: 'Wallet')),
      GuestSyncState.retry,
    );
    verify(() => api.getJsonList(FinanceEndpoints.wallets('ws'))).called(1);
    verifyNever(() => api.postJson(any(), any()));
    expect(await queue.listPending(), isEmpty);
    expect(store.entries('finance').single, row.data);
  });

  for (final product in <Enum>[...GuestProduct.values, ...LibraryKind.values]) {
    test(
      '${product.name} copies once through the workspace repository',
      () async {
        final store = await GuestStore.inMemory();
        addTearDown(store.close);
        final api = _Api();
        await store.put(product.name, 'original', {
          'title': 'Sample',
          'date': '2026-03-11T11:00:00.000Z',
          'end': '2026-03-11T11:30:00.000Z',
          'details': 'Text <here>',
          'group': 'draft',
          'extra': 'qa@example.invalid',
          'days': ['2026-01-02'],
          'amount': -501,
          'currency': 'USD',
          'quantity': 42,
        });
        final row = GuestRecord(product, store.entries(product.name).single);
        final requests = <(String, Map<String, dynamic>)>[];
        final files = <http.Request>[];
        final transfer = MockClient((request) async {
          files.add(request);
          return http.Response('', 200);
        });
        addTearDown(transfer.close);
        when(() => api.checkUser('actor')).thenReturn(null);
        when(() => api.getJsonList(FinanceEndpoints.wallets('ws'))).thenAnswer(
          (_) async => [
            {
              'id': 'target',
              'ws_id': 'ws',
              'name': 'Wallet',
              'currency': 'USD',
            },
          ],
        );
        Object? failure;
        final sync = GuestSync(
          store,
          (user: 'actor', workspace: 'ws'),
          l10n: AppLocalizationsEn(),
          active: () => true,
          deliver: (attempt) async {
            when(() => api.postJson(any(), any())).thenAnswer((call) async {
              attempt.beforeDispatch();
              final path = call.positionalArguments.first as String;
              final body =
                  call.positionalArguments.last as Map<String, dynamic>;
              requests.add((path, body));
              return {
                'id': body['id'] ?? 'created',
                'task': {'id': 'created', 'list_id': 'target'},
                'tracker': {'id': 'created', 'ws_id': 'ws'},
                'session': {'id': 'created'},
                'transaction_id': body['client_transaction_id'],
                'message': {'id': body['clientMessageId'], 'status': 'draft'},
                'signedUrl': 'https://storage.invalid/synthetic',
                'path': 'file.txt',
              };
            });
            try {
              return await OfflineMutationQueue.requireImmediateResponse(
                () => createGuestCopy(attempt, api, transfer),
              );
            } on Object catch (error) {
              failure = error;
              rethrow;
            }
          },
        );
        final result = await sync.copy(
          row,
          target: (id: 'target', label: 'Wallet'),
        );
        expect(failure, isNull);
        expect(result, GuestSyncState.copied);
        expect(await sync.copy(row), GuestSyncState.copied);
        expect(requests, hasLength(product == LibraryKind.drive ? 2 : 1));
        final (path, payload) = requests.first;
        if (product == GuestProduct.finance) {
          expect(path, FinanceEndpoints.transactions('ws'));
        } else {
          expect(path, startsWith('/api/v1/workspaces/ws/'));
        }
        switch (product) {
          case GuestProduct.tasks:
            expect(payload['listId'], 'target');
            expect(payload['assignee_ids'], ['actor']);
            expect(payload['description'], contains('Text <here>'));
          case GuestProduct.calendar:
            expect(payload['start_at'], row.data['date']);
            expect(payload['end_at'], '2026-03-11T12:00:00.000Z');
          case GuestProduct.timer:
            expect(payload['endTime'], row.data['end']);
          case GuestProduct.finance:
            expect(payload['amount'], -5.01);
            expect(payload['origin_wallet_id'], 'target');
          case GuestProduct.contacts:
            expect(payload['email'], row.extra);
            expect(payload['note'], row.body);
          case GuestProduct.documents:
            expect(payload['is_public'], isFalse);
            expect(jsonEncode(payload['content']), contains('Text <here>'));
          case GuestProduct.habits:
            expect(payload['description'], contains('2026-01-02'));
          case GuestProduct.mail:
            expect(path, endsWith('/mailboxes/target/drafts'));
            expect(payload['bodyHtml'], contains('&lt;here&gt;'));
            expect(payload['to'], [row.extra]);
          case LibraryKind.cms:
            expect(payload['status'], 'draft');
            expect(payload['summary'], row.body);
          case LibraryKind.drive:
            expect(files.single.body, row.body);
            expect(payload['filename'], endsWith('.txt'));
            expect(requests.last.$1, DriveEndpoints.finalizeUpload('ws'));
          default:
            expect(path, endsWith('/notes'));
            expect(jsonEncode(payload['content']), contains('Text <here>'));
            if (product == GuestProduct.inventory) {
              expect(jsonEncode(payload['content']), contains('42'));
            }
        }
        expect(await queue.listPending(), isEmpty);
        expect(store.entries(product.name).single, row.data);
      },
    );
  }
}
