import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/user_task.dart';
import 'package:mobile/features/tasks/cubit/task_list_cubit.dart';
import 'package:mobile/features/tasks/widgets/my_task_quick_add_sheet.dart';
import 'package:mobile/features/tasks/widgets/my_task_row.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/phone_surface.dart';
import 'task_experience_harness.dart';
import 'task_experience_repository.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  usePhoneSurface();

  test('quick edits require an active row with one workspace destination', () {
    const task = UserTask(id: 'test');
    expect(myTaskEditWorkspace(task), isNull);
    expect(
      myTaskEditWorkspace(
        task.withList(
          const TaskListInfo(id: 'list', archived: true, board: demoBoard),
        ),
      ),
      isNull,
    );
    expect(
      myTaskEditWorkspace(
        task.withList(
          const TaskListInfo(id: 'list', status: 'done', board: demoBoard),
        ),
      ),
      isNull,
    );
    expect(
      myTaskEditWorkspace(
        task.withList(
          const TaskListInfo(
            id: 'list',
            board: TaskBoardInfo(
              id: 'board',
              wsId: 'one',
              workspace: TaskWorkspaceInfo(id: 'two'),
            ),
          ),
        ),
      ),
      isNull,
    );
  });

  testWidgets(
    'quick edit keeps the draft on failure and clears the due date on retry',
    (tester) async {
      final repo = TaskExperienceRepository(now: demoNow)..rejectUpdates = true;
      await pumpTaskExperience(
        tester,
        repository: repo,
        initialLocation: Routes.taskAssigned,
      );
      final l10n = screenL10n(tester);
      await tester.tap(find.byKey(const ValueKey('my-task-edit-demo-today')));
      await tester.pumpAndSettle();
      final save = find.byKey(const ValueKey('my-task-save'));
      expect(tester.widget<AppButton>(save).onPressed, isNull);
      expect(find.byKey(const ValueKey('my-task-board')), findsNothing);
      await tester.enterText(
        find.descendant(
          of: find.byKey(const ValueKey('my-task-title')),
          matching: find.byType(EditableText),
        ),
        'Updated release notes',
      );
      tester.testTextInput.hide();
      await tester.pumpAndSettle();
      await tester.tap(find.byType(AppSelect<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text(l10n.tasksPriorityLow).last);
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(LucideIcons.x).last);
      await tester.pumpAndSettle();
      expect(find.text(l10n.taskBoardDetailSetDueDate), findsOneWidget);
      await tester.tap(save);
      await tester.pumpAndSettle();
      expect(find.text(l10n.commonSomethingWentWrong), findsOneWidget);
      expect(find.text('Updated release notes'), findsOneWidget);
      expect(repo.updates.single.clearDue, isTrue);
      expect(repo.updates.single.priority, 'low');
      expect(repo.updates.single.workspace, demoBoard.wsId);
      repo.rejectUpdates = false;
      await tester.tap(save);
      await waitForTaskExperience(
        tester,
        find.text(l10n.taskBoardDetailTaskSaved),
      );
      await tester.pumpAndSettle();
      expect(repo.updates.length, 2);
      expect(find.byType(MyTaskQuickAddSheet), findsNothing);
      final row = tester.widget<MyTaskRow>(
        find.ancestor(
          of: find.text('Updated release notes'),
          matching: find.byType(MyTaskRow),
        ),
      );
      expect(row.task.endDate, isNull);
      expect(row.task.priority, 'low');
      expect(row.task.labels, [demoLabel, demoDesign]);
      expect(row.task.list?.board, demoBoard);

      final cubit = tester
          .element(find.byType(MyTaskRow).first)
          .read<TaskListCubit>();
      final original = repo.updates.length;
      expect(
        await cubit.editMyTask(
          row.task,
          name: row.task.name!,
          priority: row.task.priority,
          dueDay: null,
        ),
        isFalse,
      );
      expect(repo.updates, hasLength(original));
      var finished = false;
      final saved = cubit
          .editMyTask(
            row.task,
            name: row.task.name!,
            priority: null,
            dueDay: DateTime(2026, 11, 21),
            zone: 'Asia/Ho_Chi_Minh',
          )
          .whenComplete(() {
            finished = true;
          });
      await waitForTaskCondition(
        tester,
        () => finished,
        reason: 'The updated due day is persisted',
      );
      expect(await saved, isTrue);
      final write = repo.updates.last;
      expect(write.name, isNull);
      expect(write.clearPriority, isTrue);
      expect(write.due?.toUtc(), DateTime.utc(2026, 11, 21, 16, 59, 59));
      // A stale draft cannot overwrite a more recent edit.
      expect(
        await cubit.editMyTask(
          row.task,
          name: 'Stale',
          priority: 'high',
          dueDay: null,
        ),
        isFalse,
      );
      expect(repo.updates, hasLength(original + 1));
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
