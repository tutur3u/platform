part of 'assistant_chat_cubit.dart';

/// How often a voice note checks whether the sends before it have settled,
/// and the longest one send attempt waits in all.
const assistantVoiceReplyPoll = Duration(milliseconds: 50);
const assistantVoiceSendWait = Duration(minutes: 2);

/// One voice send attempt's deadline, shared by all its waits. It is paused
/// while the note itself uploads, so only waiting on others counts.
final class _AssistantVoiceWait {
  _AssistantVoiceWait() {
    resume();
  }
  final _expired = Completer<void>();
  Timer? _timer;
  Duration _left = assistantVoiceSendWait;
  DateTime _since = clock.now();
  bool get over => _expired.isCompleted;

  void pause() {
    final timer = _timer;
    if (timer == null) return;
    timer.cancel();
    _timer = null;
    _left -= clock.now().difference(_since);
  }

  void resume() {
    if (over || _timer != null) return;
    _since = clock.now();
    _timer = Timer(_left.isNegative ? Duration.zero : _left, () {
      if (!over) _expired.complete();
    });
  }

  /// Completes with [work], or fails retryably once the deadline passes.
  Future<T> bound<T>(Future<T> work) => Future.any([
    work,
    _expired.future.then<T>(
      (_) => throw const AssistantAttachmentUploadException(
        AssistantAttachmentFailure.server,
      ),
    ),
  ]);

  void cancel() {
    _timer?.cancel();
    _timer = null;
  }
}

/// The transcript a send carries: a retried message is sent as the latest
/// user message, since the request takes its identity and text from that
/// one, even when later notes already wait below it.
List<AssistantMessage> _messagesThrough(
  List<AssistantMessage> messages,
  String? messageId,
) {
  final index = messages.indexWhere((message) => message.id == messageId);
  return index < 0 ? messages : messages.sublist(0, index + 1);
}

/// A voice note stopped by the page's scope while its chat stays open.
final class _AssistantVoiceStopped implements Exception {
  const _AssistantVoiceStopped();
}

/// The settings a voice note is created and sent with.
typedef AssistantVoiceSendSettings = ({
  String modelId,
  AssistantThinkingMode thinkingMode,
  AssistantCreditSource creditSource,
  String workspaceContextId,
  String? creditWsId,
});

extension AssistantChatVoiceSend on AssistantChatCubit {
  Future<void> retryVoiceMessage(String id) async {
    if (state.attachmentsByMessageId[id]?.any(
          (a) => a.uploadState == AssistantAttachmentUploadState.error,
        ) ??
        false) {
      await _voiceRetries[id]?.call();
    }
  }

  Future<void> sendVoiceMessage({
    required String wsId,
    required PlatformFile file,
    required String timezone,
    required String message,
    // Read right before each send, once pending settings changes are saved,
    // so the note is sent with what its chat stores.
    required AssistantVoiceSendSettings Function() settings,
    bool Function()? isCurrentActor,
  }) async {
    final version = _workspaceVersion;
    final actor = _repository.currentActorId;
    final selected = state.storedChatId;
    // Opening another chat or a new draft changes the version, so a note
    // started on a draft follows whichever send creates its chat.
    bool scoped() =>
        !isClosed &&
        version == _workspaceVersion &&
        state.workspaceId == wsId &&
        _repository.currentActorId == actor &&
        (selected == null || state.storedChatId == selected);
    // The page's own scope, such as the cloud lane, can stop a note that
    // stays in this chat; it is then left retryable.
    bool current() => scoped() && (isCurrentActor?.call() ?? true);
    // A note recorded while a reply runs waits for it in [_dispatchVoice].
    if (!current() ||
        state.creationOutcomeUnknown ||
        state.status == AssistantChatStatus.restoring) {
      return;
    }
    // Discarding every pending send from here on stops this note; a retry
    // starts a new attempt.
    final sentEpoch = _voiceEpoch;
    var firstAttempt = true;
    final id = _repository.generateUuid();
    // Notes show and take their turns in the order they were sent: each
    // waits until the note before it has taken its turn.
    final earlier = _voiceShowLine;
    final shown = Completer<void>();
    _voiceShowLine = shown.future;
    final AssistantFilePickerResult picked;
    try {
      picked = await AssistantFilePickerResult.fromPlatformFile(file, id);
      await earlier;
      // A first message creating this draft's chat matches its receipt to
      // the latest message, so the note shows once that chat exists or the
      // send ends. Nothing awaits between this wait and the note taking its
      // turn.
      while (current() &&
          sentEpoch == _voiceEpoch &&
          state.storedChatId == null &&
          !_voiceSendIdle) {
        await Future<void>.delayed(assistantVoiceReplyPoll);
      }
    } on Object {
      shown.complete();
      rethrow;
    }
    if (!current()) {
      shown.complete();
      return;
    }
    var attachment = AssistantAttachment(
      id: id,
      name: picked.name,
      size: picked.size,
      type: picked.mimeType,
      localPath: picked.path,
      uploadState: AssistantAttachmentUploadState.uploading,
    );
    void publish(AssistantAttachment next) {
      attachment = next;
      if (scoped()) {
        _emitIfOpen(
          state.copyWith(
            attachmentsByMessageId: {
              ...state.attachmentsByMessageId,
              id: [next],
            },
          ),
        );
      }
    }

    _emitIfOpen(
      state.copyWith(
        messages: [
          ...state.messages,
          AssistantMessage(
            id: id,
            clientRequestId: id,
            role: 'user',
            parts: [AssistantMessagePart(type: 'text', text: message)],
            createdAt: DateTime.now(),
          ),
        ],
        attachmentsByMessageId: {
          ...state.attachmentsByMessageId,
          id: [attachment],
        },
      ),
    );
    Future<void> attempt() async {
      if (!current() || !_voiceUploads.add(id)) return;
      final epoch = firstAttempt ? sentEpoch : _voiceEpoch;
      firstAttempt = false;
      bool live() => current() && epoch == _voiceEpoch;
      final wait = _AssistantVoiceWait();
      // Notes send in the order they were sent, a turn each. A retry of the
      // send holding the chat goes first, since the notes behind it wait
      // for that send's receipt.
      final heldRetry =
          _nativePendingFor(state.workspaceId ?? '')?.requestId == id;
      // Turns belong to one chat; another chat or draft starts its own line.
      if (_voiceDispatchVersion != _workspaceVersion) {
        _voiceDispatch = Future<void>.value();
        _voiceDispatchVersion = _workspaceVersion;
      }
      final previous = heldRetry ? Future<void>.value() : _voiceDispatch;
      final turn = Completer<void>();
      _voiceDispatch = Future.wait<void>([_voiceDispatch, turn.future]);
      try {
        if (!live()) throw const _AssistantVoiceStopped();
        // Held, not dropped: retry asks for consent again.
        if (_aiConsentPending && !await _admitAiConsent(live)) {
          throw const AssistantAttachmentUploadException(
            AssistantAttachmentFailure.consentRequired,
          );
        }
        // A first message still creating this draft's chat is waited for, so
        // the note joins that chat instead of creating another.
        if (state.storedChatId == null &&
            !_voiceSendIdle &&
            !await _voiceSendSettles(live, id, wait)) {
          throw const AssistantAttachmentUploadException(
            AssistantAttachmentFailure.server,
          );
        }
        if (attachment.storagePath == null) {
          publish(
            AssistantAttachment(
              id: id,
              name: picked.name,
              size: picked.size,
              type: picked.mimeType,
              localPath: picked.path,
              uploadState: AssistantAttachmentUploadState.uploading,
            ),
          );
          final chatId = await _chatIdForAttachment(
            wsId: wsId,
            modelId: settings().modelId,
            timezone: timezone,
            needed: live,
          );
          if (!live()) throw const _AssistantVoiceStopped();
          wait.pause();
          final upload = _repository.uploadAttachment(
            wsId: wsId,
            chatId: chatId,
            file: picked,
            onProgress: (value) {
              publish(attachment.copyWith(uploadProgress: value));
            },
          );
          // A note stopped during its upload gives up its turn at once, so
          // the notes behind it never wait on that upload.
          var uploading = true;
          unawaited(
            _voiceStop.future.then((_) {
              if (uploading && !turn.isCompleted) turn.complete();
            }),
          );
          final AssistantAttachment uploaded;
          try {
            uploaded = await upload;
          } finally {
            uploading = false;
          }
          wait.resume();
          if (!(uploaded.storagePath?.startsWith('chats/$chatId/') ?? false)) {
            throw const AssistantAttachmentUploadException(
              AssistantAttachmentFailure.forbidden,
            );
          }
          // Kept even when the note stops here, so Retry reuses the upload.
          publish(uploaded);
        }
        if (!live()) throw const _AssistantVoiceStopped();
        // A send of this note that failed after dispatch stays the active
        // request, which would mark the republished upload failed again.
        if (_activeSubmissionRequestId == id &&
            state.status == AssistantChatStatus.error) {
          _activeSubmissionRequestId = null;
        }
        publish(
          attachment.copyWith(
            uploadState: AssistantAttachmentUploadState.uploaded,
          ),
        );
        final queued = await _dispatchVoice(
          live,
          id,
          wait,
          previous,
          // A settings change made during the upload, a model switch
          // included, is saved to the chat first, so the send reads what the
          // chat stores.
          prepare: () async {
            final saved = _awaitSettingsSaved;
            if (saved != null && !await saved(live)) {
              throw const AssistantAttachmentUploadException(
                AssistantAttachmentFailure.network,
              );
            }
          },
          submit: () {
            if (!live()) return Future.value(false);
            final send = settings();
            return _submit(
              wsId: wsId,
              message: message,
              modelId: send.modelId,
              timezone: timezone,
              thinkingMode: send.thinkingMode,
              creditSource: send.creditSource,
              workspaceContextId: send.workspaceContextId,
              creditWsId: send.creditWsId,
              retryMessageId: id,
              clientRequestId: id,
              isCurrent: live,
            );
          },
        );
        if (queued) _voiceQueued.add(id);
        // A refused send keeps the uploaded note retryable instead of idle.
        if (!queued) {
          throw const AssistantAttachmentUploadException(
            AssistantAttachmentFailure.server,
          );
        }
      } on Exception catch (error) {
        if (!scoped()) return;
        publish(
          attachment.copyWith(
            uploadState: AssistantAttachmentUploadState.error,
            failure: switch (error) {
              AssistantAttachmentUploadException(:final failure) => failure,
              ApiException() => AssistantAttachmentFailure.fromApi(error),
              AssistantCreationUncertainException() ||
              AssistantCreationSelectedException() =>
                AssistantAttachmentFailure.newChatRequired,
              _ => AssistantAttachmentFailure.server,
            },
          ),
        );
      } finally {
        wait.cancel();
        if (!turn.isCompleted) turn.complete();
        _voiceUploads.remove(id);
      }
    }

    _voiceRetries[id] = attempt;
    // The attempt takes its turn before its first await.
    final sending = attempt();
    shown.complete();
    await sending;
  }

  /// Sends voice notes one at a time, each once the chat is idle. A queued
  /// send with another request id is replaced rather than combined, and a
  /// new send stops the reply in progress, so a note that still finds a
  /// send queued or a reply running after the wait fails retryably instead.
  /// The note's [wait] bounds its whole wait, including the [previous] turn.
  Future<bool> _dispatchVoice(
    bool Function() current,
    String id,
    _AssistantVoiceWait wait,
    Future<void> previous, {
    required Future<void> Function() prepare,
    required Future<bool> Function() submit,
  }) async {
    var previousDone = false;
    unawaited(previous.whenComplete(() => previousDone = true));
    if (!await _voiceWaitFor(() => previousDone || !current(), wait)) {
      throw const AssistantAttachmentUploadException(
        AssistantAttachmentFailure.server,
      );
    }
    // Settings are read after any reply settles, since a change saved
    // while it ran is what the chat then stores. A send started during the
    // settings wait sends the note around again.
    for (var round = 0; ; round++) {
      if (!await _voiceSendSettles(current, id, wait) || round == 3) {
        throw const AssistantAttachmentUploadException(
          AssistantAttachmentFailure.server,
        );
      }
      await wait.bound(prepare());
      // Nothing awaits between this check and the submission's own queue
      // and busy checks, so a send started meanwhile is never replaced.
      if (!current() || _voiceSendIdleFor(id)) break;
    }
    return await submit();
  }

  bool get _voiceSendIdle => _voiceSendIdleFor(null);

  /// Whether message [id] is a voice note whose send was never queued, as
  /// when its upload failed; no request for it can still be pending.
  bool _voiceNeverQueued(String id) =>
      _voiceRetries.containsKey(id) && !_voiceQueued.contains(id);

  /// Stops every voice note sent so far; each fails retryably.
  void _stopVoiceSends() {
    ++_voiceEpoch;
    _voiceStop.complete();
    _voiceStop = Completer<void>();
  }

  /// The request of a send in this chat still waiting for its receipt, as
  /// long as the chat has stayed open since it started. Once the chat is
  /// reopened its Retry is gone, so it holds nothing back; its record stays,
  /// so typed Send still matches a restored draft to that request instead
  /// of a new one.
  String? _liveHeldRequest() {
    final turn = _nativePendingFor(state.workspaceId ?? '');
    return turn != null && turn.version == _workspaceVersion
        ? turn.requestId
        : null;
  }

  /// Whether nothing is queued or replying, and no earlier send in this chat
  /// still waits for its receipt. Such a send holds the chat while the chat
  /// shows it unsaved, as a later receipt cannot settle it, unless it is
  /// note [id]'s own retry.
  bool _voiceSendIdleFor(String? id) {
    final held = _liveHeldRequest();
    final holds =
        held != null &&
        held != id &&
        state.messages.any(
          (message) =>
              message.role == 'user' &&
              !message.isPersisted &&
              message.clientRequestId == held,
        );
    return _queue.isEmpty && !state.isBusy && !holds;
  }

  /// Whether the chat is idle for note [id], waiting from the attempt's
  /// [wait] for it to settle. True once the scope is gone, since no send
  /// follows then.
  Future<bool> _voiceSendSettles(
    bool Function() current,
    String id,
    _AssistantVoiceWait wait,
  ) => _voiceWaitFor(() => !current() || _voiceSendIdleFor(id), wait);

  Future<bool> _voiceWaitFor(
    bool Function() ready,
    _AssistantVoiceWait wait,
  ) async {
    while (!ready() && !wait.over) {
      await Future<void>.delayed(assistantVoiceReplyPoll);
    }
    return ready();
  }

  /// A voice note whose send is discarded before its receipt arrives is
  /// left retryable; its Retry goes first, since it holds the chat.
  void _releaseUnreceivedVoice(String? requestId) {
    if (_nativePendingFor(state.workspaceId ?? '')?.requestId == requestId) {
      _releaseQueuedVoice(requestId, dispatched: true);
    }
  }

  /// A voice note whose queued send is dropped before it flushes was never
  /// sent, so it is left retryable rather than shown as delivered.
  void _releaseQueuedVoice(String? requestId, {bool dispatched = false}) {
    // A send dropped before it flushed never went out.
    if (!dispatched) _voiceQueued.remove(requestId);
    final attachments = state.attachmentsByMessageId[requestId];
    if (requestId == null ||
        attachments == null ||
        !_voiceRetries.containsKey(requestId)) {
      return;
    }
    _emitIfOpen(
      state.copyWith(
        attachmentsByMessageId: {
          ...state.attachmentsByMessageId,
          requestId: [
            for (final attachment in attachments)
              attachment.copyWith(
                uploadState: AssistantAttachmentUploadState.error,
                failure: AssistantAttachmentFailure.server,
              ),
          ],
        },
      ),
    );
  }
}
