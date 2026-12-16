import 'dart:async';

import 'package:flutter/material.dart' hide AppBar, Card, Scaffold;
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/assistant/data/assistant_repository.dart';
import 'package:mobile/features/assistant/mira_home_handoff.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/assistant/widgets/assistant_quick_actions.dart';
import 'package:mobile/features/audience_mode/audience_mode.dart';
import 'package:mobile/features/audience_mode/audience_mode_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/classes/cubit/classes_today_cubit.dart';
import 'package:mobile/features/classes/data/classes_today_repository.dart';
import 'package:mobile/features/classes/view/classes_today_card.dart';
import 'package:mobile/features/classes/view/classes_today_scope.dart';
import 'package:mobile/features/dashboard/view/home_offline_frame.dart';
import 'package:mobile/features/security/device_mfa/device_mfa_suggestion.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/view/floating_shell_dock.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/features/workspace/widgets/workspace_picker_sheet.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/nova_refresh_indicator.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

part 'home_sections.dart';

/// Loads the recent Mira chats Home lists for a workspace.
typedef HomeRecentChatsLoader =
    Future<List<AssistantChatRecord>> Function(
      String wsId, {
      bool forceRefresh,
    });

/// The wall clock Home reads for its greeting and date line. It is the
/// device clock unless a [HomeWallClock] above the page pins it, as the store
/// listing capture and widget tests do.
class HomeWallClock extends InheritedWidget {
  const HomeWallClock({required this.now, required super.child, super.key});

  final DateTime now;

  /// The pinned time when there is one, else the device time.
  static DateTime of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<HomeWallClock>()?.now ??
      DateTime.now();

  @override
  bool updateShouldNotify(HomeWallClock oldWidget) => now != oldWidget.now;
}

/// Home: a greeting, a prompt that hands off to Mira, Mira's quick actions
/// and the recent chats, mirroring the Mira home on tuturuuu.com. Education
/// mode adds today's classes when the person may view them.
class DashboardPage extends StatelessWidget {
  const DashboardPage({
    this.replayToken = 0,
    this.active = true,
    this.recentChats,
    this.classesTodayRepository,
    super.key,
  });

  final int replayToken;
  final bool active;

  /// Recent chats source; defaults to the assistant repository.
  @visibleForTesting
  final HomeRecentChatsLoader? recentChats;

  /// Fixture source for the Education Today card in tests.
  @visibleForTesting
  final ClassesTodayRepository? classesTodayRepository;

  @override
  Widget build(BuildContext context) => ClassesTodayScope(
    repository: classesTodayRepository,
    child: HomeOfflineFrame(
      child: _HomeView(active: active, recentChats: recentChats),
    ),
  );
}

class _HomeView extends StatefulWidget {
  const _HomeView({required this.active, this.recentChats});

  final bool active;
  final HomeRecentChatsLoader? recentChats;

  @override
  State<_HomeView> createState() => _HomeViewState();
}

class _HomeViewState extends State<_HomeView> {
  static const _recentLimit = 5;

  String? _wsId;
  Future<List<AssistantChatRecord>>? _recents;

  Future<List<AssistantChatRecord>> _load(
    String wsId, {
    bool forceRefresh = false,
  }) {
    final loader = widget.recentChats;
    if (loader != null) return loader(wsId, forceRefresh: forceRefresh);
    return AssistantRepository().fetchRecentChats(
      wsId: wsId,
      limit: _recentLimit,
      forceRefresh: forceRefresh,
    );
  }

  /// Starts loading [workspace]'s recent chats when it changes.
  void _track(Workspace workspace) {
    if (workspace.id == _wsId) return;
    _wsId = workspace.id;
    _recents = _load(workspace.id);
  }

  Future<void> _refresh(Workspace workspace) async {
    final recents = _load(workspace.id, forceRefresh: true);
    setState(() {
      _recents = recents;
    });
    await Future.wait<Object?>([
      recents.then<Object?>((value) => value, onError: (_) => null),
      if (context.read<ClassesTodayCubit?>() case final classes?
          when classes.state.wsId != null)
        classes.refresh(),
    ]);
  }

  void _handOff(MiraHomeRequest request) {
    MiraHomeHandoff.send(request);
    context.go(Routes.assistant);
  }

  @override
  Widget build(BuildContext context) => Stack(
    fit: StackFit.expand,
    children: [
      _body(context),
      ShellChromeActions(
        ownerId: 'home-dashboard',
        locations: widget.active ? const {Routes.home} : const {},
        actions: [
          ShellActionSpec(
            id: 'home-timeline',
            icon: LucideIcons.history,
            tooltip: context.l10n.profileTimelineTitle,
            onPressed: () => unawaited(context.push(Routes.timeline)),
          ),
        ],
      ),
    ],
  );

  Widget _body(BuildContext context) {
    return BlocBuilder<WorkspaceCubit, WorkspaceState>(
      builder: (context, state) {
        final workspace = state.currentWorkspace;
        if (workspace == null) {
          if (state.status == WorkspaceStatus.initial ||
              state.status == WorkspaceStatus.loading) {
            return const shad.Scaffold(child: AppLoadingIndicator.page());
          }
          return _WorkspaceUnavailable(state: state);
        }
        _track(workspace);
        final education = context.select<AudienceModeCubit?, bool>(
          (cubit) =>
              cubit?.state.mode.profile.homeWidgets.contains(
                classesTodayHomeWidgetId,
              ) ??
              false,
        );
        return shad.Scaffold(
          child: NovaRefreshIndicator(
            onRefresh: () => _refresh(workspace),
            child: CustomScrollView(
              physics: const AlwaysScrollableScrollPhysics(
                parent: BouncingScrollPhysics(),
              ),
              slivers: [
                SliverAppPage(
                  kind: AppPageKind.reading,
                  topInset: floatingShellHeaderInset(context),
                  sliver: SliverList.list(
                    children: [
                      const DeviceMfaSuggestion(
                        padding: EdgeInsets.only(bottom: AppLayout.sectionGap),
                      ),
                      const _HomeGreeting(),
                      const SizedBox(height: AppSpacing.xxl),
                      _HomePrompt(
                        onSubmit: (text) => _handOff(MiraHomePrompt(text)),
                      ),
                      const SizedBox(height: AppSpacing.md),
                      AssistantQuickActionGrid(
                        onSelected: (prompt) =>
                            _handOff(MiraHomePrompt(prompt)),
                      ),
                      if (education) ...[
                        const SizedBox(height: AppLayout.sectionGap),
                        const ClassesTodayCard(),
                      ],
                      const SizedBox(height: AppLayout.sectionGap),
                      _HomeRecents(
                        recents: _recents,
                        onOpen: (chat) => _handOff(
                          MiraHomeOpenChat(wsId: workspace.id, chat: chat),
                        ),
                        onRetry: () => setState(() {
                          _recents = _load(workspace.id, forceRefresh: true);
                        }),
                      ),
                      const SizedBox(height: AppLayout.scrollEndGap),
                    ],
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}
