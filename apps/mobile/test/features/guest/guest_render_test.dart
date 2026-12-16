import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/guest/guest_app.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/design_render_harness.dart';

/// Offline mode opened without a chooser, at desktop and phone sizes. Writes
/// PNGs only when `DESIGN_RENDER_DIR` is set; otherwise it checks the anatomy.
void main() {
  setUpAll(() async {
    await DesignRender.loadFonts();
    if (DesignRender.outputDir != null) {
      final geist = FontLoader('packages/shadcn_flutter/GeistSans');
      for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
        geist.addFont(
          rootBundle.load(
            'packages/shadcn_flutter/lib/fonts/Geist-$weight.otf',
          ),
        );
      }
      await geist.load();
    }
  });

  setUp(() => SharedPreferences.setMockInitialValues({}));

  for (final (name, size, wide) in [
    ('desktop', const Size(1440, 900), true),
    ('phone', const Size(390, 844), false),
  ]) {
    testWidgets('guest $name opens the device store with Sign in', (
      tester,
    ) async {
      DesignRender.setSize(tester, size);
      final store = await GuestStore.inMemory();
      try {
        await tester.pumpWidget(
          RepaintBoundary(
            key: DesignRenderApp.boundaryKey,
            child: GuestApp(open: () async => store, onAccount: () {}),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('Use without an account'), findsNothing);
        expect(find.byKey(const ValueKey('guest-sign-in')), findsOneWidget);
        expect(
          find.byKey(const ValueKey('guest-sidebar')),
          wide ? findsOneWidget : findsNothing,
        );
        await DesignRender.capture(tester, 'guest/$name-home');

        await tester.tap(find.text('Tasks').first);
        await tester.pumpAndSettle();
        // Wide keeps the sidebar beside the open product.
        expect(
          find.byKey(const ValueKey('guest-sidebar')),
          wide ? findsOneWidget : findsNothing,
        );
        await DesignRender.capture(tester, 'guest/$name-tasks');
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        await store.close();
      }
    });
  }
}
