import 'package:flutter/foundation.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';

/// What Home asks Mira to do in the workspace [wsId] when it opens the
/// assistant tab.
@immutable
sealed class MiraHomeRequest {
  const MiraHomeRequest({required this.wsId});

  final String wsId;
}

/// Place [text] in Mira's composer and focus it. Mira never sends it on its
/// own: the person reviews the draft and sends it, as with a starter prompt.
final class MiraHomePrompt extends MiraHomeRequest {
  const MiraHomePrompt({required super.wsId, required this.text});

  final String text;

  @override
  bool operator ==(Object other) =>
      other is MiraHomePrompt && other.wsId == wsId && other.text == text;

  @override
  int get hashCode => Object.hash(wsId, text);
}

/// Open the recent [chat] of the workspace.
final class MiraHomeOpenChat extends MiraHomeRequest {
  const MiraHomeOpenChat({required super.wsId, required this.chat});

  final AssistantChatRecord chat;

  @override
  bool operator ==(Object other) =>
      other is MiraHomeOpenChat && other.wsId == wsId && other.chat == chat;

  @override
  int get hashCode => Object.hash(wsId, chat);
}

/// The one pending request from Home to the assistant tab. The assistant tab
/// is retained by the shell, so it listens rather than reading a route
/// argument. It [claim]s a request once it can act on it in that request's
/// workspace, and [clear]s one the person has left behind.
abstract final class MiraHomeHandoff {
  static final ValueNotifier<MiraHomeRequest?> pending = ValueNotifier(null);

  // A verb keeps call sites readable: `MiraHomeHandoff.send(request)`.
  // ignore: use_setters_to_change_properties
  static void send(MiraHomeRequest request) => pending.value = request;

  /// Removes [request] when it is still the pending one. False when a newer
  /// request replaced it or it was already handled.
  static bool claim(MiraHomeRequest request) {
    if (!identical(pending.value, request)) return false;
    pending.value = null;
    return true;
  }

  /// Drops any pending request, as when the account changes.
  static void clear() => pending.value = null;
}
