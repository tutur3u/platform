import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/assistant/widgets/assistant_markdown_body.dart';
import 'package:mobile/l10n/l10n.dart';

class AssistantMessageText extends StatefulWidget {
  const AssistantMessageText({
    required this.data,
    required this.collapsible,
    this.compact = false,
    super.key,
  });

  final String data;
  final bool collapsible;
  final bool compact;

  @override
  State<AssistantMessageText> createState() => _AssistantMessageTextState();
}

class _AssistantMessageTextState extends State<AssistantMessageText> {
  static const _collapsedLineCount = 4;

  var _expanded = false;

  @override
  void didUpdateWidget(covariant AssistantMessageText oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.data != widget.data) {
      _expanded = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.collapsible) {
      return AssistantMarkdownBody(
        data: widget.data,
        selectable: false,
        compact: widget.compact,
      );
    }

    final theme = Theme.of(context);
    final tokens = AppTokens.of(context);
    final l10n = context.l10n;
    final markdownStyle = assistantMarkdownStyle(
      theme,
      subdued: false,
      compact: widget.compact,
      tokens: tokens,
    );
    final baseStyle =
        markdownStyle.p ?? tokens.typography.small.copyWith(height: 1.4);

    return LayoutBuilder(
      builder: (context, constraints) {
        final plainText = _markdownPlainText(widget.data);
        if (plainText.isEmpty) {
          return AssistantMarkdownBody(
            data: widget.data,
            selectable: false,
            compact: widget.compact,
          );
        }
        final painter = TextPainter(
          text: TextSpan(text: plainText, style: baseStyle),
          textDirection: Directionality.of(context),
          maxLines: _collapsedLineCount,
        )..layout(maxWidth: constraints.maxWidth);
        final shouldCollapse = painter.didExceedMaxLines;

        if (!shouldCollapse) {
          return AssistantMarkdownBody(
            data: widget.data,
            selectable: false,
            compact: widget.compact,
          );
        }

        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (_expanded)
              AssistantMarkdownBody(
                data: widget.data,
                selectable: false,
                compact: widget.compact,
              )
            else
              Text(
                plainText,
                maxLines: _collapsedLineCount,
                overflow: TextOverflow.fade,
                softWrap: true,
                style: baseStyle.copyWith(
                  color:
                      baseStyle.color ?? theme.colorScheme.onPrimaryContainer,
                ),
              ),
            Align(
              alignment: Alignment.centerLeft,
              child: AppButton.ghost(
                onPressed: () => setState(() => _expanded = !_expanded),
                child: Text(
                  _expanded
                      ? l10n.assistantSeeLessLabel
                      : l10n.assistantSeeMoreLabel,
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}

String _markdownPlainText(String markdown) {
  return markdown
      .replaceAll(RegExp(r'```[\s\S]*?```'), ' ')
      .replaceAllMapped(RegExp('`([^`]*)`'), (match) => match.group(1) ?? '')
      .replaceAll(RegExp(r'!\[([^\]]*)\]\([^)]+\)'), r'$1')
      .replaceAll(RegExp(r'\[([^\]]+)\]\([^)]+\)'), r'$1')
      .replaceAll(RegExp(r'(^|\s)[#>*_~-]+', multiLine: true), ' ')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();
}
