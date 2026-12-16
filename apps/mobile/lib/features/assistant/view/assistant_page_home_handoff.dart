part of 'assistant_page.dart';

/// Takes Home's pending [MiraHomeRequest] once the page can act on it: the
/// workspace is loaded and the chat belongs to it. A prompt goes into the
/// composer as a draft; a recent chat opens through the history path.
extension _AssistantPageHomeHandoff on _AssistantPageState {
  void _scheduleHomeHandoff() {
    WidgetsBinding.instance.addPostFrameCallback((_) => _takeHomeHandoff());
  }

  void _takeHomeHandoff() {
    final wsId = _loadedWorkspaceId;
    if (!mounted ||
        wsId == null ||
        _chatCubit.state.workspaceId != wsId ||
        _chatCubit.state.status == AssistantChatStatus.restoring) {
      return;
    }
    final request = MiraHomeHandoff.take(
      accept: (request) => switch (request) {
        MiraHomePrompt() => true,
        MiraHomeOpenChat(:final wsId) => wsId == _loadedWorkspaceId,
      },
    );
    switch (request) {
      case MiraHomePrompt(:final text):
        _applyStarterPrompt(text);
      case MiraHomeOpenChat(:final chat):
        if (_localCubit.state.local || _localCubit.state.blocked) return;
        unawaited(_openHistoryChat(_remoteGuard(wsId), wsId, chat));
      case null:
        return;
    }
  }
}
