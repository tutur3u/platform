import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart' show XFile;
import 'package:mobile/features/assistant/cubit/assistant_chat_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_shell_cubit.dart';
import 'package:mobile/features/assistant/data/assistant_memory_file.dart';
import 'package:mobile/features/assistant/local/assistant_local_chat_cubit.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';

import 'assistant_voice_harness.dart';

void main() {
  late Directory recordings;
  setUp(() => recordings = Directory.systemTemp.createTempSync('mira-voice'));
  tearDown(() => recordings.deleteSync(recursive: true));

  testWidgets('a voice note on a new chat creates it and gets a reply', (
    tester,
  ) async {
    final repository = VoiceRepository();
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);
    expect(h.chat.state.storedChatId, isNull);

    await recordAndSend(tester);
    expectReplied(h, repository);
  });

  testWidgets('a voice note sent while the session loads waits for it', (
    tester,
  ) async {
    // Free workspace credits move the session to personal credits, so the
    // loaded settings differ from the ones shown before the load.
    final repository = VoiceRepository()
      ..creditsGate = Completer<void>()
      ..credits = const AssistantCredits(remaining: 1000);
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
    expect(shell.state.creditSource, AssistantCreditSource.workspace);

    await recordAndSend(tester);
    expect(repository.api.creates, 0);

    repository.creditsGate!.complete();
    await settleVoice(tester);
    expect(shell.state.creditSource, AssistantCreditSource.personal);
    expect(repository.api.settings['creditSource'], 'personal');
    expectReplied(h, repository);
  });

  testWidgets('two voice notes sent while the session loads both get replies', (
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

    await recordAndSend(tester);
    await recordAndSend(tester);
    expect(repository.api.creates, 0);

    repository.creditsGate!.complete();
    await settleVoice(tester);
    await settleVoice(tester);
    expectReplied(h, repository, notes: 2);
  });

  testWidgets('a voice note the chat refuses before sending stays retryable', (
    tester,
  ) async {
    // The chat stores another mode than the session shows, as when a
    // settings change saved without its acknowledgment arriving.
    final repository = VoiceRepository()
      ..storedAfterCreate = {'thinkingMode': 'thinking'};
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(repository.chats.sends, 0);
    final note = h.chat.state.messages.single;
    final failed = h.chat.state.attachmentsByMessageId[note.id]!.single;
    expect(failed.uploadState, AssistantAttachmentUploadState.error);
    expect(failed.failure!.retryable, isTrue);
    final retry = find.textContaining('voice-message.m4a · ');
    expect(retry, findsOneWidget);

    // Retry sends it once the chat and the session agree again.
    repository.api.settings['thinkingMode'] = 'fast';
    await tester.tap(retry);
    await settleVoice(tester);
    expectReplied(h, repository);
  });

  testWidgets('a voice note sent as the first message creates its chat '
      'joins that chat', (tester) async {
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
    // The note shows once the first message's chat exists.
    expect(userMessages(h), 1);

    creating.complete();
    await settleVoice(tester);
    await settleVoice(tester);
    final created = h.chat.state.storedChatId;
    expect(created, isNotNull);
    expect(userMessages(h), 2);
    expect(repository.api.creates, 1);
    expect(repository.uploads, [created]);
    expect(repository.chats.sends, 2);
  });

  testWidgets('a message typed while a voice note creates the chat joins it', (
    tester,
  ) async {
    final repository = VoiceRepository()..createGate = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!repository.createGate!.isCompleted) {
        repository.createGate!.complete();
      }
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    await typeAndSend(tester, 'Plan my morning');
    expect(repository.api.creates, 0);

    repository.createGate!.complete();
    await settleVoice(tester);
    await settleVoice(tester);
    expect(h.chat.state.creationOutcomeUnknown, isFalse);
    expect(h.chat.state.storedChatId, voiceCreatedChat);
    expect(repository.api.creates, 1);
    expect(repository.uploads, [voiceCreatedChat]);
    expect(repository.chats.sends, 2);
    expect(userMessages(h), 2);
  });

  testWidgets('a message typed while a voice note waits for the session '
      'sends with the loaded settings', (tester) async {
    final repository = VoiceRepository()
      ..creditsGate = Completer<void>()
      ..credits = const AssistantCredits(remaining: 1000);
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!repository.creditsGate!.isCompleted) {
        repository.creditsGate!.complete();
      }
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    await typeAndSend(tester, 'Plan my morning');
    expect(repository.api.creates, 0);

    repository.creditsGate!.complete();
    await settleVoice(tester);
    await settleVoice(tester);
    expect(repository.api.settings['creditSource'], 'personal');
    expect(repository.api.creates, 1);
    expect(repository.chats.sends, 2);
    expect(userMessages(h), 2);
    expect(h.chat.state.status, isNot(AssistantChatStatus.error));
  });

  testWidgets('a message typed while the session loads sends with the '
      'settings of the chat a voice note created meanwhile', (tester) async {
    final repository = VoiceRepository()
      ..creditsGate = Completer<void>()
      ..credits = const AssistantCredits(remaining: 1000)
      ..createDelay = Duration.zero;
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!repository.creditsGate!.isCompleted) {
        repository.creditsGate!.complete();
      }
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    h.composer(tester).text = 'Plan my morning';
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('assistant-send')));
    // The chat is created before the typed send's debounce ends.
    repository.creditsGate!.complete();
    for (var i = 0; i < 10 && h.chat.state.storedChatId == null; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 5)),
      );
      await tester.pump(const Duration(milliseconds: 10));
    }
    expect(h.chat.state.storedChatId, voiceCreatedChat);
    expect(repository.chats.sends, 0);

    await settleVoice(tester);
    await settleVoice(tester);
    expect(repository.api.settings['creditSource'], 'personal');
    expect(repository.chats.sends, 2);
    expect(userMessages(h), 2);
  });

  // Each pair of delays has the second note poll for the chat just before
  // the first one does once the chat exists.
  for (final (gap, lead) in [(15, 40), (35, 30), (45, 10)]) {
    testWidgets('voice notes sent while the first message creates the chat '
        'keep their order ($gap, $lead)', (tester) async {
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
      await tester.pump(Duration(milliseconds: gap));
      await recordAndSend(tester);
      await tester.pump(Duration(milliseconds: lead));
      creating.complete();
      for (var i = 0; i < 4; i++) {
        await settleVoice(tester);
      }
      final notes = h.chat.state.messages
          .where((m) => m.role == 'user')
          .skip(1)
          .map((m) => m.clientRequestId)
          .toList();
      final sent = repository.chats.sentRequests.skip(1).toList();
      expect(sent, hasLength(2));
      expect(sent, notes);
      // Request ids are issued in the order the notes were sent.
      expect(sent.first!.compareTo(sent.last!), lessThan(0));
    });
  }

  testWidgets('a mode change while a voice note creates its chat is refused, '
      'so the note sends with the settings its chat stores', (tester) async {
    final repository = VoiceRepository()..createGate = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!repository.createGate!.isCompleted) {
        repository.createGate!.complete();
      }
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);

    await recordAndSend(tester);
    expect(h.chat.attachmentChatDispatched, isTrue);
    final shell = h.pageContext.read<AssistantShellCubit>();
    final before = shell.state.thinkingMode;
    unawaited(
      shell.setThinkingMode(
        AssistantThinkingMode.values.firstWhere((mode) => mode != before),
      ),
    );
    await settleVoice(tester);
    expect(shell.state.thinkingMode, before);

    repository.createGate!.complete();
    await settleVoice(tester);
    await settleVoice(tester);
    expectReplied(h, repository);
  });

  for (final stale in ['background', 'open chat']) {
    testWidgets('attachments whose scope goes stale while they wait for the '
        'session stay retryable ($stale)', (tester) async {
      final repository = VoiceRepository()..creditsGate = Completer<void>();
      final h = RepairHarness(repository: repository);
      addTearDown(() async {
        if (!repository.creditsGate!.isCompleted) {
          repository.creditsGate!.complete();
        }
        await h.dispose(tester);
      });
      await h.mount(tester);
      String model() =>
          h.pageContext.read<AssistantShellCubit>().state.selectedModel.value;
      List<AssistantAttachmentUploadState> chips() => [
        for (final chip in h.chat.state.composerAttachments) chip.uploadState,
      ];
      var current = true;
      unawaited(
        h.chat.addComposerAttachments(
          wsId: h.chat.state.workspaceId!,
          files: [
            for (final name in ['notes.txt', 'plan.txt'])
              AssistantMemoryFile(
                name: name,
                bytes: Uint8List.fromList([1, 2, 3]),
              ),
          ],
          modelId: model(),
          timezone: 'UTC',
          isCurrentActor: () => current,
        ),
      );
      await settleVoice(tester);
      // Both files show at once, and the first waits for the session.
      expect(chips(), [
        AssistantAttachmentUploadState.uploading,
        AssistantAttachmentUploadState.uploading,
      ]);

      // The app is backgrounded or another chat opens, then the session loads.
      if (stale == 'background') {
        current = false;
      } else {
        unawaited(h.chat.openChatById(repairWorkspace, repairChat));
        await settleVoice(tester);
      }
      repository.creditsGate!.complete();
      await settleVoice(tester);
      expect(chips(), [
        AssistantAttachmentUploadState.error,
        AssistantAttachmentUploadState.error,
      ]);
      for (final chip in h.chat.state.composerAttachments) {
        expect(chip.failure!.retryable, isTrue);
      }

      // Retry uploads each in the current scope.
      current = true;
      for (final chip in List.of(h.chat.state.composerAttachments)) {
        unawaited(
          h.chat.retryComposerAttachment(
            wsId: repairWorkspace,
            attachmentId: chip.id,
            modelId: model(),
            timezone: 'UTC',
          ),
        );
        await settleVoice(tester);
      }
      expect(chips(), [
        AssistantAttachmentUploadState.uploaded,
        AssistantAttachmentUploadState.uploaded,
      ]);
    });
  }

  testWidgets('a picked file that cannot be read still lets the files before '
      'it upload', (tester) async {
    final repository = VoiceRepository();
    final h = RepairHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    Object? failure;
    unawaited(
      h.chat
          .addComposerAttachments(
            wsId: h.chat.state.workspaceId!,
            files: [
              AssistantMemoryFile(
                name: 'notes.txt',
                bytes: Uint8List.fromList([1, 2, 3]),
              ),
              _UnreadableFile(),
            ],
            modelId: h.pageContext
                .read<AssistantShellCubit>()
                .state
                .selectedModel
                .value,
            timezone: 'UTC',
          )
          .catchError((Object error) => failure = error),
    );
    await settleVoice(tester);
    expect(failure, isA<FileSystemException>());
    expect(
      h.chat.state.composerAttachments.single.uploadState,
      AssistantAttachmentUploadState.uploaded,
    );
  });

  // Runs last: its retired creation leaves the process-wide creation hold
  // for this actor and workspace, which no later new chat could pass.
  testWidgets('a typed message that goes stale while it joins the chat '
      'leaves the draft free', (tester) async {
    final repository = VoiceRepository()..createGate = Completer<void>();
    final h = RepairHarness(repository: repository);
    addTearDown(() async {
      if (!repository.createGate!.isCompleted) {
        repository.createGate!.complete();
      }
      await h.dispose(tester);
    });
    await h.mount(tester);
    mockVoiceRecorder(tester, recordings);
    final local = h.pageContext.read<AssistantLocalChatCubit>();

    await recordAndSend(tester);
    await typeAndSend(tester, 'Plan my morning');
    expect(h.chat.state.status, AssistantChatStatus.submitting);
    unawaited(local.select(null));
    await settleVoice(tester);
    repository.createGate!.complete();
    await settleVoice(tester);
    expect(h.chat.state.isBusy, isFalse);
    expect(userMessages(h), 1);

    // The draft takes the next message instead of refusing it as busy.
    await typeAndSend(tester, 'Plan my day');
    expect(userMessages(h), 2);
  });
}

/// A picked file removed from the device before Mira reads it.
final class _UnreadableFile extends PlatformFile {
  static const _gone = FileSystemException('Gone');
  @override
  String get name => 'gone.txt';
  @override
  Uri get uri => Uri(scheme: 'memory', path: name);
  @override
  XFile get xFile => throw _gone;
  @override
  int lengthSync() => throw _gone;
  @override
  Future<int> length() async => throw _gone;
  @override
  Future<Uint8List> readAsBytes() async => throw _gone;
  @override
  Stream<Uint8List> readAsByteStream() => Stream.error(_gone);
}
