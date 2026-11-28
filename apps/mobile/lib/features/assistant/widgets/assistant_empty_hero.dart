import 'package:flutter/material.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/tokens/app_tokens.dart';
import 'package:mobile/features/assistant/widgets/mira_character/mira_character.dart';
import 'package:mobile/l10n/l10n.dart';

/// Compact greeting at the top of the new-chat screen: a small animated Mira
/// character and one short greeting line.
class AssistantEmptyHero extends StatelessWidget {
  const AssistantEmptyHero({
    required this.assistantName,
    this.thinking = false,
    this.listening = false,
    this.now,
    this.characterSize = 40,
    this.dense = false,
    super.key,
  });

  final String assistantName;

  /// Mira is loading the conversation.
  final bool thinking;
  final bool listening;

  /// Optional clock kept for API compatibility with callers and tests.
  final DateTime? now;
  final double characterSize;

  /// Drops the outer padding and tightens the gap under the character.
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    final l10n = context.l10n;
    return Padding(
      key: const ValueKey('assistant-empty-hero'),
      padding: EdgeInsets.symmetric(vertical: dense ? 0 : AppSpacing.xs),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          MiraCharacter(
            size: characterSize,
            thinking: thinking,
            listening: listening,
          ),
          SizedBox(height: dense ? AppSpacing.xs : AppSpacing.sm),
          Text(
            l10n.assistantEmptyGreeting(assistantName),
            textAlign: TextAlign.center,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: tokens.typography.heading.copyWith(color: colors.foreground),
          ),
        ],
      ),
    );
  }
}
