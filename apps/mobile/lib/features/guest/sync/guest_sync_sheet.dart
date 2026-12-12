import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/cache/cache_context.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/apps/registry/app_registry.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/cms/cubit/cms_access_cubit.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/library_kind.dart';
import 'package:mobile/features/guest/sync/guest_delivery.dart';
import 'package:mobile/features/guest/sync/guest_sync.dart';
import 'package:mobile/features/guest/sync/guest_sync_view.dart';
import 'package:mobile/features/habits/cubit/habits_access_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/widgets/workspace_picker_sheet.dart';
import 'package:mobile/features/workspace/workspace_presentation.dart';
import 'package:mobile/l10n/l10n.dart';

bool _open = false;

/// Only the signed-in Settings action opens device storage. The guest app
/// never constructs an account repository or subscribes to the account queue.
Future<void> showGuestSync(BuildContext context) async {
  if (_open) return;
  final auth = context.read<AuthCubit>();
  final workspaces = context.read<WorkspaceCubit>();
  final workspace = workspaces.state.currentWorkspace;
  final user = auth.state.user;
  if (workspace == null || user == null) return;
  final scope = (user: user.id, workspace: workspace.id);
  final l = context.l10n;
  final name = displayWorkspaceName(context, workspace);
  final ambiguous = workspaces.state.visibleWorkspaces.any(
    (item) =>
        item.id != workspace.id && displayWorkspaceName(context, item) == name,
  );
  final workspaceName = ambiguous ? '$name (${workspace.id})' : name;
  final account = user.email?.isNotEmpty == true ? user.email! : user.id;
  var expired = false;
  bool active() =>
      !expired &&
      context.mounted &&
      !auth.isClosed &&
      !workspaces.isClosed &&
      auth.state.status == AuthStatus.authenticated &&
      auth.state.user?.id == user.id &&
      auth.state.switchingAccountId == null &&
      !auth.state.isAddAccountFlow &&
      currentCacheUserId() == user.id &&
      workspaces.hasAuthenticatedActor &&
      workspaces.state.currentWorkspace?.id == workspace.id &&
      workspaces.state.visibleWorkspaces.any(
        (item) => item.id == workspace.id,
      ) &&
      workspaces.state.moduleVisibilityResolved;

  bool available(GuestRecord row) {
    if (!active()) return false;
    final module = row.module;
    if (module == 'cms' &&
        context.read<CmsAccessCubit?>()?.state.wsId != workspace.id) {
      return false;
    }
    if (module == 'habits' &&
        context.read<HabitsAccessCubit?>()?.state.wsId != workspace.id) {
      return false;
    }
    final canonical = AppRegistry.canonicalModuleId(module);
    return workspaces.state.canLaunchModule(module) &&
        workspaces.state.canLaunchModule(canonical) &&
        (AppRegistry.moduleById(canonical)?.visibleIn(context, listen: false) ??
            false);
  }

  if (!active()) {
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(l.guestSyncExpired)));
    return;
  }
  _open = true;
  final valid = ValueNotifier(true);
  void checkScope(Object _) {
    if (!active()) {
      expired = true;
      valid.value = false;
    }
  }

  final authChanges = auth.stream.listen(checkScope);
  final workspaceChanges = workspaces.stream.listen(checkScope);
  GuestStore? store;
  GuestSync? sync;
  var switchWorkspace = false;
  try {
    store = await GuestStore.open();
    if (!context.mounted || !active()) return;
    final rows = [
      for (final product in <Enum>[
        ...GuestProduct.values,
        ...LibraryKind.values,
      ])
        for (final entry in store.entries(product.name))
          GuestRecord(product, entry),
    ].where(available).toList();
    final session = sync = GuestSync(
      store,
      scope,
      active: active,
      deliver: (attempt) => deliverGuestRecord(attempt, l),
      available: available,
    );
    switchWorkspace =
        await showAppSheet<bool>(
          context: context,
          size: AppSheetSize.large,
          useRootNavigator: true,
          builder: (_) => ValueListenableBuilder(
            valueListenable: valid,
            builder: (context, current, _) => current
                ? GuestSyncView(
                    sync: session,
                    valid: valid,
                    rows: rows,
                    account: account,
                    workspace: workspaceName,
                    shared: !workspace.personal,
                  )
                : AppSheetScaffold(
                    title: l.guestSyncTitle,
                    child: Text(l.guestSyncExpired),
                  ),
          ),
        ) ??
        false;
  } on Object {
    if (context.mounted && active()) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(l.guestStorageError)));
    }
  } finally {
    expired = true;
    valid.value = false;
    await authChanges.cancel();
    await workspaceChanges.cancel();
    try {
      await sync?.settled;
      await store?.close();
    } finally {
      _open = false;
      valid.dispose();
    }
  }
  if (switchWorkspace && context.mounted && auth.state.user?.id == user.id) {
    await showWorkspacePicker(
      context,
      canSelect: () => auth.state.user?.id == user.id,
    );
  }
}
