import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/assistant/mira_home_handoff.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/dashboard/view/dashboard_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

import '../../../helpers/pump_app.dart';

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _Workspaces extends MockCubit<WorkspaceState> implements WorkspaceCubit {}

const _workspace = Workspace(id: 'ws', name: 'Studio');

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

  tearDown(() => MiraHomeHandoff.pending.value = null);

  Future<GoRouter> pumpHome(WidgetTester tester) async {
    tester.view
      ..devicePixelRatio = 1
      ..physicalSize = const Size(390, 844);
    addTearDown(tester.view.reset);
    final auth = _Auth();
    final workspaces = _Workspaces();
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
      const Stream<WorkspaceState>.empty(),
      initialState: const WorkspaceState(
        status: WorkspaceStatus.loaded,
        currentWorkspace: _workspace,
        workspaces: [_workspace],
      ),
    );
    final router = GoRouter(
      initialLocation: Routes.home,
      routes: [
        GoRoute(
          path: Routes.home,
          builder: (_, _) => HomeWallClock(
            now: DateTime(2026, 12, 16, 9, 20),
            child: DashboardPage(
              recentChats: (_, {forceRefresh = false}) async => [_chat],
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
    });
    await tester.pumpWidget(
      MultiBlocProvider(
        providers: [
          BlocProvider<AuthCubit>.value(value: auth),
          BlocProvider<WorkspaceCubit>.value(value: workspaces),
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
    expect(MiraHomeHandoff.pending.value, const MiraHomePrompt('Plan my week'));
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
    expect((request! as MiraHomePrompt).text, isNotEmpty);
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

  test('take leaves a request the caller cannot act on yet', () {
    MiraHomeHandoff.send(MiraHomeOpenChat(wsId: 'other', chat: _chat));
    expect(
      MiraHomeHandoff.take(
        accept: (r) => r is MiraHomeOpenChat && r.wsId == 'ws',
      ),
      isNull,
    );
    expect(MiraHomeHandoff.pending.value, isNotNull);
    expect(MiraHomeHandoff.take(), isA<MiraHomeOpenChat>());
    expect(MiraHomeHandoff.pending.value, isNull);
  });
}
