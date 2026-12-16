import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/user_profile.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/dashboard/view/dashboard_page.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mocktail/mocktail.dart';

import '../fixtures/shell_frame_fixture.dart';
import '../fixtures/store_team.dart';
import '../fixtures/time_tracker_fixture.dart';
import '../store_screenshot_app.dart';

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _Workspaces extends MockCubit<WorkspaceState> implements WorkspaceCubit {}

class _Profile extends MockCubit<ShellProfileState>
    implements ShellProfileCubit {}

/// Home: Kiri's greeting, the Mira prompt and quick actions, and the recent
/// launch-week chats.
const dashboardStoreScreen = StoreScreen(
  id: 'dashboard',
  order: 1,
  build: _build,
  prepare: _expectMorningGreeting,
  anchors: _anchors,
);

/// The capture clock is 09:20, so Home greets with the morning line.
Future<void> _expectMorningGreeting(WidgetTester tester, StoreLocale l) async {
  final greeting = l.pick(
    'Good morning, ${StoreTeam.me.firstName}',
    'Chào buổi sáng, ${StoreTeam.me.firstName}',
  );
  expect(find.text(greeting), findsOneWidget);
}

/// On a tablet the page ends after the recent chats; the composer crops the
/// card there.
Map<String, Rect> _anchors(WidgetTester tester) => storeContentAnchor(
  tester,
  find.byKey(const ValueKey('home-recent-store-chat-launch')),
);

const _studio = Workspace(
  id: StoreTeam.workspaceId,
  name: StoreTeam.workspaceName,
  tier: workspaceTierPro,
);

Workspace _personal(StoreLocale l) => Workspace(
  id: 'store-ws-personal',
  name: l.pick('Personal', 'Cá nhân'),
  personal: true,
);

List<AssistantChatRecord> _recentChats(StoreLocale l) => [
  for (final (id, en, vi, at) in [
    (
      'moodboard',
      'Summarize Zeni’s moodboard feedback',
      'Tóm tắt góp ý moodboard của Zeni',
      StoreTeam.at(8, 45),
    ),
    (
      'week',
      'Plan my launch week',
      'Lên kế hoạch tuần ra mắt',
      StoreTeam.at(17, 10, -1),
    ),
    (
      'launch',
      'Draft the launch page copy',
      'Soạn nội dung trang ra mắt',
      StoreTeam.at(11, 30, -2),
    ),
  ])
    AssistantChatRecord(
      id: 'store-chat-$id',
      title: l.pick(en, vi),
      updatedAt: at,
    ),
];

Widget _build(StoreLocale l) {
  final personal = _personal(l);
  final auth = _Auth();
  whenListen(
    auth,
    const Stream<AuthState>.empty(),
    initialState: storeTimerSignedIn,
  );
  final workspaces = _Workspaces();
  whenListen(
    workspaces,
    const Stream<WorkspaceState>.empty(),
    initialState: WorkspaceState(
      status: WorkspaceStatus.loaded,
      currentWorkspace: _studio,
      workspaces: [_studio, personal],
    ),
  );
  when(workspaces.refreshHiddenWorkspaces).thenAnswer((_) async {});
  when(() => workspaces.hasAuthenticatedActor).thenReturn(false);
  final profile = _Profile();
  whenListen(
    profile,
    const Stream<ShellProfileState>.empty(),
    initialState: ShellProfileState(
      userId: StoreTeam.me.id,
      profile: UserProfile(
        id: StoreTeam.me.id,
        displayName: StoreTeam.me.firstName,
        fullName: StoreTeam.me.name,
      ),
    ),
  );
  final recents = _recentChats(l);
  // Home is a root tab: the shell builds it, so the fixture page goes in
  // through homePageBuilder rather than as the routed child.
  return storeShellFrame(
    location: Routes.home,
    homePageBuilder: (replayToken) => MultiBlocProvider(
      providers: [
        BlocProvider<AuthCubit>.value(value: auth),
        BlocProvider<WorkspaceCubit>.value(value: workspaces),
        BlocProvider<ShellProfileCubit>.value(value: profile),
        BlocProvider(create: (_) => ShellChromeActionsCubit()),
      ],
      child: DashboardPage(
        replayToken: replayToken,
        recentChats: (_, {forceRefresh = false}) async => recents,
      ),
    ),
    child: const SizedBox.shrink(),
  );
}
