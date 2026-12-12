import 'dart:async';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/library_kind.dart';
import 'package:mobile/features/guest/sync/guest_sync.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const scope = (user: 'actor', workspace: 'workspace');
  late GuestStore store;
  late Directory directory;
  late bool active;
  late List<String> sent;

  Future<GuestRecord> save(Enum product, [String title = 'Private']) async {
    await store.put(product.name, 'record', {'title': title});
    return GuestRecord(product, store.entry(product.name, 'record')!);
  }

  Future<void> restart() async {
    await store.close();
    store = await GuestStore.open(directory: directory);
  }

  GuestSync session({GuestScope owner = scope, GuestDelivery? deliver}) =>
      GuestSync(
        store,
        owner,
        active: () => active,
        deliver:
            deliver ??
            (attempt) async {
              attempt.beforeDispatch();
              sent.add(attempt.operation);
              return 'server-id';
            },
      );

  setUp(() async {
    FlutterSecureStorage.setMockInitialValues({});
    directory = await Directory.systemTemp.createTemp('guest-sync-');
    store = await GuestStore.open(directory: directory);
    active = true;
    sent = [];
  });

  tearDown(() async {
    await store.close();
    await directory.delete(recursive: true);
  });

  test(
    'all tools isolate receipts by account, workspace, product and record',
    () async {
      final products = <Enum>[...GuestProduct.values, ...LibraryKind.values];
      for (final product in products) {
        final row = await save(product);
        expect(
          session().status(row),
          product == GuestProduct.timer
              ? GuestSyncState.running
              : GuestSyncState.ready,
        );
        if (product == GuestProduct.timer) {
          expect(await session().copy(row), GuestSyncState.running);
          continue;
        }
        expect(await session().copy(row), GuestSyncState.copied);
        expect(
          session(owner: (user: 'other', workspace: 'workspace')).status(row),
          GuestSyncState.ready,
        );
        expect(
          session(owner: (user: 'actor', workspace: 'other')).status(row),
          GuestSyncState.ready,
        );
      }
      await restart();
      for (final product in products) {
        final original = store.entries(product.name).single;
        expect(original, {'title': 'Private', 'id': 'record'});
        await session().copy(GuestRecord(product, original));
      }
      expect(sent.toSet(), hasLength(products.length - 1));
      expect(sent, hasLength(products.length - 1));
      await store.put('notes', 'another', {'title': 'Private'});
      expect(
        session().status(
          GuestRecord(GuestProduct.notes, store.entry('notes', 'another')!),
        ),
        GuestSyncState.ready,
      );
    },
  );

  test('stale selections and local edits never overwrite a copy', () async {
    final initial = await save(GuestProduct.notes);
    await session().copy(initial);
    final updated = await save(GuestProduct.notes, 'Changed');
    await expectLater(session().copy(initial), throwsStateError);
    expect(await session().copy(updated), GuestSyncState.changed);
    active = false;
    await expectLater(
      session().copy(updated, allowNewCopy: true),
      throwsStateError,
    );
    active = true;
    expect(
      await session().copy(updated, allowNewCopy: true),
      GuestSyncState.copied,
    );
    final restored = await save(GuestProduct.notes);
    expect(await session().copy(restored), GuestSyncState.copied);
    expect(sent.toSet(), hasLength(2));
    expect(sent, hasLength(2));
  });

  test(
    'identity change during authentication blocks dispatch and allows retry',
    () async {
      final row = await save(GuestProduct.documents);
      final sync = session(
        deliver: (attempt) async {
          active = false;
          attempt.beforeDispatch();
          sent.add('unexpected');
          return 'unexpected';
        },
      );
      expect(await sync.copy(row), GuestSyncState.retry);
      expect(sent, isEmpty);
      await restart();
      active = true;
      expect(await session().copy(row), GuestSyncState.copied);
      expect(sent, hasLength(1));
    },
  );

  test('a save with identical content does not import a draft twice', () async {
    await store.put('cms', 'draft', {'title': 'Draft', 'updated': 10});
    GuestRecord draft() =>
        GuestRecord(LibraryKind.cms, store.entry('cms', 'draft')!);
    expect(await session().copy(draft()), GuestSyncState.copied);
    await store.put('cms', 'draft', {'updated': 20, 'title': 'Draft'});
    expect(await session().copy(draft()), GuestSyncState.copied);
    expect(sent, hasLength(1));
  });

  test(
    'uncertain note keeps its id across a different copy and revert',
    () async {
      final first = await save(GuestProduct.notes);
      final sync = session(
        deliver: (attempt) async {
          attempt.beforeDispatch();
          sent.add(attempt.operation);
          throw TimeoutException('lost response');
        },
      );
      expect(await sync.copy(first), GuestSyncState.retry);
      final next = await save(GuestProduct.notes, 'Second');
      expect(await session().copy(next), GuestSyncState.changed);
      expect(
        await session().copy(next, allowNewCopy: true),
        GuestSyncState.copied,
      );
      await restart();
      final restored = await save(GuestProduct.notes);
      expect(await session().copy(restored), GuestSyncState.copied);
      expect(sent.last, sent.first);
      expect(sent[1], isNot(sent.first));
    },
  );

  test('a timed out note retries the same id after restart', () async {
    final row = await save(GuestProduct.notes);
    final sync = session(
      deliver: (attempt) async {
        attempt.beforeDispatch();
        sent.add(attempt.operation);
        throw TimeoutException('No response');
      },
    );
    expect(await sync.copy(row), GuestSyncState.retry);
    await restart();
    expect(await session().copy(row), GuestSyncState.copied);
    expect(sent, hasLength(2));
    expect(sent.first, sent.last);
  });

  for (final product in [GuestProduct.mail, GuestProduct.finance]) {
    test(
      '${product.name} keeps its id and destination after a timeout',
      () async {
        final row = await save(product);
        const target = (id: 'first', label: 'Selected');
        final sync = session(
          deliver: (attempt) async {
            attempt.beforeDispatch();
            sent.add(attempt.operation);
            throw TimeoutException('lost response');
          },
        );
        expect(await sync.copy(row, target: target), GuestSyncState.retry);
        await restart();
        expect(session().retryTarget(row), target);
        await expectLater(
          session().copy(row, target: (id: 'second', label: 'Selected')),
          throwsStateError,
        );
        expect(sent, hasLength(1));
        expect(
          await session().copy(row, target: target),
          GuestSyncState.copied,
        );
        expect(sent.last, sent.first);
        expect(session().retryTarget(row), isNull);
      },
    );
  }

  for (final found in [true, false]) {
    test(
      'uncertain create requires review after restart, found=$found',
      () async {
        final row = await save(GuestProduct.documents);
        final sync = session(
          deliver: (attempt) async {
            attempt.beforeDispatch();
            sent.add(attempt.operation);
            throw TimeoutException('No response');
          },
        );
        expect(await sync.copy(row), GuestSyncState.review);
        await restart();
        expect(
          await session().copy(row, allowNewCopy: true),
          GuestSyncState.review,
        );
        expect(sent, hasLength(1));
        await session().resolve(row, found: found);
        expect(sent, hasLength(1));
        expect(await session().copy(row), GuestSyncState.copied);
        expect(sent, hasLength(found ? 1 : 2));
        expect(store.entries('documents').single['title'], 'Private');
      },
    );
  }

  test('receipt precedes dispatch and concurrent copies are fenced', () async {
    final row = await save(GuestProduct.documents);
    final ready = Completer<void>();
    final release = Completer<void>();
    final sync = session(
      deliver: (attempt) async {
        attempt.beforeDispatch();
        ready.complete();
        await release.future;
        return 'remote-id';
      },
    );
    final writing = sync.copy(row);
    await ready.future;
    expect(session().status(row), GuestSyncState.review);
    await expectLater(session().copy(row), throwsStateError);
    active = false;
    release.complete();
    await sync.settled;
    expect(await writing, GuestSyncState.copied);
    expect(session().status(row), GuestSyncState.copied);
    expect(sent, isEmpty);
  });
}
