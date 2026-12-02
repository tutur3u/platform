import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/features/assistant/cubit/assistant_shell_cubit.dart';
import 'package:mobile/features/assistant/local/assistant_local_chat_cubit.dart';
import 'package:mobile/features/assistant/local/assistant_local_model.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/assistant/widgets/assistant_composer_dock.dart';

import 'assistant_voice_harness.dart';

void main() {
  late Directory recordings;
  setUp(() => recordings = Directory.systemTemp.createTempSync('mira-voice'));
  tearDown(() => recordings.deleteSync(recursive: true));

  testWidgets('a voice note never interrupts the reply before it', (
    tester,
  ) async {
    final repository = VoiceRepository();
    final replying = Completer<void>();
    repository.chats.acknowledgmentGate = replying;
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!replying.isCompleted) replying.complete();
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    for (var i = 0; i < 3; i++) {
      await recordAndSend(tester);
    }
    // The first reply outlasts the two minutes each later note waits, the
    // last one included, though it also waits its turn behind the second.
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(seconds: 30));
    }
    await settleVoice(tester);
    expect(repository.chats.sends, 1);
    expect(h.chat.state.isBusy, isTrue);
    final later = h.chat.state.messages
        .where((message) => message.role == 'user')
        .skip(1);
    for (final note in later) {
      final waiting = h.chat.state.attachmentsByMessageId[note.id]!.single;
      expect(waiting.uploadState, AssistantAttachmentUploadState.error);
      expect(waiting.failure!.retryable, isTrue);
    }

    replying.complete();
    await settleVoice(tester);
    for (var i = 0; i < 2; i++) {
      await tester.tap(find.textContaining('voice-message.m4a · ').first);
      await settleVoice(tester);
    }
    expectReplied(h, repository, notes: 3);
  });

  testWidgets('a voice note waits behind a send that lost its receipt', (
    tester,
  ) async {
    final repository = VoiceRepository();
    repository.chats.loseNext = true;
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(repository.chats.sends, 1);
    expect(h.chat.state.status, AssistantChatStatus.error);

    await recordAndSend(tester);
    await tester.pump(const Duration(minutes: 3));
    await settleVoice(tester);
    // The second note never sends past the first one's unresolved hold.
    expect(repository.chats.sends, 1);
    final second = h.chat.state.messages.lastWhere((m) => m.role == 'user');
    final held = h.chat.state.attachmentsByMessageId[second.id]!.single;
    expect(held.uploadState, AssistantAttachmentUploadState.error);
    expect(held.failure!.retryable, isTrue);
  });

  testWidgets('a voice note keeps sending across a cloud model change', (
    tester,
  ) async {
    final repository = VoiceRepository();
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);
    final local = h.pageContext.read<AssistantLocalChatCubit>();
    final shell = h.pageContext.read<AssistantShellCubit>();
    final scope = local.scopeVersion;

    await recordAndSend(
      tester,
      whileSending: () async {
        await untilUploading(tester, repository);
        unawaited(
          tester
              .widget<AssistantComposerDock>(find.byType(AssistantComposerDock))
              .onModelSelected(voiceModelB),
        );
      },
    );
    expect(local.scopeVersion, greaterThan(scope));
    // The chat stores the new model and the note is sent with it.
    expect(shell.state.selectedModel, voiceModelB);
    expect(repository.api.settings['modelId'], voiceModelB.value);
    expectReplied(h, repository);
  });

  testWidgets('switching to an on-device model stops a voice note', (
    tester,
  ) async {
    final repository = VoiceRepository();
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);
    final local = h.pageContext.read<AssistantLocalChatCubit>();

    await recordAndSend(
      tester,
      whileSending: () async {
        await untilUploading(tester, repository);
        unawaited(local.select(assistantLocalModels.first.id));
      },
    );
    expect(local.state.local, isTrue);
    expect(repository.chats.sends, 0);
    final note = h.chat.state.attachmentsByMessageId.values.single.single;
    expect(note.uploadState, AssistantAttachmentUploadState.error);
    expect(note.failure!.retryable, isTrue);
  }, timeout: const Timeout(Duration(seconds: 90)));

  testWidgets('opening Assistant settings stops a voice note retryably', (
    tester,
  ) async {
    final repository = VoiceRepository()..uploadGate = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(
      tester,
      whileSending: () async {
        await untilUploading(tester, repository);
        h.actions.state
            .resolveForLocation('/assistant')
            .firstWhere((action) => action.id == 'assistant-more')
            .onPressed!
            .call();
        await tester.pump(const Duration(milliseconds: 300));
        await tester.tap(find.byKey(const ValueKey('assistant-more-settings')));
        await tester.pump(const Duration(milliseconds: 300));
        // Back on the chat before the upload ends.
        GoRouter.of(h.pageContext).pop();
        await settleVoice(tester);
        repository.uploadGate!.complete();
      },
    );
    expect(repository.chats.sends, 0);
    final note = h.chat.state.attachmentsByMessageId.values.single.single;
    expect(note.uploadState, AssistantAttachmentUploadState.error);
    expect(note.failure!.retryable, isTrue);

    await tester.tap(find.textContaining('voice-message.m4a · '));
    await settleVoice(tester);
    expectReplied(h, repository);
  });

  testWidgets('retrying a note whose reply was lost sends its audio again', (
    tester,
  ) async {
    final repository = VoiceRepository();
    repository.chats.loseNext = true;
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(h.chat.state.status, AssistantChatStatus.error);
    await tester.tap(find.textContaining('voice-message.m4a · '));
    await settleVoice(tester);
    expect(repository.chats.sentAttachments, [1, 1]);
    final note = h.chat.state.attachmentsByMessageId.values.single.single;
    expect(note.uploadState, AssistantAttachmentUploadState.uploaded);
    expect(
      h.chat.state.messages.where((message) => message.role == 'assistant'),
      hasLength(1),
    );
  });

  testWidgets('retrying the send that holds the chat lets later notes send', (
    tester,
  ) async {
    final repository = VoiceRepository();
    repository.chats.loseNext = true;
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    await recordAndSend(tester);
    expect(repository.chats.sends, 1);
    // Only the first note, whose receipt was lost, offers Retry.
    await tester.tap(find.textContaining('voice-message.m4a · '));
    await settleVoice(tester);
    await settleVoice(tester);
    final notes = h.chat.state.messages.where((m) => m.role == 'user');
    expect(repository.chats.sentRequests, [
      notes.first.clientRequestId,
      notes.first.clientRequestId,
      notes.last.clientRequestId,
    ]);
    expect(
      h.chat.state.messages.where((message) => message.role == 'assistant'),
      hasLength(2),
    );
  });

  testWidgets('a note stopped during its upload never holds the next note', (
    tester,
  ) async {
    final repository = VoiceRepository();
    final stalled = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!stalled.isCompleted) stalled.complete();
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(repository.chats.sends, 1);
    repository.nextUploadGate = stalled;
    await recordAndSend(
      tester,
      whileSending: () async {
        for (var i = 0; i < 30 && repository.uploads.length < 2; i++) {
          await tester.pump(const Duration(milliseconds: 100));
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 5)),
          );
        }
        h.actions.state
            .resolveForLocation('/assistant')
            .firstWhere((action) => action.id == 'assistant-more')
            .onPressed!
            .call();
        await tester.pump(const Duration(milliseconds: 300));
        await tester.tap(find.byKey(const ValueKey('assistant-more-settings')));
        await settleVoice(tester);
        GoRouter.of(h.pageContext).pop();
      },
    );
    expect(repository.uploads, hasLength(2));

    // The stopped note's upload never ends, and the next note still sends.
    await recordAndSend(tester);
    await settleVoice(tester);
    expect(repository.chats.sends, 2);
  });

  testWidgets('a note in an open chat sends before the session loads', (
    tester,
  ) async {
    final repository = VoiceRepository()..creditsGate = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!repository.creditsGate!.isCompleted) {
        repository.creditsGate!.complete();
      }
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);
    final shell = h.pageContext.read<AssistantShellCubit>();
    expect(shell.sessionReady, isFalse);

    final wsId = h.chat.state.workspaceId!;
    unawaited(h.chat.openChatById(wsId, voiceCreatedChat));
    await settleVoice(tester);
    expect(h.chat.state.storedChatId, voiceCreatedChat);
    // The chat stores the settings the session shows.
    repository.api.settings = {
      'conversationId': voiceCreatedChat,
      'modelId': shell.state.selectedModel.value,
      'creditSource': shell.state.creditSource.name,
      'thinkingMode': shell.state.thinkingMode.name,
      'creditWsId': shell.state.sendCreditWorkspace(wsId),
    };
    await recordAndSend(tester);
    await settleVoice(tester);
    expect(repository.api.creates, 0);
    expect(repository.chats.sends, 1);
  });

  testWidgets('a slow upload does not use up the wait for a reply', (
    tester,
  ) async {
    final repository = VoiceRepository();
    final replying = Completer<void>();
    repository.chats.acknowledgmentGate = replying;
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!replying.isCompleted) replying.complete();
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    final uploading = repository.nextUploadGate = Completer<void>();
    await recordAndSend(tester);
    await tester.pump(const Duration(seconds: 115));
    uploading.complete();
    await settleVoice(tester);
    await tester.pump(const Duration(seconds: 10));
    replying.complete();
    await settleVoice(tester);
    await settleVoice(tester);
    expectReplied(h, repository, notes: 2);
  });

  testWidgets('voice notes send in the order they were sent', (tester) async {
    final repository = VoiceRepository();
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    final first = repository.nextUploadGate = Completer<void>();
    await recordAndSend(tester);
    // The third note uploads before the second.
    await recordAndSend(tester);
    expect(repository.chats.sends, 1);
    first.complete();
    await settleVoice(tester);
    await settleVoice(tester);
    final notes = h.chat.state.messages
        .where((message) => message.role == 'user')
        .map((message) => message.clientRequestId)
        .toList();
    expect(repository.chats.sentRequests, notes);
    expectReplied(h, repository, notes: 3);
  });

  testWidgets('opening Assistant settings before the receipt of a note '
      'leaves it retryable', (tester) async {
    final repository = VoiceRepository();
    final receipt = Completer<void>();
    repository.chats.acknowledgmentGate = receipt;
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!receipt.isCompleted) receipt.complete();
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(repository.chats.sends, 1);
    h.actions.state
        .resolveForLocation('/assistant')
        .firstWhere((action) => action.id == 'assistant-more')
        .onPressed!
        .call();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const ValueKey('assistant-more-settings')));
    // The stopped stream ends once its pending request settles.
    receipt.complete();
    await settleVoice(tester);
    GoRouter.of(h.pageContext).pop();
    await settleVoice(tester);
    final note = h.chat.state.attachmentsByMessageId.values.single.single;
    expect(note.uploadState, AssistantAttachmentUploadState.error);
    expect(note.failure!.retryable, isTrue);

    await tester.tap(find.textContaining('voice-message.m4a · '));
    await settleVoice(tester);
    expect(repository.chats.sends, 2);
    expect(
      h.chat.state.messages.where((message) => message.role == 'assistant'),
      hasLength(1),
    );

    // Once replied to, the note stays delivered when settings open again.
    h.actions.state
        .resolveForLocation('/assistant')
        .firstWhere((action) => action.id == 'assistant-more')
        .onPressed!
        .call();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const ValueKey('assistant-more-settings')));
    await settleVoice(tester);
    expect(
      h.chat.state.attachmentsByMessageId.values.single.single.uploadState,
      AssistantAttachmentUploadState.uploaded,
    );
  });

  testWidgets('a slow upload in another chat never holds a note here', (
    tester,
  ) async {
    final repository = VoiceRepository();
    final elsewhere = repository.nextUploadGate = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!elsewhere.isCompleted) elsewhere.complete();
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(repository.uploads, hasLength(1));
    await h.startNew(tester);
    await recordAndSend(tester);
    await tester.pump(const Duration(minutes: 3));
    await settleVoice(tester);
    final note = h.chat.state.messages.singleWhere((m) => m.role == 'user');
    expect(repository.chats.sentRequests, [note.clientRequestId]);
    expect(
      h.chat.state.attachmentsByMessageId.values.single.single.uploadState,
      AssistantAttachmentUploadState.uploaded,
    );
  });

  testWidgets('a note saved while its chat was closed holds nothing back '
      'once the chat reopens', (tester) async {
    final repository = VoiceRepository();
    final receipt = Completer<void>();
    repository.chats.acknowledgmentGate = receipt;
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!receipt.isCompleted) receipt.complete();
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(repository.chats.sends, 1);
    final wsId = h.chat.state.workspaceId!;
    final chatId = h.chat.state.storedChatId!;
    final note = h.chat.state.messages.singleWhere((m) => m.role == 'user');
    await h.startNew(tester);
    receipt.complete();
    await settleVoice(tester);

    repository.restored = [
      AssistantMessage(
        id: '99999999-9999-4999-8999-999999999999',
        role: 'user',
        clientRequestId: note.clientRequestId,
        parts: note.parts,
        isPersisted: true,
      ),
    ];
    unawaited(h.chat.openChatById(wsId, chatId));
    await settleVoice(tester);
    expect(h.chat.state.storedChatId, chatId);
    await recordAndSend(tester);
    await settleVoice(tester);
    expect(repository.chats.sends, 2);
  });

  testWidgets('a note lost before it was saved holds nothing back once its '
      'chat reopens without it', (tester) async {
    final repository = VoiceRepository();
    repository.chats.loseNext = true;
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(repository.chats.sends, 1);
    final wsId = h.chat.state.workspaceId!;
    final chatId = h.chat.state.storedChatId!;
    await h.startNew(tester);
    // The server never saved the note, so the reopened chat is empty.
    unawaited(h.chat.openChatById(wsId, chatId));
    await settleVoice(tester);
    expect(h.chat.state.storedChatId, chatId);
    expect(userMessages(h), 0);

    await recordAndSend(tester);
    await settleVoice(tester);
    expect(repository.chats.sends, 2);
  });

  testWidgets('a note sent after a saved message reopens leaves that '
      "message's resend matched to its request", (tester) async {
    final repository = VoiceRepository();
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    repository.chats.loseNext = true;
    await typeAndSend(tester, 'Plan my morning');
    expect(repository.chats.sends, 2);
    final typed = h.chat.state.messages.lastWhere((m) => m.role == 'user');
    final wsId = h.chat.state.workspaceId!;
    final chatId = h.chat.state.storedChatId!;
    await h.startNew(tester);
    // The server saved the message whose receipt was lost.
    repository.restored = [
      AssistantMessage(
        id: '99999999-9999-4999-8999-999999999999',
        role: 'user',
        clientRequestId: typed.clientRequestId,
        parts: typed.parts,
        isPersisted: true,
      ),
    ];
    unawaited(h.chat.openChatById(wsId, chatId));
    await settleVoice(tester);
    h.composer(tester).text = '';
    await tester.pump();
    await recordAndSend(tester);
    expect(repository.chats.sends, 3);

    // Sending the same text again matches the saved request, never a new one.
    await typeAndSend(tester, 'Plan my morning');
    await settleVoice(tester);
    expect(repository.chats.sentRequests, hasLength(3));
  });

  testWidgets('Retry on the chat retries the send that failed, not a later '
      'note whose upload failed', (tester) async {
    final repository = VoiceRepository();
    repository.chats.loseNext = true;
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(h.chat.state.status, AssistantChatStatus.error);
    final first = h.chat.state.messages.lastWhere((m) => m.role == 'user');
    repository.failNextUpload = true;
    await recordAndSend(tester);
    final later = h.chat.state.messages.lastWhere((m) => m.role == 'user');
    expect(later.id, isNot(first.id));

    final shell = h.pageContext.read<AssistantShellCubit>().state;
    unawaited(
      h.chat.retryLast(
        wsId: h.chat.state.workspaceId!,
        modelId: shell.selectedModel.value,
        thinkingMode: shell.thinkingMode,
        creditSource: shell.creditSource,
        workspaceContextId: shell.workspaceContextId,
        timezone: 'UTC',
      ),
    );
    await settleVoice(tester);
    await settleVoice(tester);
    expect(repository.chats.sentRequests, [
      first.clientRequestId,
      first.clientRequestId,
    ]);
    // The later note keeps its own Retry.
    final kept = h.chat.state.attachmentsByMessageId[later.id]!.single;
    expect(kept.uploadState, AssistantAttachmentUploadState.error);
    expect(kept.failure!.retryable, isTrue);
  });

  testWidgets('Retry on the chat retries a note whose receipt holds the '
      'chat before a later message', (tester) async {
    final repository = VoiceRepository();
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    repository.failNextUpload = true;
    await recordAndSend(tester);
    final note = h.chat.state.messages.lastWhere((m) => m.role == 'user');
    await typeAndSend(tester, 'Plan my morning');
    final typed = h.chat.state.messages.lastWhere((m) => m.role == 'user');
    repository.chats.loseNext = true;
    await tester.tap(find.textContaining('voice-message.m4a · '));
    await settleVoice(tester);
    await settleVoice(tester);
    expect(h.chat.state.status, AssistantChatStatus.error);

    final shell = h.pageContext.read<AssistantShellCubit>().state;
    unawaited(
      h.chat.retryLast(
        wsId: h.chat.state.workspaceId!,
        modelId: shell.selectedModel.value,
        thinkingMode: shell.thinkingMode,
        creditSource: shell.creditSource,
        workspaceContextId: shell.workspaceContextId,
        timezone: 'UTC',
      ),
    );
    await settleVoice(tester);
    await settleVoice(tester);
    final sent = repository.chats.sentRequests;
    expect(sent.where((r) => r == note.clientRequestId), hasLength(2));
    expect(sent.where((r) => r == typed.clientRequestId), hasLength(1));
  });

  // Runs last: stopping the first message's creation may leave the
  // process-wide creation hold for this actor and workspace.
  testWidgets('opening Assistant settings stops a note waiting for its chat', (
    tester,
  ) async {
    final repository = VoiceRepository();
    final api = repository.api as VoiceApi;
    final creating = api.firstGate = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!creating.isCompleted) creating.complete();
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await typeAndSend(tester, 'Plan my morning');
    await recordAndSend(tester);
    expect(userMessages(h), 1);
    h.actions.state
        .resolveForLocation('/assistant')
        .firstWhere((action) => action.id == 'assistant-more')
        .onPressed!
        .call();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const ValueKey('assistant-more-settings')));
    await tester.pump(const Duration(milliseconds: 300));
    creating.complete();
    await settleVoice(tester);
    await settleVoice(tester);
    expect(repository.uploads, isEmpty);
    final voice = h.chat.state.attachmentsByMessageId.values
        .expand((list) => list)
        .single;
    expect(voice.uploadState, AssistantAttachmentUploadState.error);
    expect(voice.failure!.retryable, isTrue);
  });
}
