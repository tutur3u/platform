import 'dart:async';
import 'dart:io';

import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/assistant/cubit/assistant_shell_cubit.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';

import 'assistant_voice_harness.dart';

void main() {
  late Directory recordings;
  setUp(() => recordings = Directory.systemTemp.createTempSync('mira-voice'));
  tearDown(() => recordings.deleteSync(recursive: true));

  testWidgets('Retry on the chat retries a note that sent after a later '
      'message', (tester) async {
    final repository = VoiceRepository();
    final uploading = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!uploading.isCompleted) uploading.complete();
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    repository.nextUploadGate = uploading;
    await recordAndSend(tester);
    final note = h.chat.state.messages.lastWhere((m) => m.role == 'user');
    await typeAndSend(tester, 'Plan my morning');
    await settleVoice(tester);
    final typed = h.chat.state.messages.lastWhere((m) => m.role == 'user');
    expect(typed.clientRequestId, isNot(note.clientRequestId));

    // The note sends after the typed message and is saved, then its reply
    // is lost.
    repository.chats.failAfterReceipt = true;
    uploading.complete();
    await settleVoice(tester);
    await settleVoice(tester);
    expect(h.chat.state.status, AssistantChatStatus.error);
    final sentBefore = List.of(repository.chats.sentRequests);
    expect(sentBefore.last, note.clientRequestId);

    final shell = h.pageContext.read<AssistantShellCubit>().state;
    final wsId = h.chat.state.workspaceId!;
    Future<void> retry() async {
      unawaited(
        h.chat.retryLast(
          wsId: wsId,
          creditWsId: shell.sendCreditWorkspace(wsId),
          modelId: shell.selectedModel.value,
          thinkingMode: shell.thinkingMode,
          creditSource: shell.creditSource,
          workspaceContextId: shell.workspaceContextId,
          timezone: 'UTC',
        ),
      );
      await settleVoice(tester);
      await settleVoice(tester);
    }

    // A retry whose reply is lost again keeps the next Retry on the note.
    for (final loses in [true, false]) {
      repository.chats.failAfterReceipt = loses;
      final before = repository.chats.sentRequests.length;
      await retry();
      final retried = repository.chats.sentRequests.skip(before);
      expect(retried, isNotEmpty);
      expect(retried, everyElement(isNot(typed.clientRequestId)));
      expect(repository.chats.sentAttachments.last, 1);
    }
    expect(h.chat.state.status, isNot(AssistantChatStatus.error));
    expect(userMessages(h), 3);
  });

  testWidgets('a note restored unsaved after the chat reopens holds no later '
      'note back', (tester) async {
    final repository = VoiceRepository();
    repository.chats.loseNext = true;
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(repository.chats.sends, 1);
    final note = h.chat.state.messages.singleWhere((m) => m.role == 'user');
    final wsId = h.chat.state.workspaceId!;
    final chatId = h.chat.state.storedChatId!;
    await h.startNew(tester);
    // A cached copy still shows the note unsaved.
    repository.restored = [note.copyWith(isPersisted: false)];
    unawaited(h.chat.openChatById(wsId, chatId));
    await settleVoice(tester);
    expect(userMessages(h), 1);

    await recordAndSend(tester);
    await settleVoice(tester);
    expect(repository.chats.sends, 2);
  });

  testWidgets('Retry on the chat never sends a note whose queued send was '
      'replaced', (tester) async {
    final repository = VoiceRepository();
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);
    final shell = h.pageContext.read<AssistantShellCubit>().state;
    Future<void> retry() {
      final wsId = h.chat.state.workspaceId!;
      return h.chat.retryLast(
        wsId: wsId,
        creditWsId: shell.sendCreditWorkspace(wsId),
        modelId: shell.selectedModel.value,
        thinkingMode: shell.thinkingMode,
        creditSource: shell.creditSource,
        workspaceContextId: shell.workspaceContextId,
        timezone: 'UTC',
      );
    }

    await recordAndSend(tester);
    repository.chats.failAfterReceipt = true;
    await typeAndSend(tester, 'Plan my morning');
    await settleVoice(tester);
    expect(h.chat.state.status, AssistantChatStatus.error);
    final typed = h.chat.state.messages.lastWhere((m) => m.role == 'user');

    // Retry on the chat replaces the note's send during its debounce, and
    // the retried message fails again.
    await recordAndSend(
      tester,
      whileSending: () async {
        for (var i = 0; i < 100 && h.chat.state.queuedMessages.isEmpty; i++) {
          await tester.pump(const Duration(milliseconds: 10));
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 2)),
          );
        }
        expect(h.chat.state.queuedMessages, isNotEmpty);
        repository.chats.failAfterReceipt = true;
        unawaited(retry());
      },
    );
    await settleVoice(tester);
    final note = h.chat.state.messages.lastWhere((m) => m.role == 'user');
    expect(note.clientRequestId, isNot(typed.clientRequestId));

    unawaited(retry());
    await settleVoice(tester);
    await settleVoice(tester);
    expect(
      repository.chats.sentRequests,
      isNot(contains(note.clientRequestId)),
    );
  });

  testWidgets('a refused reply restores its message, not a later voice '
      'note, to the composer', (tester) async {
    final repository = VoiceRepository();
    final refusing = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!refusing.isCompleted) refusing.complete();
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await typeAndSend(tester, 'Plan my morning');
    expect(repository.chats.sends, 1);
    repository.chats.denyGate = refusing;
    await typeAndSend(tester, 'Plan my day');
    await recordAndSend(tester);
    expect(h.composer(tester).text, isEmpty);

    refusing.complete();
    await settleVoice(tester);
    expect(h.composer(tester).text, 'Plan my day');
    // The message was saved, so the note sends once its reply settles.
    await settleVoice(tester);
    expect(repository.chats.sends, 3);
    expect(h.composer(tester).text, 'Plan my day');
  });

  testWidgets('a refused voice note restores no earlier message', (
    tester,
  ) async {
    final repository = VoiceRepository();
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await typeAndSend(tester, 'Plan my morning');
    repository.chats.refuseNext = true;
    await recordAndSend(tester);
    expect(h.chat.state.status, AssistantChatStatus.error);
    expect(h.composer(tester).text, isEmpty);
  });

  testWidgets('a voice note refused after a later message restores neither', (
    tester,
  ) async {
    final repository = VoiceRepository();
    final uploading = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!uploading.isCompleted) uploading.complete();
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await typeAndSend(tester, 'Plan my morning');
    repository.nextUploadGate = uploading;
    await recordAndSend(tester);
    repository.chats.failAfterReceipt = true;
    await typeAndSend(tester, 'Plan my day');
    expect(repository.chats.sends, 2);

    repository.chats.denyGate = Completer<void>()..complete();
    uploading.complete();
    await settleVoice(tester);
    expect(repository.chats.sentRequests, hasLength(3));
    expect(h.chat.state.status, AssistantChatStatus.error);
    expect(h.composer(tester).text, isEmpty);
  });
}
