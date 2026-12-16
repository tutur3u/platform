import 'package:flutter/foundation.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';

/// What Home asks Mira to do when it opens the assistant tab.
@immutable
sealed class MiraHomeRequest {
  const MiraHomeRequest();
}

/// Place [text] in Mira's composer and focus it. Mira never sends it on its
/// own: the person reviews the draft and sends it, as with a starter prompt.
final class MiraHomePrompt extends MiraHomeRequest {
  const MiraHomePrompt(this.text);

  final String text;

  @override
  bool operator ==(Object other) =>
      other is MiraHomePrompt && other.text == text;

  @override
  int get hashCode => text.hashCode;
}

/// Open the recent [chat] of the workspace [wsId].
final class MiraHomeOpenChat extends MiraHomeRequest {
  const MiraHomeOpenChat({required this.wsId, required this.chat});

  final String wsId;
  final AssistantChatRecord chat;

  @override
  bool operator ==(Object other) =>
      other is MiraHomeOpenChat && other.wsId == wsId && other.chat == chat;

  @override
  int get hashCode => Object.hash(wsId, chat);
}

/// The one pending request from Home to the assistant tab. The assistant tab
/// is retained by the shell, so it listens rather than reading a route
/// argument; it [take]s a request once it can act on it.
abstract final class MiraHomeHandoff {
  static final ValueNotifier<MiraHomeRequest?> pending = ValueNotifier(null);

  // A verb keeps call sites readable: `MiraHomeHandoff.send(request)`.
  // ignore: use_setters_to_change_properties
  static void send(MiraHomeRequest request) => pending.value = request;

  /// Removes and returns the pending request when [accept] allows it.
  static MiraHomeRequest? take({bool Function(MiraHomeRequest)? accept}) {
    final request = pending.value;
    if (request == null || !(accept?.call(request) ?? true)) return null;
    pending.value = null;
    return request;
  }
}
