import 'dart:convert';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/models/lumen_workspace_models.dart';
import 'package:mobile/features/lumen/security/lumen_redactor.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';
import 'package:mobile/features/lumen/security/lumen_url_guard.dart';
import 'package:mobile/features/lumen/services/lumen_ai_service.dart';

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
  Future<Map<String, String>> readAll({
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    _checkFail();
    return Map<String, String>.from(values);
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

  group('LumenUrlGuard', () {
    test(
      'accepts pinned cloud HTTPS URLs and rejects tampered hosts/schemes',
      () {
        expect(
          LumenUrlGuard.requirePinnedCloudUri(
            'openai',
            Uri.parse('https://api.openai.com/v1/chat/completions'),
          ).host,
          'api.openai.com',
        );
        expect(
          () => LumenUrlGuard.requirePinnedCloudUri(
            'openai',
            Uri.parse('http://api.openai.com/v1/chat/completions'),
          ),
          throwsArgumentError,
        );
        expect(
          () => LumenUrlGuard.requirePinnedCloudUri(
            'openai',
            Uri.parse('https://evil.example.com/v1/chat/completions'),
          ),
          throwsArgumentError,
        );
      },
    );

    test(
      'allows loopback and RFC1918 local URLs, blocks metadata and public',
      () {
        expect(
          LumenUrlGuard.parseLocalBaseUrl('http://localhost:11434/v1/'),
          'http://localhost:11434/v1',
        );
        expect(
          LumenUrlGuard.parseLocalBaseUrl('http://127.0.0.1:1234/v1'),
          'http://127.0.0.1:1234/v1',
        );
        expect(
          LumenUrlGuard.parseLocalBaseUrl('http://192.168.1.42:11434/v1'),
          'http://192.168.1.42:11434/v1',
        );
        expect(
          LumenUrlGuard.parseLocalBaseUrl('http://studio.local:11434/v1'),
          'http://studio.local:11434/v1',
        );

        for (final blocked in const [
          'http://169.254.169.254/latest/meta-data',
          'http://0.0.0.0:11434/v1',
          'http://[fe80::1]:11434/v1',
          'http://8.8.8.8/v1',
          'https://example.com/v1',
          'http://user:pass@localhost:11434/v1',
          'http://localhost:11434/v1?x=1',
        ]) {
          expect(
            () => LumenUrlGuard.parseLocalBaseUrl(blocked),
            throwsFormatException,
            reason: 'Expected $blocked to be rejected',
          );
        }
      },
    );

    test(
      'blocks Ollama cloud relay suffix and path traversal in model IDs',
      () {
        expect(
          LumenUrlGuard.requireValidModelId('llama3.2:latest', isOllama: true),
          'llama3.2:latest',
        );
        expect(
          () => LumenUrlGuard.requireValidModelId('qwen:cloud', isOllama: true),
          throwsFormatException,
        );
        expect(
          () => LumenUrlGuard.requireValidModelId('../etc/passwd'),
          throwsFormatException,
        );
      },
    );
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

        fakeStorage.values['lumen_secret_v1:anthropic:orphan1'] = canaryKey;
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

        await store.resetSlotMetadata();
        expect(
          fakeStorage.values.containsKey('lumen_key_slots_meta_v1'),
          isFalse,
        );
        expect(
          fakeStorage.values.containsKey('lumen_secret_v1:anthropic:orphan1'),
          isFalse,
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

        // Relationship labels that shorten under redaction must not throw.
        final n1 = await reopened.createRecord(
          reopened.activeProjectId(),
          collectionId: 'default-notes',
          data: const {'title': 'Node A'},
        );
        final n2 = await reopened.createRecord(
          reopened.activeProjectId(),
          collectionId: 'default-notes',
          data: const {'title': 'Node B'},
        );
        LumenRedactor.instance.registerSecret(canaryKey);
        final rel = await reopened.createRelationship(
          reopened.activeProjectId(),
          sourceId: n1.id,
          targetId: n2.id,
          label: canaryKey,
        );
        expect(rel.label, isNot(contains(canaryKey)));

        // Chat thread titles must also redact secrets pasted in first message.
        final cubit = LumenWorkspaceCubit(
          storeOpener: LumenStore.inMemory,
          secretStore: LumenSecretStore(storage: _FakeSecureStorage()),
        );
        addTearDown(cubit.close);
        await cubit.ensureInitialized();
        final thread = await cubit.createChatThread();
        final updated = await cubit.sendChatMessage(
          threadId: thread.id,
          question: 'My key is $canaryKey please check',
          provider: 'sample',
          model: 'offline-sample',
        );
        expect(updated.title, isNot(contains(canaryKey)));
        expect(updated.messages.first.content, isNot(contains(canaryKey)));
      },
    );
  });

  group('LumenAiService security fences', () {
    test(
      'refuses redirects, rejects echoed key, and sends Google key in header',
      () async {
        final fakeStorage = _FakeSecureStorage();
        final secrets = LumenSecretStore(storage: fakeStorage);
        await secrets.addKey(
          providerId: 'google',
          label: 'Default',
          secretValue: canaryKey,
        );

        Uri? capturedUri;
        Map<String, String>? capturedHeaders;
        final echoClient = MockClient((request) async {
          capturedUri = request.url;
          capturedHeaders = request.headers;
          return http.Response(
            jsonEncode({
              'candidates': [
                {
                  'content': {
                    'parts': [
                      {'text': '{"records":[{"title":"leaked $canaryKey"}]}'},
                    ],
                  },
                },
              ],
            }),
            200,
          );
        });

        final ai = LumenAiService(secretStore: secrets, httpClient: echoClient);
        final col = createDefaultLumenCollections(0).first;
        await expectLater(
          ai.generateRecords(
            collection: col,
            prompt: 'test',
            count: 1,
            provider: 'google',
            model: 'gemini-3.8-flash',
            settings: const LumenSettings(),
          ),
          throwsA(
            isA<LumenProviderException>().having(
              (e) => e.code,
              'code',
              'provider_key_echoed',
            ),
          ),
        );
        expect(capturedUri?.queryParameters, isEmpty);
        expect(capturedHeaders?['x-goog-api-key'], canaryKey);

        final redirectClient = MockClient(
          (_) async => http.Response(
            '',
            302,
            headers: {'location': 'https://evil.example'},
          ),
        );
        final aiRedirect = LumenAiService(
          secretStore: secrets,
          httpClient: redirectClient,
        );
        await expectLater(
          aiRedirect.generateRecords(
            collection: col,
            prompt: 'test',
            count: 1,
            provider: 'google',
            model: 'gemini-3.8-flash',
            settings: const LumenSettings(),
          ),
          throwsA(
            isA<LumenProviderException>().having(
              (e) => e.code,
              'code',
              'redirect_refused',
            ),
          ),
        );
      },
    );
  });
}
