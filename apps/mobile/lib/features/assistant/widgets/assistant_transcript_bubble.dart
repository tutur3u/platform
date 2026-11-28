import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile/core/interaction/app_haptics.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/assistant/theme/assistant_theme_scope.dart';
import 'package:mobile/features/assistant/widgets/assistant_action_card.dart';
import 'package:mobile/features/assistant/widgets/assistant_attachment_preview.dart';
import 'package:mobile/features/assistant/widgets/assistant_markdown_body.dart';
import 'package:mobile/features/assistant/widgets/assistant_message_actions.dart';
import 'package:mobile/features/assistant/widgets/assistant_message_reactions.dart';
import 'package:mobile/features/assistant/widgets/assistant_message_receipt.dart';
import 'package:mobile/features/assistant/widgets/assistant_message_text.dart';
import 'package:mobile/features/assistant/widgets/assistant_ordered_parts.dart';
import 'package:mobile/features/assistant/widgets/assistant_tool_names.dart';
import 'package:mobile/features/assistant/widgets/assistant_tool_results_section.dart';
import 'package:mobile/features/chat/models/chat_models.dart';
import 'package:mobile/l10n/l10n.dart';

class AssistantTranscriptBubble extends StatefulWidget {
  const AssistantTranscriptBubble({
    required this.label,
    required this.alignEnd,
    required this.text,
    required this.transcript,
    required this.attachments,
    required this.timestamp,
    required this.toolNames,
    this.toolParts = const [],
    this.orderedParts = const [],
    this.isDraft = false,
    this.documentLayout = false,
    this.activityActive = false,
    this.receipt,
    this.reactions = const [],
    this.actorId,
    this.onReply,
    this.onRetryAttachment,
    this.onReact,
    this.onRefreshReactions,
    this.onReport,
    this.isActionCurrent,
    this.replyPreview,
    super.key,
  });

  final String label;
  final bool alignEnd;
  final String text;
  final String transcript;
  final List<AssistantAttachment> attachments;
  final DateTime? timestamp;
  final List<String> toolNames;
  final List<AssistantMessagePart> toolParts;
  final List<AssistantMessagePart> orderedParts;
  final bool isDraft;
  final bool documentLayout;
  final bool activityActive;
  final AssistantMessageReceiptStatus? receipt;
  final List<ChatReactionSummary> reactions;
  final String? actorId;
  final VoidCallback? onReply;
  final VoidCallback? onRetryAttachment;
  final ValueChanged<String>? onReact;
  final VoidCallback? onRefreshReactions;

  /// Reports this saved Mira reply; null hides the action.
  final VoidCallback? onReport;
  final bool Function()? isActionCurrent;
  final Widget? replyPreview;

  @override
  State<AssistantTranscriptBubble> createState() =>
      _AssistantTranscriptBubbleState();
}

class _AssistantTranscriptBubbleState extends State<AssistantTranscriptBubble> {
  bool _selected = false;
  String? _completedAnnouncement;

  @override
  void didUpdateWidget(covariant AssistantTranscriptBubble oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.isDraft || widget.activityActive) {
      _completedAnnouncement = null;
    } else if (oldWidget.isDraft || oldWidget.activityActive) {
      _completedAnnouncement = [
        if (widget.text.trim().isNotEmpty) widget.text.trim(),
        if (widget.transcript.trim().isNotEmpty) widget.transcript.trim(),
      ].join('\n\n');
    }
  }

  String get label => widget.label;
  bool get alignEnd => widget.alignEnd;
  String get text => widget.text;
  String get transcript => widget.transcript;
  List<AssistantAttachment> get attachments => widget.attachments;
  DateTime? get timestamp => widget.timestamp;
  List<String> get toolNames => widget.toolNames;
  List<AssistantMessagePart> get toolParts => widget.toolParts;
  List<AssistantMessagePart> get orderedParts => widget.orderedParts;
  bool get isDraft => widget.isDraft;
  bool get activityActive => widget.activityActive;

  Future<void> _openActions(String payload) async {
    if (_selected) return;
    setState(() => _selected = true);
    unawaited(AppHaptics.pickup());
    try {
      final onReply = widget.onReply;
      final onReact = widget.onReact;
      final onRefresh = widget.onRefreshReactions;
      final onReport = widget.onReport;
      final current = widget.isActionCurrent;
      final action = await showAppSheet<AssistantMessageAction>(
        context: context,
        builder: (_) => AssistantMessageActions(
          canCopy: payload.isNotEmpty,
          canReply: onReply != null,
          canReact: onReact != null,
          canRefresh: onRefresh != null,
          canReport: onReport != null,
          selectedReactions: {
            for (final reaction in widget.reactions)
              if (reaction.userIds.contains(widget.actorId)) reaction.emoji,
          },
        ),
      );
      if (!mounted || !(current?.call() ?? true)) return;
      switch (action) {
        case AssistantCopyMessage():
          await Clipboard.setData(ClipboardData(text: payload));
          if (mounted && (current?.call() ?? true)) {
            showAppToast(
              context,
              message: context.l10n.assistantCopiedMessageAction,
            );
          }
        case AssistantReplyToMessage():
          onReply?.call();
        case AssistantReactToMessage(:final reaction):
          onReact?.call(reaction);
        case AssistantRefreshReactions():
          onRefresh?.call();
        case AssistantReportMessage():
          onReport?.call();
        case null:
          break;
      }
    } finally {
      if (mounted) setState(() => _selected = false);
    }
  }

  Widget _surface(BuildContext context, Widget child) {
    final theme = Theme.of(context);
    final colors = AssistantThemeScope.maybeOf(context);
    final message = alignEnd ? colors?.userMessage : colors?.assistantMessage;
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    final duration = reduceMotion
        ? Duration.zero
        : const Duration(milliseconds: 140);
    if (widget.documentLayout && !alignEnd) {
      return DecoratedBox(
        key: const ValueKey('assistant-message-content'),
        decoration: BoxDecoration(
          border: _selected
              ? Border(
                  bottom: BorderSide(
                    color: AppTokens.of(context).colorScheme.ring,
                  ),
                )
              : null,
        ),
        child: child,
      );
    }
    final tokens = AppTokens.of(context);
    return AnimatedScale(
      scale: _selected && !reduceMotion ? 1.015 : 1,
      duration: duration,
      child: AnimatedContainer(
        key: const ValueKey('assistant-message-content'),
        duration: duration,
        padding: alignEnd
            ? const EdgeInsets.symmetric(
                horizontal: AppSpacing.md,
                vertical: AppSpacing.sm,
              )
            : message != null
            ? const EdgeInsets.all(AppSpacing.md)
            : const EdgeInsets.symmetric(vertical: AppSpacing.xs),
        decoration: BoxDecoration(
          color:
              message?.background ??
              (alignEnd
                  ? theme.colorScheme.primaryContainer
                  : Colors.transparent),
          borderRadius: BorderRadius.circular(
            widget.documentLayout ? tokens.shapes.card : AppRadius.md,
          ),
          border: Border.all(
            color: _selected ? theme.colorScheme.primary : Colors.transparent,
          ),
        ),
        child: message == null
            ? child
            : Theme(data: message.theme(theme), child: child),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final inlineImageParts = assistantImageToolParts(toolParts);
    final copyPayload = [
      if (text.trim().isNotEmpty) text.trim(),
      if (transcript.trim().isNotEmpty) transcript.trim(),
    ].join('\n\n').trim();
    final canOpenActions =
        copyPayload.isNotEmpty ||
        widget.onReply != null ||
        widget.onReact != null ||
        widget.onRefreshReactions != null ||
        widget.onReport != null;

    return Align(
      alignment: alignEnd
          ? AlignmentDirectional.centerEnd
          : AlignmentDirectional.centerStart,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth:
              (MediaQuery.sizeOf(context).width * (alignEnd ? 0.78 : 1) -
                      AppSpacing.xxxl)
                  .clamp(0, alignEnd ? 520 : 620)
                  .toDouble(),
        ),
        child: Semantics(
          label: label,
          selected: _selected,
          onLongPress: !canOpenActions ? null : () => _openActions(copyPayload),
          child: GestureDetector(
            excludeFromSemantics: true,
            onLongPress: !canOpenActions
                ? null
                : () => _openActions(copyPayload),
            onSecondaryTap: !canOpenActions
                ? null
                : () => _openActions(copyPayload),
            child: Column(
              crossAxisAlignment: alignEnd
                  ? CrossAxisAlignment.end
                  : CrossAxisAlignment.start,
              children: [
                if (widget.documentLayout && !alignEnd)
                  ExcludeSemantics(
                    child: Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: Text(
                        label,
                        style: AppTokens.of(context).typography.ui,
                      ),
                    ),
                  ),
                if (widget.documentLayout &&
                    !alignEnd &&
                    (isDraft ||
                        activityActive ||
                        (_completedAnnouncement?.isNotEmpty ?? false)))
                  Semantics(
                    container: true,
                    liveRegion: true,
                    label: isDraft || activityActive
                        ? context.l10n.assistantReplying(label)
                        : _completedAnnouncement,
                    child: const SizedBox.shrink(),
                  ),
                if (widget.replyPreview != null) widget.replyPreview!,
                if (!alignEnd && orderedParts.isNotEmpty)
                  ..._orderedAssistantChildren(context)
                else if (text.trim().isNotEmpty ||
                    transcript.trim().isNotEmpty ||
                    inlineImageParts.isNotEmpty ||
                    attachments.isNotEmpty)
                  _surface(
                    context,
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (text.trim().isNotEmpty)
                          AssistantMessageText(
                            data: text.trim(),
                            collapsible: alignEnd && !isDraft,
                            compact: alignEnd,
                          ),
                        if (inlineImageParts.isNotEmpty) ...[
                          if (text.trim().isNotEmpty)
                            const SizedBox(height: 12),
                          AssistantInlineToolImages(parts: inlineImageParts),
                        ],
                        if (transcript.trim().isNotEmpty) ...[
                          if (text.trim().isNotEmpty ||
                              inlineImageParts.isNotEmpty)
                            const SizedBox(height: 10),
                          AssistantMarkdownBody(
                            data: transcript.trim(),
                            subdued: true,
                            selectable: false,
                          ),
                        ],
                        if (attachments.isNotEmpty) ...[
                          const SizedBox(height: 12),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: attachments
                                .map(
                                  (attachment) => AssistantAttachmentPreview(
                                    attachment: attachment,
                                    onRetry: widget.onRetryAttachment,
                                  ),
                                )
                                .toList(growable: false),
                          ),
                        ],
                      ],
                    ),
                  ),
                if (orderedParts.isEmpty || alignEnd) ...[
                  if (toolParts.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    if (widget.documentLayout && !alignEnd) ...[
                      for (final part in assistantCompletedActionParts(
                        toolParts,
                      ))
                        AssistantCompletedActionCard(part: part),
                      AssistantToolResultsSection(
                        parts: [
                          for (final part in toolParts)
                            if (part.state != 'output-available') part,
                        ],
                      ),
                    ] else
                      AssistantToolResultsSection(parts: toolParts),
                  ],
                  if (toolNames.isNotEmpty && toolParts.isEmpty) ...[
                    const SizedBox(height: 8),
                    AssistantToolNames(toolNames: toolNames),
                  ],
                ],
                if (widget.reactions.isNotEmpty)
                  AssistantMessageReactions(
                    reactions: widget.reactions,
                    actorId: widget.actorId,
                    onReact: widget.onReact,
                  ),
                if (alignEnd && timestamp != null && !isDraft)
                  AssistantMessageReceipt(
                    timestamp: timestamp!,
                    status: widget.receipt,
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _orderedAssistantChildren(BuildContext context) => [
    for (final child in assistantOrderedPartWidgets(
      orderedParts,
      active: activityActive,
      documentLayout: widget.documentLayout,
    ))
      if (child is Padding && child.child is AssistantMarkdownBody)
        Padding(
          key: child.key,
          padding: child.padding,
          child: _surface(context, child.child!),
        )
      else
        child,
    if (attachments.isNotEmpty)
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          for (final attachment in attachments)
            AssistantAttachmentPreview(
              attachment: attachment,
              onRetry: widget.onRetryAttachment,
            ),
        ],
      ),
  ];
}
