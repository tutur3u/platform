import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../helpers/phone_surface.dart';
import 'my_tasks_quick_add_screen_scenario.dart';

// One locale per file: the offline cache is process-wide, so a second run in
// the same file would start from the first run's warm My Tasks snapshot.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  usePhoneSurface();

  testWidgets(
    'quick add validates and handles destinations (en)',
    (tester) => runQuickAddScenario(tester, const Locale('en')),
  );
}
