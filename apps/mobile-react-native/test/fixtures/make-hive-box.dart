// Generate synthetic Hive 2 inputs with the cached hive package.
// dart --packages=<package_config.json> test/fixtures/make-hive-box.dart test/fixtures/hive-box.json
import 'dart:convert';
import 'dart:io';

import 'package:hive/hive.dart';

Future<void> main(List<String> args) async {
  final folder = await Directory.systemTemp.createTemp('hive-box');
  final key = List<int>.generate(32, (index) => index * 7 % 256);
  Hive.init(folder.path);
  final box = await Hive.openBox<dynamic>(
    'fixture',
    encryptionCipher: HiveAesCipher(key),
  );
  await box.put('text', 'Xin chào, Tuturuuu');
  await box.put('number', 42);
  await box.put('decimal', 1.5);
  await box.put('yes', true);
  await box.put('nothing', null);
  await box.put('list', <dynamic>['a', 1, false]);
  await box.put('map', <dynamic, dynamic>{
    'title': 'Offline',
    'tags': <dynamic>['x'],
  });
  await box.put(7, 'whole number key');
  await box.put('changed', 'first');
  await box.put('changed', 'second');
  await box.put('deleted', 'gone');
  await box.delete('deleted');
  await box.close();
  final guest = await Hive.openBox<String>(
    'guest',
    encryptionCipher: HiveAesCipher(key),
  );
  Future<void> put(String product, String id, Map<String, dynamic> fields) =>
      guest.put('${product.length}:$product:$id', jsonEncode(fields));
  await put('tasks', 'a:b', {'title': 'Draft'});
  await put('tasks', 'a:b', {'title': 'Công việc', 'id': 'stale', 'done': true});
  await put('finance', 'a:b', {'amount': -1250, 'currency': 'USD'});
  await put('notes', 'discard', {'title': 'Deleted'});
  await put('import-receipts-v1', 'a' * 64, {'copies': {'r1': 'op1'}, 'revision': 'r1'});
  await put('unlisted', 'x', {'version': 9007199254740993});
  await guest.delete('5:notes:discard');
  await guest.close();
  final guestBytes = await File('${folder.path}/guest.hive').readAsBytes();
  final bytes = await File('${folder.path}/fixture.hive').readAsBytes();
  await File(args.single).writeAsString(
    '${const JsonEncoder.withIndent('  ').convert({
      'guest': base64Encode(guestBytes),
      'file': base64Encode(bytes),
    })}\n',
  );
  await folder.delete(recursive: true);
}
