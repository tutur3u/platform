import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/interaction/app_haptics.dart';
import 'package:mobile/core/router/draft_route_guard.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/shell/view/shell_chrome_style.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';
import 'package:mobile/features/shell/view/shell_sidebar_row.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/widgets/workspace_avatar.dart';
import 'package:mobile/features/workspace/widgets/workspace_picker_sheet.dart';
import 'package:mobile/features/workspace/workspace_presentation.dart';
import 'package:mobile/l10n/l10n.dart';

void openSidebarWorkspacePicker(BuildContext context) {
  final cubit = context.read<WorkspaceCubit?>();
  final workspaceId = cubit?.state.currentWorkspace?.id;
  if (cubit == null || workspaceId == null) return;
  final auth = context.read<AuthCubit?>();
  final account = auth?.state.user?.id;
  unawaited(AppHaptics.selection());
  unawaited(
    showWorkspacePicker(
      context,
      searchable: true,
      canSelect: () =>
          context.mounted &&
          !cubit.isClosed &&
          cubit.state.currentWorkspace?.id == workspaceId &&
          account != null &&
          auth?.state.status == AuthStatus.authenticated &&
          auth?.state.user?.id == account &&
          !DraftRouteGuard.instance.hasBlockingRoute,
    ),
  );
}

/// Key of the workspace switcher at the top of the sidebar.
const shellSidebarWorkspaceSwitcherKey = ValueKey<String>(
  'shell-sidebar-workspace-switcher',
);

/// The current workspace's avatar and name at the top of the sidebar. It
/// opens the searchable workspace list, which also creates workspaces. The
/// icon rail shows the avatar alone with the name as its tooltip.
class ShellSidebarWorkspaceSwitcher extends StatelessWidget {
  const ShellSidebarWorkspaceSwitcher({
    required this.extended,
    this.onOpened,
    super.key,
  });

  final bool extended;

  /// Runs before the list opens, such as closing an overlay sidebar.
  final VoidCallback? onOpened;

  @override
  Widget build(BuildContext context) {
    final workspace = context.select<WorkspaceCubit?, Workspace?>(
      (cubit) => cubit?.state.currentWorkspace,
    );
    if (workspace == null) return const SizedBox.shrink();
    final style = ShellChromeStyle.of(context);
    final tokens = AppTokens.of(context);
    final action = context.l10n.settingsSwitchWorkspace;
    final name = displayWorkspaceNameOrFallback(context, workspace);
    final radius = BorderRadius.circular(6);
    void open() {
      onOpened?.call();
      openSidebarWorkspacePicker(context);
    }

    final button = Semantics(
      button: true,
      label: name,
      hint: action,
      excludeSemantics: true,
      onTap: open,
      child: Material(
        key: shellSidebarWorkspaceSwitcherKey,
        color: extended
            ? tokens.colorScheme.muted.withValues(alpha: .3)
            : Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: extended
              ? BorderSide(color: style.border.withValues(alpha: .7))
              : BorderSide.none,
        ),
        child: InkWell(
          onTap: open,
          borderRadius: radius,
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: sidebarTargetHeight()),
            child: ShellSidebarLine(
              extended: extended,
              glyph: WorkspaceAvatar(workspace: workspace, radius: 10),
              label: Text(
                name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: tokens.typography.ui.copyWith(
                  fontSize: 14,
                  color: style.foreground,
                  fontWeight: FontWeight.w500,
                ),
              ),
              trailing: Icon(
                LucideIcons.chevronDown,
                size: 16,
                color: style.mutedForeground,
              ),
            ),
          ),
        ),
      ),
    );
    return AppTooltip(
      message: extended ? action : '$action · $name',
      excludeFromSemantics: true,
      preferBelow: false,
      child: button,
    );
  }
}
