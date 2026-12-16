import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/features/apps/widgets/apps_dropdown_picker.dart';
import 'package:mobile/features/apps/widgets/apps_picker_dialog.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/helpers.dart';

void main() {
  late AppTabCubit tabs;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    tabs = AppTabCubit(settingsRepository: SettingsRepository());
    await tabs.loadLastApp();
  });

  tearDown(() => tabs.close());

  void desktop(WidgetTester tester) {
    tester.view
      ..devicePixelRatio = 1
      ..physicalSize = const Size(1440, 900);
    addTearDown(tester.view.reset);
  }

  testWidgets('desktop brand opens the apps dialog over the page', (
    tester,
  ) async {
    desktop(tester);
    await tester.pumpApp(
      BlocProvider.value(
        value: tabs,
        child: const Scaffold(body: AppsDropdownPicker()),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byType(AppsDropdownPicker));
    await tester.pumpAndSettle();

    final dialog = find.byKey(const ValueKey('apps-picker-dialog'));
    expect(dialog, findsOneWidget);
    // Near-fullscreen: most of the window, with the page still around it.
    final rect = tester.getRect(dialog);
    expect(rect.width, greaterThan(1000));
    expect(rect.height, greaterThan(600));
    final search = find.byKey(const ValueKey('apps-picker-search'));
    expect(search, findsOneWidget);
    expect(
      tester.binding.focusManager.primaryFocus?.context,
      isNotNull,
      reason: 'search takes focus on open',
    );

    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(dialog, findsNothing);
  });

  testWidgets('search narrows the apps and Enter opens the only match', (
    tester,
  ) async {
    desktop(tester);
    final opened = <AppModule>[];
    await tester.pumpApp(
      BlocProvider.value(
        value: tabs,
        child: Scaffold(body: AppsPickerDialog(onOpen: opened.add)),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Calendar'), findsWidgets);
    expect(find.text('Tasks'), findsWidgets);

    final search = find.descendant(
      of: find.byKey(const ValueKey('apps-picker-search')),
      matching: find.byType(TextField),
    );
    await tester.enterText(search, 'calendar');
    await tester.pumpAndSettle();
    expect(find.text('Tasks'), findsNothing);
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(opened.map((module) => module.id), ['calendar']);

    await tester.enterText(search, 'no-such-app');
    await tester.pumpAndSettle();
    expect(find.text('No matching apps'), findsOneWidget);
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(opened, hasLength(1));
  });
}
