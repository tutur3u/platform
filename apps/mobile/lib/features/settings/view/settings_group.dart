import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/settings/view/settings_row_layout.dart';

/// Rows in one rounded card separated by hairline dividers.
class SettingsGroup extends StatelessWidget {
  const SettingsGroup({required this.children, super.key});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final theme = AppTokens.of(context);
    final radius = BorderRadius.circular(
      SettingsRowLayout.cardRadiusFor(context),
    );
    return DecoratedBox(
      decoration: BoxDecoration(
        color: SettingsRowLayout.groupFill(context),
        borderRadius: radius,
        border: Border.all(color: theme.colorScheme.border),
        boxShadow: theme.depth.selection,
      ),
      child: ClipRRect(
        borderRadius: radius,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (var index = 0; index < children.length; index++) ...[
              if (index > 0)
                AppDivider(
                  thickness: 0.5,
                  indent: SettingsRowLayout.textColumn,
                  endIndent: SettingsRowLayout.inset,
                  color: theme.colorScheme.border,
                ),
              children[index],
            ],
          ],
        ),
      ),
    );
  }
}

/// Muted sentence-case caption above a grouped card.
class SettingsCaption extends StatelessWidget {
  const SettingsCaption(this.text, {this.textAlign, super.key});

  final String text;
  final TextAlign? textAlign;

  @override
  Widget build(BuildContext context) {
    final theme = AppTokens.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: SettingsRowLayout.captionInset,
      ),
      child: Text(
        text,
        textAlign: textAlign,
        style: theme.typography.caption.copyWith(
          color: theme.colorScheme.mutedForeground,
        ),
      ),
    );
  }
}

/// Single-column settings group: a caption above one rounded card.
class SettingsCompactSection extends StatelessWidget {
  const SettingsCompactSection({
    required this.title,
    required this.children,
    super.key,
  });

  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (title.trim().isNotEmpty) ...[
        Semantics(header: true, child: SettingsCaption(title)),
        const AppGap(AppSpacing.sm),
      ],
      SettingsGroup(children: children),
    ],
  );
}
