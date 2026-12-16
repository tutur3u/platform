import 'dart:math';

import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/services/lumen_retrieval_service.dart';

class LumenGraphNode {
  const LumenGraphNode({
    required this.id,
    required this.collectionId,
    required this.collectionName,
    required this.title,
    required this.x,
    required this.y,
    required this.degree,
    required this.synthetic,
  });

  final String id;
  final String collectionId;
  final String collectionName;
  final String title;
  final double x;
  final double y;
  final int degree;
  final bool synthetic;
}

class LumenGraphEdge {
  const LumenGraphEdge({
    required this.sourceId,
    required this.targetId,
    required this.label,
    required this.kind,
    this.relationshipId,
  });

  final String sourceId;
  final String targetId;
  final String label;

  /// `direct`, `wikilink`, or `relation`.
  final String kind;
  final String? relationshipId;
}

class LumenGraphProjection {
  const LumenGraphProjection({
    required this.nodes,
    required this.edges,
    required this.areaCounts,
  });

  final List<LumenGraphNode> nodes;
  final List<LumenGraphEdge> edges;
  final Map<String, int> areaCounts;
}

enum LumenReviewSuggestionKind { connect, duplicate, gap }

class LumenReviewSuggestion {
  const LumenReviewSuggestion({
    required this.key,
    required this.kind,
    required this.leftRecordId,
    required this.leftTitle,
    required this.reason,
    required this.strength,
    this.rightRecordId,
    this.rightTitle,
    this.suggestedLabel,
  });

  final String key;
  final LumenReviewSuggestionKind kind;
  final String leftRecordId;
  final String leftTitle;
  final String? rightRecordId;
  final String? rightTitle;
  final String reason;
  final double strength;
  final String? suggestedLabel;
}

class LumenFieldProfile {
  const LumenFieldProfile({
    required this.fieldKey,
    required this.fieldLabel,
    required this.fieldType,
    required this.filledCount,
    required this.missingCount,
    required this.uniqueCount,
    required this.topValues,
    this.minNumber,
    this.maxNumber,
    this.avgNumber,
  });

  final String fieldKey;
  final String fieldLabel;
  final LumenFieldType fieldType;
  final int filledCount;
  final int missingCount;
  final int uniqueCount;
  final List<({String value, int count})> topValues;
  final double? minNumber;
  final double? maxNumber;
  final double? avgNumber;
}

class LumenCollectionProfile {
  const LumenCollectionProfile({
    required this.collectionId,
    required this.collectionName,
    required this.totalRecords,
    required this.syntheticCount,
    required this.fields,
  });

  final String collectionId;
  final String collectionName;
  final int totalRecords;
  final int syntheticCount;
  final List<LumenFieldProfile> fields;
}

/// Knowledge graph layout, Graph Review (suggested links, duplicates, gaps),
/// Studio Dreaming discovery, and Analyze dataset profiling.
class LumenGraphService {
  const LumenGraphService();

  LumenGraphProjection buildProjection(
    LumenProjectSnapshot snapshot, {
    String? collectionFilterId,
    String searchQuery = '',
  }) {
    final collectionsById = {for (final c in snapshot.collections) c.id: c};
    final query = searchQuery.trim().toLowerCase();
    final filtered = snapshot.records.where((r) {
      if (r.deleted) return false;
      if (collectionFilterId != null && r.collectionId != collectionFilterId) {
        return false;
      }
      if (query.isNotEmpty) {
        final title = r.titleFor(collectionsById[r.collectionId]).toLowerCase();
        return title.contains(query) ||
            r.tags.any((t) => t.toLowerCase().contains(query));
      }
      return true;
    }).toList();

    final recordById = {for (final r in filtered) r.id: r};
    final titleToRecordId = <String, String>{};
    for (final r in filtered) {
      final title = r.titleFor(collectionsById[r.collectionId]).toLowerCase();
      titleToRecordId.putIfAbsent(title, () => r.id);
    }

    final edges = <LumenGraphEdge>[];
    final seenEdge = <String>{};
    final degree = <String, int>{};

    void addEdge(
      String src,
      String tgt,
      String label,
      String kind, {
      String? relationshipId,
    }) {
      if (src == tgt ||
          !recordById.containsKey(src) ||
          !recordById.containsKey(tgt)) {
        return;
      }
      final pair = '$src->$tgt:$kind:$label';
      if (!seenEdge.add(pair)) return;
      edges.add(
        LumenGraphEdge(
          sourceId: src,
          targetId: tgt,
          label: label,
          kind: kind,
          relationshipId: relationshipId,
        ),
      );
      degree[src] = (degree[src] ?? 0) + 1;
      degree[tgt] = (degree[tgt] ?? 0) + 1;
    }

    for (final rel in snapshot.relationships) {
      if (!rel.removed) {
        addEdge(
          rel.sourceId,
          rel.targetId,
          rel.label,
          'direct',
          relationshipId: rel.id,
        );
      }
    }

    for (final rec in filtered) {
      final col = collectionsById[rec.collectionId];
      if (col == null) continue;
      for (final field in col.fields) {
        final value = rec.data[field.key];
        if (value is! String || value.isEmpty) continue;
        if (field.type == LumenFieldType.relation) {
          for (final targetId in value.split(',').map((s) => s.trim())) {
            addEdge(rec.id, targetId, field.label, 'relation');
          }
        } else if (field.type == LumenFieldType.text ||
            field.type == LumenFieldType.longtext) {
          for (final wikiTitle in extractWikilinks(value)) {
            final targetId = titleToRecordId[wikiTitle.toLowerCase()];
            if (targetId != null) {
              addEdge(rec.id, targetId, 'mentions', 'wikilink');
            }
          }
        }
      }
    }

    // Deterministic clustered circular/force-relaxed layout grouped by collection.
    final areaCounts = <String, int>{};
    final byCollection = <String, List<LumenRecord>>{};
    for (final r in filtered) {
      final colName = collectionsById[r.collectionId]?.name ?? r.collectionId;
      areaCounts[colName] = (areaCounts[colName] ?? 0) + 1;
      byCollection.putIfAbsent(r.collectionId, () => []).add(r);
    }

    final positions = <String, ({double x, double y})>{};
    final groups = byCollection.entries.toList();
    final groupCount = max(1, groups.length);
    for (var g = 0; g < groups.length; g++) {
      final angle = (2 * pi * g) / groupCount;
      final cx = groupCount == 1 ? 360.0 : 360.0 + cos(angle) * 180.0;
      final cy = groupCount == 1 ? 260.0 : 260.0 + sin(angle) * 140.0;
      final items = groups[g].value;
      final ringRadius = min<double>(145, 72 + items.length * 14);
      for (var i = 0; i < items.length; i++) {
        final a = (pi / 4) + (2 * pi * i) / max(1, items.length);
        final r = items.length == 1 ? 0.0 : ringRadius;
        positions[items[i].id] = (x: cx + cos(a) * r, y: cy + sin(a) * r);
      }
    }

    final nodes = [
      for (final rec in filtered)
        LumenGraphNode(
          id: rec.id,
          collectionId: rec.collectionId,
          collectionName:
              collectionsById[rec.collectionId]?.name ?? rec.collectionId,
          title: rec.titleFor(collectionsById[rec.collectionId]),
          x: positions[rec.id]!.x,
          y: positions[rec.id]!.y,
          degree: degree[rec.id] ?? 0,
          synthetic: rec.synthetic,
        ),
    ];
    return LumenGraphProjection(
      nodes: nodes,
      edges: edges,
      areaCounts: areaCounts,
    );
  }

  /// Computes Graph Review suggestions: suggested links, potential duplicates,
  /// and unlinked orphan gaps (matching `tutur3u/lumen/src/review/`).
  List<LumenReviewSuggestion> computeReview(
    LumenProjectSnapshot snapshot, {
    String? collectionFilterId,
  }) {
    final projection = buildProjection(
      snapshot,
      collectionFilterId: collectionFilterId,
    );
    final dismissed = snapshot.settings.dismissedReviewKeys.toSet();
    final collectionsById = {for (final c in snapshot.collections) c.id: c};
    final active = snapshot.records
        .where(
          (r) =>
              !r.deleted &&
              (collectionFilterId == null ||
                  r.collectionId == collectionFilterId),
        )
        .take(250)
        .toList();

    final connectedPairs = <String>{};
    for (final edge in projection.edges) {
      connectedPairs
        ..add('${edge.sourceId}|${edge.targetId}')
        ..add('${edge.targetId}|${edge.sourceId}');
    }
    for (final rel in snapshot.relationships) {
      if (rel.removed) {
        connectedPairs
          ..add('${rel.sourceId}|${rel.targetId}')
          ..add('${rel.targetId}|${rel.sourceId}');
      }
    }

    final tokenSets = <String, Set<String>>{};
    for (final r in active) {
      final text = r.data.values.map((v) => '$v').join(' ');
      tokenSets[r.id] = LumenRetrievalService.tokenize(text).toSet();
    }

    final suggestions = <LumenReviewSuggestion>[];

    for (var i = 0; i < active.length; i++) {
      final a = active[i];
      final aCol = collectionsById[a.collectionId];
      final aTitle = a.titleFor(aCol);
      for (var j = i + 1; j < active.length; j++) {
        final b = active[j];
        if (a.synthetic != b.synthetic) continue;
        final bCol = collectionsById[b.collectionId];
        final bTitle = b.titleFor(bCol);

        // Potential duplicate within same collection.
        if (a.collectionId == b.collectionId &&
            aTitle.toLowerCase() == bTitle.toLowerCase()) {
          final key = 'dup:${a.id}:${b.id}';
          if (!dismissed.contains(key)) {
            suggestions.add(
              LumenReviewSuggestion(
                key: key,
                kind: LumenReviewSuggestionKind.duplicate,
                leftRecordId: a.id,
                leftTitle: aTitle,
                rightRecordId: b.id,
                rightTitle: bTitle,
                reason: 'Identical title in ${aCol?.name ?? a.collectionId}',
                strength: 0.95,
              ),
            );
          }
          continue;
        }

        if (connectedPairs.contains('${a.id}|${b.id}')) continue;

        final sharedTags = a.tags
            .where((t) => b.tags.contains(t))
            .toList(growable: false);
        final aTokens = tokenSets[a.id] ?? const {};
        final bTokens = tokenSets[b.id] ?? const {};
        final sharedTokens = aTokens.intersection(bTokens);
        final jaccard = (aTokens.isEmpty || bTokens.isEmpty)
            ? 0
            : sharedTokens.length / aTokens.union(bTokens).length;

        if (sharedTags.isNotEmpty ||
            (sharedTokens.length >= 3 && jaccard >= 0.2)) {
          final key = 'link:${a.id}:${b.id}';
          if (!dismissed.contains(key)) {
            final reason = sharedTags.isNotEmpty
                ? 'Shared tags: ${sharedTags.take(3).join(', ')}'
                : 'Shared terms: ${sharedTokens.take(4).join(', ')}';
            suggestions.add(
              LumenReviewSuggestion(
                key: key,
                kind: LumenReviewSuggestionKind.connect,
                leftRecordId: a.id,
                leftTitle: aTitle,
                rightRecordId: b.id,
                rightTitle: bTitle,
                reason: reason,
                strength: sharedTags.isNotEmpty
                    ? min(0.92, 0.7 + sharedTags.length * 0.1)
                    : min(0.85, 0.45 + jaccard),
                suggestedLabel: sharedTags.isNotEmpty
                    ? sharedTags.first
                    : 'related',
              ),
            );
          }
        }
      }
    }

    // Gaps: records with zero links when collection has >= 2 records.
    if (projection.nodes.length >= 2) {
      for (final node in projection.nodes.where((n) => n.degree == 0)) {
        final key = 'gap:${node.id}';
        if (!dismissed.contains(key)) {
          suggestions.add(
            LumenReviewSuggestion(
              key: key,
              kind: LumenReviewSuggestionKind.gap,
              leftRecordId: node.id,
              leftTitle: node.title,
              reason: 'Unconnected record in ${node.collectionName}',
              strength: 0.5,
            ),
          );
        }
      }
    }

    suggestions.sort((a, b) => b.strength.compareTo(a.strength));
    return suggestions.take(50).toList(growable: false);
  }

  /// Profiles a collection's visible rows (Analyze panel): missing values,
  /// repeated values, and numeric distributions.
  LumenCollectionProfile profileCollection(
    LumenCollection collection,
    List<LumenRecord> records,
  ) {
    final active = records.where((r) => !r.deleted).toList();
    final profiles = <LumenFieldProfile>[];

    for (final field in collection.fields) {
      var filled = 0;
      final counts = <String, int>{};
      final numbers = <double>[];

      for (final r in active) {
        final value = r.data[field.key];
        final isMissing =
            value == null || (value is String && value.trim().isEmpty);
        if (isMissing) continue;
        filled++;
        final label = '$value'.trim();
        counts[label] = (counts[label] ?? 0) + 1;
        if (field.type == LumenFieldType.number) {
          final parsed = value is num
              ? value.toDouble()
              : double.tryParse(label);
          if (parsed != null && parsed.isFinite) numbers.add(parsed);
        }
      }

      final sortedCounts = counts.entries.toList()
        ..sort((a, b) => b.value.compareTo(a.value));
      double? minNum;
      double? maxNum;
      double? avgNum;
      if (numbers.isNotEmpty) {
        numbers.sort();
        minNum = numbers.first;
        maxNum = numbers.last;
        avgNum = numbers.reduce((a, b) => a + b) / numbers.length;
      }

      profiles.add(
        LumenFieldProfile(
          fieldKey: field.key,
          fieldLabel: field.label,
          fieldType: field.type,
          filledCount: filled,
          missingCount: active.length - filled,
          uniqueCount: counts.length,
          topValues: [
            for (final e in sortedCounts.take(5))
              (value: e.key, count: e.value),
          ],
          minNumber: minNum,
          maxNumber: maxNum,
          avgNumber: avgNum,
        ),
      );
    }

    return LumenCollectionProfile(
      collectionId: collection.id,
      collectionName: collection.name,
      totalRecords: active.length,
      syntheticCount: active.where((r) => r.synthetic).length,
      fields: profiles,
    );
  }
}
