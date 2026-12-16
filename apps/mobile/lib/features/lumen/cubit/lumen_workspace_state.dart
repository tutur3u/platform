import 'package:equatable/equatable.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/models/lumen_workspace_models.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';
import 'package:mobile/features/lumen/services/lumen_ai_service.dart';
import 'package:mobile/features/lumen/services/lumen_retrieval_service.dart';

enum LumenWorkspaceStatus { initial, loading, ready, error }

class LumenWorkspaceState extends Equatable {
  const LumenWorkspaceState({
    this.status = LumenWorkspaceStatus.initial,
    this.projects = const [],
    this.activeProjectId = LumenProject.defaultId,
    this.collections = const [],
    this.records = const [],
    this.relationships = const [],
    this.threads = const [],
    this.studioEntries = const [],
    this.usage = const [],
    this.audit = const [],
    this.logs = const [],
    this.settings = const LumenSettings(),
    this.providerKeys = const [],
    this.localProbes = const {},
    this.benchmarks = const [],
    this.busy = false,
    this.errorMessage,
    this.lastUndoRecordId,
  });

  final LumenWorkspaceStatus status;
  final List<LumenProject> projects;
  final String activeProjectId;
  final List<LumenCollection> collections;
  final List<LumenRecord> records;
  final List<LumenRelationship> relationships;
  final List<LumenChatThread> threads;
  final List<LumenStudioEntry> studioEntries;
  final List<LumenUsageEntry> usage;
  final List<LumenAuditEntry> audit;
  final List<LumenLogEntry> logs;
  final LumenSettings settings;
  final List<LumenProviderKeyStatus> providerKeys;
  final Map<String, LumenLocalProbeResult> localProbes;
  final List<LumenBenchmarkResult> benchmarks;
  final bool busy;
  final String? errorMessage;
  final String? lastUndoRecordId;

  LumenProject? get activeProject =>
      projects.where((p) => p.id == activeProjectId).firstOrNull ??
      projects.firstOrNull;

  LumenCollection? collectionById(String id) =>
      collections.where((c) => c.id == id).firstOrNull;

  List<LumenRecord> recordsForCollection(String collectionId) => records
      .where((r) => !r.deleted && r.collectionId == collectionId)
      .toList(growable: false);

  LumenRecord? recordById(String id) =>
      records.where((r) => !r.deleted && r.id == id).firstOrNull;

  double get monthlySpendUsd {
    final now = DateTime.now();
    final monthStart = DateTime(now.year, now.month).millisecondsSinceEpoch;
    return usage
        .where((u) => u.timestamp >= monthStart)
        .fold(0, (sum, u) => sum + u.costUsd);
  }

  LumenWorkspaceState copyWith({
    LumenWorkspaceStatus? status,
    List<LumenProject>? projects,
    String? activeProjectId,
    List<LumenCollection>? collections,
    List<LumenRecord>? records,
    List<LumenRelationship>? relationships,
    List<LumenChatThread>? threads,
    List<LumenStudioEntry>? studioEntries,
    List<LumenUsageEntry>? usage,
    List<LumenAuditEntry>? audit,
    List<LumenLogEntry>? logs,
    LumenSettings? settings,
    List<LumenProviderKeyStatus>? providerKeys,
    Map<String, LumenLocalProbeResult>? localProbes,
    List<LumenBenchmarkResult>? benchmarks,
    bool? busy,
    String? errorMessage,
    bool clearError = false,
    String? lastUndoRecordId,
    bool clearUndo = false,
  }) => LumenWorkspaceState(
    status: status ?? this.status,
    projects: projects ?? this.projects,
    activeProjectId: activeProjectId ?? this.activeProjectId,
    collections: collections ?? this.collections,
    records: records ?? this.records,
    relationships: relationships ?? this.relationships,
    threads: threads ?? this.threads,
    studioEntries: studioEntries ?? this.studioEntries,
    usage: usage ?? this.usage,
    audit: audit ?? this.audit,
    logs: logs ?? this.logs,
    settings: settings ?? this.settings,
    providerKeys: providerKeys ?? this.providerKeys,
    localProbes: localProbes ?? this.localProbes,
    benchmarks: benchmarks ?? this.benchmarks,
    busy: busy ?? this.busy,
    errorMessage: clearError ? null : (errorMessage ?? this.errorMessage),
    lastUndoRecordId: clearUndo
        ? null
        : (lastUndoRecordId ?? this.lastUndoRecordId),
  );

  @override
  List<Object?> get props => [
    status,
    projects,
    activeProjectId,
    collections,
    records,
    relationships,
    threads,
    studioEntries,
    usage,
    audit,
    logs,
    settings,
    providerKeys,
    localProbes,
    benchmarks,
    busy,
    errorMessage,
    lastUndoRecordId,
  ];
}
