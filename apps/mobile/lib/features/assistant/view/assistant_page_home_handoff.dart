part of 'assistant_page.dart';

/// Takes Home's pending [MiraHomeRequest] once the page can act on it in the
/// request's workspace: that workspace is current and loaded, its composer
/// reset has run, and local-model mode has settled. A prompt goes into the
/// composer as a draft; a recent chat opens through the history path. A
/// request for a workspace the person has since left is dropped.
extension _AssistantPageHomeHandoff on _AssistantPageState {
  void _scheduleHomeHandoff() {
    if (MiraHomeHandoff.pending.value == null) return;
    WidgetsBinding.instance
      ..addPostFrameCallback((_) => _takeHomeHandoff())
      ..ensureVisualUpdate();
  }

  void _takeHomeHandoff() {
    final request = MiraHomeHandoff.pending.value;
    if (!mounted || request == null) return;
    final current = _workspaceOf(context.read<WorkspaceCubit>().state)?.id;
    if (current == null) return;
    if (request.wsId != current) {
      MiraHomeHandoff.claim(request);
      return;
    }
    final wsId = request.wsId;
    if (_loadedWorkspaceId != wsId ||
        _composerResetFor != wsId ||
        _chatCubit.state.workspaceId != wsId ||
        _chatCubit.state.status == AssistantChatStatus.restoring ||
        _localCubit.state.transitioning ||
        !MiraHomeHandoff.claim(request)) {
      return;
    }
    switch (request) {
      case MiraHomePrompt(:final text):
        _applyStarterPrompt(text);
      case MiraHomeOpenChat(:final chat):
        if (_localCubit.state.local || _localCubit.state.blocked) {
          _showInlineNotice(context.l10n.assistantLocalHistoryNotice);
          return;
        }
        unawaited(_openHistoryChat(_remoteGuard(wsId), wsId, chat));
    }
  }
}
