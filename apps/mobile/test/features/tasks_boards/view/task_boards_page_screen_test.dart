import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/task_board_summary.dart';
import 'package:mobile/data/models/task_boards_page.dart' as model;
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/task_repository.dart';
import 'package:mobile/data/repositories/workspace_permissions_repository.dart';
import 'package:mobile/features/tasks_boards/cubit/task_boards_cubit.dart';
import 'package:mobile/features/tasks_boards/view/task_boards_page.dart';
import 'package:mobile/features/tasks_boards/view/task_boards_view.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/widgets/nova_loading_indicator.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';

class _FakePermissionsRepository extends Mock
    implements WorkspacePermissionsRepository {}

class _FakeTaskBoardsRepository extends Mock implements TaskRepository {}

TaskBoardSummary _board(
  String id,
  String name, {
  String wsId = 'ws-boards',
  DateTime? archivedAt,
}) => TaskBoardSummary(
  id: id,
  wsId: wsId,
  name: name,
  icon: 'Kanban',
  createdAt: DateTime(2026, 11),
  archivedAt: archivedAt,
);

void main() {
  setUpAll(initScreenTestSupabase);

  var scopeCounter = 0;

  Future<ScreenShellHandle> pumpBoards(
    WidgetTester tester, {
    required _FakeTaskBoardsRepository repository,
    WorkspacePermissions? permissions,
    Locale locale = const Locale('en'),
    Size surfaceSize = standardPhoneSize,
    double textScale = 1.0,
  }) async {
    final wsId = 'ws-boards-${++scopeCounter}';
    final permsRepo = _FakePermissionsRepository();
    when(
      () => permsRepo.getPermissions(
        wsId: any(named: 'wsId'),
        userId: any(named: 'userId'),
      ),
    ).thenAnswer(
      (_) async =>
          permissions ??
          const WorkspacePermissions(
            permissions: {'manage_projects'},
            isCreator: true,
          ),
    );
    final workspace = Workspace(id: wsId, name: 'Boards Studio');
    return await pumpScreenInShell(
      tester,
      initialLocation: Routes.taskBoards,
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
          path: Routes.taskBoards,
          builder: (_, _) => routedTestPage(
            TaskBoardsPage(
              taskRepository: repository,
              permissionsRepository: permsRepo,
            ),
          ),
        ),
        GoRoute(
          path: Routes.taskBoardDetail,
          builder: (_, state) => Center(
            child: Text('board-detail:${state.pathParameters['boardId']}'),
          ),
        ),
      ],
    );
  }

  testWidgets('search keeps the status filter and retries the same page', (
    tester,
  ) async {
    final repo = _FakeTaskBoardsRepository();
    final pages = <int>[];
    when(
      () => repo.getTaskBoards(
        any(),
        page: any(named: 'page'),
        pageSize: any(named: 'pageSize'),
        status: any(named: 'status'),
      ),
    ).thenAnswer((call) async {
      final page = call.namedArguments[#page] as int;
      pages.add(page);
      if (pages.length == 2) throw Exception('Offline');
      return model.TaskBoardsPage(
        boards: page == 1
            ? [
                _board('1', 'Website'),
                _board('2', 'Sprint archive', archivedAt: DateTime(2026)),
              ]
            : [_board('3', 'Sprint planning')],
        totalCount: 3,
        page: page,
        pageSize: 2,
      );
    });
    final handle = await pumpBoards(tester, repository: repo);
    final l10n = screenL10n(tester);
    handle.chromeActions.state
        .resolveForLocation(Routes.taskBoards)
        .singleWhere((action) => action.id == 'task-boards-search')
        .onPressed!();
    await pumpScreenFrames(tester);
    final field = find.byType(EditableText);
    await tester.enterText(field, '  SPRINT ');
    await pumpScreenFrames(tester);
    expect(find.text('Website'), findsNothing);
    expect(find.text('Sprint archive'), findsNothing);
    await tester.tap(find.text(l10n.commonLoadMore));
    await pumpScreenFrames(tester);
    expect(find.text(l10n.taskBoardsLoadError), findsOneWidget);
    await tester.tap(find.text(l10n.commonRetry));
    await pumpScreenFrames(tester);
    expect(pages, [1, 2, 2]);
    expect(find.text('Sprint planning'), findsOneWidget);
    await tester.enterText(field, 'absent');
    await pumpScreenFrames(tester);
    expect(find.text(l10n.commonNoSearchResults), findsOneWidget);
    await tester.tap(find.text(l10n.commonClearSearch));
    await pumpScreenFrames(tester);
    expect(find.text('Website'), findsOneWidget);
    expect(find.text('Sprint archive'), findsNothing);
    handle.chromeActions.state
        .resolveForLocation(Routes.taskBoards)
        .singleWhere((action) => action.id == 'task-boards-sort')
        .onPressed!();
    await pumpScreenFrames(tester);
    await tester.tap(find.text(l10n.taskBoardsSortNameAsc));
    await pumpScreenFrames(tester);
    expect(
      tester.getTopLeft(find.text('Sprint planning')).dy,
      lessThan(tester.getTopLeft(find.text('Website')).dy),
    );
    expect(pages, [1, 2, 2]);
    expectNoLayoutOrFrameworkErrors(tester);
  });

  testWidgets('covers loading, error with retry recovery, empty and data', (
    tester,
  ) async {
    final completer = Completer<model.TaskBoardsPage>();
    final repo = _FakeTaskBoardsRepository();
    var calls = 0;
    when(
      () => repo.getTaskBoards(
        any(),
        page: any(named: 'page'),
        pageSize: any(named: 'pageSize'),
        status: any(named: 'status'),
      ),
    ).thenAnswer((_) {
      calls++;
      if (calls == 1) return completer.future;
      return Future.value(
        model.TaskBoardsPage(
          boards: [_board('b-1', 'Product Roadmap')],
          totalCount: 1,
          page: 1,
          pageSize: 20,
        ),
      );
    });

    await pumpBoards(tester, repository: repo);
    expectSingleTopNavbarAndDockBack(tester);
    expect(find.byType(NovaLoadingIndicator), findsOneWidget);

    completer.completeError(Exception('Boards network offline'));
    await pumpScreenFrames(tester);

    final l10n = screenL10n(tester);
    expect(find.text(l10n.taskBoardsLoadError), findsOneWidget);
    expect(find.text(l10n.commonRetry), findsOneWidget);

    await tester.tap(find.text(l10n.commonRetry));
    await pumpScreenFrames(tester);

    expect(find.text('Product Roadmap'), findsOneWidget);
    expectNoLayoutOrFrameworkErrors(tester);
  });

  testWidgets('renders empty state and handles primary actions and dock back', (
    tester,
  ) async {
    final emptyRepo = _FakeTaskBoardsRepository();
    when(
      () => emptyRepo.getTaskBoards(
        any(),
        page: any(named: 'page'),
        pageSize: any(named: 'pageSize'),
        status: any(named: 'status'),
      ),
    ).thenAnswer(
      (_) async => const model.TaskBoardsPage(
        boards: [],
        totalCount: 0,
        page: 1,
        pageSize: 20,
      ),
    );

    final emptyHandle = await pumpBoards(tester, repository: emptyRepo);
    final emptyL10n = screenL10n(tester);
    expect(find.text(emptyL10n.taskBoardsEmptyTitle), findsOneWidget);
    expect(find.text(emptyL10n.taskBoardsEmptyDescription), findsOneWidget);
    expectSingleTopNavbarAndDockBack(tester);
    expectNoLayoutOrFrameworkErrors(tester);
    await emptyHandle.dispose(tester);

    final repo = _FakeTaskBoardsRepository();
    when(
      () => repo.getTaskBoards(
        any(),
        page: any(named: 'page'),
        pageSize: any(named: 'pageSize'),
        status: any(named: 'status'),
      ),
    ).thenAnswer(
      (_) async => model.TaskBoardsPage(
        boards: [
          _board('b-active', 'Sprint Delivery'),
          _board(
            'b-archived',
            'Legacy Migration',
            archivedAt: DateTime(2026, 10, 15),
          ),
        ],
        totalCount: 2,
        page: 1,
        pageSize: 20,
      ),
    );

    final handle = await pumpBoards(tester, repository: repo);
    final l10n = screenL10n(tester);
    expect(find.text('Sprint Delivery'), findsOneWidget);
    expect(find.text('Legacy Migration'), findsNothing);

    final filterAction = handle.chromeActions.state
        .resolveForLocation(Routes.taskBoards)
        .singleWhere((action) => action.id == 'task-boards-filter');
    filterAction.onPressed!();
    await pumpScreenFrames(tester);

    await tester.tap(find.text(l10n.taskBoardsFilterArchived).last);
    await pumpScreenFrames(tester);

    final cubit = tester
        .element(find.byType(TaskBoardsView))
        .read<TaskBoardsCubit>();
    expect(cubit.state.filter, TaskBoardsFilter.archived);
    expect(find.text('Legacy Migration'), findsOneWidget);
    expect(find.text('Sprint Delivery'), findsNothing);

    await tester.tap(find.text('Legacy Migration'));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.taskBoardDetailPath('b-archived'));
    expect(find.text('board-detail:b-archived'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.taskBoards);

    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, isNot(Routes.taskBoards));
    expect(handle.currentPath, anyOf(Routes.apps, Routes.home));
    expectNoLayoutOrFrameworkErrors(tester);
  });

  testWidgets('localizes strings in both en and vi', (tester) async {
    final labelsByLocale = <String, (String, String)>{};
    for (final locale in const [Locale('en'), Locale('vi')]) {
      final repo = _FakeTaskBoardsRepository();
      when(
        () => repo.getTaskBoards(
          any(),
          page: any(named: 'page'),
          pageSize: any(named: 'pageSize'),
          status: any(named: 'status'),
        ),
      ).thenAnswer(
        (_) async => const model.TaskBoardsPage(
          boards: [],
          totalCount: 0,
          page: 1,
          pageSize: 20,
        ),
      );

      final handle = await pumpBoards(tester, repository: repo, locale: locale);
      final l10n = screenL10n(tester);
      expect(find.text(l10n.taskBoardsEmptyTitle), findsOneWidget);
      expect(find.text(l10n.taskBoardsEmptyDescription), findsOneWidget);
      labelsByLocale[locale.languageCode] = (
        l10n.taskBoardsEmptyTitle,
        l10n.taskBoardsEmptyDescription,
      );
      expectNoLayoutOrFrameworkErrors(tester);
      await handle.dispose(tester);
    }

    expect(labelsByLocale['en']!.$1, isNot(labelsByLocale['vi']!.$1));
    expect(labelsByLocale['en']!.$2, isNot(labelsByLocale['vi']!.$2));
  });

  for (final scale in const [1.0, 2.0]) {
    testWidgets(
      'renders without overflow at 320x568 with ${scale}x text scale',
      (tester) async {
        final repo = _FakeTaskBoardsRepository();
        when(
          () => repo.getTaskBoards(
            any(),
            page: any(named: 'page'),
            pageSize: any(named: 'pageSize'),
            status: any(named: 'status'),
          ),
        ).thenAnswer(
          (_) async => model.TaskBoardsPage(
            boards: [
              _board(
                'b-long',
                'Cross-Functional Platform Release Readiness Board',
              ),
              _board(
                'b-arch',
                'Archived Quarterly Planning Workspace Board',
                archivedAt: DateTime(2026, 9),
              ),
            ],
            totalCount: 2,
            page: 1,
            pageSize: 20,
          ),
        );

        await pumpBoards(
          tester,
          repository: repo,
          surfaceSize: compactPhoneSize,
          textScale: scale,
        );
        expectSingleTopNavbarAndDockBack(tester);
        expect(
          find.text('Cross-Functional Platform Release Readiness Board'),
          findsOneWidget,
        );
        expectNoLayoutOrFrameworkErrors(tester);
      },
    );
  }

  testWidgets(
    'bottom scrolled board card clears floating dock and is tappable',
    (tester) async {
      final repo = _FakeTaskBoardsRepository();
      final boards = List.generate(
        14,
        (index) => _board('board-$index', 'Delivery Board ${index + 1}'),
      );
      when(
        () => repo.getTaskBoards(
          any(),
          page: any(named: 'page'),
          pageSize: any(named: 'pageSize'),
          status: any(named: 'status'),
        ),
      ).thenAnswer(
        (_) async => model.TaskBoardsPage(
          boards: boards,
          totalCount: boards.length,
          page: 1,
          pageSize: 20,
        ),
      );

      final handle = await pumpBoards(
        tester,
        repository: repo,
        surfaceSize: compactPhoneSize,
      );
      final lastBoard = find.text('Delivery Board 14');
      await expectReachableAboveFloatingDock(tester, lastBoard);

      await tester.tap(lastBoard);
      await pumpScreenFrames(tester);
      expect(handle.currentPath, Routes.taskBoardDetailPath('board-13'));
      expectNoLayoutOrFrameworkErrors(tester);
    },
  );
}
