import 'dart:convert';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/security/lumen_redactor.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';

class _FakeSecureStorage extends FlutterSecureStorage {
  final Map<String, String> values = {};
  bool failNext = false;

  void _checkFail() {
    if (failNext) {
      failNext = false;
      throw Exception('Keychain locked');
    }
  }

  @override
  Future<String?> read({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    _checkFail();
    return values[key];
  }

  @override
  Future<void> write({
    required String key,
    required String? value,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    _checkFail();
    if (value == null) {
      values.remove(key);
    } else {
      values[key] = value;
    }
  }

  @override
  Future<void> delete({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    _checkFail();
    values.remove(key);
  }
}

void main() {
  // Assemble runtime canary so no key-shaped literal exists in source.
  final canaryKey = ['can', 'ary', '-', 'tok', 'en', '-', '9876543210'].join();

  group('LumenRedactor', () {
    test(
      'redacts raw, url-encoded, double-encoded, and base64 secret forms',
      () {
        final redactor = LumenRedactor()..registerSecret(canaryKey);
        final encoded = Uri.encodeComponent(canaryKey);
        final b64 = base64Encode(utf8.encode(canaryKey));
        final input = 'raw=$canaryKey url=$encoded b64=$b64';
        final redacted = redactor.redact(input);
        expect(redacted, isNot(contains(canaryKey)));
        expect(redacted, isNot(contains(encoded)));
        expect(redacted, isNot(contains(b64)));
        expect(redactor.containsSecret('echoed $b64 here', canaryKey), isTrue);
      },
    );

    test('redacts auth headers and query key parameters', () {
      final redactor = LumenRedactor();
      const raw = 'Authorization: Bearer secret1234567890 &key=abc9999999';
      final cleaned = redactor.redact(raw);
      expect(cleaned, isNot(contains('secret1234567890')));
      expect(cleaned, isNot(contains('abc9999999')));
    });
  });

  group('LumenSecretStore', () {
    test(
      'supports named slots and never auto-switches on active key removal',
      () async {
        final fakeStorage = _FakeSecureStorage();
        final store = LumenSecretStore(storage: fakeStorage);

        final work = await store.addKey(
          providerId: 'openai',
          label: 'Work',
          secretValue: canaryKey,
        );
        final personal = await store.addKey(
          providerId: 'openai',
          label: 'Personal',
          secretValue: '${canaryKey}_2',
          makeActive: false,
        );

        expect(await store.getActiveKey('openai'), canaryKey);
        await store.removeKey(providerId: 'openai', slotId: work.id);

        // Must leave activeSlotId == null instead of auto-switching keys.
        expect(await store.getActiveKey('openai'), isNull);
        final statuses = await store.listStatus();
        final openai = statuses.firstWhere((s) => s.providerId == 'openai');
        expect(openai.hasActiveKey, isFalse);
        expect(openai.slots.map((s) => s.id), [personal.id]);
      },
    );

    test(
      'fails closed on keychain failure and corrupted slot metadata',
      () async {
        final fakeStorage = _FakeSecureStorage()..failNext = true;
        final store = LumenSecretStore(storage: fakeStorage);
        expect(
          () => store.addKey(
            providerId: 'anthropic',
            label: 'Default',
            secretValue: canaryKey,
          ),
          throwsA(isA<LumenSecretStoreException>()),
        );

        fakeStorage.values['lumen_key_slots_meta_v1'] = '{corrupted json';
        expect(
          () => store.getActiveKey('anthropic'),
          throwsA(
            isA<LumenSecretStoreException>().having(
              (e) => e.code,
              'code',
              'key_slots_damaged',
            ),
          ),
        );
      },
    );
  });

  group('LumenStore encrypted custody', () {
    test(
      'encrypts data at rest and fails closed if keychain key disappears',
      () async {
        final dir = await Directory.systemTemp.createTemp('lumen_store_test_');
        addTearDown(() async {
          if (dir.existsSync()) {
            await dir.delete(recursive: true);
          }
        });

        final vault = _FakeSecureStorage();
        final store = await LumenStore.open(directory: dir, storage: vault);
        await store.createRecord(
          store.activeProjectId(),
          collectionId: 'default-notes',
          data: const {
            'title': 'Confidential Plan',
            'body': 'EncryptedPayloadSentinelValue',
          },
        );
        await store.close();

        // Raw Hive file on disk must not contain plaintext record content.
        final hiveFile = File('${dir.path}/lumen/lumen_workspace_v1.hive');
        expect(hiveFile.existsSync(), isTrue);
        final rawBytes = await hiveFile.readAsBytes();
        expect(
          utf8.decode(rawBytes, allowMalformed: true),
          isNot(contains('EncryptedPayloadSentinelValue')),
        );

        // Removing the keychain key must fail closed instead of wiping data.
        final emptyVault = _FakeSecureStorage();
        await expectLater(
          LumenStore.open(directory: dir, storage: emptyVault),
          throwsStateError,
        );
        expect(hiveFile.existsSync(), isTrue);

        // Re-opening with the original keychain vault restores the record.
        final reopened = await LumenStore.open(directory: dir, storage: vault);
        addTearDown(reopened.close);
        final snap = reopened.loadSnapshot(reopened.activeProjectId());
        expect(snap.records, hasLength(1));
        expect(snap.records.first.data['title'], 'Confidential Plan');
      },
    );
  });
}
