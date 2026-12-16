import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/constants/storage_keys.dart';
import 'package:mobile/core/startup/launch_mode.dart';
import 'package:mobile/core/startup/stored_session.dart';
import 'package:supabase_flutter/supabase_flutter.dart'
    show supabasePersistSessionKey;

/// A keychain that cannot be read, as when the device is locked.
class _LockedStorage implements FlutterSecureStorage {
  @override
  dynamic noSuchMethod(Invocation invocation) =>
      Future<String?>.error(StateError('locked'));
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('resolveLaunchMode', () {
    // Saved preference x stored sign-in -> the app this cold start opens.
    const cases = <(LaunchMode, bool?, LaunchMode)>[
      (LaunchMode.choose, true, LaunchMode.account),
      (LaunchMode.choose, false, LaunchMode.guest),
      (LaunchMode.choose, null, LaunchMode.guest),
      (LaunchMode.account, true, LaunchMode.account),
      (LaunchMode.account, false, LaunchMode.guest),
      (LaunchMode.account, null, LaunchMode.account),
      (LaunchMode.guest, true, LaunchMode.guest),
      (LaunchMode.guest, false, LaunchMode.guest),
      (LaunchMode.guest, null, LaunchMode.guest),
    ];
    for (final (saved, session, expected) in cases) {
      test('saved $saved, session $session opens $expected', () async {
        var sessionReads = 0;
        final mode = await resolveLaunchMode(
          read: () async => saved,
          hasSession: () async {
            sessionReads++;
            return session;
          },
        );
        expect(mode, expected);
        // An explicit offline choice never reads account storage.
        expect(sessionReads, saved == LaunchMode.guest ? 0 : 1);
      });
    }
  });

  group('hasStoredSession', () {
    const store = FlutterSecureStorage();

    test('is false for an empty keychain', () async {
      FlutterSecureStorage.setMockInitialValues({});
      expect(
        await hasStoredSession(current: store, includeLegacy: false),
        isFalse,
      );
    });

    for (final key in [
      supabasePersistSessionKey,
      '$supabasePersistSessionKey.persist-retry',
      StorageKeys.multiAccountStore,
    ]) {
      test('is true when $key is kept', () async {
        FlutterSecureStorage.setMockInitialValues({key: '{"x":1}'});
        expect(
          await hasStoredSession(current: store, includeLegacy: false),
          isTrue,
        );
      });
    }

    test('ignores an empty value and unrelated keys', () async {
      FlutterSecureStorage.setMockInitialValues({
        supabasePersistSessionKey: '',
        'unrelated': 'value',
      });
      expect(
        await hasStoredSession(current: store, includeLegacy: false),
        isFalse,
      );
    });

    test('reads the legacy keychain when asked', () async {
      FlutterSecureStorage.setMockInitialValues({
        supabasePersistSessionKey: '{"x":1}',
      });
      expect(
        await hasStoredSession(current: _LockedStorage(), includeLegacy: true),
        isTrue,
      );
    });

    test('is unknown when no keychain can be read', () async {
      expect(
        await hasStoredSession(
          current: _LockedStorage(),
          legacy: _LockedStorage(),
          includeLegacy: true,
        ),
        isNull,
      );
    });
  });
}
