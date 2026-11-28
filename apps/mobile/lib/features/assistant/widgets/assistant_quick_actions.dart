import 'package:flutter/material.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/l10n/l10n.dart';

/// One quick action on the new-chat screen; [label] keeps the tile to a single
/// line while [prompt] is placed in the composer when the tile is tapped.
class AssistantQuickAction {
  const AssistantQuickAction({
    required this.id,
    required this.label,
    required this.prompt,
    required this.icon,
    required this.tone,
  });

  final String id;
  final String label;
  final String prompt;
  final IconData icon;
  final AppTone tone;
}

/// The quick actions Mira offers on a new chat, mirroring the web empty
/// state: agenda, open tasks, focus and a finance entry.
List<AssistantQuickAction> assistantQuickActions(BuildContext context) {
  final l10n = context.l10n;
  return [
    AssistantQuickAction(
      id: 'calendar',
      label: l10n.assistantQuickLabelCalendar,
      prompt: l10n.assistantQuickPromptCalendar,
      icon: LucideIcons.calendarDays,
      tone: AppTone.info,
    ),
    AssistantQuickAction(
      id: 'tasks',
      label: l10n.assistantQuickLabelTasks,
      prompt: l10n.assistantQuickPromptTasks,
      icon: LucideIcons.listTodo,
      tone: AppTone.warning,
    ),
    AssistantQuickAction(
      id: 'focus',
      label: l10n.assistantQuickLabelFocus,
      prompt: l10n.assistantQuickPromptFocus,
      icon: LucideIcons.target,
      tone: AppTone.success,
    ),
    AssistantQuickAction(
      id: 'finance',
      label: l10n.assistantQuickLabelExpense,
      prompt: l10n.assistantQuickPromptExpense,
      icon: LucideIcons.wallet,
      tone: AppTone.primary,
    ),
  ];
}

/// A responsive grid of single-line quick actions: one column below 272dp, two
/// columns on compact widths, and a single row of four from 600dp of available
/// width. Tiles in a row share the tallest one's height.
class AssistantQuickActionGrid extends StatelessWidget {
  const AssistantQuickActionGrid({required this.onSelected, super.key});

  final ValueChanged<String> onSelected;

  static const double _rowWidth = 600;
  static const double _twoColumnWidth = 272;

  @override
  Widget build(BuildContext context) {
    final actions = assistantQuickActions(context);
    return LayoutBuilder(
      key: const ValueKey('assistant-quick-actions'),
      builder: (context, constraints) {
        final columns = switch (constraints.maxWidth) {
          >= _rowWidth => 4,
          >= _twoColumnWidth => 2,
          _ => 1,
        };
        const gap = AppSpacing.sm;
        return Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: gap,
          children: [
            for (var start = 0; start < actions.length; start += columns)
              IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: gap,
                  children: [
                    for (final action in actions.skip(start).take(columns))
                      Expanded(
                        child: _QuickActionTile(
                          action: action,
                          onTap: () => onSelected(action.prompt),
                        ),
                      ),
                  ],
                ),
              ),
          ],
        );
      },
    );
  }
}

class _QuickActionTile extends StatelessWidget {
  const _QuickActionTile({required this.action, required this.onTap});

  final AssistantQuickAction action;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    return AppCard(
      key: ValueKey('assistant-quick-action-${action.id}'),
      semanticLabel: action.prompt,
      borderRadius: BorderRadius.circular(tokens.shapes.chip),
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.md,
        vertical: AppSpacing.sm,
      ),
      onTap: onTap,
      child: ConstrainedBox(
        constraints: const BoxConstraints(
          minHeight: kAppMinTapTarget - AppSpacing.sm * 2 - AppSpacing.xs,
        ),
        child: Row(
          spacing: AppSpacing.sm,
          children: [
            Icon(action.icon, size: 16, color: action.tone.foreground(colors)),
            Expanded(
              child: Text(
                action.label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: tokens.typography.uiSm.copyWith(
                  color: colors.foreground,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
