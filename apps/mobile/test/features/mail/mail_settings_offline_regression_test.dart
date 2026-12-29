import 'dart:async';
import 'dart:io';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hive/hive.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/core/cache/pending_mutation_record.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/mail/data/mail_cache.dart';
import 'package:mobile/features/mail/data/mail_repository.dart';
import 'package:mobile/features/mail/data/mail_settings_snapshot.dart';
import 'package:mocktail/mocktail.dart';

class _SecureStorage extends Mock implements FlutterSecureStorage {}

class _Api extends Mock implements ApiClient {}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late CacheStore store;
  late MailCache cache;
  late _Api api;
  late MailRepository repository;
  late OfflineMutationQueue queue;
  late String actor;
  late bool online;
  const ws = 'workspace';
  const mailbox = 'mailbox';
  final path = '${MailRepository.mailboxPath(ws, mailbox)}/settings';

  setUp(() async {
    actor = 'actor';
    online = false;
    final directory = await Directory.systemTemp.createTemp('mail-settings-');
    final storage = _SecureStorage();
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
    cache = MailCache(store: store, currentUserId: () => actor);
    api = _Api();
    queue = OfflineMutationQueue.forTesting(
      store: store,
      userId: () => actor,
      checkConnectivity: () async => [
        if (online) ConnectivityResult.wifi else ConnectivityResult.none,
      ],
      connectivityChanges: const Stream<List<ConnectivityResult>>.empty(),
      apiFactory: (_) => api,
    );
    repository = MailRepository(
      apiClient: api,
      cache: cache,
      settingsQueue: queue,
      currentUserId: () => actor,
    );
    addTearDown(() async {
      await queue.synchronize();
      await queue.dispose();
      repository.dispose();
      await store.closeForTesting();
      await Hive.close();
      await directory.delete(recursive: true);
    });
  });

  test('upgrade holds a legacy send until explicit retry', () async {
    final messages = '${MailRepository.mailboxPath(ws, mailbox)}/messages';
    const payload = {'draftId': 'original'};
    final legacy = PendingMutationRecord(
      id: 'legacy',
      feature: 'mail',
      method: 'POST',
      path: messages,
      createdAt: DateTime.utc(2026),
      userId: actor,
      workspaceId: ws,
      payload: payload,
      replaySafe: true,
      lastError: 'Timeout',
    );
    await queue.enqueue(legacy);
    when(() => api.postJson(messages, any())).thenAnswer(
      (_) async => {
        'message': {'id': 'original', 'status': 'sent'},
      },
    );
    online = true;
    await queue.drain();
    verifyNever(() => api.postJson(messages, any()));
    final retained = (await queue.listPending()).single;
    expect(retained.status, PendingMutationStatus.conflict);
    expect(retained.replaySafe, isFalse);
    await queue.retry(retained.id);
    await queue.drain();
    verify(() => api.postJson(messages, payload)).called(1);
    expect(await queue.listPending(), isEmpty);
  });

  for (final connected in [true, false]) {
    test(
      'send timeout never replays automatically (online: $connected)',
      () async {
        final messages = '${MailRepository.mailboxPath(ws, mailbox)}/messages';
        const payload = {'draftId': 'original', 'subject': 'Uncertain'};
        online = connected;
        when(() => api.postJson(messages, any())).thenThrow(
          const ApiException.transport(message: 'Unknown delivery outcome'),
        );
        final send = repository.send(ws, mailbox, payload);
        if (connected) {
          await expectLater(send, throwsA(isA<ApiException>()));
          expect(await queue.listPending(), isEmpty);
        } else {
          await send;
          online = true;
          await queue.drain();
          final pending = (await queue.listPending()).single;
          expect(pending.status, PendingMutationStatus.conflict);
          expect(pending.payload?['draftId'], 'original');
        }
        await queue.drain();
        verify(() => api.postJson(messages, payload)).called(1);
      },
    );
  }

  for (final feature in ['mail', 'mail_settings']) {
    for (final status in [
      PendingMutationStatus.conflict,
      PendingMutationStatus.failed,
    ]) {
      test('$feature $status settings do not hold an archive', () async {
        final held = PendingMutationRecord(
          id: 'held',
          feature: feature,
          method: 'PATCH',
          path: path,
          createdAt: DateTime.utc(2026),
          userId: actor,
          workspaceId: ws,
          status: status,
          payload: const {'senderName': 'Review'},
          optimisticPatch: {'entityId': mailSettingsEntityId(mailbox)},
        );
        await queue.enqueue(held);
        final archivePath =
            '${MailRepository.mailboxPath(ws, mailbox)}/messages/message/state';
        when(
          () => api.patchJson(archivePath, {'action': 'archive'}),
        ).thenAnswer((_) async => {});
        await queue.enqueueIfOffline(
          feature: 'mail',
          method: 'PATCH',
          path: archivePath,
          workspaceId: ws,
          payload: {'action': 'archive'},
          entityId: 'message',
        );
        online = true;
        await queue.synchronize();
        verify(
          () => api.patchJson(archivePath, {'action': 'archive'}),
        ).called(1);
        final retained = (await queue.listPending()).single;
        expect(retained.id, held.id);
        expect(retained.feature, held.feature);
        expect(retained.status, status);
        expect(retained.payload, held.payload);
      });
    }
  }

  test(
    'invalidated HTTP success cannot confirm a later cached fallback',
    () async {
      when(() => api.getJson(path)).thenAnswer(
        (_) async => {
          'settings': {'senderName': 'Stored'},
        },
      );
      await repository.settings(ws, mailbox);
      final held = Completer<Map<String, dynamic>>();
      final entered = Completer<void>();
      var calls = 0;
      when(() => api.getJson(path)).thenAnswer((_) {
        calls++;
        if (calls == 1) {
          entered.complete();
          return held.future;
        }
        throw const ApiException.transport(message: 'Retry offline');
      });
      final pending = repository.settings(ws, mailbox);
      await entered.future;
      await cache.mutate(ws, () async {});
      held.complete({
        'settings': {'senderName': 'Obsolete success'},
      });
      final result = await pending;
      expect(calls, 2);
      expect(result['settings'], {'senderName': 'Stored'});
      expect(result['settingsFresh'], isFalse);
      when(() => api.getJson(path)).thenAnswer(
        (_) async => {
          'settings': {'senderName': 'Current'},
        },
      );
      final current = await repository.settings(ws, mailbox);
      expect(current['settingsFresh'], isTrue);
      expect(current['settings'], {'senderName': 'Current'});
    },
  );

  test(
    'ordinary Mail invalidation retains registered settings refresh',
    () async {
      var calls = 0;
      when(() => api.getJson(path)).thenAnswer((_) async {
        calls++;
        return {
          'settings': {'senderName': 'Read $calls'},
        };
      });
      await repository.settings(ws, mailbox);
      expect(calls, 1);
      await cache.mutate(ws, () async {});
      await store.refreshCachedResources(currentUserId: () => actor);
      expect(calls, 2);
      expect((await repository.cachedSettings(ws, mailbox))?['settings'], {
        'senderName': 'Read 2',
      });
    },
  );

  test(
    'offline sender delta retains a newer web signature on replay',
    () async {
      final confirmed = mailSettingsFormValues({
        'senderName': 'Before',
        'signatureText': 'Old',
      });
      final draft = {...confirmed, 'senderName': 'New'};
      final delta = mailSettingsChanges(confirmed, draft);
      expect(delta, {'senderName': 'New'});
      final server = <String, dynamic>{
        'senderName': 'Before',
        'signatureText': 'New web signature',
        'aiInstructions': 'Web instructions',
      };
      await repository.updateSettings(ws, mailbox, delta);
      expect(queue.pending.value.single.feature, 'mail_settings');
      when(() => api.patchJson(path, any())).thenAnswer((invocation) async {
        server.addAll(
          invocation.positionalArguments[1] as Map<String, dynamic>,
        );
        return {'settings': server};
      });
      online = true;
      await queue.synchronize();
      expect(server['senderName'], 'New');
      expect(server['signatureText'], 'New web signature');
      expect(server['aiInstructions'], 'Web instructions');
      expect(mailSettingsChanges(confirmed, confirmed), isEmpty);
      expect(
        mailSettingsChanges(confirmed, {...confirmed, 'signatureText': ''}),
        {'signatureText': '', 'signatureHtml': null},
      );
    },
  );

  test('HTML signature survives a plain signature edit', () {
    final confirmed = mailSettingsFormValues({
      'signatureText': 'Plain signature',
      'signatureHtml': '<b>HTML signature</b>',
    });
    expect(
      mailSettingsChanges(confirmed, {...confirmed, 'signatureText': 'Plain'}),
      {'signatureText': 'Plain'},
    );
    expect(
      mailSettingsChanges(confirmed, {...confirmed, 'signatureHtml': null}),
      {'signatureHtml': null},
    );
    expect(
      mailSettingsSnapshot({'settings': confirmed})['settings'],
      containsPair('signatureHtml', '<b>HTML signature</b>'),
    );
  });

  for (final status in [403, 404]) {
    test('mailbox $status keeps other mailboxes and inbox snapshots', () async {
      final other = '${MailRepository.mailboxPath(ws, 'other')}/settings';
      await cache.saveSnapshot(ws, path, {
        'settings': {'senderName': 'Private'},
      });
      await cache.saveSnapshot(ws, other, {
        'settings': {'senderName': 'Other'},
      });
      await cache.saveSnapshot(ws, 'inbox', {'messages': <dynamic>[]});
      when(
        () => api.getJson(path),
      ).thenThrow(ApiException(message: 'Mailbox denied', statusCode: status));
      await expectLater(
        repository.settings(ws, mailbox),
        throwsA(
          isA<ApiException>().having((e) => e.statusCode, 'status', status),
        ),
      );
      expect(await repository.cachedSettings(ws, mailbox), isNull);
      expect((await cache.snapshot(ws, other))?['settings'], {
        'senderName': 'Other',
      });
      expect(await cache.snapshot(ws, 'inbox'), isNotNull);
      expect(cache.accessRevoked.value, isNull);
    });
  }

  for (final status in [403, 404]) {
    test(
      'storage failure preserves mailbox $status and its notification',
      () async {
        final storage = _SecureStorage();
        when(
          () => storage.read(key: any(named: 'key')),
        ).thenThrow(StateError('Unavailable'));
        final unavailable = CacheStore.forTesting(
          secureStorage: storage,
          directoryResolver: () async =>
              throw StateError('Storage unavailable'),
        );
        final fallbackCache = MailCache(
          store: unavailable,
          currentUserId: () => actor,
        );
        final fallback = MailRepository(
          apiClient: api,
          cache: fallbackCache,
          settingsQueue: queue,
          currentUserId: () => actor,
        );
        when(() => api.getJson(path)).thenAnswer(
          (_) async => {
            'settings': {'senderName': 'Initial'},
          },
        );
        expect((await fallback.settings(ws, mailbox))['settings'], {
          'senderName': 'Initial',
        });
        final denial = ApiException(
          message: 'Mailbox denied',
          statusCode: status,
        );
        when(() => api.getJson(path)).thenThrow(denial);
        await expectLater(
          fallback.settings(ws, mailbox),
          throwsA(same(denial)),
        );
        expect(fallbackCache.snapshotRevoked.value, (ws, path));
        expect(fallbackCache.accessRevoked.value, isNull);
        fallback.dispose();
        await unavailable.closeForTesting();
      },
    );
  }

  test('failed settings values never overlay confirmed fields', () async {
    await cache.saveSnapshot(ws, path, {
      'settings': {'senderName': 'Confirmed'},
    });
    await repository.updateSettings(ws, mailbox, {'senderName': 'Rejected'});
    when(
      () => api.patchJson(path, any()),
    ).thenThrow(const ApiException(message: 'Denied', statusCode: 403));
    online = true;
    await queue.synchronize();
    final rejected = queue.pending.value.single;
    expect(rejected.status, PendingMutationStatus.failed);
    final projection = overlayPendingMailSettings(
      userId: actor,
      workspaceId: ws,
      path: path,
      source: {
        'settings': {'senderName': 'Confirmed'},
      },
      pending: [rejected],
    );
    expect(projection['settings'], {'senderName': 'Confirmed'});
    expect(await repository.cachedSettings(ws, mailbox), isNull);
  });

  test(
    'group policy keeps required history literal through queue and replay',
    () async {
      final payload = <String, dynamic>{
        'senderName': 'Group',
        'groupPolicy': {
          'posting': 'members',
          'attachments': 'allow',
          'sendAs': 'members',
          'historyEnabled': false,
        },
      };
      await repository.updateSettings(ws, mailbox, payload);
      final pending = queue.pending.value.single;
      final policy = pending.payload!['groupPolicy'] as Map<String, dynamic>;
      expect(policy, payload['groupPolicy']);
      expect(policy['historyEnabled'], isFalse);
      when(
        () => api.patchJson(path, any()),
      ).thenAnswer((_) async => {'settings': payload});
      online = true;
      await queue.synchronize();
      expect(queue.pending.value, isEmpty);
      verify(() => api.patchJson(path, payload)).called(1);
    },
  );

  test('restores a scoped snapshot and revalidates even while fresh', () async {
    var reads = 0;
    when(() => api.getJson(path)).thenAnswer(
      (_) async => {
        'settings': {'senderName': 'Server ${++reads}', 'token': 'excluded'},
      },
    );
    await repository.settings(ws, mailbox);
    expect((await repository.cachedSettings(ws, mailbox))?['settings'], {
      'senderName': 'Server 1',
    });
    expect((await repository.settings(ws, mailbox))['settings'], {
      'senderName': 'Server 2',
    });
    expect(await repository.cachedSettings('other', mailbox), isNull);
    expect(await repository.cachedSettings(ws, 'other'), isNull);
    actor = 'other';
    await expectLater(
      repository.cachedSettings(ws, mailbox),
      throwsA(isA<ApiException>()),
    );
    await expectLater(
      repository.updateSettings(ws, mailbox, {'senderName': 'Wrong actor'}),
      throwsA(isA<ApiException>()),
    );
    verifyNever(() => api.patchJson(any(), any()));
  });

  test(
    'restored account addresses contain no cached management grants',
    () async {
      final bootstrap = '${MailRepository.workspacePath(ws)}/bootstrap';
      when(() => api.getJson(bootstrap)).thenAnswer(
        (_) async => {
          'token': 'excluded',
          'mailboxes': [
            {
              'id': mailbox,
              'address': 'address@example.test',
              'role': 'owner',
              'secret': 'excluded',
            },
          ],
        },
      );
      expect(
        mailRows(
          (await repository.settingsBootstrap(ws))['mailboxes'],
        ).single['role'],
        'owner',
      );
      expect((await repository.cachedSettingsAccounts(ws))?['mailboxes'], [
        {'id': mailbox, 'address': 'address@example.test'},
      ]);
      when(
        () => api.getJson(bootstrap),
      ).thenThrow(const ApiException.transport(message: 'Offline'));
      expect((await repository.settingsBootstrap(ws))['mailboxes'], [
        {'id': mailbox, 'address': 'address@example.test'},
      ]);
    },
  );

  test(
    'offline edits overlay only their actor, workspace and settings path',
    () async {
      when(() => api.getJson(path)).thenAnswer(
        (_) async => {
          'settings': {'senderName': 'Server', 'signatureText': 'Signature'},
        },
      );
      await repository.settings(ws, mailbox);
      await repository.updateSettings(ws, mailbox, {
        'senderName': 'Queued',
        'credential': 'excluded',
      });
      final pending = (await queue.listPending()).single;
      expect(pending.path, path);
      expect(pending.entityId, mailSettingsEntityId(mailbox));
      expect(pending.replaySafe, isFalse);
      expect(pending.payload, {'senderName': 'Queued'});
      final result = (await repository.cachedSettings(ws, mailbox))!;
      expect(result['settings'], {
        'senderName': 'Queued',
        'signatureText': 'Signature',
      });
      verifyNever(() => api.patchJson(any(), any()));
      for (final other in [
        pending.copyWith(),
        PendingMutationRecord(
          id: 'foreign',
          feature: 'mail',
          method: 'PATCH',
          path: path,
          userId: 'other',
          workspaceId: ws,
          createdAt: DateTime.utc(2026),
          payload: const {'senderName': 'Foreign'},
        ),
        PendingMutationRecord(
          id: 'foreign-workspace',
          feature: 'mail',
          method: 'PATCH',
          path: path,
          userId: actor,
          workspaceId: 'other',
          createdAt: DateTime.utc(2026),
          payload: const {'senderName': 'Foreign'},
        ),
        PendingMutationRecord(
          id: 'foreign-path',
          feature: 'mail',
          method: 'PATCH',
          path: '$path/other',
          userId: actor,
          workspaceId: ws,
          createdAt: DateTime.utc(2026),
          payload: const {'senderName': 'Foreign'},
        ),
      ]) {
        final overlay = overlayPendingMailSettings(
          userId: actor,
          workspaceId: ws,
          path: path,
          source: {
            'settings': {'senderName': 'Server'},
          },
          pending: [other],
        );
        expect(
          (overlay['settings'] as Map<String, dynamic>)['senderName'],
          other.id == pending.id ? 'Queued' : 'Server',
        );
      }
    },
  );

  test(
    'an uncertain connected save retains one manual-review operation',
    () async {
      online = true;
      when(
        () => api.patchJson(path, any()),
      ).thenThrow(const ApiException.transport(message: 'Unknown outcome'));
      await repository.updateSettings(ws, mailbox, {'senderName': 'Uncertain'});
      final operation = (await queue.listPending()).single;
      expect(operation.status, PendingMutationStatus.conflict);
      expect(operation.replaySafe, isFalse);
      await queue.drain();
      final retained = (await queue.listPending()).single;
      expect(retained.id, operation.id);
      expect(retained.status, PendingMutationStatus.conflict);
      verify(() => api.patchJson(path, {'senderName': 'Uncertain'})).called(1);
    },
  );

  test('a queued transport failure blocks later automatic retries', () async {
    await repository.updateSettings(ws, mailbox, {'autoDraftEnabled': true});
    final operation = (await queue.listPending()).single;
    online = true;
    when(() => api.patchJson(path, any())).thenThrow(
      const ApiException.transport(message: 'Unknown replay outcome'),
    );
    await queue.drain();
    expect(
      (await queue.listPending()).single.status,
      PendingMutationStatus.conflict,
    );
    await queue.drain();
    expect((await queue.listPending()).single.id, operation.id);
    verify(() => api.patchJson(path, {'autoDraftEnabled': true})).called(1);
  });

  test('an acknowledged queued edit is removed and never sent again', () async {
    await repository.updateSettings(ws, mailbox, {'senderName': 'Queued'});
    expect(await queue.listPending(), hasLength(1));
    when(() => api.patchJson(path, any())).thenAnswer(
      (_) async => {
        'settings': {'senderName': 'Queued'},
      },
    );
    online = true;
    await queue.drain();
    expect(await queue.listPending(), isEmpty);
    await queue.drain();
    verify(() => api.patchJson(path, {'senderName': 'Queued'})).called(1);
  });

  test(
    'overlapping membership reads share only fresh in-memory grants',
    () async {
      final bootstrap = '${MailRepository.workspacePath(ws)}/bootstrap';
      final response = Completer<Map<String, dynamic>>();
      when(() => api.getJson(bootstrap)).thenAnswer((_) => response.future);
      final first = repository.settingsBootstrap(ws);
      final second = repository.settingsBootstrap(ws);
      response.complete({
        'mailboxes': [
          {'id': mailbox, 'address': 'account@example.test', 'role': 'owner'},
        ],
      });
      final responses = await Future.wait([first, second]);
      for (final result in responses) {
        expect(mailRows(result['mailboxes']).single['role'], 'owner');
      }
      verify(() => api.getJson(bootstrap)).called(1);
      expect((await repository.cachedSettingsAccounts(ws))?['mailboxes'], [
        {'id': mailbox, 'address': 'account@example.test'},
      ]);
    },
  );

  for (final status in [401, 403, 404]) {
    test(
      '$status removes the settings snapshot after a fresh denial',
      () async {
        when(() => api.getJson(path)).thenAnswer(
          (_) async => {
            'settings': {'senderName': 'Private'},
          },
        );
        await repository.settings(ws, mailbox);
        when(
          () => api.getJson(path),
        ).thenThrow(ApiException(message: 'Denied', statusCode: status));
        await expectLater(
          repository.settings(ws, mailbox),
          throwsA(anyOf(isA<ApiException>(), isA<StateError>())),
        );
        expect(await repository.cachedSettings(ws, mailbox), isNull);
      },
    );
  }

  test(
    'verification challenge retains settings without refreshing grants',
    () async {
      when(() => api.getJson(path)).thenAnswer(
        (_) async => {
          'settings': {'senderName': 'Retained'},
        },
      );
      await repository.settings(ws, mailbox);
      when(() => api.getJson(path)).thenThrow(
        const ApiException(
          message: 'Verification',
          statusCode: 403,
          code: 'MFA_REQUIRED',
        ),
      );
      await expectLater(
        repository.settings(ws, mailbox),
        throwsA(isA<ApiException>()),
      );
      expect((await repository.cachedSettings(ws, mailbox))?['settings'], {
        'senderName': 'Retained',
      });
    },
  );
}
