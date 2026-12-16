import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:hive/hive.dart';
import 'package:mobile/data/sources/device_secure_storage.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/models/lumen_workspace_models.dart';
import 'package:mobile/features/lumen/security/lumen_redactor.dart';
import 'package:path_provider/path_provider.dart';

part 'lumen_store_workspace.dart';

class LumenProjectSnapshot {
  const LumenProjectSnapshot({
    required this.collections,
    required this.records,
    required this.relationships,
    required this.threads,
    required this.studioEntries,
    required this.usage,
    required this.audit,
    required this.logs,
    required this.settings,
  });

  final List<LumenCollection> collections;
  final List<LumenRecord> records;
  final List<LumenRelationship> relationships;
  final List<LumenChatThread> threads;
  final List<LumenStudioEntry> studioEntries;
  final List<LumenUsageEntry> usage;
  final List<LumenAuditEntry> audit;
  final List<LumenLogEntry> logs;
  final LumenSettings settings;
}

abstract interface class _LumenKvBackend {
  String? get(String key);
  Future<void> put(String key, String value);
  Future<void> flush();
  Future<void> close();
}

final class _HiveKvBackend implements _LumenKvBackend {
  _HiveKvBackend(this._box);

  final Box<String> _box;

  @override
  String? get(String key) => _box.get(key);

  @override
  Future<void> put(String key, String value) => _box.put(key, value);

  @override
  Future<void> flush() => _box.flush();

  @override
  Future<void> close() async {
    if (_box.isOpen) {
      await _box.close();
    }
  }
}

final class _MemoryKvBackend implements _LumenKvBackend {
  final Map<String, String> _values = <String, String>{};

  @override
  String? get(String key) => _values[key];

  @override
  Future<void> put(String key, String value) async {
    _values[key] = value;
  }

  @override
  Future<void> flush() async {}

  @override
  Future<void> close() async {}
}

/// Encrypted local-first data store for Lumen.
///
/// Mirrors `GuestStore`'s fail-closed security posture: AES-256 encrypted Hive
/// box under `ApplicationSupport/lumen/` keyed from OS Keychain/Keystore
/// (`deviceSecureStorage`), `crashRecovery: false` so a wrong/missing key never
/// silently wipes user data, and iOS backup exclusion.
class LumenStore {
  LumenStore._(this._box, this._redactor);

  static const String _boxName = 'lumen_workspace_v1';
  static const String _storageKeyName = 'lumen-workspace-db-key-v1';
  static const String _projectsKey = 'meta:projects';
  static const String _activeProjectKey = 'meta:active_project';

  final _LumenKvBackend _box;
  final LumenRedactor _redactor;
  Future<void> _writeQueue = Future<void>.value();
  int _pendingWrites = 0;
  bool _closing = false;

  static String newId() {
    final random = Random.secure();
    final bytes = List<int>.generate(12, (_) => random.nextInt(256));
    return base64Url.encode(bytes).replaceAll('=', '');
  }

  @visibleForTesting
  static Future<LumenStore> inMemory({LumenRedactor? redactor}) async {
    final store = LumenStore._(
      _MemoryKvBackend(),
      redactor ?? LumenRedactor.instance,
    );
    await store._ensureInitialized();
    return store;
  }

  static Future<LumenStore> open({
    Directory? directory,
    FlutterSecureStorage? storage,
    LumenRedactor? redactor,
  }) async {
    final root = directory ?? await getApplicationSupportDirectory();
    final folder = await Directory(
      '${root.path}/lumen',
    ).create(recursive: true);
    if (!kIsWeb && Platform.isIOS) {
      try {
        await const MethodChannel(
          'mobile/guest_storage',
        ).invokeMethod<void>('excludeFromBackup');
      } on Object {
        // Best-effort iOS exclusion when platform channel is unavailable.
      }
    }
    final vault = storage ?? deviceSecureStorage;
    var encodedKey = await vault.read(key: _storageKeyName);
    if (encodedKey == null) {
      if (await Hive.boxExists(_boxName, path: folder.path)) {
        throw StateError('Lumen encrypted storage key unavailable');
      }
      encodedKey = base64Url.encode(Hive.generateSecureKey());
      await vault.write(key: _storageKeyName, value: encodedKey);
      if (encodedKey != await vault.read(key: _storageKeyName)) {
        throw StateError('Lumen encrypted storage key verification failed');
      }
    }
    final box = await Hive.openBox<String>(
      _boxName,
      path: folder.path,
      encryptionCipher: HiveAesCipher(base64Url.decode(encodedKey)),
      crashRecovery: false,
    );
    final store = LumenStore._(
      _HiveKvBackend(box),
      redactor ?? LumenRedactor.instance,
    );
    await store._ensureInitialized();
    return store;
  }

  Future<void> _ensureInitialized() async {
    if (_box.get(_projectsKey) == null) {
      final now = DateTime.now().millisecondsSinceEpoch;
      final defaultProject = LumenProject(
        id: LumenProject.defaultId,
        workspaceName: 'Personal',
        name: 'General',
        createdAt: now,
        updatedAt: now,
      );
      await _putJson(_projectsKey, [defaultProject.toJson()]);
      await _putString(_activeProjectKey, defaultProject.id);
      await _seedProject(defaultProject.id, now);
    }
  }

  Future<void> _seedProject(String projectId, int now) async {
    final collections = createDefaultLumenCollections(now);
    await _putJson(_pKey(projectId, 'collections'), [
      for (final c in collections) c.toJson(),
    ]);
    await _putJson(_pKey(projectId, 'records'), const <Object>[]);
    await _putJson(_pKey(projectId, 'relationships'), const <Object>[]);
    await _putJson(_pKey(projectId, 'threads'), const <Object>[]);
    await _putJson(_pKey(projectId, 'studio'), const <Object>[]);
    await _putJson(_pKey(projectId, 'usage'), const <Object>[]);
    await _putJson(_pKey(projectId, 'audit'), const <Object>[]);
    await _putJson(_pKey(projectId, 'logs'), const <Object>[]);
    await _putJson(
      _pKey(projectId, 'settings'),
      const LumenSettings().toJson(),
    );
  }

  String _pKey(String projectId, String section) => 'p:$projectId:$section';

  Future<void> _putString(String key, String value) => _serialized(() async {
    await _box.put(key, value);
    await _box.flush();
  });

  Future<void> _putJson(String key, Object value) =>
      _putString(key, jsonEncode(value));

  Future<T> _serialized<T>(Future<T> Function() op) {
    if (_closing) throw StateError('LumenStore is closing');
    _pendingWrites++;
    final next = _writeQueue.then((_) => op());
    _writeQueue = next.then<void>(
      (_) => _pendingWrites--,
      onError: (Object _, StackTrace _) => _pendingWrites--,
    );
    return next;
  }

  List<Map<String, dynamic>> _readList(String key) {
    final raw = _box.get(key);
    if (raw == null || raw.isEmpty) return const [];
    final decoded = jsonDecode(raw);
    if (decoded is! List) return const [];
    return decoded
        .whereType<Map<dynamic, dynamic>>()
        .map(Map<String, dynamic>.from)
        .toList(growable: false);
  }

  Map<String, dynamic> _readMap(String key) {
    final raw = _box.get(key);
    if (raw == null || raw.isEmpty) return const {};
    final decoded = jsonDecode(raw);
    if (decoded is! Map) return const {};
    return Map<String, dynamic>.from(decoded);
  }

  List<LumenProject> listProjects() =>
      _readList(_projectsKey).map(LumenProject.fromJson).toList();

  String activeProjectId() =>
      _box.get(_activeProjectKey) ?? LumenProject.defaultId;

  Future<void> setActiveProject(String projectId) async {
    final projects = listProjects();
    if (!projects.any((p) => p.id == projectId)) return;
    await _putString(_activeProjectKey, projectId);
  }

  Future<LumenProject> createProject({
    required String workspaceName,
    required String name,
  }) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    final project = LumenProject(
      id: 'proj_${newId()}',
      workspaceName: workspaceName.trim().isEmpty
          ? 'Personal'
          : workspaceName.trim(),
      name: name.trim().isEmpty ? 'Untitled' : name.trim(),
      createdAt: now,
      updatedAt: now,
    );
    final projects = [...listProjects(), project];
    await _putJson(_projectsKey, [for (final p in projects) p.toJson()]);
    await _seedProject(project.id, now);
    await _putString(_activeProjectKey, project.id);
    await appendAudit(
      project.id,
      actor: 'user',
      action: 'project.create',
      outcome: 'ok',
      entity: project.id,
    );
    return project;
  }

  Future<void> renameProject(
    String projectId, {
    required String workspaceName,
    required String name,
  }) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    final updated = listProjects()
        .map(
          (p) => p.id == projectId
              ? p.copyWith(
                  workspaceName: workspaceName.trim().isEmpty
                      ? p.workspaceName
                      : workspaceName.trim(),
                  name: name.trim().isEmpty ? p.name : name.trim(),
                  updatedAt: now,
                )
              : p,
        )
        .toList();
    await _putJson(_projectsKey, [for (final p in updated) p.toJson()]);
  }

  LumenProjectSnapshot loadSnapshot(String projectId) {
    final collections = _readList(_pKey(projectId, 'collections'))
        .map(LumenCollection.fromJson)
        .where((c) => !c.deleted)
        .toList(growable: false);
    final records = _readList(_pKey(projectId, 'records'))
        .map(LumenRecord.fromJson)
        .where((r) => !r.deleted)
        .toList(growable: false);
    final relationships = _readList(
      _pKey(projectId, 'relationships'),
    ).map(LumenRelationship.fromJson).toList(growable: false);
    final threads = _readList(
      _pKey(projectId, 'threads'),
    ).map(LumenChatThread.fromJson).toList(growable: false);
    final studio = _readList(
      _pKey(projectId, 'studio'),
    ).map(LumenStudioEntry.fromJson).toList(growable: false);
    final usage = _readList(
      _pKey(projectId, 'usage'),
    ).map(LumenUsageEntry.fromJson).toList(growable: false);
    final audit = _readList(
      _pKey(projectId, 'audit'),
    ).map(LumenAuditEntry.fromJson).toList(growable: false);
    final logs = _readList(
      _pKey(projectId, 'logs'),
    ).map(LumenLogEntry.fromJson).toList(growable: false);
    final settings = LumenSettings.fromJson(
      _readMap(_pKey(projectId, 'settings')),
    );
    return LumenProjectSnapshot(
      collections: collections,
      records: records,
      relationships: relationships,
      threads: threads,
      studioEntries: studio,
      usage: usage,
      audit: audit,
      logs: logs,
      settings: settings,
    );
  }

  Future<LumenCollection> createCollection(
    String projectId, {
    required String name,
    required List<LumenField> fields,
    String? icon,
    String? id,
  }) async {
    final existing = _readList(
      _pKey(projectId, 'collections'),
    ).map(LumenCollection.fromJson).toList();
    final activeCount = existing.where((c) => !c.deleted).length;
    if (activeCount >= LumenLimits.maxCollections) {
      throw StateError('Collection limit reached');
    }
    final now = DateTime.now().millisecondsSinceEpoch;
    final created = LumenCollection(
      id: id ?? 'ds_${newId()}',
      kind: LumenCollectionKind.dataset,
      name: _redactor.redact(name.trim()),
      fields: fields.take(LumenLimits.maxFieldsPerCollection).toList(),
      createdAt: now,
      updatedAt: now,
      icon: icon,
    );
    existing.add(created);
    await _putJson(_pKey(projectId, 'collections'), [
      for (final c in existing) c.toJson(),
    ]);
    await appendAudit(
      projectId,
      actor: 'user',
      action: 'collection.create',
      outcome: 'ok',
      entity: created.id,
    );
    return created;
  }

  Future<void> updateCollection(
    String projectId,
    LumenCollection collection,
  ) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    final list = _readList(_pKey(projectId, 'collections'))
        .map(LumenCollection.fromJson)
        .map(
          (c) => c.id == collection.id
              ? collection.copyWith(
                  name: _redactor.redact(collection.name.trim()),
                  updatedAt: now,
                )
              : c,
        )
        .toList();
    await _putJson(_pKey(projectId, 'collections'), [
      for (final c in list) c.toJson(),
    ]);
  }

  Future<void> deleteCollection(String projectId, String collectionId) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    final list = _readList(_pKey(projectId, 'collections'))
        .map(LumenCollection.fromJson)
        .map(
          (c) => c.id == collectionId && !c.isBuiltIn
              ? c.copyWith(deleted: true, updatedAt: now)
              : c,
        )
        .toList();
    await _putJson(_pKey(projectId, 'collections'), [
      for (final c in list) c.toJson(),
    ]);
    final records = _readList(_pKey(projectId, 'records'))
        .map(LumenRecord.fromJson)
        .map(
          (r) => r.collectionId == collectionId
              ? r.copyWith(deleted: true, updatedAt: now)
              : r,
        )
        .toList();
    await _putJson(_pKey(projectId, 'records'), [
      for (final r in records) r.toJson(),
    ]);
  }

  Future<LumenRecord> createRecord(
    String projectId, {
    required String collectionId,
    required Map<String, dynamic> data,
    bool synthetic = false,
    String? id,
  }) async {
    final all = _readList(
      _pKey(projectId, 'records'),
    ).map(LumenRecord.fromJson).toList();
    if (all.where((r) => !r.deleted).length >=
        LumenLimits.maxRecordsPerProject) {
      throw StateError('Record limit reached');
    }
    final now = DateTime.now().millisecondsSinceEpoch;
    final sanitized = _sanitizeRecordData(data);
    final record = LumenRecord(
      id: id ?? 'rec_${newId()}',
      collectionId: collectionId,
      data: sanitized,
      createdAt: now,
      updatedAt: now,
      synthetic: synthetic,
    );
    all.insert(0, record);
    await _putJson(_pKey(projectId, 'records'), [
      for (final r in all) r.toJson(),
    ]);
    return record;
  }

  Future<void> updateRecord(
    String projectId,
    String recordId,
    Map<String, dynamic> nextData, {
    String reason = 'edit',
  }) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    final sanitized = _sanitizeRecordData(nextData);
    final all = _readList(_pKey(projectId, 'records'))
        .map(LumenRecord.fromJson)
        .map((r) {
          if (r.id != recordId) return r;
          final revision = LumenRecordRevision(
            id: 'rev_${newId()}',
            timestamp: r.updatedAt,
            data: r.data,
            reason: reason,
          );
          final nextHistory = [revision, ...r.history].take(20).toList();
          return r.copyWith(
            data: sanitized,
            updatedAt: now,
            history: nextHistory,
          );
        })
        .toList();
    await _putJson(_pKey(projectId, 'records'), [
      for (final r in all) r.toJson(),
    ]);
  }

  Future<void> setRecordDeleted(
    String projectId,
    String recordId, {
    required bool deleted,
  }) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    final all = _readList(_pKey(projectId, 'records'))
        .map(LumenRecord.fromJson)
        .map(
          (r) => r.id == recordId
              ? r.copyWith(deleted: deleted, updatedAt: now)
              : r,
        )
        .toList();
    await _putJson(_pKey(projectId, 'records'), [
      for (final r in all) r.toJson(),
    ]);
  }

  Future<LumenRelationship> createRelationship(
    String projectId, {
    required String sourceId,
    required String targetId,
    required String label,
    LumenRelationshipOrigin origin = LumenRelationshipOrigin.user,
    String? originRef,
  }) async {
    if (sourceId == targetId) {
      throw ArgumentError('Cannot link a record to itself');
    }
    final now = DateTime.now().millisecondsSinceEpoch;
    final list = _readList(
      _pKey(projectId, 'relationships'),
    ).map(LumenRelationship.fromJson).toList();
    final cleanLabel = _redactor
        .redact(label.trim().isEmpty ? 'related' : label.trim())
        .substring(
          0,
          min(
            LumenLimits.maxRelationLabelChars,
            (label.trim().isEmpty ? 'related' : label.trim()).length,
          ),
        );
    final existingIndex = list.indexWhere(
      (r) =>
          !r.removed &&
          r.sourceId == sourceId &&
          r.targetId == targetId &&
          r.label.toLowerCase() == cleanLabel.toLowerCase(),
    );
    if (existingIndex >= 0) return list[existingIndex];
    final rel = LumenRelationship(
      id: 'rel_${newId()}',
      sourceId: sourceId,
      targetId: targetId,
      label: cleanLabel,
      createdAt: now,
      updatedAt: now,
      origin: origin,
      originRef: originRef,
    );
    list.add(rel);
    await _putJson(_pKey(projectId, 'relationships'), [
      for (final r in list) r.toJson(),
    ]);
    return rel;
  }

  Future<void> removeRelationship(
    String projectId,
    String relationshipId,
  ) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    final list = _readList(_pKey(projectId, 'relationships'))
        .map(LumenRelationship.fromJson)
        .map(
          (r) => r.id == relationshipId
              ? r.copyWith(removed: true, updatedAt: now)
              : r,
        )
        .toList();
    await _putJson(_pKey(projectId, 'relationships'), [
      for (final r in list) r.toJson(),
    ]);
  }

  /// Atomically replaces a project's collections, records, and relationships
  /// during an encrypted backup restore.
  Future<void> replaceProjectData(
    String projectId, {
    required List<LumenCollection> collections,
    required List<LumenRecord> records,
    required List<LumenRelationship> relationships,
  }) async {
    await _putJson(_pKey(projectId, 'collections'), [
      for (final c in collections) c.toJson(),
    ]);
    await _putJson(_pKey(projectId, 'records'), [
      for (final r in records) r.toJson(),
    ]);
    await _putJson(_pKey(projectId, 'relationships'), [
      for (final rel in relationships) rel.toJson(),
    ]);
  }

  Map<String, dynamic> _sanitizeRecordData(Map<String, dynamic> raw) {
    final out = <String, dynamic>{};
    for (final entry in raw.entries.take(LumenLimits.maxFieldsPerCollection)) {
      final value = entry.value;
      if (value is String) {
        final redacted = _redactor.redact(value);
        out[entry.key] = redacted.length > LumenLimits.maxLongTextChars
            ? redacted.substring(0, LumenLimits.maxLongTextChars)
            : redacted;
      } else if (value is num || value is bool || value == null) {
        out[entry.key] = value;
      }
    }
    return out;
  }

  Future<void> close() async {
    _closing = true;
    if (_pendingWrites > 0) {
      await _writeQueue;
    }
    await _box.close();
  }
}
