part of 'assistant_chat_cubit.dart';

/// The settings an attachment created its chat with, which that chat stores,
/// and the typed sends already under way when it was created.
typedef _AttachmentChatSettings = ({
  String chatId,
  String modelId,
  AssistantThinkingMode thinkingMode,
  AssistantCreditSource creditSource,
  String? creditWsId,
  Set<String> requests,
});

extension AssistantChatAttachments on AssistantChatCubit {
  int get attachmentScopeVersion => _workspaceVersion;

  Future<void> addComposerAttachments({
    required String wsId,
    required List<PlatformFile> files,
    required String modelId,
    required String timezone,
    int? expectedWorkspaceVersion,
    bool Function()? isCurrentActor,
  }) async {
    final workspaceVersion = expectedWorkspaceVersion ?? _workspaceVersion;
    bool isCurrentScope() =>
        !isClosed &&
        state.workspaceId == wsId &&
        _workspaceVersion == workspaceVersion &&
        (isCurrentActor?.call() ?? true);
    if (!isCurrentScope()) return;
    // Sources outlive a composer reset; drop those no attachment refers to.
    _attachmentSources.removeWhere((id, _) => _composerAttachment(id) == null);
    // Every picked file gets its chip before any uploads, so one whose turn
    // comes after the scope went stale stays retryable instead of dropped.
    // A file that cannot be read stops the staging, but the chips already
    // shown still upload before that failure is reported.
    final added = <(String, AssistantFilePickerResult)>[];
    (Object, StackTrace)? stagingFailure;
    try {
      for (final file in files) {
        if (!isCurrentScope()) break;
        final id = _repository.generateUuid();
        final picked = await AssistantFilePickerResult.fromPlatformFile(
          file,
          id,
        );
        if (!isCurrentScope()) break;
        _attachmentSources[id] = picked;
        added.add((id, picked));
        _emitIfOpen(
          state.copyWith(
            composerAttachments: [
              ...state.composerAttachments,
              AssistantAttachment(
                id: id,
                name: picked.name,
                size: picked.size,
                type: picked.mimeType,
                localPath: picked.path,
                uploadState: AssistantAttachmentUploadState.uploading,
              ),
            ],
          ),
        );
      }
    } on Object catch (error, stackTrace) {
      stagingFailure = (error, stackTrace);
    }
    for (final (id, picked) in added) {
      // A chip removed before its turn needs no upload work.
      if (_composerAttachment(id) == null) continue;
      if (!isCurrentScope()) {
        _retireUnfinishedUpload(id);
        continue;
      }
      await _uploadComposerAttachment(
        id: id,
        picked: picked,
        wsId: wsId,
        modelId: modelId,
        timezone: timezone,
        isCurrentScope: isCurrentScope,
      );
    }
    if (stagingFailure case (final error, final stackTrace)) {
      Error.throwWithStackTrace(error, stackTrace);
    }
  }

  /// Re-runs a failed upload from the retained local source.
  Future<void> retryComposerAttachment({
    required String wsId,
    required String attachmentId,
    required String modelId,
    required String timezone,
    int? expectedWorkspaceVersion,
    bool Function()? isCurrentActor,
  }) async {
    final picked = _attachmentSources[attachmentId];
    final index = state.composerAttachments.indexWhere(
      (attachment) => attachment.id == attachmentId,
    );
    final workspaceVersion = _workspaceVersion;
    bool isCurrentScope() =>
        !isClosed &&
        state.workspaceId == wsId &&
        _workspaceVersion == workspaceVersion &&
        (isCurrentActor?.call() ?? true);
    if (picked == null ||
        index < 0 ||
        // A second tap before the rebuild must not start a parallel upload.
        state.composerAttachments[index].uploadState !=
            AssistantAttachmentUploadState.error ||
        (expectedWorkspaceVersion != null &&
            expectedWorkspaceVersion != workspaceVersion) ||
        !isCurrentScope()) {
      return;
    }
    final previous = state.composerAttachments[index];
    _replaceComposerAttachment(
      attachmentId,
      AssistantAttachment(
        id: previous.id,
        name: picked.name,
        size: picked.size,
        type: picked.mimeType,
        localPath: picked.path,
        uploadState: AssistantAttachmentUploadState.uploading,
      ),
    );
    await _uploadComposerAttachment(
      id: attachmentId,
      picked: picked,
      wsId: wsId,
      modelId: modelId,
      timezone: timezone,
      isCurrentScope: isCurrentScope,
    );
  }

  Future<void> _uploadComposerAttachment({
    required String id,
    required AssistantFilePickerResult picked,
    required String wsId,
    required String modelId,
    required String timezone,
    required bool Function() isCurrentScope,
  }) async {
    var lastProgress = -1.0;
    void progress(double value) {
      // Whole-percent steps keep a large upload from rebuilding every chunk.
      if (value < 1 && value - lastProgress < 0.01) return;
      lastProgress = value;
      if (!isCurrentScope()) return;
      final current = _composerAttachment(id);
      if (current == null ||
          current.uploadState != AssistantAttachmentUploadState.uploading) {
        return;
      }
      _replaceComposerAttachment(id, current.copyWith(uploadProgress: value));
    }

    try {
      // Held, not dropped: retry asks for consent again.
      if (_aiConsentPending && !await _admitAiConsent(isCurrentScope)) {
        throw const AssistantAttachmentUploadException(
          AssistantAttachmentFailure.consentRequired,
        );
      }
      // Optimization runs off the UI isolate; the original stays on device.
      final optimized = (await _mediaOptimizer.optimize(picked)).result;
      if (!isCurrentScope() || _composerAttachment(id) == null) return;
      final chatId = await _chatIdForAttachment(
        wsId: wsId,
        modelId: modelId,
        timezone: timezone,
        needed: () => isCurrentScope() && _composerAttachment(id) != null,
      );
      if (!isCurrentScope() || _composerAttachment(id) == null) return;
      final uploaded = await _repository.uploadAttachment(
        wsId: wsId,
        chatId: chatId,
        file: optimized,
        onProgress: progress,
      );
      if (!isCurrentScope() || _composerAttachment(id) == null) return;
      _attachmentSources.remove(id);
      _replaceComposerAttachment(id, uploaded);
    } on Exception catch (error) {
      if (!isCurrentScope()) return;
      final current = _composerAttachment(id);
      if (current == null) return;
      _replaceComposerAttachment(
        id,
        current.copyWith(
          uploadState: AssistantAttachmentUploadState.error,
          failure: switch (error) {
            AssistantAttachmentUploadException(:final failure) => failure,
            ApiException() => AssistantAttachmentFailure.fromApi(error),
            // A held creation fails on device; only New chat can clear it.
            AssistantCreationUncertainException() ||
            AssistantCreationSelectedException() =>
              AssistantAttachmentFailure.newChatRequired,
            _ => AssistantAttachmentFailure.server,
          },
        ),
      );
    } finally {
      _retireUnfinishedUpload(id);
    }
  }

  /// Marks chip [id] retryable when its upload ended or never started while
  /// the composer kept it, as when the app was backgrounded or another chat
  /// opened, instead of leaving it spinning; Retry starts in the current
  /// scope. Retry starts only from an error, so no later attempt on this
  /// chip can be running here.
  void _retireUnfinishedUpload(String id) {
    final current = _composerAttachment(id);
    if (isClosed ||
        current?.uploadState != AssistantAttachmentUploadState.uploading) {
      return;
    }
    _replaceComposerAttachment(
      id,
      current!.copyWith(
        uploadState: AssistantAttachmentUploadState.error,
        failure: AssistantAttachmentFailure.network,
      ),
    );
  }

  AssistantAttachment? _composerAttachment(String id) {
    for (final attachment in state.composerAttachments) {
      if (attachment.id == id) return attachment;
    }
    return null;
  }

  void _replaceComposerAttachment(String id, AssistantAttachment next) {
    _emitIfOpen(
      state.copyWith(
        composerAttachments: [
          for (final attachment in state.composerAttachments)
            if (attachment.id == id) next else attachment,
        ],
      ),
    );
  }

  /// The chat an attachment uploads into, creating it when none is open.
  /// [needed] reports whether this attachment still wants that chat; a
  /// creation shared by several attachments starts only while one does.
  Future<String> _chatIdForAttachment({
    required String wsId,
    required String modelId,
    required String timezone,
    required bool Function() needed,
  }) async {
    if (state.status == AssistantChatStatus.restoring) {
      throw Exception('Assistant chat is still loading');
    }
    final existingChat = state.chat;
    if (state.storedChatId != null && existingChat != null) {
      return existingChat.id;
    }
    _attachmentChatRequesters.add(needed);
    try {
      final pending = _pendingAttachmentChatId;
      if (pending != null &&
          _pendingAttachmentWorkspaceId == wsId &&
          _pendingAttachmentWorkspaceVersion == _workspaceVersion) {
        return await pending;
      }
      final creating = _createChatForAttachment(
        wsId: wsId,
        modelId: modelId,
        timezone: timezone,
      );
      _pendingAttachmentChatId = creating;
      _pendingAttachmentWorkspaceId = wsId;
      _pendingAttachmentWorkspaceVersion = _workspaceVersion;
      try {
        return await creating;
      } finally {
        if (identical(_pendingAttachmentChatId, creating)) {
          _pendingAttachmentChatId = null;
          _pendingAttachmentWorkspaceId = null;
          _pendingAttachmentWorkspaceVersion = null;
        }
      }
    } finally {
      _attachmentChatRequesters.remove(needed);
    }
  }

  /// Waits for a chat an attachment is creating in this draft, so a typed
  /// send joins it instead of starting a second creation that would meet
  /// the first one's hold. Its failure is the attachment's to report.
  /// Resolves to the settings that chat stores when send [requestId] was
  /// under way as it was created, which the send then uses, since it may
  /// have captured its own before the session loaded.
  Future<_AttachmentChatSettings?> _joinAttachmentChat(
    String wsId,
    String? requestId,
  ) async {
    final pending = _pendingAttachmentChatId;
    if (pending != null &&
        state.storedChatId == null &&
        _pendingAttachmentWorkspaceId == wsId &&
        _pendingAttachmentWorkspaceVersion == _workspaceVersion) {
      await pending.then<void>((_) {}, onError: (Object _) {});
    }
    final created = _attachmentChatSettings;
    return created != null &&
            created.chatId == state.storedChatId &&
            created.requests.contains(requestId)
        ? created
        : null;
  }

  /// Ends a typed send that went stale while it waited for an attachment's
  /// chat. No reply follows it, so the draft it marked as submitting is
  /// released unless another send or scope took over.
  void _abandonJoinedSubmission(
    String? requestId, {
    required int operation,
    required int workspace,
    AssistantMessage? primed,
  }) {
    _staleSubmission(requestId);
    if (_activeSubmissionRequestId == requestId) {
      _activeSubmissionRequestId = null;
    }
    if (isClosed ||
        operation != _toolOperationVersion ||
        workspace != _workspaceVersion ||
        state.status != AssistantChatStatus.submitting) {
      return;
    }
    _emitIfOpen(
      state.copyWith(
        status: AssistantChatStatus.idle,
        messages: [
          for (final message in state.messages)
            if (!identical(message, primed)) message,
        ],
      ),
    );
  }

  Future<String> _createChatForAttachment({
    required String wsId,
    required String modelId,
    required String timezone,
  }) async {
    final workspaceVersion = _workspaceVersion;
    bool current() =>
        !isClosed &&
        workspaceVersion == _workspaceVersion &&
        state.workspaceId == wsId;
    // While an earlier first send's outcome is unknown, only the New chat
    // flow may create a chat, as for a typed send.
    void refuseWhileUnknown() {
      if (state.creationOutcomeUnknown) {
        throw const AssistantCreationUncertainException(
          'Assistant creation outcome is unknown',
        );
      }
    }

    refuseWhileUnknown();
    // The session may still be loading the settings the chat is created
    // with; its model is read once they are ready.
    var model = modelId;
    if (_awaitNewChatModel case final ready?) {
      final readyModel = await ready(current);
      if (readyModel == null) {
        throw const AssistantAttachmentUploadException(
          AssistantAttachmentFailure.network,
        );
      }
      model = readyModel;
    }
    if (!current()) {
      throw Exception('Assistant workspace changed during upload');
    }
    refuseWhileUnknown();
    // Every attachment that asked for this chat may be gone by now.
    if (!_attachmentChatRequesters.any((needed) => needed())) {
      throw Exception('No attachment needs the new chat');
    }
    final settingsPlan = _prepareCreationSettings?.call(wsId, model, current);
    if (_prepareCreationSettings != null && settingsPlan == null) {
      throw const FormatException('Assistant creation settings are stale');
    }
    final initial = settingsPlan?.take();
    // A settings change from here until the chat is stored could not reach
    // it, so it is refused instead of held for the draft.
    _attachmentChatDispatched = true;
    try {
      final chat = await _repository.createChat(
        id: state.fallbackChatId,
        wsId: wsId,
        modelId: model,
        message: 'New chat',
        timezone: timezone,
        initialSettings: initial,
        isCurrent: settingsPlan?.isCurrent,
      );
      if (isClosed ||
          workspaceVersion != _workspaceVersion ||
          state.workspaceId != wsId) {
        throw Exception('Assistant workspace changed during upload');
      }
      await _preferences.saveChatId(wsId, chat.id, shouldWrite: current);
      if (isClosed || workspaceVersion != _workspaceVersion) {
        throw Exception('Assistant workspace changed during upload');
      }
      if (initial != null) {
        _attachmentChatSettings = (
          chatId: chat.id,
          modelId: initial.modelId,
          thinkingMode: AssistantThinkingMode.values.byName(
            initial.thinkingMode,
          ),
          creditSource: AssistantCreditSource.values.byName(
            initial.creditSource,
          ),
          creditWsId: initial.creditWsId,
          requests: {?_queuedSubmissionRequestId, ?_activeSubmissionRequestId},
        );
      }
      _emitIfOpen(state.copyWith(chat: chat, storedChatId: chat.id));
      if (!current()) {
        throw const FormatException('Assistant creation settings are stale');
      }
      unawaited(refreshHistory(forceRefresh: true));
      return chat.id;
    } finally {
      _attachmentChatDispatched = false;
    }
  }

  Future<void> removeComposerAttachment({
    required String wsId,
    required String attachmentId,
  }) async {
    AssistantAttachment? target;
    for (final attachment in state.composerAttachments) {
      if (attachment.id == attachmentId) {
        target = attachment;
        break;
      }
    }

    _attachmentSources.remove(attachmentId);
    _emitIfOpen(
      state.copyWith(
        composerAttachments: state.composerAttachments
            .where((attachment) => attachment.id != attachmentId)
            .toList(),
      ),
    );

    if (target?.storagePath case final storagePath?) {
      unawaited(_repository.deleteAttachment(wsId: wsId, path: storagePath));
    }
  }
}
