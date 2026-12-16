import 'dart:convert';
import 'dart:isolate';
import 'dart:math';

import 'package:cryptography/cryptography.dart';
import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/security/lumen_redactor.dart';

class LumenImportSummary {
  const LumenImportSummary({
    required this.collections,
    required this.records,
    this.unresolvedRelations = 0,
  });

  final int collections;
  final int records;
  final int unresolvedRelations;
}

/// JSON/CSV import-export (compatible with `tutur3u/lumen`'s `lumen-export` v1
/// format) and passphrase-encrypted AES-256-GCM `.lumenbak` backups.
class LumenDataTransfer {
  LumenDataTransfer({LumenRedactor? redactor})
    : _redactor = redactor ?? LumenRedactor.instance;

  static const String exportFormat = 'lumen-export';
  static const int exportVersion = 1;
  static const String backupMagic = 'LUMENBAK1';
  static const int minPassphraseLength = 12;
  static const int _pbkdf2Iterations = 210000;
  static const int maxBackupKdfIterations = 1000000;

  static Future<List<int>> _deriveBackupKeyBytes({
    required String passphrase,
    required List<int> salt,
    required int iterations,
  }) => Isolate.run(() async {
    final pbkdf2 = Pbkdf2(
      macAlgorithm: Hmac.sha256(),
      iterations: iterations,
      bits: 256,
    );
    final key = await pbkdf2.deriveKey(
      secretKey: SecretKey(utf8.encode(passphrase)),
      nonce: salt,
    );
    return await key.extractBytes();
  });
  static final RegExp _fieldKeyRegex = RegExp(r'^[a-z][a-z0-9_]{0,39}$');

  final LumenRedactor _redactor;

  /// Exports all active collections, records, and direct relationships in
  /// `tutur3u/lumen` `lumen-export` v1 format. Never exports keys or logs.
  String exportJsonSnapshot(LumenProjectSnapshot snapshot, {DateTime? now}) {
    final timestamp = (now ?? DateTime.now().toUtc()).toIso8601String();
    final includedRecordIds = <String>{};
    final exportedCollections = <Map<String, dynamic>>[];

    for (final col in snapshot.collections) {
      final recs = snapshot.records
          .where((r) => r.collectionId == col.id && !r.deleted)
          .toList()
          .reversed
          .toList();
      final ids = [for (final r in recs) r.id];
      includedRecordIds.addAll(ids);
      final hasSynthetic = recs.any((r) => r.synthetic);
      exportedCollections.add(<String, dynamic>{
        'id': col.id,
        'recordIds': ids,
        if (hasSynthetic) 'synthetic': [for (final r in recs) r.synthetic],
        'name': _redactor.redact(col.name),
        'kind': col.kind.name,
        if (col.icon != null) 'icon': col.icon,
        'fields': [for (final f in col.fields) f.toJson()],
        'records': [
          for (final r in recs)
            {
              for (final e in r.data.entries)
                e.key: e.value is String
                    ? _redactor.redact(e.value as String)
                    : e.value,
            },
        ],
      });
    }

    final relationships = snapshot.relationships
        .where(
          (rel) =>
              !rel.removed &&
              includedRecordIds.contains(rel.sourceId) &&
              includedRecordIds.contains(rel.targetId),
        )
        .map(
          (rel) => <String, dynamic>{
            'source': rel.sourceId,
            'target': rel.targetId,
            'label': _redactor.redact(rel.label),
          },
        )
        .toList();

    return const JsonEncoder.withIndent('  ').convert(<String, dynamic>{
      'format': exportFormat,
      'version': exportVersion,
      'exportedAt': timestamp,
      'collections': exportedCollections,
      if (relationships.isNotEmpty) 'relationships': relationships,
    });
  }

  /// Imports a `lumen-export` v1 JSON document as new datasets (matching
  /// `tutur3u/lumen/src/domain/data-transfer.ts`).
  Future<LumenImportSummary> importJsonSnapshot(
    LumenStore store,
    String projectId,
    String rawJson,
  ) async {
    final decoded = jsonDecode(rawJson);
    if (decoded is! Map<String, dynamic> ||
        decoded['format'] != exportFormat ||
        decoded['version'] != exportVersion ||
        decoded['collections'] is! List) {
      throw const FormatException('Invalid lumen-export v1 document.');
    }

    final rawCollections = decoded['collections'] as List<dynamic>;
    if (rawCollections.length > LumenLimits.maxCollections) {
      throw const FormatException('Too many collections in import.');
    }

    final collectionIdMap = <String, String>{};
    final recordIdMap = <String, String>{};
    final parsedCollections = <_ParsedImportCollection>[];
    var totalRecords = 0;

    for (final rawCol in rawCollections) {
      if (rawCol is! Map<String, dynamic>) {
        throw const FormatException('Invalid collection entry.');
      }
      final name = (rawCol['name'] as String? ?? '').trim();
      final kind = LumenCollectionKind.tryParse(rawCol['kind'] as String?);
      final rawFields = rawCol['fields'];
      final rawRecords = rawCol['records'];
      if (name.isEmpty ||
          kind == null ||
          rawFields is! List ||
          rawRecords is! List) {
        throw const FormatException('Malformed collection schema.');
      }
      totalRecords += rawRecords.length;
      if (totalRecords > LumenLimits.maxRecordsPerProject) {
        throw const FormatException('Import exceeds record limit.');
      }

      final fields = <LumenField>[];
      for (final f in rawFields) {
        if (f is! Map<String, dynamic>) {
          throw const FormatException('Malformed field entry.');
        }
        final parsedField = LumenField.fromJson(f);
        if (!_fieldKeyRegex.hasMatch(parsedField.key)) {
          throw FormatException('Invalid field key: ${parsedField.key}');
        }
        fields.add(parsedField);
      }

      final oldColId = rawCol['id'] as String?;
      final newColId = 'ds_${LumenStore.newId()}';
      if (oldColId != null && oldColId.isNotEmpty) {
        collectionIdMap[oldColId] = newColId;
      }

      final oldRecIds = rawCol['recordIds'] is List
          ? (rawCol['recordIds'] as List<dynamic>).whereType<String>().toList()
          : const <String>[];
      final syntheticFlags = rawCol['synthetic'] is List
          ? (rawCol['synthetic'] as List<dynamic>).whereType<bool>().toList()
          : const <bool>[];
      final records = <Map<String, dynamic>>[];
      final newRecIds = <String>[];

      for (var i = 0; i < rawRecords.length; i++) {
        final rec = rawRecords[i];
        if (rec is! Map) {
          throw const FormatException('Malformed record entry.');
        }
        final recMap = Map<String, dynamic>.from(rec);
        records.add(recMap);
        final newRecId = 'rec_${LumenStore.newId()}';
        newRecIds.add(newRecId);
        if (i < oldRecIds.length) {
          recordIdMap[oldRecIds[i]] = newRecId;
        }
      }

      parsedCollections.add(
        _ParsedImportCollection(
          newId: newColId,
          name: kind == LumenCollectionKind.dataset ? name : '$name (imported)',
          icon: rawCol['icon'] as String?,
          fields: fields,
          records: records,
          newRecordIds: newRecIds,
          syntheticFlags: syntheticFlags,
        ),
      );
    }

    // Pre-validate existing + imported totals and relationship shapes before
    // writing anything so a rejected import never partially mutates the store.
    final currentSnap = store.loadSnapshot(projectId);
    if (currentSnap.collections.length + parsedCollections.length >
        LumenLimits.maxCollections) {
      throw const FormatException(
        'Import exceeds the maximum number of collections for this project.',
      );
    }
    if (currentSnap.records.length + totalRecords >
        LumenLimits.maxRecordsPerProject) {
      throw const FormatException(
        'Import exceeds the maximum number of records for this project.',
      );
    }

    final validatedRelationships =
        <({String source, String target, String label})>[];
    final rawRelationships = decoded['relationships'];
    if (rawRelationships is List) {
      for (final item in rawRelationships) {
        if (item is! Map) continue;
        final rawSrc = item['source'];
        final rawTgt = item['target'];
        if (rawSrc is! String || rawTgt is! String) continue;
        final src = recordIdMap[rawSrc];
        final tgt = recordIdMap[rawTgt];
        final rawLabel = item['label'];
        final label = rawLabel is String && rawLabel.trim().isNotEmpty
            ? rawLabel
            : 'related';
        if (src != null && tgt != null && src != tgt) {
          validatedRelationships.add((source: src, target: tgt, label: label));
        }
      }
    }

    for (final col in parsedCollections) {
      final remappedFields = col.fields.map((field) {
        if (field.type != LumenFieldType.relation) return field;
        final mappedTarget = field.target != null
            ? collectionIdMap[field.target!]
            : null;
        return mappedTarget != null
            ? field.copyWith(target: mappedTarget)
            : field.copyWith(type: LumenFieldType.text, clearTarget: true);
      }).toList();

      await store.createCollection(
        projectId,
        id: col.newId,
        name: col.name,
        fields: remappedFields,
        icon: col.icon,
      );

      for (var i = 0; i < col.records.length; i++) {
        final data = Map<String, dynamic>.from(col.records[i]);
        for (final field in col.fields) {
          if (field.type != LumenFieldType.relation ||
              data[field.key] == null) {
            continue;
          }
          final ids = '${data[field.key]}'
              .split(',')
              .map((s) => s.trim())
              .map((oldId) => recordIdMap[oldId])
              .whereType<String>()
              .toList();
          if (ids.isNotEmpty) {
            data[field.key] = ids.join(',');
          } else {
            data.remove(field.key);
          }
        }
        await store.createRecord(
          projectId,
          id: col.newRecordIds[i],
          collectionId: col.newId,
          data: data,
          synthetic: i < col.syntheticFlags.length && col.syntheticFlags[i],
        );
      }
    }

    for (final rel in validatedRelationships) {
      await store.createRelationship(
        projectId,
        sourceId: rel.source,
        targetId: rel.target,
        label: rel.label,
        origin: LumenRelationshipOrigin.imported,
      );
    }

    return LumenImportSummary(
      collections: parsedCollections.length,
      records: totalRecords,
    );
  }

  /// Exports a single collection as RFC-4180 CSV with spreadsheet formula
  /// neutralization (`=`, `+`, `-`, `@`, tab, CR prefixed with `'`) matching
  /// Lumen SPEC S-5.
  String exportCollectionCsv(
    LumenCollection collection,
    List<LumenRecord> records,
  ) {
    final buffer = StringBuffer()
      ..writeln(
        collection.fields.map((f) => _escapeCsvCell(f.label)).join(','),
      );
    for (final rec in records) {
      final row = collection.fields.map((field) {
        final raw = rec.data[field.key];
        final text = raw == null ? '' : _redactor.redact('$raw');
        return _escapeCsvCell(_neutralizeFormula(text));
      });
      buffer.writeln(row.join(','));
    }
    return buffer.toString();
  }

  static String _neutralizeFormula(String value) {
    if (value.isEmpty) return value;
    const triggers = ['=', '+', '-', '@', '\t', '\r'];
    if (triggers.any(value.startsWith)) {
      return "'$value";
    }
    return value;
  }

  static String _escapeCsvCell(String value) {
    if (value.contains(',') ||
        value.contains('"') ||
        value.contains('\n') ||
        value.contains('\r')) {
      return '"${value.replaceAll('"', '""')}"';
    }
    return value;
  }

  /// Parses CSV text into header + data rows.
  static List<List<String>> parseCsv(String input) {
    final rows = <List<String>>[];
    var row = <String>[];
    final cell = StringBuffer();
    var inQuotes = false;

    for (var i = 0; i < input.length; i++) {
      final ch = input[i];
      if (inQuotes) {
        if (ch == '"') {
          if (i + 1 < input.length && input[i + 1] == '"') {
            cell.write('"');
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cell.write(ch);
        }
      } else {
        if (ch == '"') {
          inQuotes = true;
        } else if (ch == ',') {
          row.add(cell.toString());
          cell.clear();
        } else if (ch == '\n' || ch == '\r') {
          if (ch == '\r' && i + 1 < input.length && input[i + 1] == '\n') {
            i++;
          }
          row.add(cell.toString());
          cell.clear();
          if (row.any((c) => c.trim().isNotEmpty)) {
            rows.add(row);
          }
          row = <String>[];
        } else {
          cell.write(ch);
        }
      }
    }
    if (cell.isNotEmpty || row.isNotEmpty) {
      row.add(cell.toString());
      if (row.any((c) => c.trim().isNotEmpty)) {
        rows.add(row);
      }
    }
    return rows;
  }

  /// Imports CSV rows into [collection] with optional relation title/ID lookup.
  Future<LumenImportSummary> importCsvRows(
    LumenStore store,
    String projectId,
    LumenCollection collection,
    String csvText,
    LumenProjectSnapshot currentSnapshot,
  ) async {
    final rows = parseCsv(csvText);
    if (rows.length < 2) {
      throw const FormatException(
        'CSV must contain a header and at least one row.',
      );
    }
    final headers = rows.first.map((h) => h.trim().toLowerCase()).toList();
    var imported = 0;
    var unresolved = 0;

    for (final row in rows.skip(1)) {
      final data = <String, dynamic>{};
      for (final field in collection.fields) {
        final colIndex = headers.indexWhere(
          (h) => h == field.key.toLowerCase() || h == field.label.toLowerCase(),
        );
        if (colIndex < 0 || colIndex >= row.length) continue;
        final raw = row[colIndex].trim();
        if (raw.isEmpty) continue;
        switch (field.type) {
          case LumenFieldType.number:
            final parsed = num.tryParse(raw);
            if (parsed != null) data[field.key] = parsed;
          case LumenFieldType.boolean:
            data[field.key] =
                raw.toLowerCase() == 'true' ||
                raw == '1' ||
                raw.toLowerCase() == 'yes';
          case LumenFieldType.relation:
            final targetCol = currentSnapshot.collections
                .where((c) => c.id == field.target)
                .firstOrNull;
            final targetRecs = currentSnapshot.records
                .where((r) => r.collectionId == field.target && !r.deleted)
                .toList();
            final resolvedIds = <String>[];
            for (final token in raw.split(',').map((s) => s.trim())) {
              if (token.isEmpty) continue;
              final byId = targetRecs.where((r) => r.id == token).firstOrNull;
              if (byId != null) {
                resolvedIds.add(byId.id);
                continue;
              }
              final byTitle = targetRecs
                  .where(
                    (r) =>
                        r.titleFor(targetCol).toLowerCase() ==
                        token.toLowerCase(),
                  )
                  .lastOrNull;
              if (byTitle != null) {
                resolvedIds.add(byTitle.id);
              } else {
                unresolved++;
              }
            }
            if (resolvedIds.isNotEmpty) {
              data[field.key] = resolvedIds.join(',');
            }
          case LumenFieldType.text:
          case LumenFieldType.longtext:
          case LumenFieldType.date:
          case LumenFieldType.choice:
            data[field.key] = raw;
        }
      }
      if (data.isNotEmpty) {
        await store.createRecord(
          projectId,
          collectionId: collection.id,
          data: data,
        );
        imported++;
      }
    }
    return LumenImportSummary(
      collections: 1,
      records: imported,
      unresolvedRelations: unresolved,
    );
  }

  /// Creates an AES-256-GCM passphrase-encrypted backup envelope matching
  /// Lumen SPEC S-6 (passphrase >= 12 chars, fresh salt + 96-bit nonce, AAD
  /// authenticating header fields).
  Future<String> createEncryptedBackup(
    LumenProjectSnapshot snapshot, {
    required String passphrase,
    int revision = 1,
  }) async {
    if (passphrase.length < minPassphraseLength) {
      throw const FormatException(
        'Backup passphrase must be at least 12 characters.',
      );
    }
    final random = Random.secure();
    final salt = List<int>.generate(16, (_) => random.nextInt(256));
    final nonce = List<int>.generate(12, (_) => random.nextInt(256));
    final header = <String, dynamic>{
      'magic': backupMagic,
      'version': 1,
      'revision': revision,
      'kdf': 'pbkdf2-sha256',
      'iterations': _pbkdf2Iterations,
      'salt': base64Encode(salt),
      'nonce': base64Encode(nonce),
      'createdAt': DateTime.now().toUtc().toIso8601String(),
    };
    final aad = utf8.encode(jsonEncode(header));
    final keyBytes = await _deriveBackupKeyBytes(
      passphrase: passphrase,
      salt: salt,
      iterations: _pbkdf2Iterations,
    );
    final secretKey = SecretKey(keyBytes);
    final payloadBytes = utf8.encode(exportJsonSnapshot(snapshot));
    final cipher = AesGcm.with256bits();
    final box = await cipher.encrypt(
      payloadBytes,
      secretKey: secretKey,
      nonce: nonce,
      aad: aad,
    );
    return jsonEncode(<String, dynamic>{
      'header': header,
      'ciphertext': base64Encode(box.cipherText),
      'mac': base64Encode(box.mac.bytes),
    });
  }

  /// Decrypts and authenticates a `.lumenbak` backup envelope and returns the
  /// inner `lumen-export` v1 JSON payload. Fails closed on wrong passphrase or
  /// any header/ciphertext tamper.
  Future<String> decryptEncryptedBackup(
    String rawEnvelope, {
    required String passphrase,
  }) async {
    final decoded = jsonDecode(rawEnvelope);
    if (decoded is! Map<String, dynamic> ||
        decoded['header'] is! Map<String, dynamic> ||
        decoded['ciphertext'] is! String ||
        decoded['mac'] is! String) {
      throw const FormatException('Invalid encrypted backup envelope.');
    }
    final header = decoded['header'] as Map<String, dynamic>;
    if (header['magic'] != backupMagic || header['version'] != 1) {
      throw const FormatException('Unsupported backup format.');
    }
    final salt = base64Decode(header['salt'] as String);
    final nonce = base64Decode(header['nonce'] as String);
    final iterations = (header['iterations'] as num?)?.toInt() ?? 0;
    if (iterations < 100000 ||
        iterations > maxBackupKdfIterations ||
        salt.length != 16 ||
        nonce.length != 12) {
      throw const FormatException('Invalid backup KDF parameters.');
    }
    final aad = utf8.encode(jsonEncode(header));
    final keyBytes = await _deriveBackupKeyBytes(
      passphrase: passphrase,
      salt: salt,
      iterations: iterations,
    );
    final secretKey = SecretKey(keyBytes);
    final cipher = AesGcm.with256bits();
    final plainBytes = await cipher.decrypt(
      SecretBox(
        base64Decode(decoded['ciphertext'] as String),
        nonce: nonce,
        mac: Mac(base64Decode(decoded['mac'] as String)),
      ),
      secretKey: secretKey,
      aad: aad,
    );
    return utf8.decode(plainBytes);
  }
}

class _ParsedImportCollection {
  const _ParsedImportCollection({
    required this.newId,
    required this.name,
    required this.fields,
    required this.records,
    required this.newRecordIds,
    required this.syntheticFlags,
    this.icon,
  });

  final String newId;
  final String name;
  final String? icon;
  final List<LumenField> fields;
  final List<Map<String, dynamic>> records;
  final List<String> newRecordIds;
  final List<bool> syntheticFlags;
}
