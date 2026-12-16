import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';
import 'package:mobile/l10n/l10n.dart';

class ShellSidebarBrand extends StatelessWidget {
  const ShellSidebarBrand({
    required this.extended,
    this.onHome,
    this.onLaunch,
    this.onReveal,
    this.title,
    super.key,
  });

  final bool extended;
  final VoidCallback? onHome;
  final VoidCallback? onLaunch;
  final VoidCallback? onReveal;
  final String? title;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    // Collapsed to icons, the logo is the only way into the apps switcher;
    // Home stays reachable from its own row.
    final launch = !extended && onReveal == null ? onLaunch : null;
    return SizedBox(
      height: 60,
      child: Row(
        children: [
          SizedBox(
            width: shellNavigationRailExtent - 1,
            child: Center(
              child: AppTooltip(
                message: onReveal != null
                    ? l10n.appearanceSidebarOpen
                    : launch != null
                    ? l10n.appsHubSearchHint
                    : l10n.appTitle,
                child: InkWell(
                  key: const ValueKey('sidebar-brand-home'),
                  onTap: onReveal ?? launch ?? onHome,
                  borderRadius: BorderRadius.circular(AppRadius.sm),
                  child: Padding(
                    padding: const EdgeInsets.all(10),
                    child: Image.asset(
                      'assets/logos/transparent.png',
                      width: 28,
                      height: 28,
                    ),
                  ),
                ),
              ),
            ),
          ),
          if (extended) ...[
            SizedBox(
              height: 20,
              width: 1,
              child: ColoredBox(color: colors.border),
            ),
            const SizedBox(width: AppSpacing.sm),
            Flexible(
              child: Semantics(
                label: '${title ?? l10n.appTitle}, ${l10n.appsHubSearchHint}',
                button: true,
                excludeSemantics: true,
                onTap: onLaunch,
                child: InkWell(
                  key: const ValueKey('sidebar-app-launcher'),
                  onTap: onLaunch,
                  borderRadius: BorderRadius.circular(AppRadius.xs),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 48),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        spacing: 6,
                        children: [
                          Flexible(
                            child: Text(
                              title ?? l10n.appTitle,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: tokens.typography.ui.copyWith(
                                color: colors.foreground,
                                fontSize: 18,
                                letterSpacing: -0.45,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                          Icon(
                            LucideIcons.chevronDown,
                            size: 16,
                            color: colors.mutedForeground,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
