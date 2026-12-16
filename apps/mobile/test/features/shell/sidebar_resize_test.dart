import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/guest/guest_app.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/shell/cubit/sidebar_width.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  group('snapSidebarWidth', () {
    SidebarSnap snap(double raw, {double max = sidebarMaxWidth}) =>
        snapSidebarWidth(raw, previous: 300, maxWidth: max);

    test('collapses below the threshold and keeps the labelled width', () {
      expect(snap(sidebarCollapseThreshold - 1).collapsed, isTrue);
      expect(snap(0).width, 300);
      expect(snap(sidebarCollapseThreshold).collapsed, isFalse);
    });

    test('clamps between the minimum and the window maximum', () {
      expect(snap(sidebarCollapseThreshold).width, sidebarMinWidth);
      expect(snap(900).width, sidebarMaxWidth);
      expect(snap(900, max: 280).width, 280);
    });

    test('pulls onto the default and wide widths within the snap distance', () {
      expect(snap(sidebarDefaultWidth + sidebarSnapDistance).width, 256);
      expect(snap(sidebarDefaultWidth - sidebarSnapDistance).width, 256);
      expect(snap(sidebarWideWidth + 10).width, 320);
      expect(snap(sidebarDefaultWidth + sidebarSnapDistance + 1).width, 273);
      expect(snap(290).width, 290);
    });

    test('never snaps onto a width the window cannot hold', () {
      expect(snap(310, max: 312).width, 310);
    });

    test('keyboard steps are not magnetic', () {
      final step = snapSidebarWidth(
        sidebarDefaultWidth + sidebarKeyStep,
        previous: 300,
        magnetic: false,
      );
      expect(step.width, sidebarDefaultWidth + sidebarKeyStep);
    });

    test('the window maximum is 40 percent, within the allowed range', () {
      expect(sidebarMaxWidthFor(400), sidebarMinWidth);
      expect(sidebarMaxWidthFor(800), 320);
      expect(sidebarMaxWidthFor(2000), sidebarMaxWidth);
    });
  });

  group('sidebar resize handle', () {
    late GuestStore store;

    setUp(() => SharedPreferences.setMockInitialValues({}));

    Future<void> pump(WidgetTester tester) async {
      // Created inside the test so its futures run on the test's clock.
      store = await GuestStore.inMemory();
      tester.view.physicalSize = const Size(1280, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        GuestApp(
          open: () async => store,
          onAccount: () => fail('account startup'),
        ),
      );
      await tester.pumpAndSettle();
    }

    Future<void> finish(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox.shrink());
      await store.close();
    }

    double bodyStart(WidgetTester tester) =>
        tester.getTopLeft(find.byKey(const ValueKey('adaptive-shell-body'))).dx;

    double contentStart(WidgetTester tester) =>
        tester.getTopLeft(find.byKey(const ValueKey('guest-home'))).dx;

    final handle = find.byKey(const ValueKey('sidebar-resize-handle'));

    Future<double?> stored() async => (await SharedPreferences.getInstance())
        .getDouble('sidebar-width:device:v1');

    testWidgets('drag resizes, snaps, collapses and persists', (tester) async {
      try {
        await pump(tester);
        expect(bodyStart(tester), 0);
        expect(contentStart(tester), sidebarDefaultWidth);

        await tester.drag(handle, const Offset(100, 0));
        await tester.pumpAndSettle();
        expect(contentStart(tester), 356);
        expect(await stored(), 356);

        await tester.drag(handle, const Offset(-30, 0));
        await tester.pumpAndSettle();
        expect(contentStart(tester), sidebarWideWidth);
        expect(await stored(), sidebarWideWidth);

        await tester.drag(handle, const Offset(-250, 0));
        await tester.pumpAndSettle();
        expect(contentStart(tester), 64);
        expect(find.text('Tasks'), findsNothing);
        // Collapsing keeps the labelled width for the next expand.
        expect(await stored(), sidebarWideWidth);
      } finally {
        await finish(tester);
      }
    });

    testWidgets('double-click resets to the default width', (tester) async {
      try {
        await pump(tester);
        await tester.drag(handle, const Offset(120, 0));
        await tester.pumpAndSettle();
        expect(contentStart(tester), 376);
        await tester.tap(handle);
        await tester.pump(const Duration(milliseconds: 50));
        await tester.tap(handle);
        await tester.pumpAndSettle();
        expect(contentStart(tester), sidebarDefaultWidth);
        expect(await stored(), sidebarDefaultWidth);
      } finally {
        await finish(tester);
      }
    });

    testWidgets('keyboard steps, Home collapses and End widens', (
      tester,
    ) async {
      try {
        await pump(tester);
        Focus.of(
          tester.element(
            find.descendant(of: handle, matching: find.byType(MouseRegion)),
          ),
        ).requestFocus();
        await tester.pump();

        await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
        await tester.pumpAndSettle();
        expect(contentStart(tester), 272);

        await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
        await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
        await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
        await tester.pumpAndSettle();
        expect(contentStart(tester), 336);

        await tester.sendKeyEvent(LogicalKeyboardKey.end);
        await tester.pumpAndSettle();
        expect(contentStart(tester), sidebarMaxWidth);

        await tester.sendKeyEvent(LogicalKeyboardKey.home);
        await tester.pumpAndSettle();
        expect(contentStart(tester), 64);

        await tester.sendKeyEvent(LogicalKeyboardKey.enter);
        await tester.pumpAndSettle();
        expect(contentStart(tester), sidebarDefaultWidth);
      } finally {
        await finish(tester);
      }
    });

    testWidgets('a stored width applies on the next launch', (tester) async {
      SharedPreferences.setMockInitialValues({
        'sidebar-width:device:v1': 300.0,
      });
      try {
        await pump(tester);
        expect(contentStart(tester), 300);
      } finally {
        await finish(tester);
      }
    });

    testWidgets('announces itself as a slider with its width', (tester) async {
      final semantics = tester.ensureSemantics();
      try {
        await pump(tester);
        expect(
          tester.getSemantics(handle),
          containsSemantics(
            label: 'Resize sidebar',
            value: '256 px',
            increasedValue: '272 px',
            decreasedValue: '240 px',
            isSlider: true,
            isFocusable: true,
            hasIncreaseAction: true,
            hasDecreaseAction: true,
          ),
        );
      } finally {
        semantics.dispose();
        await finish(tester);
      }
    });
  });
}
