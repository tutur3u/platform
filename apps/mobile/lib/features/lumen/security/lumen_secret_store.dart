import 'dart:convert';
import 'dart:math';

import 'package:equatable/equatable.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:mobile/data/sources/device_secure_storage.dart';
import 'package:mobile/features/lumen/security/lumen_redactor.dart';

class LumenSecretStoreException implements Exception {
  const LumenSecretStoreException(this.code, this.message);

  final String code;
  final String message;

  @override
  String toString() => 'LumenSecretStoreException($code): $message';
}

class LumenProviderSpec {
  const LumenProviderSpec({
    required this.id,
    required this.label,
    required this.defaultModel,
    required this.keyPrefixHint,
  });

  final String id;
  final String label;
  final String defaultModel;
  final String keyPrefixHint;
}

/// Supported cloud BYOK providers matching `tutur3u/lumen/src/secrets/store.ts`.
const List<LumenProviderSpec> lumenCloudProviders = [
  LumenProviderSpec(
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-6-luna',
    keyPrefixHint: 'sk-...',
  ),
  LumenProviderSpec(
    id: 'anthropic',
    label: 'Anthropic',
    defaultModel: 'claude-haiku-5-5',
    keyPrefixHint: 'sk-ant-...',
  ),
  LumenProviderSpec(
    id: 'google',
    label: 'Google Gemini',
    defaultModel: 'gemini-3.8-flash',
    keyPrefixHint: 'AIza...',
  ),
  LumenProviderSpec(
    id: 'tuturuuu-ai',
    label: 'Tuturuuu AI Studio',
    defaultModel: 'google/gemini-3.5-flash-lite',
    keyPrefixHint: 'ttr_ai_...',
  ),
];

class LumenKeySlot extends Equatable {
  const LumenKeySlot({
    required this.id,
    required this.label,
    required this.active,
  });

  final String id;
  final String label;
  final bool active;

  @override
  List<Object?> get props => [id, label, active];
}

class LumenProviderKeyStatus extends Equatable {
  const LumenProviderKeyStatus({
    required this.providerId,
    required this.label,
    required this.defaultModel,
    required this.slots,
    this.activeSlotId,
    this.corrupted = false,
  });

  final String providerId;
  final String label;
  final String defaultModel;
  final List<LumenKeySlot> slots;
  final String? activeSlotId;
  final bool corrupted;

  bool get hasActiveKey => !corrupted && activeSlotId != null;

  @override
  List<Object?> get props => [
    providerId,
    label,
    defaultModel,
    slots,
    activeSlotId,
    corrupted,
  ];
}

/// OS-keychain-backed BYOK secret store matching Lumen SPEC S-2.
///
/// - Fail-closed: if the OS keychain/keystore fails, throws
///   [LumenSecretStoreException] and never falls back to plaintext files.
/// - Supports multiple named keys per provider; one active slot at a time;
///   removing the active slot never auto-selects another key.
/// - If slot metadata is corrupted, disables all keys fail-closed until reset.
/// - Raw secret values are never exposed to UI status objects or logs.
class LumenSecretStore {
  LumenSecretStore({FlutterSecureStorage? storage, LumenRedactor? redactor})
    : _storage = storage ?? deviceSecureStorage,
      _redactor = redactor ?? LumenRedactor.instance;

  static const String _slotsMetaKey = 'lumen_key_slots_meta_v1';
  static const String _secretPrefix = 'lumen_secret_v1:';

  final FlutterSecureStorage _storage;
  final LumenRedactor _redactor;
  Future<void> _queue = Future<void>.value();

  Future<T> _serialized<T>(Future<T> Function() action) {
    final next = _queue.then((_) => action());
    _queue = next.then<void>((_) {}, onError: (Object _, StackTrace _) {});
    return next;
  }

  static bool _isKnownProvider(String providerId) =>
      lumenCloudProviders.any((spec) => spec.id == providerId);

  static String _secretKey(String providerId, String slotId) =>
      '$_secretPrefix$providerId:$slotId';

  static String _newSlotId() {
    final random = Random.secure();
    final bytes = List<int>.generate(12, (_) => random.nextInt(256));
    return base64Url.encode(bytes).replaceAll('=', '');
  }

  Future<Map<String, _ProviderSlotTable>> _readMeta() async {
    final String? raw;
    try {
      raw = await _storage.read(key: _slotsMetaKey);
    } on Object {
      throw const LumenSecretStoreException(
        'keychain_unavailable',
        'System keychain could not be accessed.',
      );
    }
    if (raw == null || raw.isEmpty) {
      return <String, _ProviderSlotTable>{};
    }
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map<String, dynamic>) {
        throw const FormatException('Invalid slot metadata root');
      }
      final result = <String, _ProviderSlotTable>{};
      for (final entry in decoded.entries) {
        if (!_isKnownProvider(entry.key) || entry.value is! Map) {
          throw const FormatException('Unknown provider entry');
        }
        final map = Map<String, dynamic>.from(entry.value as Map);
        final active = map['active'] as String?;
        final rawSlots = map['slots'];
        if (rawSlots is! List) {
          throw const FormatException('Invalid slots list');
        }
        final slots = <_SlotMeta>[];
        for (final item in rawSlots) {
          if (item is! Map) throw const FormatException('Invalid slot');
          final id = item['id'] as String?;
          final label = item['label'] as String?;
          if (id == null || id.isEmpty || label == null || label.isEmpty) {
            throw const FormatException('Invalid slot fields');
          }
          slots.add(_SlotMeta(id: id, label: label));
        }
        if (active != null && !slots.any((s) => s.id == active)) {
          throw const FormatException('Active slot missing from slots');
        }
        result[entry.key] = _ProviderSlotTable(active: active, slots: slots);
      }
      return result;
    } on Object {
      throw const LumenSecretStoreException(
        'key_slots_damaged',
        'Saved key slot metadata is damaged; no AI key will be used until '
            'reset.',
      );
    }
  }

  Future<void> _writeMeta(Map<String, _ProviderSlotTable> meta) async {
    final payload = <String, dynamic>{
      for (final entry in meta.entries)
        entry.key: {
          'active': entry.value.active,
          'slots': [
            for (final slot in entry.value.slots)
              {'id': slot.id, 'label': slot.label},
          ],
        },
    };
    try {
      await _storage.write(key: _slotsMetaKey, value: jsonEncode(payload));
    } on Object {
      throw const LumenSecretStoreException(
        'keychain_unavailable',
        'System keychain could not store key slot metadata.',
      );
    }
  }

  /// Returns non-sensitive status for all cloud providers (never key values).
  Future<List<LumenProviderKeyStatus>> listStatus() => _serialized(() async {
    try {
      final meta = await _readMeta();
      return [
        for (final spec in lumenCloudProviders)
          () {
            final table = meta[spec.id];
            final active = table?.active;
            final slots = [
              for (final slot in table?.slots ?? const <_SlotMeta>[])
                LumenKeySlot(
                  id: slot.id,
                  label: slot.label,
                  active: slot.id == active,
                ),
            ];
            return LumenProviderKeyStatus(
              providerId: spec.id,
              label: spec.label,
              defaultModel: spec.defaultModel,
              slots: slots,
              activeSlotId: active,
            );
          }(),
      ];
    } on LumenSecretStoreException catch (error) {
      if (error.code == 'key_slots_damaged') {
        return [
          for (final spec in lumenCloudProviders)
            LumenProviderKeyStatus(
              providerId: spec.id,
              label: spec.label,
              defaultModel: spec.defaultModel,
              slots: const [],
              corrupted: true,
            ),
        ];
      }
      rethrow;
    }
  });

  /// Reads the active API key for [providerId], or null when none is selected.
  /// Always registers any loaded key with [LumenRedactor].
  Future<String?> getActiveKey(String providerId) => _serialized(() async {
    if (!_isKnownProvider(providerId)) {
      throw LumenSecretStoreException(
        'unknown_provider',
        'Unknown provider $providerId',
      );
    }
    final meta = await _readMeta();
    final activeId = meta[providerId]?.active;
    if (activeId == null) return null;
    final String? value;
    try {
      value = await _storage.read(key: _secretKey(providerId, activeId));
    } on Object {
      throw const LumenSecretStoreException(
        'keychain_unavailable',
        'System keychain could not read the saved key.',
      );
    }
    if (value != null && value.isNotEmpty) {
      _redactor.registerSecret(value);
      return value;
    }
    return null;
  });

  /// Adds a named key slot and activates it if requested (or when it's the
  /// first key for that provider).
  Future<LumenKeySlot> addKey({
    required String providerId,
    required String label,
    required String secretValue,
    bool makeActive = true,
  }) => _serialized(() async {
    if (!_isKnownProvider(providerId)) {
      throw LumenSecretStoreException(
        'unknown_provider',
        'Unknown provider $providerId',
      );
    }
    final cleanLabel = label.trim().isEmpty ? 'Default' : label.trim();
    final cleanSecret = secretValue.trim();
    if (cleanSecret.length < 6 ||
        cleanSecret.contains('\n') ||
        cleanSecret.contains('\r')) {
      throw const LumenSecretStoreException(
        'invalid_key',
        'API key must be a single non-empty line.',
      );
    }
    _redactor.registerSecret(cleanSecret);

    final meta = await _readMeta();
    final current =
        meta[providerId] ?? const _ProviderSlotTable(active: null, slots: []);
    if (current.slots.any(
      (slot) => slot.label.toLowerCase() == cleanLabel.toLowerCase(),
    )) {
      throw const LumenSecretStoreException(
        'duplicate_key_name',
        'A key with that name already exists for this provider.',
      );
    }

    final slotId = _newSlotId();
    try {
      await _storage.write(
        key: _secretKey(providerId, slotId),
        value: cleanSecret,
      );
    } on Object {
      throw const LumenSecretStoreException(
        'keychain_unavailable',
        'System keychain could not save the key.',
      );
    }

    final shouldActivate = makeActive || current.active == null;
    final nextActive = shouldActivate ? slotId : current.active;
    meta[providerId] = _ProviderSlotTable(
      active: nextActive,
      slots: [
        ...current.slots,
        _SlotMeta(id: slotId, label: cleanLabel),
      ],
    );
    await _writeMeta(meta);
    return LumenKeySlot(
      id: slotId,
      label: cleanLabel,
      active: nextActive == slotId,
    );
  });

  /// Switches the active key slot for [providerId].
  Future<void> selectActiveSlot({
    required String providerId,
    required String? slotId,
  }) => _serialized(() async {
    if (!_isKnownProvider(providerId)) {
      throw LumenSecretStoreException(
        'unknown_provider',
        'Unknown provider $providerId',
      );
    }
    final meta = await _readMeta();
    final current = meta[providerId];
    if (current == null) return;
    if (slotId != null && !current.slots.any((s) => s.id == slotId)) {
      throw const LumenSecretStoreException(
        'slot_not_found',
        'Selected key slot does not exist.',
      );
    }
    meta[providerId] = _ProviderSlotTable(active: slotId, slots: current.slots);
    await _writeMeta(meta);
  });

  /// Removes [slotId] from OS keychain. If it was active, leaves the provider
  /// with NO active key (never silently switches billing to another key).
  Future<void> removeKey({
    required String providerId,
    required String slotId,
  }) => _serialized(() async {
    if (!_isKnownProvider(providerId)) return;
    final meta = await _readMeta();
    final current = meta[providerId];
    if (current == null) return;

    try {
      await _storage.delete(key: _secretKey(providerId, slotId));
    } on Object {
      throw const LumenSecretStoreException(
        'keychain_unavailable',
        'System keychain could not confirm deleting the key.',
      );
    }

    final remaining = current.slots.where((s) => s.id != slotId).toList();
    final nextActive = current.active == slotId ? null : current.active;
    meta[providerId] = _ProviderSlotTable(active: nextActive, slots: remaining);
    await _writeMeta(meta);
  });

  /// Resets corrupted metadata and removes orphaned `lumen_secret_v1:*`
  /// keychain entries after the user confirms recovery.
  Future<void> resetSlotMetadata() => _serialized(() async {
    try {
      Map<String, String>? all;
      try {
        all = await _storage.readAll();
      } on Object {
        all = null;
      }
      if (all != null) {
        for (final key in all.keys) {
          if (key.startsWith(_secretPrefix)) {
            await _storage.delete(key: key);
          }
        }
      }
      await _storage.delete(key: _slotsMetaKey);
    } on Object {
      throw const LumenSecretStoreException(
        'keychain_unavailable',
        'System keychain could not reset slot metadata.',
      );
    }
  });
}

class _SlotMeta {
  const _SlotMeta({required this.id, required this.label});
  final String id;
  final String label;
}

class _ProviderSlotTable {
  const _ProviderSlotTable({required this.active, required this.slots});
  final String? active;
  final List<_SlotMeta> slots;
}
