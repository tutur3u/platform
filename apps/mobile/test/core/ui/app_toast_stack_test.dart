import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/theme/app_theme.dart';
import 'package:mobile/core/ui/ui.dart';

/// A page whose body fills the window, so any toast that took layout space
/// would shrink it.
Future<BuildContext> _host(WidgetTester tester, Size size) async {
  tester.view
    ..physicalSize = size
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  late BuildContext host;
  await tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light,
      home: Scaffold(
        body: Builder(
          builder: (context) {
            host = context;
            return const SizedBox.expand(key: ValueKey('page-body'));
          },
        ),
      ),
    ),
  );
  return host;
}

Finder get _front => find.byKey(const ValueKey('app-toast'));

void main() {
  testWidgets('wide windows float toasts at the bottom right, like Sonner', (
    tester,
  ) async {
    final host = await _host(tester, const Size(1440, 900));
    final before = tester.getRect(find.byKey(const ValueKey('page-body')));
    showAppToast(host, message: 'Archived');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    final rect = tester.getRect(_front);
    expect(rect.width, 356);
    expect(rect.right, 1440 - 16);
    expect(rect.bottom, 900 - 16);
    // The page keeps its full height: the toast takes no layout space.
    expect(tester.getRect(find.byKey(const ValueKey('page-body'))), before);
  });

  testWidgets('phones centre toasts above the dock clearance', (tester) async {
    final host = await _host(tester, const Size(390, 844));
    showAppToast(host, message: 'Saved', bottomClearance: 96);
    await tester.pump();
    final rect = tester.getRect(_front);
    expect(rect.left, 16);
    expect(rect.right, 390 - 16);
    expect(rect.bottom, 844 - 96 - 12);
  });

  testWidgets('new toasts stack in front and expand on hover', (tester) async {
    final host = await _host(tester, const Size(1440, 900));
    for (final message in ['One', 'Two', 'Three', 'Four']) {
      showAppToast(host, message: message);
    }
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(
      find.descendant(of: _front, matching: find.text('Four')),
      findsOneWidget,
    );
    // Sonner keeps three; the oldest is retired.
    expect(find.text('One'), findsNothing);
    expect(find.text('Two'), findsOneWidget);
    final collapsedTop = tester.getRect(find.text('Two')).top;

    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    addTearDown(mouse.removePointer);
    await mouse.addPointer(location: tester.getCenter(_front));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump();
    final expandedTop = tester.getRect(find.text('Two')).top;
    expect(expandedTop, lessThan(collapsedTop - 40));
  });

  testWidgets('hover holds the timer; leaving resumes it', (tester) async {
    final host = await _host(tester, const Size(1440, 900));
    final reasons = <AppToastClose>[];
    final handle = showAppToast(
      host,
      message: 'Held',
      duration: const Duration(seconds: 2),
      onClose: reasons.add,
    );
    await tester.pump();
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    addTearDown(mouse.removePointer);
    await mouse.addPointer(location: tester.getCenter(_front));
    await tester.pump(const Duration(seconds: 5));
    expect(handle.isOpen, isTrue);

    await mouse.moveTo(Offset.zero);
    await tester.pump(const Duration(seconds: 3));
    expect(handle.isOpen, isFalse);
    expect(reasons, [AppToastClose.timeout]);
  });

  testWidgets('closing the hovered last toast does not hold the next one', (
    tester,
  ) async {
    final host = await _host(tester, const Size(1440, 900));
    showAppToast(host, message: 'Hovered');
    await tester.pump();
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    addTearDown(mouse.removePointer);
    await mouse.addPointer(location: tester.getCenter(_front));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('app-toast-close')));
    await tester.pump();
    expect(find.text('Hovered'), findsNothing);
    await mouse.moveTo(Offset.zero);
    await tester.pump();

    final reasons = <AppToastClose>[];
    final next = showAppToast(
      host,
      message: 'Next',
      duration: const Duration(seconds: 2),
      onClose: reasons.add,
    );
    await tester.pump(const Duration(seconds: 3));
    expect(next.isOpen, isFalse);
    expect(reasons, [AppToastClose.timeout]);
  });

  testWidgets('the close button and a swipe dismiss and report it', (
    tester,
  ) async {
    final host = await _host(tester, const Size(1440, 900));
    final reasons = <AppToastClose>[];
    showAppToast(host, message: 'Closable', onClose: reasons.add);
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('app-toast-close')));
    await tester.pump();
    expect(find.text('Closable'), findsNothing);
    expect(reasons, [AppToastClose.dismissed]);

    showAppToast(host, message: 'Swipe me', onClose: reasons.add);
    await tester.pump();
    await tester.fling(_front, const Offset(400, 0), 2000);
    await tester.pumpAndSettle();
    expect(find.text('Swipe me'), findsNothing);
    expect(reasons, [AppToastClose.dismissed, AppToastClose.dismissed]);
  });

  testWidgets('an action closes first, then runs; close() is not reported', (
    tester,
  ) async {
    final host = await _host(tester, const Size(1440, 900));
    final reasons = <AppToastClose>[];
    var undone = 0;
    showAppToast(
      host,
      message: 'Archived',
      actionLabel: 'Undo',
      onAction: () => undone++,
      onClose: reasons.add,
    );
    await tester.pump();
    await tester.tap(find.text('Undo'));
    await tester.pump();
    expect(undone, 1);
    expect(reasons, [AppToastClose.action]);

    final handle = showAppToast(host, message: 'Quiet', onClose: reasons.add);
    await tester.pump();
    handle.close();
    await tester.pump();
    expect(reasons, [AppToastClose.action]);
    expect(find.text('Quiet'), findsNothing);
  });
}
