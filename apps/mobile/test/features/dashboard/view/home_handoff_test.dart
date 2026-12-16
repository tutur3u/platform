import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/user_profile.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/assistant/mira_home_handoff.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/dashboard/view/dashboard_page.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

import '../../../helpers/pump_app.dart';

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _Workspaces extends MockCubit<WorkspaceState> implements WorkspaceCubit {}

class _Profile extends MockCubit<ShellProfileState>
    implements ShellProfileCubit {}

const _workspace = Workspace(id: 'ws', name: 'Studio');
const _other = Workspace(id: 'ws-2', name: 'Atelier');

final _chat = AssistantChatRecord(
  id: 'chat-1',
  title: 'Plan the offsite',
  updatedAt: DateTime(2026, 12, 16, 8),
);

/// Home hands everything to Mira through [MiraHomeHandoff] and the assistant
/// route: typed prompts and quick actions become a composer draft, and a
/// recent chat opens in its workspace.
void main() {
  setUpAll(() async {
    await CacheStore.instance.init();
  });

  tearDown(MiraHomeHandoff.clear);

  Future<GoRouter> pumpHome(
    WidgetTester tester, {
    HomeRecentChatsLoader? recentChats,
    Stream<WorkspaceState> workspaceChanges = const Stream.empty(),
    UserProfile? profile,
  }) async {
    tester.view
      ..devicePixelRatio = 1
      ..physicalSize = const Size(390, 844);
    addTearDown(tester.view.reset);
    final auth = _Auth();
    final workspaces = _Workspaces();
    final profiles = _Profile();
    whenListen(
      auth,
      const Stream<AuthState>.empty(),
      initialState: const AuthState.authenticated(
        supa.User(
          id: 'u1',
          appMetadata: {},
          userMetadata: {'full_name': 'Phuc Vo'},
          aud: 'authenticated',
          createdAt: '2026-01-01T00:00:00Z',
        ),
      ),
    );
    whenListen(
      workspaces,
      workspaceChanges,
      initialState: const WorkspaceState(
        status: WorkspaceStatus.loaded,
        currentWorkspace: _workspace,
        workspaces: [_workspace, _other],
      ),
    );
    whenListen(
      profiles,
      const Stream<ShellProfileState>.empty(),
      initialState: ShellProfileState(userId: profile?.id, profile: profile),
    );
    final router = GoRouter(
      initialLocation: Routes.home,
      routes: [
        GoRoute(
          path: Routes.home,
          builder: (_, _) => HomeWallClock(
            now: DateTime(2026, 12, 16, 9, 20),
            child: DashboardPage(
              recentChats:
                  recentChats ?? (_, {forceRefresh = false}) async => [_chat],
            ),
          ),
        ),
        GoRoute(
          path: Routes.assistant,
          builder: (_, _) => const Text('Mira tab'),
        ),
      ],
    );
    addTearDown(() async {
      await tester.pumpWidget(const SizedBox.shrink());
      router.dispose();
      await auth.close();
      await workspaces.close();
      await profiles.close();
    });
    await tester.pumpWidget(
      MultiBlocProvider(
        providers: [
          BlocProvider<AuthCubit>.value(value: auth),
          BlocProvider<WorkspaceCubit>.value(value: workspaces),
          BlocProvider<ShellProfileCubit>.value(value: profiles),
        ],
        child: shellTestApp(router: router),
      ),
    );
    await tester.pumpAndSettle();
    return router;
  }

  String path(GoRouter router) =>
      router.routerDelegate.currentConfiguration.uri.path;

  testWidgets('greets by first name with the date', (tester) async {
    await pumpHome(tester);
    expect(find.text('Good morning, Phuc'), findsOneWidget);
    expect(find.text('Wednesday, December 16'), findsOneWidget);
  });

  testWidgets('a typed prompt opens Mira with it as a draft', (tester) async {
    final router = await pumpHome(tester);
    final prompt = find.byKey(const ValueKey('home-mira-prompt'));
    await tester.enterText(
      find.descendant(of: prompt, matching: find.byType(TextField)),
      '  Plan my week  ',
    );
    await tester.testTextInput.receiveAction(TextInputAction.send);
    await tester.pumpAndSettle();
    expect(
      MiraHomeHandoff.pending.value,
      const MiraHomePrompt(wsId: 'ws', text: 'Plan my week'),
    );
    expect(path(router), Routes.assistant);
  });

  testWidgets('an empty prompt stays on Home', (tester) async {
    final router = await pumpHome(tester);
    final prompt = find.byKey(const ValueKey('home-mira-prompt'));
    await tester.enterText(
      find.descendant(of: prompt, matching: find.byType(TextField)),
      '   ',
    );
    await tester.testTextInput.receiveAction(TextInputAction.send);
    await tester.pumpAndSettle();
    expect(MiraHomeHandoff.pending.value, isNull);
    expect(path(router), Routes.home);
  });

  testWidgets('a quick action hands its prompt to Mira', (tester) async {
    final router = await pumpHome(tester);
    await tester.tap(
      find.byKey(const ValueKey('assistant-quick-action-tasks')),
    );
    await tester.pumpAndSettle();
    final request = MiraHomeHandoff.pending.value;
    expect(request, isA<MiraHomePrompt>());
    expect(request!.wsId, 'ws');
    expect((request as MiraHomePrompt).text, isNotEmpty);
    expect(path(router), Routes.assistant);
  });

  testWidgets('a recent chat opens in its workspace', (tester) async {
    final router = await pumpHome(tester);
    await tester.tap(find.text('Plan the offsite'));
    await tester.pumpAndSettle();
    expect(
      MiraHomeHandoff.pending.value,
      MiraHomeOpenChat(wsId: 'ws', chat: _chat),
    );
    expect(path(router), Routes.assistant);
  });

  testWidgets('greets by the signed-in profile and skips blank names', (
    tester,
  ) async {
    await pumpHome(
      tester,
      profile: const UserProfile(id: 'u1', displayName: '  ', fullName: 'Lan'),
    );
    expect(find.text('Good morning, Lan'), findsOneWidget);
  });

  testWidgets("another account's profile never names the greeting", (
    tester,
  ) async {
    await pumpHome(
      tester,
      profile: const UserProfile(id: 'u2', displayName: 'Minh'),
    );
    expect(find.text('Good morning, Phuc'), findsOneWidget);
  });

  testWidgets('switching workspace never shows the last workspace chats', (
    tester,
  ) async {
    final loads = <String, Completer<List<AssistantChatRecord>>>{};
    final changes = StreamController<WorkspaceState>();
    addTearDown(changes.close);
    await pumpHome(
      tester,
      workspaceChanges: changes.stream,
      recentChats: (wsId, {forceRefresh = false}) =>
          (loads[wsId] = Completer()).future,
    );
    loads['ws']!.complete([_chat]);
    await tester.pumpAndSettle();
    expect(find.text('Plan the offsite'), findsOneWidget);

    changes.add(
      const WorkspaceState(
        status: WorkspaceStatus.loaded,
        currentWorkspace: _other,
        workspaces: [_workspace, _other],
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(loads.keys, contains('ws-2'));
    expect(find.text('Plan the offsite'), findsNothing);

    const atelier = AssistantChatRecord(id: 'chat-2', title: 'Atelier notes');
    loads['ws-2']!.complete([atelier]);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Atelier notes'));
    await tester.pumpAndSettle();
    expect(
      MiraHomeHandoff.pending.value,
      const MiraHomeOpenChat(wsId: 'ws-2', chat: atelier),
    );
  });

  testWidgets('Retry replaces the error with placeholders while it loads', (
    tester,
  ) async {
    final loads = <Completer<List<AssistantChatRecord>>>[];
    await pumpHome(
      tester,
      recentChats: (_, {forceRefresh = false}) {
        loads.add(Completer());
        return loads.last.future;
      },
    );
    loads.single.completeError(StateError('offline'));
    await tester.pumpAndSettle();
    final retry = find.text('Retry');
    expect(retry, findsOneWidget);

    await tester.tap(retry);
    await tester.pump();
    expect(loads, hasLength(2));
    expect(retry, findsNothing);
    loads.last.complete([_chat]);
    await tester.pumpAndSettle();
    expect(find.text('Plan the offsite'), findsOneWidget);
  });

  test('claim takes only the request that is still pending', () {
    final first = MiraHomeOpenChat(wsId: 'ws', chat: _chat);
    const second = MiraHomePrompt(wsId: 'ws', text: 'Plan my week');
    MiraHomeHandoff.send(first);
    MiraHomeHandoff.send(second);
    expect(MiraHomeHandoff.claim(first), isFalse);
    expect(MiraHomeHandoff.pending.value, same(second));
    expect(MiraHomeHandoff.claim(second), isTrue);
    expect(MiraHomeHandoff.pending.value, isNull);
    expect(MiraHomeHandoff.claim(second), isFalse);
  });
}
