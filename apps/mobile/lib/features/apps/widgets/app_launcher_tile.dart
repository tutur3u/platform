import 'package:flutter/material.dart';
import 'package:mobile/core/responsive/breakpoints.dart';
import 'package:mobile/core/theme/appearance/appearance_contrast.dart';
import 'package:mobile/core/ui/kit/app_event_block.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/l10n/l10n.dart';

/// Wide windows use web's denser launcher rows; phones keep touch-sized tiles.
bool appLauncherCompact(BuildContext context) =>
    MediaQuery.sizeOf(context).width >= Breakpoints.mediumMin;

class AppLauncherTile extends StatelessWidget {
  const AppLauncherTile({
    required this.module,
    required this.onPressed,
    super.key,
  });

  final AppModule module;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final compact = appLauncherCompact(context);
    return AppLauncherButton(
      radius: tokens.shapes.card,
      identifier: 'app-launcher-${module.id}',
      onPressed: onPressed,
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.sm),
        child: Row(
          children: [
            AppProductIcon(module: module, size: compact ? 32 : 44),
            const SizedBox(width: AppSpacing.sm),
            Expanded(
              child: Text(
                module.label(context.l10n),
                maxLines: compact ? 1 : null,
                overflow: compact ? TextOverflow.ellipsis : null,
                style: tokens.typography.ui.copyWith(
                  fontWeight: compact ? FontWeight.w500 : FontWeight.w700,
                  color: tokens.colorScheme.cardForeground,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class AppLauncherButton extends StatelessWidget {
  const AppLauncherButton({
    required this.radius,
    required this.onPressed,
    required this.child,
    this.identifier,
    super.key,
  });

  final double radius;
  final VoidCallback onPressed;
  final Widget child;
  final String? identifier;

  @override
  Widget build(BuildContext context) {
    final colors = AppTokens.of(context).colorScheme;
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(radius),
      side: BorderSide(color: colors.border),
    );
    return Semantics(
      identifier: identifier,
      button: true,
      child: Material(
        color: colors.card,
        shape: shape,
        clipBehavior: Clip.antiAlias,
        child: InkWell(onTap: onPressed, customBorder: shape, child: child),
      ),
    );
  }
}

class AppProductIcon extends StatelessWidget {
  const AppProductIcon({
    required this.module,
    this.size = 44,
    this.round = false,
    super.key,
  });

  final AppModule module;
  final double size;
  final bool round;

  @override
  Widget build(BuildContext context) {
    final colors = AppTokens.of(context).colorScheme;
    final tone = switch (module.id) {
      'tasks' || 'meet' || 'mastermind' => 'blue',
      'finance' || 'timer' || 'habits' || 'sheets' => 'green',
      'calendar' => 'orange',
      'documents' || 'education' || 'mail' || 'cms' => 'purple',
      'chat' => 'pink',
      'crm' || 'drive' || 'inventory' || 'fleet_access' => 'teal',
      'notes' || 'slides' => 'yellow',
      _ => null,
    };
    final tint = tone == null
        ? colors.mutedForeground
        : AppEventBlock.hueOf(context, tone).ink;
    final fill = Color.alphaBlend(
      tint.withValues(alpha: colors.isDark ? 0.2 : 0.14),
      colors.card,
    );
    final ink = AppearanceContrast.ensureContrast(
      tint,
      against: fill,
      target: AppearanceContrast.aaText,
    );
    return ExcludeSemantics(
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: fill,
          borderRadius: BorderRadius.circular(round ? size / 2 : size * 0.32),
        ),
        child: SizedBox.square(
          dimension: size,
          child: Icon(module.icon, color: ink, size: size < 44 ? 18 : 22),
        ),
      ),
    );
  }
}
