import 'package:flutter/widgets.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/router/draft_route_guard.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';

/// The account and workspace a launcher was built for.
typedef AppLaunchScope = ({String? user, String? workspace});

/// The scope [context] shows now.
AppLaunchScope appLaunchScopeOf(BuildContext context) {
  final auth = context.read<AuthCubit?>()?.state;
  return (
    user: auth?.status == AuthStatus.authenticated ? auth?.user?.id : null,
    workspace: context.read<WorkspaceCubit?>()?.state.currentWorkspace?.id,
  );
}

/// Whether the workspace in scope lets [moduleId] show. Module flags fail
/// closed until they load for the current workspace. A tree without a
/// workspace scope has no flags to apply.
bool workspaceShowsModule(WorkspaceCubit? workspace, String moduleId) =>
    workspace == null || workspace.state.canLaunchModule(moduleId);

/// Whether [module] may open from a launcher built for [scope]. A sign-out,
/// workspace switch or permission change can land before the launcher's
/// next build, so the tap re-checks what the build showed.
bool canLaunchApp(
  BuildContext context,
  AppModule module, {
  required AppLaunchScope scope,
}) {
  if (DraftRouteGuard.instance.hasBlockingRoute) return false;
  final now = appLaunchScopeOf(context);
  final workspace = context.read<WorkspaceCubit?>()?.state;
  return scope.user != null &&
      now == scope &&
      workspace?.canLaunchModule(module.id) == true &&
      module.visibleIn(context, listen: false) &&
      context.read<AppTabCubit?>()?.state.hiddenAppIds.contains(module.id) !=
          true;
}
