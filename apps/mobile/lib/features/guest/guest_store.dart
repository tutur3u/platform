import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:hive/hive.dart';
import 'package:mobile/data/sources/device_secure_storage.dart';
import 'package:path_provider/path_provider.dart';

/// Device documents have no actor, workspace, expiry, replay or cache eviction.
/// Products own their JSON schema. The store isolates IDs per product.
final class GuestStore extends ChangeNotifier {
  GuestStore._(this._box);

  @visibleForTesting
  static Future<GuestStore> inMemory() async => GuestStore._(
    await Hive.openBox<String>('guest_fixture', bytes: Uint8List(0)),
  );

  static const _boxName = 'guest_documents_v1';
  static const _key = 'guest-documents-key-v1';
  final Box<String> _box;
  Future<void> _pending = Future.value();
  bool _closing = false;

  static String newId() {
    final random = Random.secure();
    return base64Url.encode(List.generate(18, (_) => random.nextInt(256)));
  }

  static Future<GuestStore> open({
    Directory? directory,
    FlutterSecureStorage? storage,
  }) async {
    final root = directory ?? await getApplicationSupportDirectory();
    final folder = await Directory(
      '${root.path}/guest',
    ).create(recursive: true);
    if (Platform.isIOS) {
      await const MethodChannel(
        'mobile/guest_storage',
      ).invokeMethod<void>('excludeFromBackup');
    }
    final vault = storage ?? deviceSecureStorage;
    var key = await vault.read(key: _key);
    if (key == null) {
      if (await Hive.boxExists(_boxName, path: folder.path)) {
        throw StateError('Guest storage key unavailable');
      }
      key = base64Url.encode(Hive.generateSecureKey());
      await vault.write(key: _key, value: key);
      if (key != await vault.read(key: _key)) {
        throw StateError('Guest storage key unavailable');
      }
    }
    final box = await Hive.openBox<String>(
      _boxName,
      path: folder.path,
      encryptionCipher: HiveAesCipher(base64Url.decode(key)),
      // Never truncate device documents if the platform returns a wrong key.
      crashRecovery: false,
    );
    return GuestStore._(box);
  }

  String _prefix(String product) => '${product.length}:$product:';

  Map<String, dynamic>? entry(String product, String id) {
    final raw = _box.get('${_prefix(product)}$id');
    if (raw == null) return null;
    return {...jsonDecode(raw) as Map<String, dynamic>, 'id': id};
  }

  List<Map<String, dynamic>> entries(String product) {
    final prefix = _prefix(product);
    return [
      for (final key in _box.keys.cast<String>())
        if (key.startsWith(prefix))
          {
            ...jsonDecode(_box.get(key)!) as Map<String, dynamic>,
            'id': key.substring(prefix.length),
          },
    ];
  }

  Future<void> put(String product, String id, Map<String, dynamic> value) {
    final encoded = jsonEncode(value);
    return _write(() => _box.put('${_prefix(product)}$id', encoded));
  }

  Future<void> remove(String product, String id) =>
      _write(() => _box.delete('${_prefix(product)}$id'));

  Future<void> _write(Future<void> Function() operation) {
    if (_closing) throw StateError('Guest storage is closing');
    final result = _pending.then((_) async {
      await operation();
      await _box.flush();
      notifyListeners();
    });
    _pending = result.then<void>((_) {}, onError: (Object _, StackTrace _) {});
    return result;
  }

  Future<void> close() async {
    _closing = true;
    await _pending;
    await _box.close();
    dispose();
  }
}
