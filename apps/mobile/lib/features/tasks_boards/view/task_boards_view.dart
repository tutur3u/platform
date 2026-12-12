import 'dart:async';

import 'package:flutter/material.dart' hide AppBar, Scaffold;
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/icons/platform_icon.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/responsive/adaptive_sheet.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/core/ui/overlays/show_app_sheet.dart' show showAppDialog;
import 'package:mobile/core/ui/ui.dart'
    show AppButton, AppSheetChoice, showAppChoiceSheet;
import 'package:mobile/core/widgets/shadcn_flutter_compat.dart' as shad;
import 'package:mobile/data/models/task_board_summary.dart';
import 'package:mobile/data/repositories/workspace_permissions_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mobile/features/tasks/utils/task_search.dart';
import 'package:mobile/features/tasks/widgets/task_surface.dart';
import 'package:mobile/features/tasks_boards/cubit/task_boards_cubit.dart';
import 'package:mobile/features/tasks_boards/view/task_board_form_dialog.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/async_delete_confirmation_dialog.dart';
import 'package:mobile/widgets/fab/fab_action.dart';
import 'package:mobile/widgets/fab/speed_dial_fab.dart';
import 'package:mobile/widgets/nova_loading_indicator.dart';
import 'package:mobile/widgets/pending_sync_frame.dart';

part 'task_boards_cards.dart';
part 'task_boards_sort.dart';
part 'task_boards_states.dart';

class TaskBoardsView extends StatefulWidget {
  const TaskBoardsView({super.key, this.permissionsRepository});

  final WorkspacePermissionsRepository? permissionsRepository;

  @override
  State<TaskBoardsView> createState() => _TaskBoardsViewState();
}

class _TaskBoardsViewState extends State<TaskBoardsView>
    with TaskSearch<TaskBoardsView> {
  late final WorkspacePermissionsRepository _permissionsRepository;
  final ScrollController _scrollController = ScrollController();
  String? _permissionsWorkspaceId;
  _BoardSort _sort = _BoardSort.original;
  bool _canManageProjects = false;
  bool _isCheckingPermissions = false;
  bool _permissionsLoadFailed = false;
  bool _hasResolvedPermissions = false;

  @override
  void initState() {
    super.initState();
    _permissionsRepository =
        widget.permissionsRepository ?? WorkspacePermissionsRepository();
    _scrollController.addListener(_onScroll);
  }

  @override
  void dispose() {
    _scrollController
      ..removeListener(_onScroll)
      ..dispose();
    super.dispose();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();

    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == _permissionsWorkspaceId) {
      return;
    }

    _permissionsWorkspaceId = wsId;
    _canManageProjects = false;
    _hasResolvedPermissions = wsId == null;
    unawaited(_loadPermissions());
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return BlocListener<WorkspaceCubit, WorkspaceState>(
      listenWhen: (prev, curr) =>
          prev.currentWorkspace?.id != curr.currentWorkspace?.id,
      listener: (context, state) {
        _sort = _BoardSort.original;
        closeSearch();
        final nextWsId = state.currentWorkspace?.id;
        _permissionsWorkspaceId = nextWsId;
        _canManageProjects = false;
        _hasResolvedPermissions = false;
        unawaited(_loadPermissions());
      },
      child: Stack(
        children: [
          _buildContent(context),
          if (_canManageProjects)
            SpeedDialFab(
              label: l10n.taskBoardsTitle,
              icon: Icons.add,
              includeBottomSafeArea: false,
              actions: [
                FabAction(
                  icon: Icons.add_box_outlined,
                  label: l10n.taskBoardsCreate,
                  onPressed: _openCreateBoard,
                ),
              ],
            ),
        ],
      ),
    );
  }

  Widget _buildContent(BuildContext context) {
    final taskBoardsState = context.watch<TaskBoardsCubit>().state;
    final isWorkspaceSnapshot =
        taskBoardsState.workspaceId == _permissionsWorkspaceId;
    final hasVisibleBoards =
        isWorkspaceSnapshot && taskBoardsState.boards.isNotEmpty;
    final shellActions = [
      if (hasVisibleBoards)
        searchAction('task-boards-search', context.l10n.taskBoardsSearch),
      if (hasVisibleBoards)
        ShellActionSpec(
          id: 'task-boards-sort',
          icon: LucideIcons.arrowUpDown,
          tooltip: context.l10n.sortBy,
          highlighted: _sort != _BoardSort.original,
          onPressed: _chooseSort,
        ),
      ShellActionSpec(
        id: 'task-boards-filter',
        icon: LucideIcons.slidersHorizontal,
        tooltip: _filterLabel(context, taskBoardsState.filter),
        highlighted: taskBoardsState.filter != TaskBoardsFilter.active,
        onPressed: () => _showFilterMenu(context, taskBoardsState.filter),
      ),
    ];
    final shellActionRegistration = ShellChromeActions(
      ownerId: 'task-boards-root',
      locations: const {Routes.tasks, Routes.taskBoards},
      actions: shellActions,
    );

    if (_isCheckingPermissions &&
        !_hasResolvedPermissions &&
        !hasVisibleBoards) {
      return Stack(
        children: [shellActionRegistration, const AppLoadingIndicator.page()],
      );
    }
    if (_permissionsLoadFailed && !hasVisibleBoards) {
      return Stack(
        children: [
          shellActionRegistration,
          _ErrorView(
            error: context.l10n.commonSomethingWentWrong,
            onRetry: _loadPermissions,
          ),
        ],
      );
    }
    if (_hasResolvedPermissions && !_canManageProjects && !hasVisibleBoards) {
      return Stack(
        children: [
          shellActionRegistration,
          _AccessDeniedView(
            title: context.l10n.taskBoardsAccessDeniedTitle,
            description: context.l10n.taskBoardsAccessDeniedDescription,
          ),
        ],
      );
    }

    return BlocBuilder<TaskBoardsCubit, TaskBoardsState>(
      builder: (context, state) {
        if ((state.workspaceId != null &&
                state.workspaceId != _permissionsWorkspaceId) ||
            (state.status == TaskBoardsStatus.loading &&
                state.boards.isEmpty)) {
          return Stack(
            children: [
              shellActionRegistration,
              const AppLoadingIndicator.page(),
            ],
          );
        }

        if (state.status == TaskBoardsStatus.error && state.boards.isEmpty) {
          return Stack(
            children: [
              shellActionRegistration,
              NovaRefreshIndicator.state(
                onRefresh: () => _reload(retainError: true),
                child: _ErrorView(error: state.error, onRetry: _reload),
              ),
            ],
          );
        }

        final boards = state.filteredBoards
            .where((board) => matchesQuery([board.name, board.ticketPrefix]))
            .toList(growable: false);
        if (_sort != _BoardSort.original) boards.sort(_sort.compare);
        final more = state.hasNextPage && _canManageProjects;
        final failed = state.status == TaskBoardsStatus.error;
        return Stack(
          children: [
            shellActionRegistration,
            NovaRefreshIndicator(
              onRefresh: () => _reload(retainError: true),
              child: AppPageListView(
                controller: _scrollController,
                physics: const AlwaysScrollableScrollPhysics(),
                children: [
                  if (boards.isEmpty && !more)
                    if (hasQuery)
                      AppStateMessage.inline(
                        icon: LucideIcons.search,
                        title: context.l10n.commonNoSearchResults,
                        actionLabel: context.l10n.commonClearSearch,
                        onAction: closeSearch,
                      )
                    else
                      _EmptyView(filter: state.filter),
                  ...boards.map(
                    (board) => Padding(
                      padding: const EdgeInsets.only(bottom: AppLayout.itemGap),
                      child: _TaskBoardCard(
                        canManage: _canManageProjects,
                        board: board,
                        onTap: () =>
                            context.push(Routes.taskBoardDetailPath(board.id)),
                        onEdit: () => _openEditBoard(board),
                        onDuplicate: () => _duplicateBoard(board),
                        onArchive: () => _archiveBoard(board),
                        onUnarchive: () => _unarchiveBoard(board),
                        onDelete: () => _deleteBoard(board),
                        onRestore: () => _restoreBoard(board),
                        onDeleteForever: () => _deleteBoardForever(board),
                      ),
                    ),
                  ),
                  if (state.isLoadingMore)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 16),
                      child: AppLoadingIndicator(),
                    )
                  else if (more && failed)
                    AppStateMessage.inline(
                      icon: LucideIcons.circleAlert,
                      title: context.l10n.taskBoardsLoadError,
                      actionLabel: context.l10n.commonRetry,
                      onAction: _loadNextPage,
                    )
                  else if (more)
                    AppButton.outline(
                      onPressed: _loadNextPage,
                      child: Text(context.l10n.commonLoadMore),
                    ),
                ],
              ),
            ),
          ],
        );
      },
    );
  }

  Future<void> _chooseSort() async {
    final wsId = _permissionsWorkspaceId;
    final l10n = context.l10n;
    final result = await showAppChoiceSheet<_BoardSort>(
      context: context,
      title: l10n.sortBy,
      selected: _sort,
      choices: [
        for (final sort in _BoardSort.values)
          AppSheetChoice(value: sort, label: sort.label(l10n)),
      ],
    );
    if (result == null || !mounted || _permissionsWorkspaceId != wsId) return;
    setState(() => _sort = result);
    if (_scrollController.hasClients) _scrollController.jumpTo(0);
  }

  void _loadNextPage() {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (!_canManageProjects ||
        wsId == null ||
        wsId != _permissionsWorkspaceId) {
      return;
    }
    unawaited(context.read<TaskBoardsCubit>().loadMoreBoards(wsId));
  }

  void _onScroll() {
    if (!_scrollController.hasClients || hasQuery) return;
    final state = context.read<TaskBoardsCubit>().state;
    if (state.status == TaskBoardsStatus.loaded &&
        _scrollController.position.extentAfter <= 280) {
      _loadNextPage();
    }
  }

  Future<void> _loadPermissions() async {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    final capturedWsId = wsId;

    if (!mounted) return;
    setState(() => _isCheckingPermissions = true);

    if (wsId == null) {
      if (!_canUpdatePermissionsState(capturedWsId)) return;
      setState(() {
        _canManageProjects = false;
        _isCheckingPermissions = false;
        _permissionsLoadFailed = false;
        _hasResolvedPermissions = true;
      });
      return;
    }

    try {
      final permissions = await _permissionsRepository.getPermissions(
        wsId: wsId,
      );
      if (!_canUpdatePermissionsState(capturedWsId)) return;
      final canManageProjects = permissions.containsPermission(
        'manage_projects',
      );
      setState(() {
        _canManageProjects = canManageProjects;
        _isCheckingPermissions = false;
        _permissionsLoadFailed = false;
        _hasResolvedPermissions = true;
      });

      if (canManageProjects && mounted) {
        unawaited(context.read<TaskBoardsCubit>().loadBoards(wsId));
      }
    } on Exception {
      if (!_canUpdatePermissionsState(capturedWsId)) return;
      setState(() {
        _canManageProjects = false;
        _isCheckingPermissions = false;
        _permissionsLoadFailed = true;
        _hasResolvedPermissions = true;
      });
    }
  }

  bool _canUpdatePermissionsState(String? capturedWsId) {
    if (!mounted) return false;
    final currentWsId = context
        .read<WorkspaceCubit>()
        .state
        .currentWorkspace
        ?.id;
    return currentWsId == capturedWsId;
  }

  Future<void> _reload({bool retainError = false}) async {
    if (_permissionsLoadFailed) {
      await _loadPermissions();
      return;
    }
    if (!_canManageProjects) return;

    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;
    await context.read<TaskBoardsCubit>().loadBoards(
      wsId,
      retainError: retainError,
    );
  }

  Future<void> _openCreateBoard() async {
    final result = await showAppDialog<TaskBoardFormValue>(
      useRootNavigator: true,
      context: context,
      builder: (_) => TaskBoardFormDialog(
        title: context.l10n.taskBoardsCreate,
        confirmLabel: context.l10n.taskBoardsCreate,
      ),
    );
    if (result == null || !mounted) return;

    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;

    await _runAction(
      () => context.read<TaskBoardsCubit>().createBoard(
        wsId: wsId,
        name: result.name,
        icon: result.icon,
      ),
      successMessage: context.l10n.taskBoardsCreated,
    );
  }

  Future<void> _openEditBoard(TaskBoardSummary board) async {
    final result = await showAppDialog<TaskBoardFormValue>(
      useRootNavigator: true,
      context: context,
      builder: (_) => TaskBoardFormDialog(
        initialName: board.name,
        initialIcon: board.icon,
        title: context.l10n.taskBoardsEdit,
        confirmLabel: context.l10n.timerSave,
      ),
    );
    if (result == null || !mounted) return;

    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;

    await _runAction(
      () => context.read<TaskBoardsCubit>().updateBoard(
        wsId: wsId,
        boardId: board.id,
        name: result.name,
        icon: result.icon,
      ),
      successMessage: context.l10n.taskBoardsUpdated,
    );
  }

  Future<void> _duplicateBoard(TaskBoardSummary board) async {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;
    await _runAction(
      () => context.read<TaskBoardsCubit>().duplicateBoard(
        wsId: wsId,
        boardId: board.id,
      ),
      successMessage: context.l10n.taskBoardsDuplicated,
    );
  }

  Future<void> _archiveBoard(TaskBoardSummary board) async {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;
    await _runAction(
      () => context.read<TaskBoardsCubit>().archiveBoard(
        wsId: wsId,
        boardId: board.id,
      ),
      successMessage: context.l10n.taskBoardsArchived,
    );
  }

  Future<void> _unarchiveBoard(TaskBoardSummary board) async {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;
    await _runAction(
      () => context.read<TaskBoardsCubit>().unarchiveBoard(
        wsId: wsId,
        boardId: board.id,
      ),
      successMessage: context.l10n.taskBoardsUnarchived,
    );
  }

  Future<void> _deleteBoard(TaskBoardSummary board) async {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;
    final successMessage = context.l10n.taskBoardsDeleted;

    final toastContext = Navigator.of(context, rootNavigator: true).context;
    final deleted =
        await shad.showDialog<bool>(
          context: context,
          builder: (_) => AsyncDeleteConfirmationDialog(
            title: context.l10n.taskBoardsDelete,
            message: context.l10n.taskBoardsDeleteConfirm,
            cancelLabel: context.l10n.commonCancel,
            confirmLabel: context.l10n.taskBoardsDelete,
            toastContext: toastContext,
            onConfirm: () async {
              await context.read<TaskBoardsCubit>().softDeleteBoard(
                wsId: wsId,
                boardId: board.id,
              );
            },
          ),
        ) ??
        false;

    if (deleted && mounted) {
      if (!toastContext.mounted) return;
      _showSuccessToast(toastContext, successMessage);
    }
  }

  Future<void> _restoreBoard(TaskBoardSummary board) async {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;
    await _runAction(
      () => context.read<TaskBoardsCubit>().restoreBoard(
        wsId: wsId,
        boardId: board.id,
      ),
      successMessage: context.l10n.taskBoardsRestored,
    );
  }

  Future<void> _deleteBoardForever(TaskBoardSummary board) async {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;
    final successMessage = context.l10n.taskBoardsDeletedForever;

    final toastContext = Navigator.of(context, rootNavigator: true).context;
    final deleted =
        await shad.showDialog<bool>(
          context: context,
          builder: (_) => AsyncDeleteConfirmationDialog(
            title: context.l10n.taskBoardsDeleteForever,
            message: context.l10n.taskBoardsDeleteForeverConfirm,
            cancelLabel: context.l10n.commonCancel,
            confirmLabel: context.l10n.taskBoardsDeleteForever,
            toastContext: toastContext,
            onConfirm: () async {
              await context.read<TaskBoardsCubit>().permanentlyDeleteBoard(
                wsId: wsId,
                boardId: board.id,
              );
            },
          ),
        ) ??
        false;

    if (deleted && mounted) {
      if (!toastContext.mounted) return;
      _showSuccessToast(toastContext, successMessage);
    }
  }

  Future<void> _runAction(
    Future<void> Function() action, {
    required String successMessage,
  }) async {
    final toastContext = Navigator.of(context, rootNavigator: true).context;
    final fallbackErrorMessage = context.l10n.commonSomethingWentWrong;
    try {
      await action();
      if (mounted) {
        if (!toastContext.mounted) return;
        _showSuccessToast(toastContext, successMessage);
      }
    } on ApiException catch (error) {
      if (mounted) {
        if (!toastContext.mounted) return;
        _showErrorToast(
          toastContext,
          error.message.trim().isEmpty ? fallbackErrorMessage : error.message,
        );
      }
    } on Exception {
      if (mounted) {
        if (!toastContext.mounted) return;
        _showErrorToast(toastContext, fallbackErrorMessage);
      }
    }
  }

  void _showSuccessToast(BuildContext toastContext, String message) {
    if (!toastContext.mounted) return;
    shad.showToast(
      context: toastContext,
      builder: (context, overlay) => shad.Alert(content: Text(message)),
    );
  }

  void _showErrorToast(BuildContext toastContext, String message) {
    if (!toastContext.mounted) return;
    shad.showToast(
      context: toastContext,
      builder: (context, overlay) =>
          shad.Alert.destructive(content: Text(message)),
    );
  }

  String _filterLabel(BuildContext context, TaskBoardsFilter filter) {
    final l10n = context.l10n;
    return switch (filter) {
      TaskBoardsFilter.all => l10n.taskBoardsFilterAll,
      TaskBoardsFilter.active => l10n.taskBoardsFilterActive,
      TaskBoardsFilter.archived => l10n.taskBoardsFilterArchived,
      TaskBoardsFilter.recentlyDeleted => l10n.taskBoardsFilterRecentlyDeleted,
    };
  }

  void _showFilterMenu(BuildContext context, TaskBoardsFilter selected) {
    final cubit = context.read<TaskBoardsCubit>();
    unawaited(
      showAdaptiveDrawer(
        context: context,
        builder: (drawerContext) {
          return SafeArea(
            top: false,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: TaskBoardsFilter.values.map((filter) {
                return InkWell(
                  onTap: () {
                    cubit.setFilter(filter);
                    unawaited(Navigator.maybePop(drawerContext));
                  },
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 20,
                      vertical: 14,
                    ),
                    child: Row(
                      children: [
                        if (selected == filter)
                          const Icon(Icons.check, size: 16)
                        else
                          const SizedBox(width: 16, height: 16),
                        const shad.Gap(12),
                        Expanded(
                          child: Text(
                            _filterLabel(drawerContext, filter),
                            style: shad.Theme.of(drawerContext).typography.base,
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              }).toList(),
            ),
          );
        },
      ),
    );
  }
}
