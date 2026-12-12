import 'dart:convert';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/library_kind.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('every guest product isolates records with the same local ID', () async {
    final store = await GuestStore.inMemory();
    addTearDown(store.close);
    final products = [
      for (final product in GuestProduct.values) product.name,
      for (final kind in LibraryKind.values) kind.name,
    ];
    for (final product in products) {
      await store.put(product, 'same-id', {'title': product});
    }
    for (final product in products) {
      expect(store.entries(product).single['title'], product);
      await store.remove(product, 'same-id');
    }
  });

  test(
    'encrypted documents survive a restart, without crossing products',
    () async {
      FlutterSecureStorage.setMockInitialValues({});
      final root = await Directory.systemTemp.createTemp('guest-fixture-');
      addTearDown(() => root.delete(recursive: true));
      final store = await GuestStore.open(directory: root);
      const id = 'a:b';
      const title = 'private guest fixture';
      await Future.wait([
        store.put('notes', id, {'title': title, 'id': 'overridden'}),
        store.put('tasks', id, {'title': 'task'}),
        store.put('notes:a', 'b', {'title': 'separate'}),
      ]);
      await store.close();
      final files = await root
          .list(recursive: true)
          .where((f) => f.path.endsWith('.hive'))
          .toList();
      final content = await File(files.single.path).readAsBytes();
      expect(content, isNotEmpty);
      expect(latin1.decode(content), isNot(contains(title)));
      final reopened = await GuestStore.open(directory: root);
      expect(reopened.entries('notes').single, {'title': title, 'id': id});
      expect(reopened.entries('tasks').single['title'], 'task');
      await reopened.remove('notes', id);
      expect(reopened.entries('notes'), isEmpty);
      expect(reopened.entries('notes:a').single['title'], 'separate');
      await reopened.close();
      FlutterSecureStorage.setMockInitialValues({});
      await expectLater(GuestStore.open(directory: root), throwsStateError);
      expect(await File(files.single.path).length(), greaterThan(0));
    },
  );

  test('finance amounts never round or mix currency scales', () {
    expect(parseGuestAmount('0.01', 'USD'), 1);
    expect(parseGuestAmount('1,20', 'USD'), 120);
    expect(parseGuestAmount('120', 'VND'), 120);
    expect(guestAmount(-1, 'USD'), '-0.01');
    expect(guestAmount(-120, 'VND'), '-120');
    expect(parseGuestAmount('1.20', 'VND'), isNull);
    for (final value in ['0', '1.123', '-2', '1,000', '1e2', 'NaN']) {
      expect(parseGuestAmount(value, 'USD'), isNull);
    }
  });
}
