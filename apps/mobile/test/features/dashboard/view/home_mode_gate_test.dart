import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/audience_mode/audience_mode.dart';
import 'package:mobile/features/audience_mode/audience_mode_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/classes/data/classes_today_repository.dart';
import 'package:mobile/features/dashboard/view/dashboard_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

import '../../../helpers/pump_app.dart';
import '../../audience_mode/audience_mode_fakes.dart';
import '../../classes/classes_today_fakes.dart';

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _Workspaces extends MockCubit<WorkspaceState> implements WorkspaceCubit {}

const _workspace = Workspace(id: 'ec', name: 'Easy Center');
const _cardTitle = 'All classes today';

/// Education gating through the real Home: the card's data never loads in
/// General mode, and Home shows the card only once the server confirms
/// view_user_groups.
void main() {
  setUpAll(() async {
    await CacheStore.instance.init();
  });

  Future<void> pumpHome(
    WidgetTester tester, {
    required AudienceModeCubit mode,
    required ClassesTodayRepository classes,
  }) async {
    final auth = _Auth();
    final workspaces = _Workspaces();
    whenListen(
      auth,
      const Stream<AuthState>.empty(),
      initialState: const AuthState.authenticated(
        supa.User(
          id: 'u1',
          appMetadata: {},
          userMetadata: {},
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
    addTearDown(() async {
      await tester.pumpWidget(const SizedBox.shrink());
      await auth.close();
      await workspaces.close();
    });
    await tester.pumpThemedHome(
      DashboardPage(
        recentChats: (_, {forceRefresh = false}) async => const [],
        classesTodayRepository: classes,
      ),
      wrap: (app) => MultiBlocProvider(
        providers: [
          BlocProvider<AuthCubit>.value(value: auth),
          BlocProvider<WorkspaceCubit>.value(value: workspaces),
          BlocProvider<AudienceModeCubit>.value(value: mode),
        ],
        child: app,
      ),
    );
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  Future<AudienceModeCubit> modeCubit({AudienceMode? account}) async {
    final cubit = AudienceModeCubit(
      repository: FakeAudienceModeRepository()..account = account,
      store: MemoryAudienceModeStore(),
    );
    addTearDown(cubit.close);
    await cubit.bind(userId: 'u1', wsId: 'ec');
    return cubit;
  }

  testWidgets('General mode never fetches classes or offers the card', (
    tester,
  ) async {
    final classes = FakeClassesTodayRepository();
    await pumpHome(tester, mode: await modeCubit(), classes: classes);
    expect(find.text(_cardTitle), findsNothing);
    expect(classes.fetches, isEmpty);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
    'Education without view_user_groups leaves the card out of Home',
    (tester) async {
      final classes = FakeClassesTodayRepository(allowed: false);
      await pumpHome(
        tester,
        mode: await modeCubit(account: AudienceMode.education),
        classes: classes,
      );
      expect(classes.fetches, ['u1/ec/mine']);
      expect(find.text(_cardTitle), findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets('Education keeps the card out while access is unknown', (
    tester,
  ) async {
    final gate = Completer<void>();
    final classes = FakeClassesTodayRepository()..gate = gate;
    addTearDown(() {
      if (!gate.isCompleted) gate.complete();
    });
    await pumpHome(
      tester,
      mode: await modeCubit(account: AudienceMode.education),
      classes: classes,
    );
    expect(classes.fetches, ['u1/ec/mine']);
    expect(find.text(_cardTitle), findsNothing);
    gate.complete();
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Education keeps the card out after a failed first read', (
    tester,
  ) async {
    final classes = FakeClassesTodayRepository()
      ..error = Exception('Synthetic network failure');
    await pumpHome(
      tester,
      mode: await modeCubit(account: AudienceMode.education),
      classes: classes,
    );
    expect(classes.fetches, ['u1/ec/mine']);
    expect(find.text(_cardTitle), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Education with access shows the card', (tester) async {
    final classes = FakeClassesTodayRepository(
      snapshot: ClassesTodaySnapshot(
        sessions: [
          session(
            'a',
            start: DateTime.now().add(const Duration(hours: 1)),
            groupName: 'IELTS A',
          ),
        ],
      ),
    );
    await pumpHome(
      tester,
      mode: await modeCubit(account: AudienceMode.education),
      classes: classes,
    );
    expect(find.text(_cardTitle), findsOneWidget);
    // Disposing Home closes the card cubit and its boundary timer.
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
