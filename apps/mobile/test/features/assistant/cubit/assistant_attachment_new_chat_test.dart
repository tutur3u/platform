import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/assistant/cubit/assistant_chat_cubit.dart';
import 'package:mobile/features/assistant/data/assistant_memory_file.dart';
import 'package:mobile/features/assistant/data/assistant_preferences.dart';
import 'package:mobile/features/assistant/data/assistant_repository.dart';
import 'package:mobile/features/assistant/data/assistant_stream_parser.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mocktail/mocktail.dart';

class _Repository extends Mock implements AssistantRepository {}

class _Preferences extends Mock implements AssistantPreferences {}

AssistantVoiceSendSettings _settings() => (
  modelId: 'model',
  thinkingMode: AssistantThinkingMode.fast,
  creditSource: AssistantCreditSource.workspace,
  workspaceContextId: 'ws',
  creditWsId: null,
);

AssistantMemoryFile _file(String name) =>
    AssistantMemoryFile(name: name, bytes: Uint8List(4));

/// Attachments that create a chat while the session's settings load.
void main() {
  late _Repository repository;
  late _Preferences preferences;
  late List<String> created;
  late List<String?> uploads;
  late int sends;
  late List<Future<String?> Function()> readiness;
  late Stream<AssistantStreamEvent> Function() replies;
  Completer<void>? uploadGate;

  setUpAll(() {
    registerFallbackValue(AssistantThinkingMode.fast);
    registerFallbackValue(AssistantCreditSource.workspace);
    registerFallbackValue(
      AssistantFilePickerResult(
        id: 'fallback',
        file: _file('a.m4a'),
        name: 'a.m4a',
        size: 0,
        path: '',
        mimeType: 'audio/mp4',
      ),
    );
  });

  setUp(() {
    repository = _Repository();
    preferences = _Preferences();
    created = [];
    uploads = [];
    sends = 0;
    readiness = [];
    replies = () => const Stream.empty();
    uploadGate = null;
    var ids = 0;
    when(repository.generateUuid).thenAnswer((_) => 'id-${ids++}');
    when(
      () => repository.hasUnknownChatCreation(any()),
    ).thenAnswer((_) async => false);
    when(() => repository.currentActorId).thenReturn('actor');
    when(() => preferences.matchesResetActor('actor')).thenReturn(true);
    when(() => preferences.loadChatId(any())).thenAnswer((_) async => null);
    when(
      () => preferences.saveChatId(
        any(),
        any(),
        shouldWrite: any(named: 'shouldWrite'),
      ),
    ).thenAnswer((_) async {});
    when(
      () => repository.fetchRecentChats(wsId: any(named: 'wsId')),
    ).thenAnswer((_) async => []);
    when(
      () => repository.createChat(
        id: any(named: 'id'),
        wsId: any(named: 'wsId'),
        modelId: any(named: 'modelId'),
        message: any(named: 'message'),
        timezone: any(named: 'timezone'),
        initialSettings: any(named: 'initialSettings'),
        isCurrent: any(named: 'isCurrent'),
      ),
    ).thenAnswer((invocation) async {
      created.add(invocation.namedArguments[#modelId] as String);
      return const AssistantChatRecord(id: 'native');
    });
    when(
      () => repository.uploadAttachment(
        wsId: any(named: 'wsId'),
        chatId: any(named: 'chatId'),
        file: any(named: 'file'),
        onProgress: any(named: 'onProgress'),
      ),
    ).thenAnswer((invocation) async {
      final chatId = invocation.namedArguments[#chatId] as String?;
      final file =
          invocation.namedArguments[#file] as AssistantFilePickerResult;
      uploads.add(chatId);
      await uploadGate?.future;
      return AssistantAttachment(
        id: file.id,
        name: file.name,
        size: file.size,
        type: file.mimeType,
        storagePath: 'chats/$chatId/${file.name}',
        uploadState: AssistantAttachmentUploadState.uploaded,
      );
    });
    when(
      () => repository.streamChat(
        chatId: any(named: 'chatId'),
        wsId: any(named: 'wsId'),
        workspaceContextId: any(named: 'workspaceContextId'),
        modelId: any(named: 'modelId'),
        messages: any(named: 'messages'),
        thinkingMode: any(named: 'thinkingMode'),
        creditSource: any(named: 'creditSource'),
        timezone: any(named: 'timezone'),
        attachments: any(named: 'attachments'),
        creditWsId: any(named: 'creditWsId'),
        admission: any(named: 'admission'),
      ),
    ).thenAnswer((_) {
      sends++;
      return replies();
    });
  });

  /// Waits until the creation is waiting on the session.
  Future<void> waiting() async {
    for (var i = 0; i < 200 && readiness.isNotEmpty; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 10));
    }
    expect(readiness, isEmpty);
  }

  Future<AssistantChatCubit> load() async {
    final cubit = AssistantChatCubit(
      repository: repository,
      preferences: preferences,
      onWorkspaceContextChanged: (_) async {},
      onSoulRefreshRequested: () async {},
      onImmersiveModeChanged: (_) {},
      onChatRestored: (_) async {},
      // Once the queued answers run out, the session is ready.
      awaitNewChatModel: (isCurrent) async =>
          readiness.isEmpty ? 'model' : await readiness.removeAt(0)(),
      awaitSettingsSaved: (isCurrent) async =>
          readiness.isEmpty || await readiness.removeAt(0)() != null,
    );
    addTearDown(cubit.close);
    await cubit.loadWorkspace('ws');
    return cubit;
  }

  test(
    'an attachment removed while the session loads creates no chat',
    () async {
      final loaded = Completer<String?>();
      readiness.add(() => loaded.future);
      final cubit = await load();
      final adding = cubit.addComposerAttachments(
        wsId: 'ws',
        files: [_file('notes.m4a')],
        modelId: 'model',
        timezone: 'UTC',
      );
      await waiting();
      await cubit.removeComposerAttachment(
        wsId: 'ws',
        attachmentId: cubit.state.composerAttachments.single.id,
      );
      loaded.complete('model');
      await adding;
      expect(created, isEmpty);
      expect(uploads, isEmpty);
      expect(cubit.state.storedChatId, isNull);
    },
  );

  test(
    'a chat for an attachment uses the model loaded after the wait',
    () async {
      final loaded = Completer<String?>();
      readiness.add(() => loaded.future);
      final cubit = await load();
      final adding = cubit.addComposerAttachments(
        wsId: 'ws',
        files: [_file('notes.m4a')],
        modelId: 'model-before-load',
        timezone: 'UTC',
      );
      await waiting();
      loaded.complete('model-after-load');
      await adding;
      expect(created, ['model-after-load']);
      expect(uploads, ['native']);
      expect(cubit.state.storedChatId, 'native');
    },
  );

  test('retry sends a voice note into a chat another send created', () async {
    readiness
      ..add(() async => null)
      ..add(() async => 'model');
    final cubit = await load();
    await cubit.sendVoiceMessage(
      wsId: 'ws',
      file: _file('voice.m4a'),
      timezone: 'UTC',
      message: 'Voice',
      settings: _settings,
    );
    final voice = cubit.state.messages.single.id;
    expect(
      cubit.state.attachmentsByMessageId[voice]!.single.failure,
      AssistantAttachmentFailure.network,
    );

    await cubit.addComposerAttachments(
      wsId: 'ws',
      files: [_file('notes.m4a')],
      modelId: 'model',
      timezone: 'UTC',
    );
    expect(cubit.state.storedChatId, 'native');

    await cubit.retryVoiceMessage(voice);
    // The queued send dispatches after its debounce.
    await Future<void>.delayed(const Duration(milliseconds: 400));
    expect(created, hasLength(1));
    expect(uploads, ['native', 'native']);
    expect(sends, 1);
    expect(
      cubit.state.attachmentsByMessageId[voice]!.single.uploadState,
      AssistantAttachmentUploadState.uploaded,
    );
  });

  Future<void> createChat(AssistantChatCubit cubit, String wsId) =>
      cubit.addComposerAttachments(
        wsId: wsId,
        files: [_file('notes.m4a')],
        modelId: 'model',
        timezone: 'UTC',
      );

  Future<void> sendVoice(AssistantChatCubit cubit, String wsId) =>
      cubit.sendVoiceMessage(
        wsId: wsId,
        file: _file('voice.m4a'),
        timezone: 'UTC',
        message: 'Voice',
        settings: _settings,
      );

  test(
    'a voice note never interrupts a reply started while it waits',
    () async {
      final saved = Completer<String?>();
      readiness
        ..add(() async => 'model')
        ..add(() => saved.future);
      // The typed reply keeps streaming.
      replies = () => StreamController<AssistantStreamEvent>().stream;
      final cubit = await load();
      unawaited(sendVoice(cubit, 'ws'));
      await waiting();

      await cubit.submit(
        wsId: 'ws',
        message: 'Typed',
        modelId: 'model',
        thinkingMode: AssistantThinkingMode.fast,
        creditSource: AssistantCreditSource.workspace,
        workspaceContextId: 'ws',
        timezone: 'UTC',
      );
      await Future<void>.delayed(const Duration(milliseconds: 400));
      expect(sends, 1);
      expect(cubit.state.isBusy, isTrue);

      saved.complete('model');
      await Future<void>.delayed(const Duration(milliseconds: 400));
      expect(sends, 1);
      expect(cubit.state.isBusy, isTrue);
    },
  );

  test('a voice note in a new workspace ignores the previous queue', () async {
    final cubit = await load();
    await createChat(cubit, 'ws');
    unawaited(sendVoice(cubit, 'ws'));
    for (var i = 0; i < 100 && cubit.state.queuedMessages.isEmpty; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    expect(cubit.state.queuedMessages, isNotEmpty);
    await cubit.loadWorkspace('ws-next');

    await sendVoice(cubit, 'ws-next').timeout(const Duration(seconds: 5));
    await Future<void>.delayed(const Duration(milliseconds: 400));
    expect(sends, 1);
    final voice = cubit.state.attachmentsByMessageId.values.single.single;
    expect(voice.uploadState, AssistantAttachmentUploadState.uploaded);
  });

  Future<void> typed(AssistantChatCubit cubit) => cubit.submit(
    wsId: 'ws',
    message: 'Typed',
    modelId: 'model',
    thinkingMode: AssistantThinkingMode.fast,
    creditSource: AssistantCreditSource.workspace,
    workspaceContextId: 'ws',
    timezone: 'UTC',
  );

  test(
    'a new chat note reads settings once the reply before it ends',
    () async {
      var prepares = 0;
      readiness.add(() async => 'model');
      final cubit = await load();
      final reply = StreamController<AssistantStreamEvent>();
      replies = () => reply.stream;
      uploadGate = Completer<void>();
      unawaited(sendVoice(cubit, 'ws'));
      for (var i = 0; i < 100 && uploads.isEmpty; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      expect(cubit.state.storedChatId, 'native');

      // A typed reply runs while the note uploads; a settings change then
      // waits for its save.
      await typed(cubit);
      await Future<void>.delayed(const Duration(milliseconds: 400));
      expect(cubit.state.isBusy, isTrue);
      final saved = Completer<String?>();
      readiness.add(() {
        prepares++;
        return saved.future;
      });
      uploadGate!.complete();
      await Future<void>.delayed(const Duration(milliseconds: 300));
      expect(prepares, 0);

      await reply.close();
      await Future<void>.delayed(const Duration(milliseconds: 300));
      expect(prepares, 1);
      expect(sends, 1);
      saved.complete('model');
      await Future<void>.delayed(const Duration(milliseconds: 600));
      expect(sends, 2);
    },
  );

  test('a voice note recorded while a reply runs waits for it', () async {
    final cubit = await load();
    await createChat(cubit, 'ws');
    final reply = StreamController<AssistantStreamEvent>();
    replies = () => reply.stream;
    await typed(cubit);
    await Future<void>.delayed(const Duration(milliseconds: 400));
    expect(cubit.state.isBusy, isTrue);

    final sending = sendVoice(cubit, 'ws');
    await Future<void>.delayed(const Duration(milliseconds: 300));
    expect(cubit.state.messages.where((m) => m.role == 'user'), hasLength(2));
    expect(sends, 1);

    await reply.close();
    await sending.timeout(const Duration(seconds: 5));
    await Future<void>.delayed(const Duration(milliseconds: 400));
    expect(sends, 2);
  });

  test(
    'a voice note stopped before its queued send flushes stays retryable',
    () async {
      final cubit = await load();
      await createChat(cubit, 'ws');
      var live = true;
      final sending = cubit.sendVoiceMessage(
        wsId: 'ws',
        file: _file('voice.m4a'),
        timezone: 'UTC',
        message: 'Voice',
        settings: _settings,
        isCurrentActor: () => live,
      );
      for (var i = 0; i < 100 && cubit.state.queuedMessages.isEmpty; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      expect(cubit.state.queuedMessages, isNotEmpty);
      await sending;
      live = false;
      await Future<void>.delayed(const Duration(milliseconds: 400));
      expect(sends, 0);
      final voice = cubit.state.attachmentsByMessageId.values.single.single;
      expect(voice.uploadState, AssistantAttachmentUploadState.error);
      expect(voice.failure!.retryable, isTrue);
    },
  );

  test('a voice note in an open chat waits for a settings save', () async {
    final cubit = await load();
    await createChat(cubit, 'ws');
    final saved = Completer<String?>();
    readiness.add(() => saved.future);
    final sending = sendVoice(cubit, 'ws');
    await Future<void>.delayed(const Duration(milliseconds: 400));
    expect(sends, 0);

    saved.complete('model');
    await sending;
    await Future<void>.delayed(const Duration(milliseconds: 400));
    expect(sends, 1);
  });
}
