part of 'lumen_store.dart';

/// Workspace secondary persistence methods (chat threads, Studio entries,
/// usage/audit/log ledgers, retention pruning, and settings).
extension LumenStoreWorkspace on LumenStore {
  Future<void> saveThreads(
    String projectId,
    List<LumenChatThread> threads,
  ) async {
    await _putJson(_pKey(projectId, 'threads'), [
      for (final t in threads) t.toJson(),
    ]);
  }

  Future<LumenStudioEntry> upsertStudioEntry(
    String projectId, {
    required LumenStudioKind kind,
    required String title,
    required String body,
    String? id,
  }) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    final list = _readList(
      _pKey(projectId, 'studio'),
    ).map(LumenStudioEntry.fromJson).toList();
    final cleanTitle = _redactor.redact(title.trim());
    final cleanBody = _redactor.redact(body.trim());
    final existingIdx = id == null
        ? -1
        : list.indexWhere((entry) => entry.id == id);
    final LumenStudioEntry saved;
    if (existingIdx >= 0) {
      saved = list[existingIdx].copyWith(
        title: cleanTitle,
        body: cleanBody,
        updatedAt: now,
      );
      list[existingIdx] = saved;
      // Mirrors STUDIO_MIGRATION's studio_revoke_edit trigger: editing a
      // Studio entry revokes its selection from existing chat threads.
      final threads = _readList(_pKey(projectId, 'threads'))
          .map(LumenChatThread.fromJson)
          .map(
            (t) => t.selectedStudioEntryIds.contains(saved.id)
                ? t.copyWith(
                    selectedStudioEntryIds: t.selectedStudioEntryIds
                        .where((eid) => eid != saved.id)
                        .toList(),
                  )
                : t,
          )
          .toList();
      await saveThreads(projectId, threads);
    } else {
      saved = LumenStudioEntry(
        id: 'stu_${LumenStore.newId()}',
        kind: kind,
        title: cleanTitle,
        body: cleanBody,
        createdAt: now,
        updatedAt: now,
      );
      list.insert(0, saved);
    }
    await _putJson(_pKey(projectId, 'studio'), [
      for (final s in list) s.toJson(),
    ]);
    return saved;
  }

  Future<void> deleteStudioEntry(String projectId, String entryId) async {
    final list = _readList(
      _pKey(projectId, 'studio'),
    ).map(LumenStudioEntry.fromJson).where((s) => s.id != entryId).toList();
    await _putJson(_pKey(projectId, 'studio'), [
      for (final s in list) s.toJson(),
    ]);
    final threads = _readList(_pKey(projectId, 'threads'))
        .map(LumenChatThread.fromJson)
        .map(
          (t) => t.copyWith(
            selectedStudioEntryIds: t.selectedStudioEntryIds
                .where((id) => id != entryId)
                .toList(),
          ),
        )
        .toList();
    await saveThreads(projectId, threads);
  }

  Future<void> appendUsage(String projectId, LumenUsageEntry entry) async {
    final list = _readList(
      _pKey(projectId, 'usage'),
    ).map(LumenUsageEntry.fromJson).toList()..insert(0, entry);
    await _putJson(_pKey(projectId, 'usage'), [
      for (final u in list.take(5000)) u.toJson(),
    ]);
  }

  Future<void> appendAudit(
    String projectId, {
    required String actor,
    required String action,
    required String outcome,
    String? entity,
  }) async {
    final list =
        _readList(
          _pKey(projectId, 'audit'),
        ).map(LumenAuditEntry.fromJson).toList()..insert(
          0,
          LumenAuditEntry(
            id: 'aud_${LumenStore.newId()}',
            timestamp: DateTime.now().millisecondsSinceEpoch,
            actor: actor,
            action: action,
            outcome: _redactor.redact(outcome),
            entity: entity,
          ),
        );
    await _putJson(_pKey(projectId, 'audit'), [
      for (final a in list.take(5000)) a.toJson(),
    ]);
  }

  Future<void> appendLog(
    String projectId, {
    required String level,
    required String source,
    required String event,
    required String message,
  }) async {
    final list =
        _readList(_pKey(projectId, 'logs')).map(LumenLogEntry.fromJson).toList()
          ..insert(
            0,
            LumenLogEntry(
              id: 'log_${LumenStore.newId()}',
              timestamp: DateTime.now().millisecondsSinceEpoch,
              level: level,
              source: source,
              event: event,
              message: _redactor.redact(message),
            ),
          );
    final bounded = list.take(LumenLimits.maxLogEntries).toList();
    await _putJson(_pKey(projectId, 'logs'), [
      for (final l in bounded) l.toJson(),
    ]);
  }

  Future<void> clearLogs(String projectId) async {
    await _putJson(_pKey(projectId, 'logs'), const <Object>[]);
    await appendAudit(
      projectId,
      actor: 'user',
      action: 'logs.clear',
      outcome: 'ok',
    );
  }

  Future<int> pruneRetention(String projectId, {required int keepDays}) async {
    final cutoff =
        DateTime.now().millisecondsSinceEpoch - keepDays * 24 * 3600 * 1000;
    final logs = _readList(
      _pKey(projectId, 'logs'),
    ).map(LumenLogEntry.fromJson).toList();
    final kept = logs.where((l) => l.timestamp >= cutoff).toList();
    final removed = logs.length - kept.length;
    await _putJson(_pKey(projectId, 'logs'), [
      for (final l in kept) l.toJson(),
    ]);
    await appendAudit(
      projectId,
      actor: 'user',
      action: 'retention.prune',
      outcome: 'removed=$removed',
    );
    return removed;
  }

  Future<void> saveSettings(String projectId, LumenSettings settings) async {
    await _putJson(_pKey(projectId, 'settings'), settings.toJson());
  }
}
