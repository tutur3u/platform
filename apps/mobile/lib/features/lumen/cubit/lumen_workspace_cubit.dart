import 'dart:async';

import 'package:bloc/bloc.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_state.dart';
import 'package:mobile/features/lumen/data/lumen_data_transfer.dart';
import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/models/lumen_workspace_models.dart';
import 'package:mobile/features/lumen/security/lumen_redactor.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';
import 'package:mobile/features/lumen/security/lumen_url_guard.dart';
import 'package:mobile/features/lumen/services/lumen_ai_service.dart';
import 'package:mobile/features/lumen/services/lumen_graph_service.dart';
import 'package:mobile/features/lumen/services/lumen_retrieval_service.dart';

part 'lumen_workspace_cubit_ai.dart';

/// Main state controller for Lumen's local-first workspace.
class LumenWorkspaceCubit extends Cubit<LumenWorkspaceState> {
  LumenWorkspaceCubit({
    Future<LumenStore> Function()? storeOpener,
    LumenSecretStore? secretStore,
    LumenAiService? aiService,
    LumenDataTransfer? dataTransfer,
    LumenGraphService? graphService,
    LumenRetrievalService? retrievalService,
  }) : _storeOpener = storeOpener ?? LumenStore.open,
       _secretStore = secretStore ?? LumenSecretStore(),
       _dataTransfer = dataTransfer ?? LumenDataTransfer(),
       _graphService = graphService ?? const LumenGraphService(),
       _retrievalService = retrievalService ?? const LumenRetrievalService(),
       super(const LumenWorkspaceState()) {
    _aiService = aiService ?? LumenAiService(secretStore: _secretStore);
    _ownsAiService = aiService == null;
  }

  final Future<LumenStore> Function() _storeOpener;
  final LumenSecretStore _secretStore;
  late final LumenAiService _aiService;
  late final bool _ownsAiService;
  final LumenDataTransfer _dataTransfer;
  final LumenGraphService _graphService;
  final LumenRetrievalService _retrievalService;

  LumenStore? _store;
  Future<void>? _initFuture;

  LumenGraphService get graphService => _graphService;
  LumenDataTransfer get dataTransfer => _dataTransfer;

  void _emitState(LumenWorkspaceState next) {
    if (!isClosed) emit(next);
  }

  void _setBusy(bool busy) {
    if (!isClosed) emit(state.copyWith(busy: busy, clearError: busy));
  }

  void _setError(String message) {
    if (!isClosed) emit(state.copyWith(errorMessage: message));
  }

  Future<void> ensureInitialized() {
    if (state.status == LumenWorkspaceStatus.ready && _store != null) {
      return Future<void>.value();
    }
    return _initFuture ??= _initialize();
  }

  Future<void> _initialize() async {
    emit(
      state.copyWith(status: LumenWorkspaceStatus.loading, clearError: true),
    );
    try {
      _store ??= await _storeOpener();
      await _reloadState();
    } on Object catch (error) {
      _initFuture = null;
      if (!isClosed) {
        emit(
          state.copyWith(
            status: LumenWorkspaceStatus.error,
            errorMessage: LumenRedactor.instance.redact('$error'),
          ),
        );
      }
    }
  }

  LumenProjectSnapshot get currentSnapshot => LumenProjectSnapshot(
    collections: state.collections,
    records: state.records,
    relationships: state.relationships,
    threads: state.threads,
    studioEntries: state.studioEntries,
    usage: state.usage,
    audit: state.audit,
    logs: state.logs,
    settings: state.settings,
  );

  Future<void> _reloadState({String? lastUndoRecordId}) async {
    final store = _store;
    if (store == null || isClosed) return;
    final projects = store.listProjects();
    final activeId = store.activeProjectId();
    final snap = store.loadSnapshot(activeId);
    var keys = state.providerKeys;
    try {
      keys = await _secretStore.listStatus();
    } on Object {
      // Keep status non-fatal if keychain is locked during startup.
    }
    if (isClosed) return;
    emit(
      state.copyWith(
        status: LumenWorkspaceStatus.ready,
        projects: projects,
        activeProjectId: activeId,
        collections: snap.collections,
        records: snap.records,
        relationships: snap.relationships,
        threads: snap.threads,
        studioEntries: snap.studioEntries,
        usage: snap.usage,
        audit: snap.audit,
        logs: snap.logs,
        settings: snap.settings,
        providerKeys: keys,
        lastUndoRecordId: lastUndoRecordId,
        clearError: true,
      ),
    );
  }

  Future<void> switchProject(String projectId) async {
    await ensureInitialized();
    await _store!.setActiveProject(projectId);
    await _reloadState();
  }

  Future<LumenProject> createProject({
    required String workspaceName,
    required String name,
  }) async {
    await ensureInitialized();
    final created = await _store!.createProject(
      workspaceName: workspaceName,
      name: name,
    );
    await _reloadState();
    return created;
  }

  Future<void> renameActiveProject({
    required String workspaceName,
    required String name,
  }) async {
    await ensureInitialized();
    await _store!.renameProject(
      state.activeProjectId,
      workspaceName: workspaceName,
      name: name,
    );
    await _reloadState();
  }

  Future<LumenCollection> createDataset({
    required String name,
    required List<LumenField> fields,
    String? icon,
  }) async {
    await ensureInitialized();
    final created = await _store!.createCollection(
      state.activeProjectId,
      name: name,
      fields: fields,
      icon: icon,
    );
    await _store!.appendLog(
      state.activeProjectId,
      level: 'info',
      source: 'data',
      event: 'collection.created',
      message: 'Created dataset "${created.name}" (${fields.length} fields).',
    );
    await _reloadState();
    return created;
  }

  Future<void> updateCollection(LumenCollection collection) async {
    await ensureInitialized();
    await _store!.updateCollection(state.activeProjectId, collection);
    await _reloadState();
  }

  Future<void> deleteCollection(String collectionId) async {
    await ensureInitialized();
    await _store!.deleteCollection(state.activeProjectId, collectionId);
    await _reloadState();
  }

  Future<LumenRecord> addRecord({
    required String collectionId,
    required Map<String, dynamic> data,
    bool synthetic = false,
  }) async {
    await ensureInitialized();
    final rec = await _store!.createRecord(
      state.activeProjectId,
      collectionId: collectionId,
      data: data,
      synthetic: synthetic,
    );
    await _reloadState();
    return rec;
  }

  Future<void> updateRecord(
    String recordId,
    Map<String, dynamic> data, {
    String reason = 'edit',
  }) async {
    await ensureInitialized();
    await _store!.updateRecord(
      state.activeProjectId,
      recordId,
      data,
      reason: reason,
    );
    await _reloadState();
  }

  Future<void> deleteRecord(String recordId) async {
    await ensureInitialized();
    await _store!.setRecordDeleted(
      state.activeProjectId,
      recordId,
      deleted: true,
    );
    await _reloadState(lastUndoRecordId: recordId);
  }

  Future<void> undoLastDelete() async {
    final id = state.lastUndoRecordId;
    if (id == null) return;
    await ensureInitialized();
    await _store!.setRecordDeleted(state.activeProjectId, id, deleted: false);
    await _reloadState();
    emit(state.copyWith(clearUndo: true));
  }

  Future<LumenRecord?> duplicateRecord(String recordId) async {
    final existing = state.recordById(recordId);
    if (existing == null) return null;
    final copyData = Map<String, dynamic>.from(existing.data);
    final col = state.collectionById(existing.collectionId);
    final titleKey = col?.titleField?.key;
    if (titleKey != null && copyData[titleKey] is String) {
      copyData[titleKey] = '${copyData[titleKey]} (copy)';
    }
    return await addRecord(
      collectionId: existing.collectionId,
      data: copyData,
      synthetic: existing.synthetic,
    );
  }

  Future<void> linkRecords({
    required String sourceId,
    required String targetId,
    required String label,
    LumenRelationshipOrigin origin = LumenRelationshipOrigin.user,
    String? originRef,
  }) async {
    await ensureInitialized();
    await _store!.createRelationship(
      state.activeProjectId,
      sourceId: sourceId,
      targetId: targetId,
      label: label,
      origin: origin,
      originRef: originRef,
    );
    await _reloadState();
  }

  Future<void> removeRelationship(String relationshipId) async {
    await ensureInitialized();
    await _store!.removeRelationship(state.activeProjectId, relationshipId);
    await _reloadState();
  }

  Future<void> updateSettings(LumenSettings settings) async {
    await ensureInitialized();
    await _store!.saveSettings(state.activeProjectId, settings);
    await _reloadState();
  }

  Future<void> addProviderKey({
    required String providerId,
    required String label,
    required String secretValue,
  }) async {
    await ensureInitialized();
    await _secretStore.addKey(
      providerId: providerId,
      label: label,
      secretValue: secretValue,
    );
    await _store!.appendAudit(
      state.activeProjectId,
      actor: 'user',
      action: 'keys.add',
      outcome: 'ok',
      entity: providerId,
    );
    await _reloadState();
  }

  Future<void> selectProviderKeySlot({
    required String providerId,
    required String? slotId,
  }) async {
    await ensureInitialized();
    await _secretStore.selectActiveSlot(providerId: providerId, slotId: slotId);
    await _reloadState();
  }

  Future<void> removeProviderKey({
    required String providerId,
    required String slotId,
  }) async {
    await ensureInitialized();
    await _secretStore.removeKey(providerId: providerId, slotId: slotId);
    await _store!.appendAudit(
      state.activeProjectId,
      actor: 'user',
      action: 'keys.remove',
      outcome: 'ok',
      entity: providerId,
    );
    await _reloadState();
  }

  Future<void> resetProviderKeySlots() async {
    await ensureInitialized();
    await _secretStore.resetSlotMetadata();
    await _store!.appendAudit(
      state.activeProjectId,
      actor: 'user',
      action: 'keys.reset',
      outcome: 'ok',
    );
    await _reloadState();
  }

  Future<String> exportProjectJson() async {
    await ensureInitialized();
    return _dataTransfer.exportJsonSnapshot(currentSnapshot);
  }

  Future<LumenImportSummary> importProjectJson(String rawJson) async {
    await ensureInitialized();
    final summary = await _dataTransfer.importJsonSnapshot(
      _store!,
      state.activeProjectId,
      rawJson,
    );
    await _store!.appendAudit(
      state.activeProjectId,
      actor: 'user',
      action: 'data.import_json',
      outcome: 'collections=${summary.collections},records=${summary.records}',
    );
    await _reloadState();
    return summary;
  }

  Future<LumenImportSummary> importCollectionCsv(
    LumenCollection collection,
    String csvText,
  ) async {
    await ensureInitialized();
    final summary = await _dataTransfer.importCsvRows(
      _store!,
      state.activeProjectId,
      collection,
      csvText,
      currentSnapshot,
    );
    await _reloadState();
    return summary;
  }

  Future<String> createEncryptedBackup(String passphrase) async {
    await ensureInitialized();
    final payload = await _dataTransfer.createEncryptedBackup(
      currentSnapshot,
      passphrase: passphrase,
    );
    await _store!.appendAudit(
      state.activeProjectId,
      actor: 'user',
      action: 'backup.create',
      outcome: 'ok',
    );
    await _reloadState();
    return payload;
  }

  Future<LumenImportSummary> restoreEncryptedBackup(
    String rawEnvelope,
    String passphrase,
  ) async {
    await ensureInitialized();
    final decryptedJson = await _dataTransfer.decryptEncryptedBackup(
      rawEnvelope,
      passphrase: passphrase,
    );
    return await importProjectJson(decryptedJson);
  }

  Future<void> clearLogs() async {
    await ensureInitialized();
    await _store!.clearLogs(state.activeProjectId);
    await _reloadState();
  }

  Future<int> pruneRetention(int keepDays) async {
    await ensureInitialized();
    final removed = await _store!.pruneRetention(
      state.activeProjectId,
      keepDays: keepDays,
    );
    await _reloadState();
    return removed;
  }

  /// Loads a starter research scenario (Notes + Tasks + Contacts + wikilinks)
  /// so first-time users can explore Data, Graph, Review, and Chat offline.
  Future<void> loadStarterScenario() async {
    await ensureInitialized();
    final note1 = await _store!.createRecord(
      state.activeProjectId,
      collectionId: 'default-notes',
      data: const {
        'title': 'Local-First Architecture',
        'body':
            'Keep structured records in encrypted local storage. Connect to '
            '[[AI Provider Custody]] and [[Launch Checklist]].',
        'tags': 'architecture,local-first',
      },
    );
    final note2 = await _store!.createRecord(
      state.activeProjectId,
      collectionId: 'default-notes',
      data: const {
        'title': 'AI Provider Custody',
        'body':
            'Store BYOK keys strictly in OS Keychain. Supports OpenAI, '
            'Anthropic, Gemini, Tuturuuu AI Studio, Ollama, and LM Studio.',
        'tags': 'security,local-first',
      },
    );
    await _store!.createRecord(
      state.activeProjectId,
      collectionId: 'default-tasks',
      data: const {
        'title': 'Launch Checklist',
        'details':
            'Verify [[Local-First Architecture]] and run retrieval benchmark.',
        'priority': 'high',
        'done': false,
      },
    );
    await _store!.createRecord(
      state.activeProjectId,
      collectionId: 'default-contacts',
      data: const {
        'name': 'Lumen Research Team',
        'email': 'research@example.invalid',
        'organisation': 'Tuturuuu',
        'note': 'Working on [[Local-First Architecture]].',
      },
    );
    await _store!.createRelationship(
      state.activeProjectId,
      sourceId: note1.id,
      targetId: note2.id,
      label: 'depends on',
    );
    await _reloadState();
  }

  @override
  Future<void> close() async {
    if (_ownsAiService) _aiService.dispose();
    await _store?.close();
    return await super.close();
  }
}
