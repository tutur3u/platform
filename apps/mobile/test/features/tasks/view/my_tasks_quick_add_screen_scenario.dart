import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/task_board_list.dart';
import 'package:mobile/features/tasks/widgets/my_task_quick_add_sheet.dart';
import 'package:mobile/l10n/l10n.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/screen_overlay_harness.dart';
import 'task_experience_harness.dart';
import 'task_experience_repository.dart';

class _ListRepository extends TaskExperienceRepository {
  _ListRepository() : super(now: demoNow);

  final Completer<List<TaskBoardList>> firstLoad = Completer();
  int reads = 0;

  @override
  Future<List<TaskBoardList>> getBoardLists(String wsId, String boardId) {
    return switch (++reads) {
      1 => firstLoad.future,
      2 => Future.value(const []),
      _ => super.getBoardLists(wsId, boardId),
    };
  }
}

/// Drives the My Tasks quick-add sheet through validation, destination
/// loading failures and a successful create in [locale].
Future<void> runQuickAddScenario(WidgetTester tester, Locale locale) async {
  final l10n = lookupAppLocalizations(locale);
  final repository = _ListRepository();
  await pumpTaskExperience(
    tester,
    repository: repository,
    initialLocation: Routes.taskAssigned,
    locale: locale,
  );
  expectSingleTopNavbarAndDockBack(tester);
  await tapScreenShellAction(
    tester,
    id: 'my-task-create',
    label: l10n.taskBoardDetailCreateTask,
  );
  final sheet = find.byType(MyTaskQuickAddSheet);
  final close = find.byKey(const ValueKey('app-sheet-close'));
  await expectPhoneViewportMatrix(
    tester,
    checkViewport: () {
      expect(sheet, findsOneWidget);
      expectOverlayControlInViewport(tester, close);
    },
  );

  final title = find.byKey(const ValueKey('my-task-title'));
  final save = find.byKey(const ValueKey('my-task-save'));
  final board = find.byKey(const ValueKey('my-task-board'));
  final priority = find.byType(AppSelect<String>);
  expect(
    tester.widget<AppTextField>(title).placeholder,
    l10n.taskBoardDetailUntitledTask,
  );
  expect(
    tester.widget<AppSelect<String>>(priority).placeholder,
    l10n.taskBoardDetailPriority,
  );
  expect(find.text(l10n.tasksChooseBoard), findsOneWidget);
  expect(find.text(l10n.taskBoardDetailSetDueDate), findsOneWidget);
  expect(tester.widget<AppButton>(save).onPressed, isNull);

  final input = find.descendant(of: title, matching: find.byType(EditableText));
  final titleRequired = find.text(l10n.taskBoardDetailTaskTitleRequired);
  expect(titleRequired, findsNothing);
  await tester.showKeyboard(input);
  await tester.testTextInput.receiveAction(TextInputAction.done);
  await pumpScreenFrames(tester);
  expect(titleRequired, findsOneWidget);
  expect(tester.widget<AppButton>(save).onPressed, isNull);
  expect(repository.creates, isEmpty);

  Future<void> selectBoard(String name) async {
    await tapVisibleScreenControl(tester, board);
    await tapVisibleScreenControl(tester, find.text(name).last);
  }

  await selectBoard(demoBoard.name!);
  expect(find.byType(AppSkeletonRows), findsOneWidget);
  expect(tester.widget<AppButton>(board).onPressed, isNull);
  repository.firstLoad.completeError(Exception('fixture read failed'));
  await pumpScreenFrames(tester);
  expect(find.text(l10n.commonSomethingWentWrong), findsOneWidget);
  await tapVisibleScreenControl(tester, find.text(l10n.commonRetry));
  expect(find.text(l10n.tasksNoListsToChoose), findsOneWidget);
  expect(tester.widget<AppButton>(save).onPressed, isNull);

  await selectBoard(demoOtherBoard.name!);
  await selectBoard(demoBoard.name!);
  final list = find.byType(AppSelect<TaskBoardList>);
  expect(
    tester.widget<AppSelect<TaskBoardList>>(list).placeholder,
    l10n.taskBoardDetailTaskListSelect,
  );

  await tester.enterText(input, '   ');
  await pumpScreenFrames(tester);
  expect(titleRequired, findsOneWidget);
  await tester.enterText(input, 'Release checklist');
  await pumpScreenFrames(tester);
  expect(titleRequired, findsNothing);
  expect(tester.widget<AppButton>(save).onPressed, isNull);
  expect(repository.creates, isEmpty);
  await tapVisibleScreenControl(
    tester,
    find.text(l10n.taskBoardDetailTaskListSelect),
  );
  await tapVisibleScreenControl(tester, find.text(demoQueue.name!).last);
  expect(tester.widget<AppButton>(save).onPressed, isNotNull);
  await tapVisibleScreenControl(tester, save);

  await pumpUntilFound(tester, find.text(l10n.taskBoardDetailTaskCreated));
  await pumpScreenFrames(tester);
  expect(repository.creates.single.name, 'Release checklist');
  expect(repository.creates.single.listId, demoQueue.id);
  expect(find.text('Release checklist'), findsOneWidget);
  expect(sheet, findsNothing);
  expectSingleTopNavbarAndDockBack(tester);
  expectNoLayoutOrFrameworkErrors(tester);
}
