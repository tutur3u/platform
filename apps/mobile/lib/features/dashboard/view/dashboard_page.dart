import 'dart:async';

import 'package:flutter/material.dart' hide AppBar, Card, Scaffold;
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:mobile/core/feature_flags/mobile_flags.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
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

/// Whose recent chats Home shows: the signed-in person in one workspace.
typedef _RecentsScope = ({String? actorId, String wsId});

class _HomeViewState extends State<_HomeView> {
  static const _recentLimit = 5;

  MobileFlags? _flags;
  late final _repository = AssistantRepository(
    offlineReadEnabled: () =>
        _flags?.enabled(MobileFlag.offlineReadMira) ?? false,
  );

  _RecentsScope? _scope;
  int _generation = 0;
  List<AssistantChatRecord>? _chats;
  bool _failed = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _flags = context.read<MobileFlags?>();
  }

  Future<List<AssistantChatRecord>> _fetch(
    String wsId, {
    required bool forceRefresh,
  }) async {
    final loader = widget.recentChats;
    // The repository filters out direct messages and agent threads, so it
    // takes its full page and Home keeps the newest few.
    final chats = loader != null
        ? await loader(wsId, forceRefresh: forceRefresh)
        : await _repository.fetchRecentChats(
            wsId: wsId,
            forceRefresh: forceRefresh,
          );
    return chats.take(_recentLimit).toList(growable: false);
  }

  /// Loads [scope]'s recent chats. Only the latest load may land, so rows of
  /// another workspace or account never show. [keepRows] leaves the current
  /// rows up during a pull to refresh, and a failed refresh keeps them.
  Future<void> _load(
    _RecentsScope scope, {
    bool forceRefresh = false,
    bool keepRows = false,
  }) async {
    final generation = ++_generation;
    if (!keepRows) {
      _chats = null;
      _failed = false;
    }
    try {
      final chats = await _fetch(scope.wsId, forceRefresh: forceRefresh);
      if (!mounted || generation != _generation) return;
      setState(() {
        _chats = chats;
        _failed = false;
      });
    } on Object {
      if (!mounted || generation != _generation) return;
      setState(() {
        _failed = _chats == null;
      });
    }
  }

  /// Starts loading when the person or the workspace changes.
  void _track(_RecentsScope scope) {
    if (scope == _scope) return;
    _scope = scope;
    unawaited(_load(scope));
  }

  Future<void> _refresh(_RecentsScope scope) async {
    await Future.wait<void>([
      _load(scope, forceRefresh: true, keepRows: true),
      if (context.read<ClassesTodayCubit?>() case final classes?
          when classes.state.wsId != null)
        classes.refresh(),
    ]);
  }

  void _retry(_RecentsScope scope) {
    setState(() => unawaited(_load(scope, forceRefresh: true)));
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
        final actorId = context.select<AuthCubit?, String?>(
          (cubit) => cubit?.state.user?.id,
        );
        if (workspace == null) {
          _scope = null;
          _generation++;
          if (state.status == WorkspaceStatus.initial ||
              state.status == WorkspaceStatus.loading) {
            return const shad.Scaffold(child: AppLoadingIndicator.page());
          }
          return _WorkspaceUnavailable(state: state);
        }
        final scope = (actorId: actorId, wsId: workspace.id);
        _track(scope);
        final education = context.select<AudienceModeCubit?, bool>(
          (cubit) =>
              cubit?.state.mode.profile.homeWidgets.contains(
                classesTodayHomeWidgetId,
              ) ??
              false,
        );
        // The card appears once the server confirms the person may view
        // classes, never while that is unknown or after a failed first read.
        final classes =
            education &&
            context.select<ClassesTodayCubit?, bool>(
              (cubit) => cubit?.state.access == ClassesTodayAccess.granted,
            );
        return shad.Scaffold(
          child: NovaRefreshIndicator(
            onRefresh: () => _refresh(scope),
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
                        onSubmit: (text) => _handOff(
                          MiraHomePrompt(wsId: workspace.id, text: text),
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                      AssistantQuickActionGrid(
                        onSelected: (prompt) => _handOff(
                          MiraHomePrompt(wsId: workspace.id, text: prompt),
                        ),
                      ),
                      if (classes) ...[
                        const SizedBox(height: AppLayout.sectionGap),
                        const ClassesTodayCard(),
                      ],
                      const SizedBox(height: AppLayout.sectionGap),
                      _HomeRecents(
                        chats: _chats,
                        failed: _failed,
                        onOpen: (chat) => _handOff(
                          MiraHomeOpenChat(wsId: scope.wsId, chat: chat),
                        ),
                        onRetry: () => _retry(scope),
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
