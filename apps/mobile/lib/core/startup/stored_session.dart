import 'dart:io' show Platform;

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:mobile/core/constants/storage_keys.dart';
import 'package:mobile/data/sources/keychain_accessibility_migration.dart';
import 'package:mobile/data/sources/secure_storage.dart';
import 'package:supabase_flutter/supabase_flutter.dart'
    show supabasePersistSessionKey;

/// Secure-storage keys whose presence means this device keeps a sign-in:
/// the active session, its staged retry copy, the saved accounts list and
/// their keychain-migration staging copies.
List<String> get storedSessionKeys => [
  supabasePersistSessionKey,
  '$supabasePersistSessionKey.persist-retry',
  StorageKeys.multiAccountStore,
  for (final key in authSecureStorageKeys) keychainMigrationStagingKey(key),
];

/// Whether this device keeps a signed-in session, read from secure storage
/// only: no network, no token parsing, no account services. Presence grants
/// nothing by itself; the account app still validates the session. Returns
/// null when storage cannot be read.
///
/// iOS installs from before the keychain hardening may still hold their
/// session under the legacy accessibility class, so that is read too.
Future<bool?> hasStoredSession({
  FlutterSecureStorage current = authSecureStorage,
  FlutterSecureStorage legacy = legacyAuthSecureStorage,
  bool? includeLegacy,
}) async {
  final stores = [current, if (includeLegacy ?? Platform.isIOS) legacy];
  var readable = false;
  for (final store in stores) {
    try {
      for (final key in storedSessionKeys) {
        final value = await store.read(key: key);
        if (value != null && value.isNotEmpty) return true;
      }
      readable = true;
    } on Object {
      // An unreadable store (a locked keychain) proves nothing either way.
    }
  }
  return readable ? false : null;
}
