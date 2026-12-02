import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/assistant/data/assistant_chat_persistence_contract.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/assistant/widgets/assistant_composer_dock.dart';
import 'package:mobile/features/chat/data/chat_stream_parser.dart';
import 'package:mobile/features/chat/models/chat_initial_ai_settings.dart';
import 'package:mobile/features/chat/models/chat_models.dart';

import 'assistant_settings_repair_harness.dart';

export 'assistant_settings_repair_harness.dart';

const voiceCreatedChat = '88888888-8888-4888-8888-888888888888';
const voiceModelB = AssistantGatewayModel(
  value: 'synthetic/model-b',
  label: 'Model B',
  provider: 'synthetic',
);

/// Assigns the server's own id to a created conversation, as production does.
/// A first message's creation answers once [firstGate] is released.
class VoiceApi extends SettingsApi {
  Completer<void>? firstGate;

  @override
  Future<http.StreamedResponse> sendJsonStreamAcknowledged(
    String method,
    String path,
    Object? rawBody, {
    required ApiMutationAdmission admission,
    String accept = 'text/event-stream',
  }) async {
    await firstGate?.future;
    return await super.sendJsonStreamAcknowledged(
      method,
      path,
      rawBody,
      admission: admission,
      accept: accept,
    );
  }

  @override
  Future<Map<String, dynamic>> postJson(
    String path,
    Object? body, {
    bool requiresAuth = true,
    Duration timeout = const Duration(seconds: 30),
  }) {
    final input = body! as Map<String, dynamic>;
    return super.postJson(path, {
      ...input,
      'id': input['id'] ?? voiceCreatedChat,
    });
  }
}

/// Loses the next send's stream once the server may have received it.
class LosingChats extends RepairChats {
  LosingChats(super.api);
  bool loseNext = false;

  /// Saves the next message, then loses its reply.
  bool failAfterReceipt = false;

  static Stream<ChatMessageStreamEvent> _receiptOnly(
    Stream<ChatMessageStreamEvent> events,
  ) async* {
    await for (final event in events) {
      yield event;
      break;
    }
    throw const SocketException('Reply lost');
  }

  /// Saves the next message, then refuses its reply for insufficient
  /// credits once completed.
  Completer<void>? denyGate;

  /// Refuses the next send for lack of access before its receipt.
  bool refuseNext = false;

  static Stream<ChatMessageStreamEvent> _denied(
    Stream<ChatMessageStreamEvent> events,
    Future<void> gate,
  ) async* {
    await for (final event in events) {
      yield event;
      break;
    }
    await gate;
    throw const ApiException(message: 'Out of credits', statusCode: 402);
  }

  /// How many attachments each send carried, and its request, in order.
  final sentAttachments = <int>[];
  final sentRequests = <String?>[];

  @override
  Stream<ChatMessageStreamEvent> sendMessageStream(
    String wsId,
    String conversationId, {
    required String content,
    ChatMessageKind kind = ChatMessageKind.user,
    List<ChatAttachmentDraft> attachments = const [],
    String? replyToMessageId,
    String? clientRequestId,
    bool miraMode = false,
    ApiMutationAdmission? admission,
  }) {
    sentAttachments.add(attachments.length);
    sentRequests.add(clientRequestId);
    if (refuseNext) {
      refuseNext = false;
      admission?.recordDispatchPossible();
      sends++;
      return Stream.error(
        const ApiException(message: 'No access', statusCode: 403),
      );
    }
    if (denyGate case final gate?) {
      denyGate = null;
      return _denied(
        super.sendMessageStream(
          wsId,
          conversationId,
          content: content,
          kind: kind,
          attachments: attachments,
          replyToMessageId: replyToMessageId,
          clientRequestId: clientRequestId,
          miraMode: miraMode,
          admission: admission,
        ),
        gate.future,
      );
    }
    if (failAfterReceipt) {
      failAfterReceipt = false;
      return _receiptOnly(
        super.sendMessageStream(
          wsId,
          conversationId,
          content: content,
          kind: kind,
          attachments: attachments,
          replyToMessageId: replyToMessageId,
          clientRequestId: clientRequestId,
          miraMode: miraMode,
          admission: admission,
        ),
      );
    }
    if (loseNext) {
      loseNext = false;
      admission?.recordDispatchPossible();
      sends++;
      return Stream.error(const SocketException('Stream lost'));
    }
    return super.sendMessageStream(
      wsId,
      conversationId,
      content: content,
      kind: kind,
      attachments: attachments,
      replyToMessageId: replyToMessageId,
      clientRequestId: clientRequestId,
      miraMode: miraMode,
      admission: admission,
    );
  }
}

/// Network-shaped creation and upload; credits answer once [creditsGate]
/// is released, with [credits] when set.
class VoiceRepository extends RepairRepository {
  VoiceRepository() : super(VoiceApi());
  late final _losing = LosingChats(api);
  @override
  LosingChats get chats => _losing;
  final uploads = <String?>[];
  Completer<void>? creditsGate;
  Completer<void>? createGate;

  /// Holds a created chat's response after the server stored it.
  Completer<void>? createdGate;

  /// Holds each upload before it completes; [nextUploadGate] holds only
  /// the next one.
  Completer<void>? uploadGate;
  Completer<void>? nextUploadGate;
  AssistantCredits? credits;
  Duration createDelay = const Duration(milliseconds: 400);

  /// Fails the next upload retryably.
  bool failNextUpload = false;

  /// The saved messages a reopened chat restores.
  List<AssistantMessage> restored = const [];

  @override
  Future<AssistantRestoredChat?> restoreChat({
    required String wsId,
    required String chatId,
    bool forceRefresh = false,
    AssistantChatCacheOrigin? cacheOrigin,
  }) async => AssistantRestoredChat(
    chat: AssistantChatRecord(id: chatId),
    messages: restored,
    attachmentsByMessageId: const {},
  );

  /// Settings the server stores for a created chat beyond what it was sent.
  Map<String, dynamic> storedAfterCreate = {};

  @override
  Future<AssistantCredits> fetchCredits(
    String wsId, {
    bool forceRefresh = false,
  }) async {
    await creditsGate?.future;
    return credits ??
        await super.fetchCredits(wsId, forceRefresh: forceRefresh);
  }

  @override
  Future<AssistantChatRecord> createChat({
    required String id,
    required String wsId,
    required String modelId,
    required String message,
    required String timezone,
    ChatInitialAiSettings? initialSettings,
    bool Function()? isCurrent,
  }) async {
    await Future<void>.delayed(createDelay);
    await createGate?.future;
    final chat = await super.createChat(
      id: id,
      wsId: wsId,
      modelId: modelId,
      message: message,
      timezone: timezone,
      initialSettings: initialSettings,
      isCurrent: isCurrent,
    );
    api.settings.addAll(storedAfterCreate);
    await createdGate?.future;
    return chat;
  }

  @override
  Future<AssistantAttachment> uploadAttachment({
    required String wsId,
    required AssistantFilePickerResult file,
    String? chatId,
    void Function(double progress)? onProgress,
  }) async {
    uploads.add(chatId);
    for (var i = 1; i <= 3; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 200));
      onProgress?.call(i / 3);
    }
    final next = nextUploadGate;
    nextUploadGate = null;
    await next?.future;
    await uploadGate?.future;
    if (failNextUpload) {
      failNextUpload = false;
      throw const AssistantAttachmentUploadException(
        AssistantAttachmentFailure.network,
      );
    }
    return AssistantAttachment(
      id: file.id,
      name: file.name,
      size: file.size,
      type: file.mimeType,
      storagePath: 'chats/$chatId/${file.name}',
      uploadState: AssistantAttachmentUploadState.uploaded,
    );
  }
}

/// Serves the native recorder: each recording is a few bytes on disk.
void mockVoiceRecorder(WidgetTester tester, Directory recordings) {
  tester.binding.defaultBinaryMessenger
    ..setMockMethodCallHandler(
      const MethodChannel('com.llfbandit.record/messages'),
      (call) async {
        final arguments = call.arguments;
        if (call.method == 'create' && arguments is Map) {
          tester.binding.defaultBinaryMessenger.setMockStreamHandler(
            EventChannel(
              'com.llfbandit.record/events/${arguments['recorderId']}',
            ),
            MockStreamHandler.inline(onListen: (_, _) {}),
          );
        }
        if (call.method == 'start' && arguments is Map) {
          File(arguments['path'] as String).writeAsBytesSync([1, 2, 3, 4]);
        }
        return call.method == 'hasPermission' ? true : null;
      },
    )
    ..setMockMethodCallHandler(
      const MethodChannel('plugins.flutter.io/path_provider'),
      (call) async => recordings.path,
    );
}

Future<void> settleVoice(WidgetTester tester) async {
  for (var i = 0; i < 30; i++) {
    await tester.pump(const Duration(milliseconds: 100));
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 5)),
    );
  }
}

/// Records a voice note from the composer and sends it: the first tap on
/// the primary action pauses, the second sends. [whileSending] runs as the
/// note uploads.
Future<void> recordAndSend(
  WidgetTester tester, {
  Future<void> Function()? whileSending,
}) async {
  await tester.tap(
    find.byKey(const ValueKey('assistant-composer-microphone-slot')),
  );
  await settleVoice(tester);
  expect(
    find.byKey(const ValueKey('assistant-inline-voice-waveform')),
    findsOneWidget,
  );
  await tester.tap(find.byKey(const ValueKey('assistant-send')));
  await settleVoice(tester);
  await tester.tap(find.byKey(const ValueKey('assistant-send')));
  await whileSending?.call();
  await settleVoice(tester);
}

Future<void> untilUploading(
  WidgetTester tester,
  VoiceRepository repository,
) async {
  for (var i = 0; i < 30 && repository.uploads.isEmpty; i++) {
    await tester.pump(const Duration(milliseconds: 100));
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 5)),
    );
  }
  expect(repository.uploads, isNotEmpty);
  expect(repository.chats.sends, 0);
}

Future<void> typeAndSend(WidgetTester tester, String text) async {
  tester
          .widget<AssistantComposerDock>(find.byType(AssistantComposerDock))
          .controller
          .text =
      text;
  await tester.pump();
  await tester.tap(find.byKey(const ValueKey('assistant-send')));
  await settleVoice(tester);
}

int userMessages(RepairHarness h) =>
    h.chat.state.messages.where((message) => message.role == 'user').length;

void expectReplied(
  RepairHarness h,
  VoiceRepository repository, {
  int notes = 1,
}) {
  final created = h.chat.state.storedChatId;
  expect(created, voiceCreatedChat);
  expect(repository.api.creates, 1);
  expect(repository.uploads, List.filled(notes, created));
  expect(repository.chats.sends, notes);
  final attachments = h.chat.state.attachmentsByMessageId.values
      .expand((list) => list)
      .toList();
  expect(attachments, hasLength(notes));
  expect(
    attachments.map((attachment) => attachment.uploadState),
    everyElement(AssistantAttachmentUploadState.uploaded),
  );
  final roles = h.chat.state.messages.map((message) => message.role);
  expect(roles.where((role) => role == 'user'), hasLength(notes));
  expect(roles.where((role) => role == 'assistant'), hasLength(notes));
  expect(find.text('voice-message.m4a'), findsNWidgets(notes));
}
