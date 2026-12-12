import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/router/routes.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/phone_surface.dart';
import 'task_experience_harness.dart';
import 'task_experience_repository.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  usePhoneSurface();

  testWidgets('search matches labels and can recover from no matches', (
    tester,
  ) async {
    final repo = TaskExperienceRepository(now: demoNow);
    await pumpTaskExperience(
      tester,
      repository: repo,
      initialLocation: Routes.taskAssigned,
      locale: const Locale('vi'),
    );
    final l10n = screenL10n(tester);
    await tapScreenShellAction(
      tester,
      id: 'my-task-search',
      label: l10n.taskBoardDetailSearchTasks,
    );
    final field = find.byType(EditableText);
    await tester.enterText(field, ' DESIGN ');
    await pumpScreenFrames(tester);
    expect(find.text('Prepare the release notes'), findsOneWidget);
    expect(find.text('Review launch checklist'), findsNothing);
    await tester.enterText(field, 'absent');
    await pumpScreenFrames(tester);
    expect(find.text(l10n.tasksNoFilterMatches), findsOneWidget);
    await tester.tap(find.text(l10n.taskBoardDetailClearFilters));
    await pumpScreenFrames(tester);
    expect(find.text('Review launch checklist'), findsOneWidget);
    expect(repo.updates, isEmpty);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
