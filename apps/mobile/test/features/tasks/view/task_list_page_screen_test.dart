import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/user_task.dart';
import 'package:mobile/data/models/user_tasks_page.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/tasks/cubit/task_list_cubit.dart';
import 'package:mobile/features/tasks/view/task_list_page.dart';
import 'package:mobile/features/tasks/widgets/my_task_row.dart';
import 'package:mobile/features/tasks/widgets/my_task_section_header.dart';
import 'package:mobile/features/tasks_boards/data/task_broadcast_client.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';
import 'task_experience_repository.dart';

class _NoBroadcastClient implements TaskBroadcastClient {
  const _NoBroadcastClient();

  @override
  TaskBroadcastSubscription subscribeToBoard({
    required String boardId,
    required TaskBroadcastHandler onEvent,
  }) => TaskBroadcastSubscription(() async {});

  @override
  TaskBroadcastSubscription subscribeToUser({
    required String userId,
    required TaskBroadcastHandler onEvent,
  }) => TaskBroadcastSubscription(() async {});

  @override
  Future<void> sendBroadcastMessage({
    required String channelName,
    required String event,
    required Map<String, dynamic> payload,
  }) async {}
}

class _ControllableTaskListRepository extends TaskExperienceRepository {
  _ControllableTaskListRepository({
    required super.now,
    this.loadGate,
    this.failFirstLoad = false,
    this.returnEmpty = false,
    this.customTasks,
  });

  final Completer<void>? loadGate;
  bool failFirstLoad;
  final bool returnEmpty;
  final List<UserTask>? customTasks;
  int loadCalls = 0;

  @override
  Future<UserTasksPage> getMyTasks({
    required String wsId,
    required bool isPersonal,
    int completedPage = 0,
    int completedLimit = 20,
  }) async {
    loadCalls++;
    if (loadCalls == 1 && loadGate != null) {
      await loadGate!.future;
    }
    if (loadCalls == 1 && failFirstLoad) {
      throw Exception('Tasks service unavailable');
    }
    if (returnEmpty) {
      return const UserTasksPage(
        overdue: [],
        today: [],
        upcoming: [],
        completed: [],
        totalActiveTasks: 0,
        totalCompletedTasks: 0,
        hasMoreCompleted: false,
        completedPage: 0,
      );
    }
    if (customTasks != null) {
      return UserTasksPage(
        overdue: const [],
        today: customTasks!,
        upcoming: const [],
        completed: const [],
        totalActiveTasks: customTasks!.length,
        totalCompletedTasks: 0,
        hasMoreCompleted: false,
        completedPage: 0,
      );
    }
    return await super.getMyTasks(
      wsId: wsId,
      isPersonal: isPersonal,
      completedPage: completedPage,
      completedLimit: completedLimit,
    );
  }
}

void main() {
  setUpAll(initScreenTestSupabase);

  final fixedNow = DateTime(2026, 11, 19, 12);
  var scopeCounter = 0;

  Future<ScreenShellHandle> pumpTasks(
    WidgetTester tester, {
    required _ControllableTaskListRepository repository,
    String? workspaceId,
    Locale locale = const Locale('en'),
    Size surfaceSize = standardPhoneSize,
    double textScale = 1.0,
  }) async {
    final wsId = workspaceId ?? 'ws-tasks-${++scopeCounter}';
    final workspace = Workspace(id: wsId, name: 'Tasks Studio');
    return await pumpScreenInShell(
      tester,
      initialLocation: Routes.taskAssigned,
      locale: locale,
      surfaceSize: surfaceSize,
      textScale: textScale,
      workspaceState: WorkspaceState(
        status: WorkspaceStatus.loaded,
        currentWorkspace: workspace,
        workspaces: [workspace],
      ),
      routes: [
        GoRoute(
          path: Routes.taskAssigned,
          builder: (_, _) => routedTestPage(
            TaskListPage(
              taskRepository: repository,
              taskBroadcastClient: const _NoBroadcastClient(),
              clock: () => fixedNow,
            ),
          ),
        ),
        GoRoute(
          path: Routes.taskBoards,
          builder: (_, _) => const Center(child: Text('task-boards-route')),
        ),
        GoRoute(
          path: Routes.taskBoardDetail,
          builder: (_, state) => Center(
            child: Text('task-board:${state.pathParameters['boardId']}'),
          ),
        ),
      ],
    );
  }

  // Runs inside one test zone so CacheStore's shared Hive write queue never
  // spans a closed FakeAsync zone between phases.
  testWidgets(
    'covers states, actions, en/vi l10n, 320x568 1x/2x and dock clearance',
    (tester) async {
      // 1. Loading -> error -> retry recovery -> data.
      final gate = Completer<void>();
      final retryRepo = _ControllableTaskListRepository(
        now: fixedNow,
        loadGate: gate,
        failFirstLoad: true,
      );
      final retryHandle = await pumpTasks(tester, repository: retryRepo);
      expectSingleTopNavbarAndDockBack(tester);
      expect(find.byType(AppSkeletonRows), findsOneWidget);

      gate.complete();
      final retryL10n = screenL10n(tester);
      await pumpUntilFound(tester, find.text(retryL10n.tasksLoadError));
      expect(find.text(retryL10n.tasksLoadError), findsOneWidget);
      expect(find.text(retryL10n.commonRetry), findsOneWidget);

      await tester.tap(find.text(retryL10n.commonRetry));
      await pumpUntilFound(tester, find.text('Review launch checklist'));
      expect(find.text('Review launch checklist'), findsOneWidget);
      expect(find.text('Prepare the release notes'), findsOneWidget);
      expectNoLayoutOrFrameworkErrors(tester);
      await retryHandle.dispose(tester);

      // 2. Empty state.
      final emptyRepo = _ControllableTaskListRepository(
        now: fixedNow,
        returnEmpty: true,
      );
      final emptyHandle = await pumpTasks(tester, repository: emptyRepo);
      final emptyL10n = screenL10n(tester);
      await pumpUntilFound(tester, find.text(emptyL10n.tasksAllCaughtUp));
      expect(find.text(emptyL10n.tasksAllCaughtUp), findsOneWidget);
      expectSingleTopNavbarAndDockBack(tester);
      expectNoLayoutOrFrameworkErrors(tester);
      await emptyHandle.dispose(tester);

      // 3. Primary actions: section collapse, row navigation and dock back.
      final actionRepo = _ControllableTaskListRepository(now: fixedNow);
      final actionHandle = await pumpTasks(
        tester,
        repository: actionRepo,
        workspaceId: demoBoard.wsId,
      );
      await pumpUntilFound(tester, find.text('Review launch checklist'));

      await tester.tap(find.byType(MyTaskSectionHeader).first);
      await pumpScreenFrames(tester);
      final cubit = tester
          .element(find.byType(MyTaskRow).first)
          .read<TaskListCubit>();
      expect(cubit.state.isOverdueCollapsed, isTrue);
      expect(find.text('Review launch checklist'), findsNothing);

      await tester.tap(find.text('Prepare the release notes'));
      await pumpScreenFrames(tester);
      expect(
        actionHandle.currentPath,
        Routes.taskBoardDetailPath(demoBoard.id),
      );
      expect(find.text('task-board:${demoBoard.id}'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
      await pumpScreenFrames(tester);
      expect(
        actionHandle.currentPath,
        anyOf(Routes.taskAssigned, Routes.taskBoards),
      );

      await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
      await pumpScreenFrames(tester);
      expect(actionHandle.currentPath, isNot(Routes.taskAssigned));
      expect(actionHandle.currentPath, anyOf(Routes.apps, Routes.home));
      expectNoLayoutOrFrameworkErrors(tester);
      await actionHandle.dispose(tester);

      // 4. Localization in en and vi.
      final labelsByLocale = <String, (String, String)>{};
      for (final locale in const [Locale('en'), Locale('vi')]) {
        final l10nRepo = _ControllableTaskListRepository(
          now: fixedNow,
          returnEmpty: true,
        );
        final handle = await pumpTasks(
          tester,
          repository: l10nRepo,
          locale: locale,
        );
        final l10n = screenL10n(tester);
        await pumpUntilFound(tester, find.text(l10n.tasksAllCaughtUp));
        expect(
          find.descendant(
            of: findSingleTopNavbar(),
            matching: find.text(l10n.tasksMyTasks),
          ),
          findsOneWidget,
        );
        expect(find.text(l10n.tasksAllCaughtUp), findsOneWidget);
        labelsByLocale[locale.languageCode] = (
          l10n.tasksMyTasks,
          l10n.tasksAllCaughtUp,
        );
        expectNoLayoutOrFrameworkErrors(tester);
        await handle.dispose(tester);
      }
      expect(labelsByLocale['en']!.$1, isNot(labelsByLocale['vi']!.$1));
      expect(labelsByLocale['en']!.$2, isNot(labelsByLocale['vi']!.$2));

      // 5. Compact 320x568 viewport at 1x and 2x text scale without overflow.
      for (final scale in const [1.0, 2.0]) {
        final scaleRepo = _ControllableTaskListRepository(now: fixedNow);
        final handle = await pumpTasks(
          tester,
          repository: scaleRepo,
          surfaceSize: compactPhoneSize,
          textScale: scale,
        );
        await pumpUntilFound(tester, find.text('Review launch checklist'));
        expectSingleTopNavbarAndDockBack(tester);
        expect(find.text('Review launch checklist'), findsOneWidget);
        expectNoLayoutOrFrameworkErrors(tester);
        await handle.dispose(tester);
      }

      // 6. Scroll content reachable above the floating dock and tappable.
      final wsId = 'ws-tasks-scroll-${++scopeCounter}';
      final board = TaskBoardInfo(id: 'scroll-board', name: 'Ops', wsId: wsId);
      final list = TaskListInfo(
        id: 'scroll-list',
        name: 'To do',
        status: 'active',
        board: board,
      );
      final tasks = List.generate(
        14,
        (index) => UserTask(
          id: 'scroll-task-$index',
          name: 'Assigned Deliverable ${index + 1}',
          priority: 'normal',
          endDate: DateTime(2026, 11, 19, 23, 59),
          list: list,
        ),
      );
      final scrollRepo = _ControllableTaskListRepository(
        now: fixedNow,
        customTasks: tasks,
      );
      final scrollHandle = await pumpTasks(
        tester,
        repository: scrollRepo,
        workspaceId: wsId,
        surfaceSize: compactPhoneSize,
      );
      await pumpUntilFound(tester, find.text('Assigned Deliverable 1'));
      final lastTask = find.text('Assigned Deliverable 14');
      await expectReachableAboveFloatingDock(tester, lastTask);

      await tester.tap(lastTask);
      await pumpScreenFrames(tester);
      expect(
        scrollHandle.currentPath,
        Routes.taskBoardDetailPath('scroll-board'),
      );
      expectNoLayoutOrFrameworkErrors(tester);
      await scrollHandle.dispose(tester);
    },
  );
}
