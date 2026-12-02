part of 'assistant_chat_cubit.dart';

extension _AssistantChatRetry on AssistantChatCubit {
  Future<void> _retryLast({
    required String wsId,
    required String modelId,
    required AssistantThinkingMode thinkingMode,
    required AssistantCreditSource creditSource,
    required String workspaceContextId,
    required String timezone,
    String? creditWsId,
    bool Function()? isCurrent,
  }) async {
    if (isCurrent != null && !isCurrent()) return;
    // A voice note whose receipt holds the chat retries first, since every
    // later send waits on it.
    final held = _liveHeldRequest();
    final heldNote = state.messages
        .where(
          (message) =>
              held != null &&
              message.role == 'user' &&
              !message.isPersisted &&
              message.clientRequestId == held &&
              _voiceRetries.containsKey(message.id),
        )
        .lastOrNull;
    if (heldNote != null) return await retryVoiceMessage(heldNote.id);
    // The request sent last is retried. A voice note shows where it was
    // recorded but can send after a later message, so that is not always
    // the last row. A note whose send never started has no reply to retry;
    // it keeps its own Retry.
    final active = _activeSubmissionRequestId;
    final retried = active == null ? _retryTarget : null;
    bool sent(AssistantMessage message) =>
        message.role == 'user' && !_voiceNeverQueued(message.id);
    final latestRow = state.messages.lastWhere(
      sent,
      orElse: () => const AssistantMessage(id: '', role: 'user'),
    );
    final lastUserMessage =
        state.messages
            .where(
              (message) =>
                  active != null &&
                  sent(message) &&
                  message.clientRequestId == active,
            )
            .lastOrNull ??
        state.messages
            .where(
              (message) =>
                  retried != null &&
                  sent(message) &&
                  (message.id == retried.id ||
                      (retried.request != null &&
                          message.clientRequestId == retried.request)),
            )
            .lastOrNull ??
        latestRow;
    if (lastUserMessage.id.isEmpty) return;
    // A voice note retries itself, in order and with its audio.
    if (_voiceRetries.containsKey(lastUserMessage.id)) {
      return await retryVoiceMessage(lastUserMessage.id);
    }
    if (state.creationOutcomeUnknown ||
        lastUserMessage.clientRequestId == null) {
      _emitIfOpen(
        state.copyWith(
          status: AssistantChatStatus.error,
          error: state.creationOutcomeUnknown
              ? 'Assistant creation outcome requires review.'
              : 'Original assistant request identity is unavailable. Reload '
                    'history before retrying.',
        ),
      );
      return;
    }

    final text = lastUserMessage.parts
        .where((part) => part.type == 'text')
        .map((part) => part.text ?? '')
        .join('\n');
    if (text.trim().isEmpty) return;

    final retryIndex = state.messages.lastIndexWhere(
      (message) => message.id == lastUserMessage.id,
    );
    if (retryIndex < 0) return;
    _emitIfOpen(
      state.copyWith(
        // Rows after an earlier retried request belong to later messages.
        messages: lastUserMessage.id != latestRow.id
            ? state.messages
            : [
                ...state.messages.take(retryIndex + 1),
                ...state.messages
                    .skip(retryIndex + 1)
                    .where((message) => _voiceNeverQueued(message.id)),
              ],
        clearError: true,
      ),
    );

    _retryTarget = (
      id: lastUserMessage.id,
      request: lastUserMessage.clientRequestId,
    );
    await submit(
      wsId: wsId,
      message: text,
      modelId: modelId,
      thinkingMode: thinkingMode,
      creditSource: creditSource,
      workspaceContextId: workspaceContextId,
      timezone: timezone,
      creditWsId: creditWsId,
      retryMessageId: lastUserMessage.id,
      isCurrent: isCurrent,
    );
  }

  /// Marks [request] as the send in flight. A new send ends the claim of
  /// the row Retry last resent.
  void _activateSubmission(String? request) {
    _activeSubmissionRequestId = request;
    if (request != null) _retryTarget = null;
  }
}
