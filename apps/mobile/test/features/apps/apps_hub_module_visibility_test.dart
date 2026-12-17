import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/apps/view/apps_hub_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/helpers.dart';

class _Workspace extends MockCubit<WorkspaceState> implements WorkspaceCubit {}

const _team = Workspace(id: 'team-1');
const _hideable = ['chat', 'drive', 'meet', 'documents', 'slides', 'sheets'];

WorkspaceState _state(
  WorkspaceStatus flags, [
  List<String> hidden = const [],
]) => WorkspaceState(
  status: WorkspaceStatus.loaded,
  currentWorkspace: _team,
  hiddenModuleIds: hidden,
  moduleVisibilityStatus: flags,
);

Finder _tile(String id) => find.byKey(ValueKey('app-$id'));

void main() {
  late AppTabCubit tabs;
  late _Workspace workspace;
  late StreamController<WorkspaceState> states;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    tabs = AppTabCubit(settingsRepository: SettingsRepository());
    workspace = _Workspace();
    states = StreamController<WorkspaceState>();
  });
  tearDown(() async {
    await states.close();
    await workspace.close();
    await tabs.close();
  });

  Future<void> mount(WidgetTester tester, WorkspaceState initial) async {
    whenListen(workspace, states.stream, initialState: initial);
    tester.view
      ..devicePixelRatio = 1
      ..physicalSize = const Size(390, 2400);
    addTearDown(tester.view.reset);
    await tester.pumpApp(
      MultiBlocProvider(
        providers: [
          BlocProvider.value(value: tabs),
          BlocProvider<WorkspaceCubit>.value(value: workspace),
        ],
        child: const Scaffold(body: AppsHubPage()),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> emit(WidgetTester tester, WorkspaceState next) async {
    states.add(next);
    await tester.pumpAndSettle();
  }

  for (final flags in [WorkspaceStatus.loading, WorkspaceStatus.error]) {
    testWidgets('hideable apps stay out of the hub while flags are '
        '${flags.name}', (tester) async {
      await mount(tester, _state(flags));

      for (final id in _hideable) {
        expect(_tile(id), findsNothing, reason: id);
      }
      expect(_tile('tasks'), findsOneWidget);
    });
  }

  testWidgets('apps appear once the workspace flags resolve', (tester) async {
    await mount(tester, _state(WorkspaceStatus.loading));
    expect(_tile('drive'), findsNothing);

    await emit(tester, _state(WorkspaceStatus.loaded, ['chat', 'sheets']));

    expect(_tile('chat'), findsNothing);
    expect(_tile('sheets'), findsNothing);
    for (final id in ['drive', 'meet', 'documents', 'slides']) {
      expect(_tile(id), findsOneWidget, reason: id);
    }

    await emit(tester, _state(WorkspaceStatus.loading));
    for (final id in _hideable) {
      expect(_tile(id), findsNothing, reason: id);
    }
  });
}
