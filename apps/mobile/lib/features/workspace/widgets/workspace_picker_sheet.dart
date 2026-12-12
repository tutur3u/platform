import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/input/desktop_shortcut_platform.dart';
import 'package:mobile/core/responsive/responsive_values.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/features/workspace/widgets/create_workspace_dialog.dart';
import 'package:mobile/features/workspace/widgets/workspace_picker_body.dart';
import 'package:mobile/features/workspace/widgets/workspace_visibility_sheet.dart';
import 'package:mobile/features/workspace/workspace_picker_order.dart';
import 'package:mobile/features/workspace/workspace_presentation.dart';
import 'package:mobile/l10n/l10n.dart';

enum WorkspacePickerMode { current, defaultWorkspace }

/// Opens the workspace picker and completes when it closes.
///
/// [mode] picks what a selection changes: the current workspace (switch) or
/// the default one opened at launch. [hiddenOnly] lists hidden workspaces
/// with restore actions instead. [searchable] always shows the filter field,
/// as the sidebar's workspace switcher does; otherwise it appears above
/// [workspacePickerFilterThreshold] workspaces. The sheet fits its rows and
/// opens tall only for a long list. [canSelect] is asked again when a
/// workspace is chosen; a selection it refuses only closes the sheet.
Future<void> showWorkspacePicker(
  BuildContext context, {
  WorkspacePickerMode mode = WorkspacePickerMode.current,
  bool hiddenOnly = false,
  bool Function()? canSelect,
  bool searchable = false,
}) {
  final cubit = context.read<WorkspaceCubit>();
  final state = cubit.state;
  final count = hiddenOnly
      ? state.hiddenWorkspaces.length
      : state.visibleWorkspaces.length;
  final sheet = showAppSheet<void>(
    context: context,
    maxDialogWidth: searchable ? 576 : 560,
    dialogRadius: searchable
        ? AppTokens.of(context).interface.radius(18)
        : null,
    size: count > workspacePickerFilterThreshold
        ? AppSheetSize.large
        : AppSheetSize.fit,
    builder: (_) => BlocProvider.value(
      value: cubit,
      child: WorkspacePickerSheet(
        parentContext: context,
        mode: mode,
        hiddenOnly: hiddenOnly,
        canSelect: canSelect,
        searchable: searchable,
      ),
    ),
  );
  if (hiddenOnly || mode == WorkspacePickerMode.defaultWorkspace) {
    unawaited(cubit.refreshHiddenWorkspaces());
  } else if (canSelect?.call() != false &&
      cubit.hasAuthenticatedActor &&
      state.status != WorkspaceStatus.loading) {
    unawaited(cubit.loadWorkspaces());
  }
  return sheet;
}

/// Fire-and-forget form of [showWorkspacePicker] for button callbacks.
void showWorkspacePickerSheet(
  BuildContext parentContext, {
  WorkspacePickerMode mode = WorkspacePickerMode.current,
  bool hiddenOnly = false,
  bool searchable = false,
}) => unawaited(
  showWorkspacePicker(
    parentContext,
    mode: mode,
    hiddenOnly: hiddenOnly,
    searchable: searchable,
  ),
);

/// Body of the workspace picker sheet; open it with [showWorkspacePicker].
///
/// Each section shows its selected workspace first, then recent choices.
/// Create and Manage are rows at the end. The filter shows when [searchable]
/// or above [workspacePickerFilterThreshold] workspaces.
class WorkspacePickerSheet extends StatefulWidget {
  const WorkspacePickerSheet({
    required this.parentContext,
    this.mode = WorkspacePickerMode.current,
    this.hiddenOnly = false,
    this.canSelect,
    this.searchable = false,
    super.key,
  });

  /// Context that opened the sheet; follow-up flows (create) open from it.
  final BuildContext parentContext;
  final WorkspacePickerMode mode;
  final bool hiddenOnly;

  /// Whether a chosen workspace may be applied; null always allows it.
  final bool Function()? canSelect;

  /// Shows the filter field whatever the list length.
  final bool searchable;

  @override
  State<WorkspacePickerSheet> createState() => _WorkspacePickerSheetState();
}

class _WorkspacePickerSheetState extends State<WorkspacePickerSheet> {
  final _filter = TextEditingController();

  @override
  void dispose() {
    _filter.dispose();
    super.dispose();
  }

  Future<void> _close() async {
    final scope = AppModalScope.maybeOf(context);
    if (scope != null) {
      await scope.close();
    } else {
      await Navigator.maybePop(context);
    }
  }

  void _clearFilter() {
    _filter.clear();
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {});
  }

  Future<void> _select(Workspace workspace) async {
    final cubit = context.read<WorkspaceCubit>();
    final picker = widget;
    await _close();
    if (picker.canSelect?.call() == false) return;
    if (picker.mode == WorkspacePickerMode.defaultWorkspace) {
      await cubit.setDefaultWorkspace(workspace);
    } else {
      await cubit.selectWorkspace(workspace);
    }
  }

  Future<void> _manage() async {
    final cubit = context.read<WorkspaceCubit>();
    final parent = widget.parentContext;
    final canSelect = widget.canSelect;
    await _close();
    if (!parent.mounted || canSelect?.call() == false) return;
    await showAppSheet<void>(
      context: parent,
      size: AppSheetSize.large,
      builder: (_) => BlocProvider.value(
        value: cubit,
        child: WorkspaceVisibilitySheet(canSelect: canSelect),
      ),
    );
  }

  Future<void> _create() async {
    final parent = widget.parentContext;
    final canSelect = widget.canSelect;
    await _close();
    if (!parent.mounted || canSelect?.call() == false) return;
    await showCreateWorkspaceDialog(parent, canSelect: canSelect);
  }

  Future<void> _restore(Workspace workspace) async {
    try {
      await context.read<WorkspaceCubit>().setWorkspaceHidden(
        workspace.id,
        hidden: false,
      );
    } on Object {
      // The cubit rolls back and exposes a localized retry state.
    }
  }

  bool _matches(Workspace workspace, String query) =>
      query.isEmpty ||
      [
        displayWorkspacePickerName(context, workspace),
        workspace.name,
      ].whereType<String>().any((value) => value.toLowerCase().contains(query));

  @override
  Widget build(
    BuildContext context,
  ) => BlocBuilder<WorkspaceCubit, WorkspaceState>(
    builder: (context, state) {
      final l10n = context.l10n;
      final cubit = context.read<WorkspaceCubit>();
      final hiddenOnly = widget.hiddenOnly;
      final defaultMode = widget.mode == WorkspacePickerMode.defaultWorkspace;
      final choices = hiddenOnly
          ? state.hiddenWorkspaces
          : state.visibleWorkspaces;
      final showFilter =
          widget.searchable || choices.length > workspacePickerFilterThreshold;
      final query = showFilter ? _filter.text.trim().toLowerCase() : '';
      final selectedId = defaultMode
          ? state.defaultWorkspace?.id
          : state.currentWorkspace?.id;
      final rows = orderPickerWorkspaces(
        choices.where((w) => _matches(w, query)).toList(),
        selectedId: hiddenOnly ? null : selectedId,
        recentIds: hiddenOnly ? const [] : state.recentWorkspaceIds,
      );
      final needsVisibility = cubit.hasAuthenticatedActor;
      return AppSheetScaffold(
        title: hiddenOnly
            ? l10n.workspaceHiddenTitle
            : defaultMode
            ? l10n.workspaceDefaultPickerTitle
            : l10n.workspacePickerTitle,
        description: hiddenOnly
            ? l10n.workspaceHiddenDescription
            : defaultMode
            ? l10n.workspacePickerDefaultDescription
            : null,
        slivers: buildWorkspacePickerBody(
          context,
          WorkspacePickerBodyData(
            state: state,
            rows: rows,
            selectedId: selectedId,
            hiddenOnly: hiddenOnly,
            filter: showFilter ? _filter : null,
            sidebar: widget.searchable && !context.isCompact,
            autofocus: widget.searchable && supportsDesktopShortcuts(),
            query: query,
            loading:
                choices.isEmpty &&
                ((!hiddenOnly && state.status == WorkspaceStatus.loading) ||
                    (needsVisibility &&
                        !state.visibilityResolved &&
                        state.visibilityStatus == WorkspaceStatus.loading)),
            canRestore: needsVisibility && state.visibilityResolved,
          ),
          WorkspacePickerBodyActions(
            onSelect: _select,
            onRestore: _restore,
            onRetryVisibility: cubit.refreshHiddenWorkspaces,
            onFilterChanged: () => setState(() {}),
            onClearFilter: _clearFilter,
            onCreate: hiddenOnly
                ? null
                : (state.limits?.canCreate ?? true)
                ? _create
                : null,
            showCreate: !hiddenOnly,
            onManage: hiddenOnly || defaultMode ? null : _manage,
          ),
        ),
      );
    },
  );
}
