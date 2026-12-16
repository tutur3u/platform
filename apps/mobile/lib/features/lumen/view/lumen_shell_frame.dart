import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_experiment_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_state.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/shell/view/shell_title_override.dart';
import 'package:mobile/l10n/l10n.dart';

enum LumenSection { data, chat, studio, graph, insights, logs, guide, settings }

/// Shared frame for every Lumen screen.
///
/// Registers Lumen's navigation directly into Tuturuuu's unified main sidebar
/// via [ShellMiniNav] (Back row first, followed by Data, Chat, Studio, Graph,
/// Insights, Logs, Guide, and Lumen Settings) and sets the shell title via
/// [ShellTitleOverride].
class LumenShellFrame extends StatefulWidget {
  const LumenShellFrame({
    required this.section,
    required this.location,
    required this.child,
    super.key,
  });

  final LumenSection section;
  final String location;
  final Widget child;

  @override
  State<LumenShellFrame> createState() => _LumenShellFrameState();
}

class _LumenShellFrameState extends State<LumenShellFrame> {
  bool _initScheduled = false;

  void _maybeInitializeWorkspace() {
    if (_initScheduled || !mounted) return;
    final exp = context.read<LumenExperimentCubit?>();
    if (exp != null && (!exp.state.loaded || !exp.state.enabled)) {
      return;
    }
    _initScheduled = true;
    scheduleMicrotask(() {
      if (!mounted) return;
      unawaited(context.read<LumenWorkspaceCubit>().ensureInitialized());
    });
  }

  @override
  void initState() {
    super.initState();
    _maybeInitializeWorkspace();
  }

  void _goData() {
    if (!mounted) return;
    GoRouter.of(context).go(Routes.lumen);
  }

  void _goChat() {
    if (!mounted) return;
    GoRouter.of(context).go(Routes.lumenChat);
  }

  void _goStudio() {
    if (!mounted) return;
    GoRouter.of(context).go(Routes.lumenStudio);
  }

  void _goGraph() {
    if (!mounted) return;
    GoRouter.of(context).go(Routes.lumenGraph);
  }

  void _goInsights() {
    if (!mounted) return;
    GoRouter.of(context).go(Routes.lumenInsights);
  }

  void _goLogs() {
    if (!mounted) return;
    GoRouter.of(context).go(Routes.lumenLogs);
  }

  void _goGuide() {
    if (!mounted) return;
    GoRouter.of(context).go(Routes.lumenGuide);
  }

  void _goSettings() {
    if (!mounted) return;
    GoRouter.of(context).go(Routes.lumenSettings);
  }

  void _openProjectPicker() {
    if (!mounted) return;
    final state = context.read<LumenWorkspaceCubit>().state;
    unawaited(_showProjectPicker(context, state));
  }

  String _sectionTitle(BuildContext context) {
    final l10n = context.l10n;
    return switch (widget.section) {
      LumenSection.data => l10n.lumenNavData,
      LumenSection.chat => l10n.lumenNavChat,
      LumenSection.studio => l10n.lumenNavStudio,
      LumenSection.graph => l10n.lumenNavGraph,
      LumenSection.insights => l10n.lumenNavInsights,
      LumenSection.logs => l10n.lumenNavLogs,
      LumenSection.guide => l10n.lumenNavGuide,
      LumenSection.settings => l10n.lumenNavSettings,
    };
  }

  Future<void> _showProjectPicker(
    BuildContext context,
    LumenWorkspaceState state,
  ) async {
    final l10n = context.l10n;
    final cubit = context.read<LumenWorkspaceCubit>();
    await showAppDialog<void>(
      context: context,
      builder: (dialogContext) {
        final tokens = dialogContext.tokens;
        return AppDialog(
          title: l10n.lumenProjectsTitle,
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final project in state.projects)
                AppListTile(
                  leading: Icon(
                    project.id == state.activeProjectId
                        ? LucideIcons.folderOpen
                        : LucideIcons.folder,
                    size: 18,
                    color: project.id == state.activeProjectId
                        ? tokens.colorScheme.primary
                        : tokens.colorScheme.mutedForeground,
                  ),
                  title: Text(project.displayName, style: tokens.typography.ui),
                  trailing: project.id == state.activeProjectId
                      ? Icon(
                          LucideIcons.check,
                          size: 16,
                          color: tokens.colorScheme.primary,
                        )
                      : null,
                  onTap: () {
                    Navigator.of(dialogContext).pop();
                    unawaited(cubit.switchProject(project.id));
                  },
                ),
            ],
          ),
          actions: [
            AppButton.outline(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: Text(l10n.commonClose),
            ),
            AppButton.primary(
              onPressed: () {
                Navigator.of(dialogContext).pop();
                unawaited(_showCreateProjectDialog(context));
              },
              child: Text(l10n.lumenProjectNew),
            ),
          ],
        );
      },
    );
  }

  Future<void> _showCreateProjectDialog(BuildContext context) async {
    final l10n = context.l10n;
    final cubit = context.read<LumenWorkspaceCubit>();
    final wsController = TextEditingController(text: 'Personal');
    final nameController = TextEditingController();
    try {
      await showAppDialog<void>(
        context: context,
        builder: (dialogContext) => AppDialog(
          title: l10n.lumenProjectNew,
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              AppTextField(
                controller: wsController,
                label: l10n.lumenProjectWorkspaceLabel,
                placeholder: l10n.lumenProjectWorkspacePlaceholder,
              ),
              const AppGap(AppSpacing.md),
              AppTextField(
                controller: nameController,
                label: l10n.lumenProjectNameLabel,
                placeholder: l10n.lumenProjectNamePlaceholder,
              ),
            ],
          ),
          actions: [
            AppButton.outline(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: Text(l10n.commonCancel),
            ),
            AppButton.primary(
              onPressed: () {
                final name = nameController.text.trim();
                if (name.isEmpty) return;
                Navigator.of(dialogContext).pop();
                unawaited(
                  cubit.createProject(
                    workspaceName: wsController.text,
                    name: name,
                  ),
                );
              },
              child: Text(l10n.commonCreate),
            ),
          ],
        ),
      );
    } finally {
      wsController.dispose();
      nameController.dispose();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final sharedShell = lookupShellTitleOverrideCubit(context) != null;
    final experimentReady = context.select<LumenExperimentCubit?, bool>(
      (cubit) => cubit == null || (cubit.state.loaded && cubit.state.enabled),
    );
    if (experimentReady) {
      _maybeInitializeWorkspace();
    }

    return BlocBuilder<LumenWorkspaceCubit, LumenWorkspaceState>(
      builder: (context, state) {
        final activeProject = state.activeProject;
        return Stack(
          fit: StackFit.expand,
          children: [
            if (sharedShell) ...[
              ShellTitleOverride(
                ownerId: 'lumen-shell',
                locations: Routes.lumenLocations,
                title: '${l10n.lumenTitle} · ${_sectionTitle(context)}',
                subtitle: activeProject?.displayName,
                onSubtitlePressed: activeProject == null
                    ? null
                    : _openProjectPicker,
                subtitleActionToken: activeProject?.id,
              ),
              ShellMiniNav(
                ownerId: 'lumen-nav',
                locations: Routes.lumenLocations,
                deepLinkBackRoute: Routes.home,
                items: [
                  ShellMiniNavItemSpec(
                    id: 'back',
                    icon: LucideIcons.chevronLeft,
                    label: l10n.navBack,
                  ),
                  ShellMiniNavItemSpec(
                    id: 'lumen-data',
                    icon: LucideIcons.database,
                    label: l10n.lumenNavData,
                    selected: widget.section == LumenSection.data,
                    count: state.records.isEmpty ? null : state.records.length,
                    onPressed: _goData,
                  ),
                  ShellMiniNavItemSpec(
                    id: 'lumen-chat',
                    icon: LucideIcons.messageSquare,
                    label: l10n.lumenNavChat,
                    selected: widget.section == LumenSection.chat,
                    onPressed: _goChat,
                  ),
                  ShellMiniNavItemSpec(
                    id: 'lumen-studio',
                    icon: LucideIcons.brain,
                    label: l10n.lumenNavStudio,
                    selected: widget.section == LumenSection.studio,
                    onPressed: _goStudio,
                  ),
                  ShellMiniNavItemSpec(
                    id: 'lumen-graph',
                    icon: LucideIcons.waypoints,
                    label: l10n.lumenNavGraph,
                    selected: widget.section == LumenSection.graph,
                    onPressed: _goGraph,
                  ),
                  ShellMiniNavItemSpec(
                    id: 'lumen-insights',
                    icon: LucideIcons.chartNoAxesCombined,
                    label: l10n.lumenNavInsights,
                    selected: widget.section == LumenSection.insights,
                    onPressed: _goInsights,
                  ),
                  ShellMiniNavItemSpec(
                    id: 'lumen-logs',
                    icon: LucideIcons.scrollText,
                    label: l10n.lumenNavLogs,
                    selected: widget.section == LumenSection.logs,
                    onPressed: _goLogs,
                  ),
                  ShellMiniNavItemSpec(
                    id: 'lumen-guide',
                    icon: LucideIcons.circleHelp,
                    label: l10n.lumenNavGuide,
                    selected: widget.section == LumenSection.guide,
                    onPressed: _goGuide,
                  ),
                  ShellMiniNavItemSpec(
                    id: 'lumen-settings',
                    icon: LucideIcons.settings,
                    label: l10n.lumenNavSettings,
                    selected: widget.section == LumenSection.settings,
                    onPressed: _goSettings,
                  ),
                ],
              ),
            ],
            if (state.status == LumenWorkspaceStatus.loading ||
                state.status == LumenWorkspaceStatus.initial)
              const Center(child: AppLoadingIndicator())
            else if (state.status == LumenWorkspaceStatus.error)
              Center(
                child: Padding(
                  padding: const EdgeInsets.all(AppSpacing.xl),
                  child: AppCard(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          LucideIcons.triangleAlert,
                          size: 28,
                          color: tokens.colorScheme.destructive,
                        ),
                        const AppGap(AppSpacing.sm),
                        Text(
                          state.errorMessage ?? l10n.commonSomethingWentWrong,
                          style: tokens.typography.bodySm,
                          textAlign: TextAlign.center,
                        ),
                        const AppGap(AppSpacing.md),
                        AppButton.primary(
                          onPressed: () => unawaited(
                            context
                                .read<LumenWorkspaceCubit>()
                                .ensureInitialized(),
                          ),
                          child: Text(l10n.commonRetry),
                        ),
                      ],
                    ),
                  ),
                ),
              )
            else
              widget.child,
          ],
        );
      },
    );
  }
}
