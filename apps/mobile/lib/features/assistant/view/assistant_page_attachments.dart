part of 'assistant_page.dart';

extension _AssistantAttachments on _AssistantPageState {
  /// An attachment to a new chat creates that chat first. While a prior
  /// creation outcome is unknown, only the informed New chat flow may create
  /// one, exactly as a text send does; uploading first could never succeed.
  /// Callers check the remote guard first, so the local-model lane never
  /// reaches the New chat flow, which could clear the draft unasked.
  Future<bool> _readyAttachmentChat(String wsId) async {
    // Asked before anything is picked or recorded, so Not now loses nothing.
    if (_aiConsentPending &&
        (!await _ensureAiConsent() ||
            !mounted ||
            !_remoteGuard(wsId).current)) {
      return false;
    }
    final chatState = _chatCubit.state;
    if (!chatState.creationOutcomeUnknown || chatState.storedChatId != null) {
      return true;
    }
    final result = await _startNewConversation(
      wsId,
      chatState,
      _liveCubit.state,
      preserveDraft: true,
    );
    return result == _AssistantNewChatResult.committed &&
        mounted &&
        _remoteGuard(wsId).current;
  }

  Future<void> _recordVoiceMessage(String wsId) async {
    if (!_remoteGuard(wsId).current || _voiceCapture.state.visible) return;
    if (!await _readyAttachmentChat(wsId)) return;
    if (!mounted || _voiceCapture.state.visible) return;
    final actorId = context.read<AuthCubit?>()?.state.user?.id;
    if (actorId == null || _chatCubit.state.workspaceId != wsId) return;
    _voiceWorkspaceId = wsId;
    _voiceActorId = actorId;
    _voiceScopeVersion = _chatCubit.attachmentScopeVersion;
    _voiceLocalVersion = _localCubit.scopeVersion;
    _inputFocusNode.unfocus();
    await _voiceCapture.start();
  }

  Future<void> _finishVoiceRecording({required bool sendNow}) async {
    final wsId = _voiceWorkspaceId;
    final scopeVersion = _voiceScopeVersion;
    final actorId = _voiceActorId;
    final captureToken = _voiceCapture.sessionToken;
    final actorScopeEpoch = _voiceActorScopeEpoch;
    // A cloud model change, including its loading transition, keeps the
    // note sending; switching to an on-device model stops it, retryably.
    bool sendCurrent() =>
        mounted &&
        !_localCubit.state.local &&
        wsId != null &&
        scopeVersion != null &&
        _voiceActorScopeEpoch == actorScopeEpoch &&
        _loadedWorkspaceId == wsId &&
        context.read<AuthCubit?>()?.state.user?.id == actorId &&
        _chatCubit.state.workspaceId == wsId &&
        _chatCubit.attachmentScopeVersion == scopeVersion;
    bool isCurrent() =>
        sendCurrent() &&
        !_localCubit.state.blocked &&
        _voiceLocalVersion == _localCubit.scopeVersion;
    if (!isCurrent()) {
      await _voiceCapture.cancel();
      return;
    }
    final file = await _voiceCapture.takeRecording();
    if (file == null ||
        !isCurrent() ||
        _voiceCapture.sessionToken != captureToken) {
      return;
    }
    final timezone = await getCurrentTimezoneIdentifier();
    if (!isCurrent() || _voiceCapture.sessionToken != captureToken) return;
    if (!sendNow) {
      await _chatCubit.addComposerAttachments(
        wsId: wsId!,
        files: [file],
        modelId: _shellCubit.state.selectedModel.value,
        timezone: timezone,
        expectedWorkspaceVersion: scopeVersion,
        isCurrentActor: sendCurrent,
      );
      return;
    }
    if (!mounted) return;
    await _chatCubit.sendVoiceMessage(
      wsId: wsId!,
      file: file,
      timezone: timezone,
      message: context.l10n.assistantVoiceMessagePrompt,
      settings: () {
        final shell = _shellCubit.state;
        return (
          modelId: shell.selectedModel.value,
          thinkingMode: shell.thinkingMode,
          creditSource: shell.creditSource,
          workspaceContextId: shell.workspaceContextId,
          creditWsId: shell.sendCreditWorkspace(wsId),
        );
      },
      isCurrentActor: sendCurrent,
    );
  }

  Future<void> _pickFiles(String wsId) async {
    if (!_remoteGuard(wsId).current) return;
    if (!await _readyAttachmentChat(wsId)) return;
    final guard = _remoteGuard(wsId);
    if (!guard.current) return;
    final scopeVersion = _chatCubit.attachmentScopeVersion;
    final result = await FilePicker.pickFiles();
    if (result.isEmpty ||
        !guard.current ||
        _chatCubit.state.workspaceId != wsId) {
      return;
    }

    await _chatCubit.addComposerAttachments(
      wsId: wsId,
      files: result,
      modelId: _shellCubit.state.selectedModel.value,
      timezone: await getCurrentTimezoneIdentifier(),
      expectedWorkspaceVersion: scopeVersion,
      isCurrentActor: () => guard.current,
    );
  }

  Future<void> _pickGalleryMedia(String wsId) async {
    if (!_remoteGuard(wsId).current) return;
    if (!await _readyAttachmentChat(wsId)) return;
    final guard = _remoteGuard(wsId);
    if (!guard.current) return;
    final scopeVersion = _chatCubit.attachmentScopeVersion;
    try {
      final media = await ImagePicker().pickMultipleMedia();
      if (media.isEmpty ||
          !guard.current ||
          _chatCubit.state.workspaceId != wsId) {
        return;
      }
      final files = media.map(GalleryPlatformFile.new).toList();
      if (!mounted) return;
      await _chatCubit.addComposerAttachments(
        wsId: wsId,
        files: files,
        modelId: _shellCubit.state.selectedModel.value,
        timezone: await getCurrentTimezoneIdentifier(),
        expectedWorkspaceVersion: scopeVersion,
        isCurrentActor: () => guard.current,
      );
    } on Exception {
      if (mounted) _showInlineNotice(context.l10n.assistantGalleryPickError);
    }
  }

  Future<void> _showAttachmentSheet(BuildContext context, String wsId) async {
    final guard = _remoteGuard(wsId);
    if (!guard.current) return;
    await showAppSheet<void>(
      context: context,
      builder: (sheetContext) => AssistantAttachmentSheetBody(
        hasAttachments: _chatCubit.state.composerAttachments.isNotEmpty,
        onPickFiles: () async {
          if (!await guard.run(() async {
            await Navigator.of(sheetContext).maybePop();
          })) {
            return;
          }
          if (mounted) await _pickFiles(wsId);
        },
        onPickGalleryMedia: () async {
          if (!await guard.run(() async {
            await Navigator.of(sheetContext).maybePop();
          })) {
            return;
          }
          if (mounted) await _pickGalleryMedia(wsId);
        },
        onCapture: () async {
          if (!await guard.run(() async {
            await Navigator.of(sheetContext).maybePop();
          })) {
            return;
          }
          if (mounted) await _showCaptureSheet(wsId);
        },
        onClearAttachments: () async {
          final attachments = _chatCubit.state.composerAttachments
              .map((attachment) => attachment.id)
              .toList(growable: false);
          if (!await guard.run(() async {
            await Navigator.of(sheetContext).maybePop();
          })) {
            return;
          }
          for (final attachmentId in attachments) {
            if (!guard.current) return;
            await _chatCubit.removeComposerAttachment(
              wsId: wsId,
              attachmentId: attachmentId,
            );
          }
        },
      ),
    );
  }

  Future<void> _showCaptureSheet(String wsId) async {
    final guard = _remoteGuard(wsId);
    if (!guard.current) return;
    final cameraSupported =
        !kIsWeb &&
        (defaultTargetPlatform == TargetPlatform.iOS ||
            defaultTargetPlatform == TargetPlatform.android);
    await showAppSheet<void>(
      context: context,
      builder: (sheetContext) => AssistantCaptureSheet(
        cameraSupported: cameraSupported,
        onPhoto: () async {
          if (!await guard.run(() async {
            await Navigator.of(sheetContext).maybePop();
          })) {
            return;
          }
          if (mounted) await _captureMedia(wsId, video: false);
        },
        onVideo: () async {
          if (!await guard.run(() async {
            await Navigator.of(sheetContext).maybePop();
          })) {
            return;
          }
          if (mounted) await _captureMedia(wsId, video: true);
        },
        onAudio: () async {
          if (!await guard.run(() async {
            await Navigator.of(sheetContext).maybePop();
          })) {
            return;
          }
          if (mounted) await _recordVoiceMessage(wsId);
        },
      ),
    );
  }

  Future<void> _captureMedia(String wsId, {required bool video}) async {
    if (!_remoteGuard(wsId).current) return;
    if (!await _readyAttachmentChat(wsId)) return;
    final guard = _remoteGuard(wsId);
    if (!guard.current) return;
    final scopeVersion = _chatCubit.attachmentScopeVersion;
    try {
      final picker = ImagePicker();
      final media = video
          ? await picker.pickVideo(source: ImageSource.camera)
          : await picker.pickImage(source: ImageSource.camera);
      if (!guard.current ||
          media == null ||
          _chatCubit.state.workspaceId != wsId) {
        return;
      }
      await _chatCubit.addComposerAttachments(
        wsId: wsId,
        files: [GalleryPlatformFile(media)],
        modelId: _shellCubit.state.selectedModel.value,
        timezone: await getCurrentTimezoneIdentifier(),
        expectedWorkspaceVersion: scopeVersion,
        isCurrentActor: () => guard.current,
      );
    } on Exception {
      if (mounted) _showInlineNotice(context.l10n.assistantGalleryPickError);
    }
  }
}
