import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// Keychain class matching apps/mobile: readable after first unlock, never
/// backed up or restored to another device.
const _storage = FlutterSecureStorage(
  iOptions: IOSOptions(
    accessibility: KeychainAccessibility.first_unlock_this_device,
  ),
);

/// Keeps the Supabase session in the platform keychain/keystore instead of
/// plaintext SharedPreferences.
class SecureSessionStorage extends LocalStorage {
  SecureSessionStorage({FlutterSecureStorage storage = _storage})
    : _store = storage;

  final FlutterSecureStorage _store;

  @override
  Future<void> initialize() async {}

  @override
  Future<bool> hasAccessToken() =>
      _store.containsKey(key: supabasePersistSessionKey);

  @override
  Future<String?> accessToken() => _store.read(key: supabasePersistSessionKey);

  @override
  Future<void> persistSession(String persistSessionString) =>
      _store.write(key: supabasePersistSessionKey, value: persistSessionString);

  @override
  Future<void> removePersistedSession() =>
      _store.delete(key: supabasePersistSessionKey);
}

/// PKCE verifier storage in the keychain.
class SecurePkceStorage extends GotrueAsyncStorage {
  SecurePkceStorage({FlutterSecureStorage storage = _storage})
    : _store = storage;

  final FlutterSecureStorage _store;

  @override
  Future<String?> getItem({required String key}) => _store.read(key: key);

  @override
  Future<void> removeItem({required String key}) => _store.delete(key: key);

  @override
  Future<void> setItem({required String key, required String value}) =>
      _store.write(key: key, value: value);
}
