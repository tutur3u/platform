part of 'lumen_workspace_cubit.dart';

/// AI generation, record-scoped Chat, Action Plans, Learning proposals,
/// Studio, Graph Review, local model probing, and retrieval benchmark actions.
extension LumenWorkspaceAiActions on LumenWorkspaceCubit {
  Future<LumenGenerationResult> previewGenerate({
    required LumenCollection collection,
    required String prompt,
    required int count,
    required String provider,
    required String model,
    String locale = 'en',
  }) async {
    await ensureInitialized();
    _setBusy(true);
    try {
      final result = await _aiService.generateRecords(
        collection: collection,
        prompt: prompt,
        count: count,
        provider: provider,
        model: model,
        settings: state.settings,
        locale: locale,
      );
      await _store!.appendUsage(
        state.activeProjectId,
        LumenUsageEntry(
          id: 'use_${LumenStore.newId()}',
          timestamp: DateTime.now().millisecondsSinceEpoch,
          operation: 'generate',
          provider: result.provider,
          model: result.model,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          costUsd: result.costUsd,
          collectionId: collection.id,
        ),
      );
      await _store!.appendLog(
        state.activeProjectId,
        level: 'info',
        source: 'ai',
        event: 'generate.ok',
        message:
            'Generated ${result.records.length} record(s) for '
            '${collection.name} via ${result.provider}/${result.model}.',
      );
      await _reloadState();
      return result;
    } on Object catch (error) {
      final safeMsg = LumenRedactor.instance.redact('$error');
      await _store!.appendLog(
        state.activeProjectId,
        level: 'error',
        source: 'ai',
        event: 'generate.error',
        message: safeMsg,
      );
      await _reloadState();
      _setError(safeMsg);
      rethrow;
    } finally {
      _setBusy(false);
    }
  }

  Future<int> commitGeneratedRecords({
    required String collectionId,
    required List<Map<String, dynamic>> records,
    bool synthetic = true,
  }) async {
    await ensureInitialized();
    for (final row in records) {
      await _store!.createRecord(
        state.activeProjectId,
        collectionId: collectionId,
        data: row,
        synthetic: synthetic,
      );
    }
    await _reloadState();
    return records.length;
  }

  /// Creates a new chat thread and persists it.
  Future<LumenChatThread> createChatThread({
    String? scopedCollectionId,
    List<String> scopedRecordIds = const [],
    String? defaultTitle,
  }) async {
    await ensureInitialized();
    final now = DateTime.now().millisecondsSinceEpoch;
    final thread = LumenChatThread(
      id: 'thr_${LumenStore.newId()}',
      title: (defaultTitle != null && defaultTitle.trim().isNotEmpty)
          ? defaultTitle.trim()
          : 'New conversation',
      createdAt: now,
      updatedAt: now,
      scopedCollectionId: scopedCollectionId,
      scopedRecordIds: scopedRecordIds,
    );
    await _store!.saveThreads(state.activeProjectId, [
      thread,
      ...state.threads,
    ]);
    await _reloadState();
    return thread;
  }

  Future<void> updateChatThread(LumenChatThread updated) async {
    await ensureInitialized();
    final next = state.threads
        .map((t) => t.id == updated.id ? updated : t)
        .toList();
    await _store!.saveThreads(state.activeProjectId, next);
    await _reloadState();
  }

  Future<void> deleteChatThread(String threadId) async {
    await ensureInitialized();
    final next = state.threads.where((t) => t.id != threadId).toList();
    await _store!.saveThreads(state.activeProjectId, next);
    await _reloadState();
  }

  Future<LumenChatThread> sendChatMessage({
    required String threadId,
    required String question,
    required String provider,
    required String model,
    bool requestActionPlan = false,
  }) async {
    await ensureInitialized();
    final projectId = state.activeProjectId;
    final snapshotAtSend = currentSnapshot;
    final existing = state.threads.where((t) => t.id == threadId).firstOrNull;
    if (existing == null) throw StateError('Thread not found');
    final now = DateTime.now().millisecondsSinceEpoch;
    final redactedQuestion = LumenRedactor.instance.redact(question.trim());
    final userMsg = LumenChatMessage(
      id: 'msg_${LumenStore.newId()}',
      role: 'user',
      content: redactedQuestion,
      createdAt: now,
    );
    final nextTitle = existing.messages.isEmpty
        ? (redactedQuestion.length > 44
              ? '${redactedQuestion.substring(0, 44)}...'
              : redactedQuestion)
        : existing.title;
    final withUser = existing.copyWith(
      title: nextTitle,
      updatedAt: now,
      messages: [...existing.messages, userMsg],
    );
    await _saveThreadInProject(projectId, withUser);

    _setBusy(true);
    try {
      final reply = await _aiService.answerChat(
        snapshot: snapshotAtSend,
        thread: withUser,
        question: question.trim(),
        provider: provider,
        model: model,
        researchMode: withUser.researchMode,
        thinkingMode: withUser.thinkingMode,
        requestActionPlan: requestActionPlan,
      );
      final assistantMsg = LumenChatMessage(
        id: 'msg_${LumenStore.newId()}',
        role: 'assistant',
        content: LumenRedactor.instance.redact(reply.answer),
        createdAt: DateTime.now().millisecondsSinceEpoch,
        provider: reply.provider,
        model: reply.model,
        thinkingSummary: reply.thinkingSummary,
        citations: reply.citations,
        plan: reply.plan,
        proposals: reply.proposals,
        durationMs: reply.durationMs,
        contextCount: reply.contextCount,
      );
      final finalThread = withUser.copyWith(
        updatedAt: DateTime.now().millisecondsSinceEpoch,
        messages: [...withUser.messages, assistantMsg],
      );
      await _saveThreadInProject(projectId, finalThread);
      await _store!.appendUsage(
        projectId,
        LumenUsageEntry(
          id: 'use_${LumenStore.newId()}',
          timestamp: DateTime.now().millisecondsSinceEpoch,
          operation: withUser.researchMode ? 'research' : 'chat',
          provider: reply.provider,
          model: reply.model,
          inputTokens: reply.inputTokens,
          outputTokens: reply.outputTokens,
          costUsd: reply.costUsd,
          threadId: threadId,
        ),
      );
      await _store!.appendLog(
        projectId,
        level: 'info',
        source: 'ai',
        event: 'chat.ok',
        message:
            'Answered chat in ${reply.durationMs}ms with ${reply.contextCount} '
            'record(s) via ${reply.provider}/${reply.model}.',
      );
      await _reloadState();
      return finalThread;
    } on Object catch (error) {
      final safeMsg = LumenRedactor.instance.redact('$error');
      await _store!.appendLog(
        projectId,
        level: 'error',
        source: 'ai',
        event: 'chat.error',
        message: safeMsg,
      );
      await _reloadState();
      _setError(safeMsg);
      rethrow;
    } finally {
      _setBusy(false);
    }
  }

  Future<void> _saveThreadInProject(
    String projectId,
    LumenChatThread updated,
  ) async {
    final currentThreads = _store!.loadSnapshot(projectId).threads;
    final next = currentThreads
        .map((t) => t.id == updated.id ? updated : t)
        .toList();
    await _store!.saveThreads(projectId, next);
    if (projectId == state.activeProjectId) {
      await _reloadState();
    }
  }

  /// Applies an AI Action Plan after explicit user confirmation and records
  /// created IDs so the user can undo cleanly.
  Future<void> applyChatPlan(String threadId, String messageId) async {
    await ensureInitialized();
    final thread = state.threads.where((t) => t.id == threadId).firstOrNull;
    if (thread == null) return;
    final msg = thread.messages.where((m) => m.id == messageId).firstOrNull;
    final plan = msg?.plan;
    if (msg == null || plan == null || plan.status != 'pending') return;

    final createdRecs = <String>[];
    final createdRels = <String>[];
    for (final step in plan.steps) {
      if (step.kind == 'create_record' && step.collectionId != null) {
        final rec = await _store!.createRecord(
          state.activeProjectId,
          collectionId: step.collectionId!,
          data: step.recordData,
        );
        createdRecs.add(rec.id);
      } else if (step.kind == 'link_records' &&
          step.sourceRecordId != null &&
          step.targetRecordId != null) {
        final rel = await _store!.createRelationship(
          state.activeProjectId,
          sourceId: step.sourceRecordId!,
          targetId: step.targetRecordId!,
          label: step.linkLabel ?? 'related',
          origin: LumenRelationshipOrigin.plan,
          originRef: plan.id,
        );
        createdRels.add(rel.id);
      }
    }
    final nextPlan = plan.copyWith(
      status: 'applied',
      createdRecordIds: createdRecs,
      createdRelationshipIds: createdRels,
    );
    await updateChatThread(
      thread.copyWith(
        messages: thread.messages
            .map((m) => m.id == messageId ? m.copyWith(plan: nextPlan) : m)
            .toList(),
      ),
    );
    await _reloadState();
  }

  Future<void> undoChatPlan(String threadId, String messageId) async {
    await ensureInitialized();
    final thread = state.threads.where((t) => t.id == threadId).firstOrNull;
    final msg = thread?.messages.where((m) => m.id == messageId).firstOrNull;
    final plan = msg?.plan;
    if (thread == null ||
        msg == null ||
        plan == null ||
        plan.status != 'applied') {
      return;
    }
    for (final recId in plan.createdRecordIds) {
      await _store!.setRecordDeleted(
        state.activeProjectId,
        recId,
        deleted: true,
      );
    }
    for (final relId in plan.createdRelationshipIds) {
      await _store!.removeRelationship(state.activeProjectId, relId);
    }
    await updateChatThread(
      thread.copyWith(
        messages: thread.messages
            .map(
              (m) => m.id == messageId
                  ? m.copyWith(plan: plan.copyWith(status: 'undone'))
                  : m,
            )
            .toList(),
      ),
    );
    await _reloadState();
  }

  Future<void> decideLearningProposal(
    String threadId,
    String messageId,
    String proposalId, {
    required bool accept,
  }) async {
    await ensureInitialized();
    final thread = state.threads.where((t) => t.id == threadId).firstOrNull;
    final msg = thread?.messages.where((m) => m.id == messageId).firstOrNull;
    if (thread == null || msg == null) return;
    final nextProposals = <LumenLearningProposal>[];
    for (final p in msg.proposals) {
      if (p.id != proposalId) {
        nextProposals.add(p);
        continue;
      }
      if (accept && p.status == 'pending') {
        final rec = await _store!.createRecord(
          state.activeProjectId,
          collectionId: p.collectionId,
          data: p.data,
        );
        nextProposals.add(
          p.copyWith(status: 'accepted', savedRecordId: rec.id),
        );
      } else {
        nextProposals.add(p.copyWith(status: 'skipped'));
      }
    }
    await updateChatThread(
      thread.copyWith(
        messages: thread.messages
            .map(
              (m) =>
                  m.id == messageId ? m.copyWith(proposals: nextProposals) : m,
            )
            .toList(),
      ),
    );
    await _reloadState();
  }

  Future<void> upsertStudioEntry({
    required LumenStudioKind kind,
    required String title,
    required String body,
    String? id,
  }) async {
    await ensureInitialized();
    await _store!.upsertStudioEntry(
      state.activeProjectId,
      id: id,
      kind: kind,
      title: title,
      body: body,
    );
    await _reloadState();
  }

  Future<void> deleteStudioEntry(String id) async {
    await ensureInitialized();
    await _store!.deleteStudioEntry(state.activeProjectId, id);
    await _reloadState();
  }

  Future<void> dismissReviewSuggestion(String key) async {
    await ensureInitialized();
    final updated = state.settings.copyWith(
      dismissedReviewKeys: <String>{
        ...state.settings.dismissedReviewKeys,
        key,
      }.toList(),
    );
    await _store!.saveSettings(state.activeProjectId, updated);
    await _reloadState();
  }

  Future<void> probeLocalProvider(String providerId, String baseUrl) async {
    await ensureInitialized();
    final validated = LumenUrlGuard.parseLocalBaseUrl(baseUrl);
    final updatedSettings = providerId == 'ollama'
        ? state.settings.copyWith(ollamaBaseUrl: validated)
        : state.settings.copyWith(lmStudioBaseUrl: validated);
    await _store!.saveSettings(state.activeProjectId, updatedSettings);
    final result = await _aiService.probeLocalServer(
      providerId: providerId,
      baseUrl: validated,
    );
    final nextProbes = Map<String, LumenLocalProbeResult>.from(
      state.localProbes,
    )..[providerId] = result;
    _emitState(
      state.copyWith(settings: updatedSettings, localProbes: nextProbes),
    );
  }

  void runRetrievalBenchmark() {
    final results = _retrievalService.runBuiltInBenchmark();
    _emitState(state.copyWith(benchmarks: results));
  }
}
