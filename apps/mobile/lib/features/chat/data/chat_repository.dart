import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:http/http.dart' as http;
import 'package:mime/mime.dart';
import 'package:mobile/core/cache/cache_context.dart';
import 'package:mobile/core/cache/chat_attachment_delivery.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/core/cache/offline_read_through.dart';
import 'package:mobile/core/cache/offline_repository_write.dart';
import 'package:mobile/core/cache/pending_collection_overlay.dart';
import 'package:mobile/core/cache/pending_mutation_record.dart';
import 'package:mobile/core/utils/timezone.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/data/sources/api_error_code.dart';
import 'package:mobile/features/assistant/bridge/assistant_client_actions.dart';
import 'package:mobile/features/chat/data/chat_creation_receipt.dart';
import 'package:mobile/features/chat/data/chat_stream_completion.dart';
import 'package:mobile/features/chat/data/chat_stream_parser.dart';
import 'package:mobile/features/chat/models/chat_initial_ai_settings.dart';
import 'package:mobile/features/chat/models/chat_models.dart';

part 'chat_repository_panels.dart';
part 'chat_repository_safety.dart';

/// A history page, how many rows the server itself returned, and whether
/// it came from the network rather than the cache.
typedef ChatMessagePage = ({
  List<ChatMessage> messages,
  int serverCount,
  bool fromNetwork,
});

class ChatRepository {
  ChatRepository({
    ApiClient? apiClient,
    http.Client? httpClient,
    bool ownsApiClient = false,
    OfflineMutationQueue? mutationQueue,
    Future<String> Function()? deviceTimezone,
    List<String> Function()? miraClientCapabilities,
  }) : _apiClient = apiClient ?? ApiClient(),
       _httpClient = httpClient ?? http.Client(),
       _ownsApiClient = ownsApiClient || apiClient == null,
       _messageMutationQueue = mutationQueue ?? OfflineMutationQueue.instance,
       _deviceTimezone = deviceTimezone ?? getVerifiedDeviceTimezoneIdentifier,
       _miraClientCapabilities =
           miraClientCapabilities ?? AssistantClientActions.chatCapabilities;

  final ApiClient _apiClient;
  final Future<String> Function() _deviceTimezone;
  final List<String> Function() _miraClientCapabilities;
  final http.Client _httpClient;
  final bool _ownsApiClient;
  final OfflineMutationQueue _messageMutationQueue;

  Future<Map<String, dynamic>> _read(
    String wsId,
    String namespace,
    String path, {
    bool forceRefresh = false,
  }) => readThroughJson(
    api: _apiClient,
    forceRefresh: forceRefresh,
    namespace: 'chat.$namespace',
    workspaceId: wsId,
    path: path,
  );

  Future<ChatConversationPage> listConversations(
    String wsId, {
    ChatArchivedFilter archived = ChatArchivedFilter.active,
    int limit = 40,
    int offset = 0,
    bool forceRefresh = false,
  }) async {
    final query = Uri(
      queryParameters: {
        'archived': archived.name,
        'limit': limit.toString(),
        'offset': offset.toString(),
      },
    ).query;
    final base = '/api/v1/workspaces/$wsId/chat/conversations';
    final response = await _read(
      wsId,
      'conversations',
      '$base?$query',
      forceRefresh: forceRefresh,
    );
    final rows = overlayPendingCollection(
      workspaceId: wsId,
      feature: 'chat',
      pathContains: base,
      source: (response['conversations'] as List<dynamic>? ?? const <dynamic>[])
          .whereType<Map<String, dynamic>>()
          .toList(growable: false),
      pending: (await OfflineMutationQueue.instance.listPending())
          .where(
            (item) =>
                item.path == base || item.path == '$base/${item.entityId}',
          )
          .toList(growable: false),
      normalizeCreate: (payload) => {
        ...payload,
        'ws_id': wsId,
        'updated_at': DateTime.now().toUtc().toIso8601String(),
      },
      includeCreates: offset == 0 && archived != ChatArchivedFilter.archived,
    );
    return ChatConversationPage.fromJson({...response, 'conversations': rows});
  }

  Future<ChatConversation> createConversation(
    String wsId, {
    required ChatConversationType type,
    String? title,
    String? description,
    List<String> participantUserIds = const [],
    bool? aiEnabled,
    bool? autoReply,
    String? modelId,
    String? systemPrompt,
  }) async {
    final path = '/api/v1/workspaces/$wsId/chat/conversations';
    final payload = <String, dynamic>{
      'type': type.name,
      if (title != null) 'title': title,
      if (description != null) 'description': description,
      if (participantUserIds.isNotEmpty)
        'participantUserIds': participantUserIds,
      if (aiEnabled != null) 'aiEnabled': aiEnabled,
      if (autoReply != null) 'autoReply': autoReply,
      if (modelId != null) 'modelId': modelId,
      if (systemPrompt != null) 'systemPrompt': systemPrompt,
    };
    return await queueOrSendValue(
      feature: 'chat',
      method: 'POST',
      path: path,
      workspaceId: wsId,
      payload: payload,
      send: () async {
        final response = await _apiClient.postJson(path, payload);
        return ChatConversation.fromJson(
          response['conversation'] as Map<String, dynamic>? ?? const {},
        );
      },
      pendingValue: (id) => ChatConversation.fromJson({
        ...payload,
        'id': id,
        'ws_id': wsId,
        'updated_at': DateTime.now().toUtc().toIso8601String(),
      }),
    );
  }

  /// Assistant creation requires an HTTP acknowledgement, not an offline row.
  /// A failed or unknown request is never queued or automatically replayed.
  Future<AcknowledgedChatConversation> createAcknowledgedConversation(
    String wsId, {
    required String title,
    required String modelId,
    String? actorId,
    bool Function()? isCurrent,
    ChatInitialAiSettings? initialSettings,
  }) async {
    final payload = <String, dynamic>{
      'type': 'ai',
      'title': title,
      'aiEnabled': true,
      'autoReply': true,
      'modelId': modelId,
      if (initialSettings != null)
        'initialAiSettings': initialSettings.toJson(),
    };
    if (initialSettings != null &&
        (actorId == null ||
            isCurrent == null ||
            modelId != initialSettings.modelId)) {
      throw const FormatException('Initial settings require bound creation');
    }
    final path = '/api/v1/workspaces/$wsId/chat/conversations';
    final response = actorId != null && isCurrent != null
        ? await _apiClient.postJsonAcknowledged(
            path,
            payload,
            actorId: actorId,
            isCurrent: isCurrent,
          )
        : await _apiClient.postJson(path, payload);
    return AcknowledgedChatConversation.fromResponse(
      response,
      wsId: wsId,
      initialSettings: initialSettings,
      actorId: actorId,
    );
  }

  Future<ChatConversation> updateConversation(
    String wsId,
    String conversationId, {
    String? title,
    String? description,
    bool? pinned,
    bool? muted,
  }) async {
    final path = _conversationPath(wsId, conversationId);
    final payload = <String, dynamic>{
      if (title != null) 'title': title,
      if (description != null) 'description': description,
      if (pinned != null) 'pinned': pinned,
      if (muted != null) 'muted': muted,
    };
    return await queueOrSendValue(
      feature: 'chat',
      method: 'PATCH',
      path: path,
      workspaceId: wsId,
      entityId: conversationId,
      payload: payload,
      send: () async {
        final response = await _apiClient.patchJson(path, payload);
        return ChatConversation.fromJson(
          response['conversation'] as Map<String, dynamic>? ?? const {},
        );
      },
      pendingValue: (id) => ChatConversation.fromJson({
        ...payload,
        'id': id,
        'ws_id': wsId,
        'updated_at': DateTime.now().toUtc().toIso8601String(),
      }),
    );
  }

  Future<void> deleteConversation(String wsId, String conversationId) async {
    final path = _conversationPath(wsId, conversationId);
    await queueOrSendVoid(
      feature: 'chat',
      method: 'DELETE',
      path: path,
      workspaceId: wsId,
      entityId: conversationId,
      send: () async {
        await _apiClient.deleteJson(path);
      },
    );
  }

  Future<List<ChatMessage>> listMessages(
    String wsId,
    String conversationId, {
    String? before,
    int limit = 60,
    bool forceRefresh = false,
  }) async => (await listMessagePage(
    wsId,
    conversationId,
    before: before,
    limit: limit,
    forceRefresh: forceRefresh,
  )).messages;

  /// One history page with queued sends and deletes overlaid, plus the
  /// number of rows the server returned. Only `serverCount`
  /// says whether older history may exist.
  Future<ChatMessagePage> listMessagePage(
    String wsId,
    String conversationId, {
    String? before,
    int limit = 60,
    bool forceRefresh = false,
  }) async {
    final query = Uri(
      queryParameters: {
        'limit': limit.toString(),
        if (before != null) 'before': before,
      },
    ).query;
    final path = '${_conversationPath(wsId, conversationId)}/messages';
    final read = await readThroughJsonResult(
      api: _apiClient,
      forceRefresh: forceRefresh,
      namespace: 'chat.messages',
      workspaceId: wsId,
      path: '$path?$query',
    );
    final response = read.data;
    final source = (response['messages'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .toList(growable: false);
    final rows = overlayPendingCollection(
      workspaceId: wsId,
      feature: 'chat',
      pathContains: path,
      source: source,
      pending: (await _messageMutationQueue.listPending())
          .where((item) => item.path == path || item.path.startsWith('$path/'))
          .toList(growable: false),
      normalizeCreate: (payload) => {
        ...payload,
        'conversation_id': conversationId,
        'created_at': DateTime.now().toUtc().toIso8601String(),
      },
      includeCreates: before == null,
    );
    return (
      messages: rows.map(ChatMessage.fromJson).toList(growable: false),
      serverCount: source.length,
      fromNetwork: !read.fromCache,
    );
  }

  /// Mira date tools need the device zone; an unverified lookup is omitted so
  /// Web can fall back to the saved preference instead of assuming UTC.
  Future<String?> _miraTimezone() async {
    try {
      final timezone = (await _deviceTimezone()).trim();
      return timezone.isEmpty ? null : timezone;
    } on Object {
      return null;
    }
  }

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
  }) async* {
    admission?.check();
    final path = '${_conversationPath(wsId, conversationId)}/messages';
    final requestId = clientRequestId ?? newLocalMutationId();
    final localId = newLocalMutationId();
    final timezone = miraMode ? await _miraTimezone() : null;
    admission?.check();
    final payload = <String, dynamic>{
      'content': content,
      'kind': kind.name,
      'attachments': attachments
          .map((attachment) => attachment.toJson())
          .toList(growable: false),
      if (replyToMessageId != null) 'replyToMessageId': replyToMessageId,
      'clientRequestId': requestId,
      if (miraMode) 'miraMode': true,
      if (timezone != null) 'timezone': timezone,
      if (miraMode) 'clientCapabilities': _miraClientCapabilities(),
    };
    ChatMessage pendingMessage() => ChatMessage.fromJson({
      ...payload,
      'id': localId,
      'conversation_id': conversationId,
      'created_at': DateTime.now().toUtc().toIso8601String(),
    });
    final pendingUploads = await _messageMutationQueue.listPending();
    admission?.check();
    if (attachments.any(
      (attachment) => pendingUploads.any(
        (record) =>
            record.feature == 'chat' &&
            record.method == 'CHAT_UPLOAD' &&
            record.entityId == attachment.path,
      ),
    )) {
      admission?.recordDispatchPossible();
      await _messageMutationQueue.enqueue(
        PendingMutationRecord(
          id: newLocalMutationId(),
          feature: 'chat',
          method: 'POST',
          path: path,
          createdAt: DateTime.now().toUtc(),
          userId: currentCacheUserId(),
          workspaceId: wsId,
          payload: payload,
          optimisticPatch: {'entityId': localId},
          replaySafe: kind == ChatMessageKind.user && !miraMode,
        ),
      );
      yield ChatStreamMessageEvent(pendingMessage());
      yield const ChatStreamDoneEvent();
      return;
    }
    final queuedOffline = await _messageMutationQueue.enqueueIfOffline(
      feature: 'chat',
      method: 'POST',
      path: path,
      workspaceId: wsId,
      payload: payload,
      entityId: localId,
      replaySafe: kind == ChatMessageKind.user && !miraMode,
      checkScope: admission?.check,
      beforeEnqueue: admission?.recordDispatchPossible,
    );
    admission?.check();
    if (queuedOffline) {
      yield ChatStreamMessageEvent(pendingMessage());
      yield const ChatStreamDoneEvent();
      return;
    }
    late final http.StreamedResponse response;
    try {
      admission?.check();
      response = admission == null
          ? await _apiClient.sendJsonStream(
              'POST',
              path,
              payload,
              accept: 'application/x-ndjson',
            )
          : await _apiClient.sendJsonStreamAcknowledged(
              'POST',
              path,
              payload,
              accept: 'application/x-ndjson',
              admission: admission,
            );
      admission?.check();
    } on ApiException catch (error) {
      if (error is ApiMutationNotDispatched || admission?.current == false) {
        rethrow;
      }
      if (!await _messageMutationQueue.enqueueAfterNetworkFailure(
        error: error,
        feature: 'chat',
        method: 'POST',
        path: path,
        workspaceId: wsId,
        payload: payload,
        entityId: localId,
        replaySafe: kind == ChatMessageKind.user && !miraMode,
      )) {
        rethrow;
      }
      yield ChatStreamMessageEvent(pendingMessage());
      yield const ChatStreamDoneEvent();
      return;
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      final body = await response.stream.bytesToString();
      throw ApiException(
        message: _errorFromBody(body, 'Failed to send chat message'),
        statusCode: response.statusCode,
        code: apiErrorCodeFromBody(body),
      );
    }

    final contentType = response.headers['content-type'] ?? '';
    if (!contentType.contains('application/x-ndjson')) {
      final body = await response.stream.bytesToString();
      final decoded = jsonDecode(body);
      final nativeParser = ChatNdjsonStreamParser(
        strictNativeReceipts: miraMode,
      );
      if (decoded is Map<String, dynamic>) {
        final message = decoded['message'];
        if (message is Map<String, dynamic>) {
          yield ChatStreamMessageEvent(nativeParser.decodeMessage(message));
        }
        final messages = decoded['messages'];
        if (miraMode &&
            decoded.containsKey('message') &&
            message is! Map<String, dynamic>) {
          nativeParser.decodeMessage(message);
        }
        if (miraMode && decoded.containsKey('messages') && messages is! List) {
          throw const FormatException('Invalid native message batch');
        }
        if (messages is List) {
          yield ChatStreamMessagesEvent(
            miraMode
                ? messages
                      .map(nativeParser.decodeMessage)
                      .toList(growable: false)
                : messages
                      .whereType<Map<String, dynamic>>()
                      .map(ChatMessage.fromJson)
                      .toList(growable: false),
          );
        }
      }
      yield const ChatStreamDoneEvent();
      return;
    }

    yield* readChatMessageStream(response.stream, requireAssistant: miraMode);
  }

  Future<ChatMessage> editMessage(
    String wsId,
    String conversationId,
    String messageId, {
    required String content,
  }) async {
    final path =
        '${_conversationPath(wsId, conversationId)}/messages/$messageId';
    final payload = {'content': content};
    return await queueOrSendValue<ChatMessage>(
      feature: 'chat',
      method: 'PATCH',
      path: path,
      workspaceId: wsId,
      entityId: messageId,
      payload: payload,
      pendingValue: (_) => ChatMessage.fromJson({
        'id': messageId,
        'conversation_id': conversationId,
        'content': content,
        'kind': 'user',
      }),
      send: () async => ChatMessage.fromJson(
        (await _apiClient.patchJson(path, payload))['message']
                as Map<String, dynamic>? ??
            const <String, dynamic>{},
      ),
    );
  }

  Future<ChatMessage> deleteMessage(
    String wsId,
    String conversationId,
    String messageId,
  ) async {
    final path =
        '${_conversationPath(wsId, conversationId)}/messages/$messageId';
    return await queueOrSendValue<ChatMessage>(
      feature: 'chat',
      method: 'DELETE',
      path: path,
      workspaceId: wsId,
      entityId: messageId,
      pendingValue: (_) => ChatMessage.fromJson({
        'id': messageId,
        'conversation_id': conversationId,
        'deleted_at': DateTime.now().toUtc().toIso8601String(),
      }),
      send: () async => ChatMessage.fromJson(
        (await _apiClient.deleteJson(path))['message']
                as Map<String, dynamic>? ??
            const <String, dynamic>{},
      ),
    );
  }

  Future<ChatConversation> markRead(
    String wsId,
    String conversationId, {
    String? messageId,
  }) async {
    final path = '${_conversationPath(wsId, conversationId)}/read';
    final payload = <String, dynamic>{
      if (messageId != null) 'messageId': messageId,
    };
    return await queueOrSendValue<ChatConversation>(
      feature: 'chat',
      method: 'POST',
      path: path,
      workspaceId: wsId,
      entityId: conversationId,
      payload: payload,
      pendingValue: (_) =>
          ChatConversation.fromJson({'id': conversationId, 'ws_id': wsId}),
      send: () async => ChatConversation.fromJson(
        (await _apiClient.postJson(path, payload))['conversation']
                as Map<String, dynamic>? ??
            const <String, dynamic>{},
      ),
    );
  }

  /// Sets the viewer's [emoji] reaction on a message to [present]. The
  /// request is idempotent under [opId], so a queued replay or a retry cannot
  /// flip the reaction back.
  Future<ChatMessage> setReaction(
    String wsId,
    String conversationId, {
    required String messageId,
    required String emoji,
    required bool present,
    required String opId,
  }) async {
    final path = '${_conversationPath(wsId, conversationId)}/reactions';
    final payload = {
      'messageId': messageId,
      'emoji': emoji,
      'opId': opId,
      'present': present,
    };
    return await queueOrSendValue<ChatMessage>(
      feature: 'chat',
      method: 'PUT',
      path: path,
      workspaceId: wsId,
      entityId: messageId,
      payload: payload,
      replaySafe: true,
      pendingValue: (_) => ChatMessage.fromJson({
        'id': messageId,
        'conversation_id': conversationId,
      }),
      send: () async => ChatMessage.fromJson(
        (await _apiClient.putJson(path, payload))['message']
                as Map<String, dynamic>? ??
            const <String, dynamic>{},
      ),
    );
  }

  Future<ChatAttachment> uploadAttachment(
    String wsId,
    String conversationId, {
    required PlatformFile file,
  }) async {
    final builder = BytesBuilder(copy: false);
    await file.readAsByteStream().forEach(builder.add);
    final bytes = builder.takeBytes();
    final contentType = file.name.toLowerCase().endsWith('.m4a')
        ? 'audio/mp4'
        : lookupMimeType(file.name) ?? 'application/octet-stream';
    final path =
        '${_conversationPath(wsId, conversationId)}/attachments/upload-url';
    final localId = newLocalMutationId();
    return await queueOrSendValue<ChatAttachment>(
      feature: 'chat',
      method: 'CHAT_UPLOAD',
      path: path,
      workspaceId: wsId,
      entityId: localId,
      payload: {
        'filename': file.name,
        'contentType': contentType,
        'bytes': base64Encode(bytes),
        'sizeBytes': bytes.length,
      },
      pendingValue: (_) => ChatAttachment(
        id: localId,
        conversationId: conversationId,
        filename: file.name,
        storagePath: localId,
        contentType: contentType,
        sizeBytes: bytes.length,
      ),
      send: () async => ChatAttachment.fromJson(
        await deliverChatAttachment(
          api: _apiClient,
          httpClient: _httpClient,
          uploadPath: path,
          filename: file.name,
          contentType: contentType,
          bytes: bytes,
        ),
      ),
    );
  }

  String _conversationPath(String wsId, String conversationId) {
    return '/api/v1/workspaces/$wsId/chat/conversations/$conversationId';
  }

  String _errorFromBody(String body, String fallback) {
    if (body.isEmpty) return fallback;
    try {
      final decoded = jsonDecode(body);
      if (decoded is Map<String, dynamic>) {
        return decoded['message']?.toString() ??
            decoded['error']?.toString() ??
            fallback;
      }
    } on FormatException {
      return body;
    }
    return body;
  }

  void dispose() {
    if (_ownsApiClient) {
      _apiClient.dispose();
    }
    _httpClient.close();
  }
}
