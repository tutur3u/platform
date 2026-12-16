import 'package:flutter/material.dart';
import 'package:mobile/core/ui/components/app_alert.dart';
import 'package:mobile/core/ui/components/app_toast.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/core/ui/tokens/app_tokens.dart';
import 'package:mobile/l10n/gen/app_localizations.dart';

const Duration _motion = Duration(milliseconds: 200);

/// Web Sonner's skin (packages/ui floating-surface.css): a popover surface
/// with a strong first line, quieter supporting copy, a coloured type icon
/// and a primary action button.
class AppToastCard extends StatefulWidget {
  const AppToastCard({
    super.key,
    required this.toast,
    required this.contentVisible,
    required this.closable,
    required this.onClose,
    required this.onAction,
  });

  final AppToastData toast;
  final bool contentVisible;
  final bool closable;
  final VoidCallback onClose;
  final VoidCallback onAction;

  @override
  State<AppToastCard> createState() => _AppToastCardState();
}

class _AppToastCardState extends State<AppToastCard> {
  bool _hovered = false;
  bool _focused = false;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    final toast = widget.toast;
    Widget fade(Widget child) => AnimatedOpacity(
      duration: _motion,
      opacity: widget.contentVisible ? 1 : 0,
      child: child,
    );
    final (IconData? icon, Color accent) = switch (toast.variant) {
      AppAlertVariant.neutral => (null, colors.popoverForeground),
      AppAlertVariant.info => (AppIcons.info, colors.info),
      AppAlertVariant.success => (AppIcons.success, colors.success),
      AppAlertVariant.warning => (AppIcons.warning, colors.warning),
      AppAlertVariant.destructive => (AppIcons.error, colors.destructive),
    };
    final title = toast.title;
    final strong = tokens.typography.ui.copyWith(
      fontSize: 14,
      height: 20 / 14,
      fontWeight: FontWeight.w600,
      color: colors.popoverForeground,
    );
    final quiet = tokens.typography.ui.copyWith(
      fontSize: 13,
      height: 18 / 13,
      color: colors.mutedForeground,
    );
    final label = toast.actionLabel;
    final radius = BorderRadius.circular(tokens.radiusXl);
    // Touch screens have no hover, so their close button stays visible.
    final touch = switch (Theme.of(context).platform) {
      TargetPlatform.iOS || TargetPlatform.android => true,
      _ => false,
    };
    final showClose = widget.closable && (touch || _hovered || _focused);
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: Focus(
        skipTraversal: true,
        onFocusChange: (focused) => setState(() => _focused = focused),
        child: Semantics(
          container: true,
          liveRegion: widget.contentVisible,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              DecoratedBox(
                decoration: BoxDecoration(
                  color: colors.popover,
                  borderRadius: radius,
                  border: Border.all(
                    color: toast.variant == AppAlertVariant.destructive
                        ? Color.lerp(colors.border, colors.destructive, 0.35)!
                        : colors.border,
                  ),
                  boxShadow: AppElevation.overlay(colors),
                ),
                child: Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 12, 12),
                  child: fade(
                    Row(
                      spacing: 10,
                      children: [
                        if (icon != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 2),
                            child: Icon(icon, size: 16, color: accent),
                          ),
                        Expanded(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(title ?? toast.message, style: strong),
                              if (title != null)
                                Text(toast.message, style: quiet),
                            ],
                          ),
                        ),
                        if (label != null && toast.hasAction)
                          _ToastActionButton(
                            label: label,
                            onPressed: widget.onAction,
                          ),
                      ],
                    ),
                  ),
                ),
              ),
              PositionedDirectional(
                start: -7,
                top: -7,
                child: IgnorePointer(
                  ignoring: !showClose,
                  child: AnimatedOpacity(
                    duration: const Duration(milliseconds: 120),
                    opacity: showClose ? 1 : 0,
                    child: _ToastCloseButton(onPressed: widget.onClose),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Sonner's action button: a compact primary button at the inner radius.
class _ToastActionButton extends StatelessWidget {
  const _ToastActionButton({required this.label, required this.onPressed});

  final String label;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      onTap: onPressed,
      child: Material(
        color: colors.primary,
        borderRadius: tokens.borderRadiusSm,
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onPressed,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 28),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              child: Text(
                label,
                style: tokens.typography.ui.copyWith(
                  fontSize: 12,
                  height: 16 / 12,
                  fontWeight: FontWeight.w600,
                  color: colors.primaryForeground,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Sonner's corner close button: a small bordered circle.
class _ToastCloseButton extends StatelessWidget {
  const _ToastCloseButton({required this.onPressed});

  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final colors = AppTokens.of(context).colorScheme;
    final label =
        Localizations.of<AppLocalizations>(
          context,
          AppLocalizations,
        )?.commonClose ??
        '';
    return Tooltip(
      message: label,
      excludeFromSemantics: true,
      child: Semantics(
        button: true,
        label: label,
        child: Material(
          key: const ValueKey('app-toast-close'),
          color: colors.popover,
          shape: CircleBorder(side: BorderSide(color: colors.border)),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onPressed,
            child: const SizedBox.square(
              dimension: 20,
              child: Icon(AppIcons.close, size: 12),
            ),
          ),
        ),
      ),
    );
  }
}
