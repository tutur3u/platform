import 'dart:math';

import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/models/lumen_workspace_models.dart';

class LumenRetrievedSource {
  const LumenRetrievedSource({
    required this.index,
    required this.record,
    required this.collection,
    required this.score,
    required this.linked,
    required this.snippet,
  });

  final int index;
  final LumenRecord record;
  final LumenCollection? collection;
  final double score;
  final bool linked;
  final String snippet;

  LumenChatCitation toCitation() => LumenChatCitation(
    index: index,
    recordId: record.id,
    collectionId: record.collectionId,
    title: record.titleFor(collection),
    linked: linked,
  );
}

class LumenBenchmarkResult {
  const LumenBenchmarkResult({
    required this.mode,
    required this.hitRate,
    required this.mrr,
    required this.casesEvaluated,
  });

  final LumenRetrievalMode mode;
  final double hitRate;
  final double mrr;
  final int casesEvaluated;
}

/// Record retrieval engine implementing Lumen's four retrieval methods
/// (`classic`, `keywords`, `outline`, `hybrid`), 1-hop link expansion, and
/// EN/VI benchmark comparison.
class LumenRetrievalService {
  const LumenRetrievalService();

  static const int maxContextRecords = 40;
  static const int maxContextChars = 40000;

  static List<String> tokenize(String input) {
    return input
        .toLowerCase()
        .replaceAll(RegExp(r'[^\p{L}\p{N}_-]+', unicode: true), ' ')
        .split(RegExp(r'\s+'))
        .where((t) => t.length >= 2)
        .toList(growable: false);
  }

  /// Selects ranked context records for a Chat/Ask query, expanding direct
  /// links and `[[wikilinks]]` across collections when not explicitly pinned.
  List<LumenRetrievedSource> retrieve({
    required LumenProjectSnapshot snapshot,
    required String query,
    required LumenRetrievalMode mode,
    List<String> explicitRecordIds = const [],
    String? scopedCollectionId,
    int limit = 12,
  }) {
    final collectionsById = {for (final c in snapshot.collections) c.id: c};
    final activeRecords = snapshot.records.where((r) => !r.deleted).toList();
    final recordsById = {for (final r in activeRecords) r.id: r};

    final scored = <({LumenRecord record, double score, bool linked})>[];
    final seen = <String>{};

    if (explicitRecordIds.isNotEmpty) {
      for (final id in explicitRecordIds) {
        final rec = recordsById[id];
        if (rec != null && seen.add(rec.id)) {
          scored.add((record: rec, score: 100, linked: false));
        }
      }
    } else {
      final pool = scopedCollectionId == null
          ? activeRecords
          : activeRecords
                .where((r) => r.collectionId == scopedCollectionId)
                .toList();
      final queryTerms = tokenize(query);

      for (var i = 0; i < pool.length; i++) {
        final rec = pool[i];
        final col = collectionsById[rec.collectionId];
        final score = _scoreRecord(
          rec,
          col,
          query,
          queryTerms,
          mode: mode,
          recencyBoost: (pool.length - i) / max(1, pool.length),
        );
        scored.add((record: rec, score: score, linked: false));
      }
      scored.sort((a, b) => b.score.compareTo(a.score));
      final topPrimary = scored.take(limit).toList();
      scored
        ..clear()
        ..addAll(topPrimary);
      for (final entry in topPrimary) {
        seen.add(entry.record.id);
      }

      // 1-hop link expansion (direct links, relation fields, wikilinks).
      final expanded = <({LumenRecord record, double score, bool linked})>[];
      for (final primary in topPrimary) {
        for (final neighborId in _directNeighborIds(
          primary.record,
          collectionsById,
          recordsById,
          snapshot.relationships,
        )) {
          final neighbor = recordsById[neighborId];
          if (neighbor != null && seen.add(neighbor.id)) {
            expanded.add((
              record: neighbor,
              score: primary.score * 0.65,
              linked: true,
            ));
          }
        }
      }
      scored.addAll(expanded.take(max(0, maxContextRecords - scored.length)));
    }

    var charsUsed = 0;
    final results = <LumenRetrievedSource>[];
    for (final entry in scored) {
      final col = collectionsById[entry.record.collectionId];
      final snippet = _formatRecordContext(entry.record, col);
      if (charsUsed + snippet.length > maxContextChars && results.isNotEmpty) {
        break;
      }
      charsUsed += snippet.length;
      results.add(
        LumenRetrievedSource(
          index: results.length + 1,
          record: entry.record,
          collection: col,
          score: entry.score,
          linked: entry.linked,
          snippet: snippet,
        ),
      );
    }
    return results;
  }

  double _scoreRecord(
    LumenRecord record,
    LumenCollection? collection,
    String rawQuery,
    List<String> queryTerms, {
    required LumenRetrievalMode mode,
    required double recencyBoost,
  }) {
    if (mode == LumenRetrievalMode.classic || queryTerms.isEmpty) {
      return 1.0 + recencyBoost;
    }
    final title = record.titleFor(collection).toLowerCase();
    final tags = record.tags.map((t) => t.toLowerCase()).toList();
    final body = record.data.values.map((v) => '$v').join(' ').toLowerCase();
    final bodyTerms = tokenize(body);
    final titleTerms = tokenize(title);

    var keywordScore = 0.0;
    for (final term in queryTerms) {
      final tf = bodyTerms.where((t) => t == term).length;
      if (tf > 0) {
        keywordScore += 1.0 + log(1 + tf);
      } else if (body.contains(term)) {
        keywordScore += 0.4;
      }
    }

    var outlineScore = 0.0;
    final lowerQuery = rawQuery.trim().toLowerCase();
    if (lowerQuery.isNotEmpty && title.contains(lowerQuery)) {
      outlineScore += 4.0;
    }
    for (final term in queryTerms) {
      if (titleTerms.contains(term)) outlineScore += 2.2;
      if (tags.any((t) => t.contains(term))) outlineScore += 1.6;
    }

    return switch (mode) {
      LumenRetrievalMode.classic => 1.0 + recencyBoost,
      LumenRetrievalMode.keywords => keywordScore + recencyBoost * 0.2,
      LumenRetrievalMode.outline => outlineScore + recencyBoost * 0.2,
      LumenRetrievalMode.hybrid =>
        keywordScore * 0.6 + outlineScore * 1.1 + recencyBoost * 0.15,
    };
  }

  Set<String> _directNeighborIds(
    LumenRecord record,
    Map<String, LumenCollection> collectionsById,
    Map<String, LumenRecord> recordsById,
    List<LumenRelationship> relationships,
  ) {
    final neighbors = <String>{};
    for (final rel in relationships) {
      if (rel.removed) continue;
      if (rel.sourceId == record.id) neighbors.add(rel.targetId);
      if (rel.targetId == record.id) neighbors.add(rel.sourceId);
    }
    final col = collectionsById[record.collectionId];
    if (col != null) {
      for (final field in col.fields) {
        final raw = record.data[field.key];
        if (raw is! String || raw.isEmpty) continue;
        if (field.type == LumenFieldType.relation) {
          for (final id in raw.split(',').map((s) => s.trim())) {
            if (recordsById.containsKey(id)) neighbors.add(id);
          }
        } else if (field.type == LumenFieldType.text ||
            field.type == LumenFieldType.longtext) {
          for (final linkTitle in extractWikilinks(raw)) {
            final lower = linkTitle.toLowerCase();
            final target = recordsById.values.where((candidate) {
              final c = collectionsById[candidate.collectionId];
              return candidate.titleFor(c).toLowerCase() == lower;
            }).firstOrNull;
            if (target != null && target.id != record.id) {
              neighbors.add(target.id);
            }
          }
        }
      }
    }
    return neighbors;
  }

  String _formatRecordContext(LumenRecord record, LumenCollection? col) {
    final buf = StringBuffer()
      ..write('[${col?.name ?? record.collectionId}] ')
      ..write(record.titleFor(col));
    for (final entry in record.data.entries) {
      if (entry.value == null || '${entry.value}'.trim().isEmpty) continue;
      buf.write(' | ${entry.key}: ${entry.value}');
    }
    return buf.toString();
  }

  /// Runs the built-in English & Vietnamese retrieval comparison benchmark
  /// across all four retrieval modes (matching Settings → Retrieval).
  List<LumenBenchmarkResult> runBuiltInBenchmark() {
    const now = 1700000000000;
    final collections = createDefaultLumenCollections(now);
    final fixtureRecords = [
      const LumenRecord(
        id: 'b1',
        collectionId: 'default-notes',
        data: {
          'title': 'Q4 Budget Review',
          'body': 'Cloud infrastructure spend alert set to 250 USD monthly.',
          'tags': 'finance,budget',
        },
        createdAt: now,
        updatedAt: now,
      ),
      const LumenRecord(
        id: 'b2',
        collectionId: 'default-notes',
        data: {
          'title': 'Kế hoạch ra mắt sản phẩm',
          'body':
              'Ghi chú chuẩn bị kiểm thử bảo mật và triển khai cục bộ bằng '
              'Ollama.',
          'tags': 'launch,vietnamese',
        },
        createdAt: now + 1,
        updatedAt: now + 1,
      ),
      const LumenRecord(
        id: 'b3',
        collectionId: 'default-tasks',
        data: {
          'title': 'Rotate OpenAI API key',
          'details': 'Use OS keychain storage and revoke old slot.',
          'priority': 'high',
          'done': false,
        },
        createdAt: now + 2,
        updatedAt: now + 2,
      ),
      const LumenRecord(
        id: 'b4',
        collectionId: 'default-contacts',
        data: {
          'name': 'Minh Nguyen',
          'organisation': 'Tuturuuu Research',
          'note': 'Leads knowledge graph evaluation and retrieval ranking.',
        },
        createdAt: now + 3,
        updatedAt: now + 3,
      ),
    ];
    final snapshot = LumenProjectSnapshot(
      collections: collections,
      records: fixtureRecords,
      relationships: const [],
      threads: const [],
      studioEntries: const [],
      usage: const [],
      audit: const [],
      logs: const [],
      settings: const LumenSettings(),
    );
    const cases = [
      (query: 'budget monthly USD alert', expectedId: 'b1'),
      (query: 'kiểm thử bảo mật Ollama', expectedId: 'b2'),
      (query: 'keychain OpenAI key', expectedId: 'b3'),
      (query: 'knowledge graph evaluation Minh', expectedId: 'b4'),
    ];

    return [
      for (final mode in LumenRetrievalMode.values)
        () {
          var hits = 0;
          var rrSum = 0.0;
          for (final testCase in cases) {
            final ranked = retrieve(
              snapshot: snapshot,
              query: testCase.query,
              mode: mode,
              limit: 3,
            );
            final idx = ranked.indexWhere(
              (r) => r.record.id == testCase.expectedId,
            );
            if (idx >= 0) {
              hits++;
              rrSum += 1.0 / (idx + 1);
            }
          }
          return LumenBenchmarkResult(
            mode: mode,
            hitRate: hits / cases.length,
            mrr: rrSum / cases.length,
            casesEvaluated: cases.length,
          );
        }(),
    ];
  }
}
