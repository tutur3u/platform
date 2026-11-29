import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/ui/ui.dart';

import 'mobile_screen_test_harness.dart';
import 'pump_app.dart';

const ValueKey<String> _openKey = ValueKey('screen-test-open-overlay');

/// Opens the real overlay above a shell destination. Check the shell before
/// entry and after dismissal, since a root route can obscure its chrome.
Future<void> openScreenOverlay(
  WidgetTester tester, {
  required String path,
  required Locale locale,
  required Future<void> Function(BuildContext) open,
}) async {
  await pumpScreenInShell(
    tester,
    initialLocation: path,
    locale: locale,
    routes: [
      GoRoute(
        path: path,
        builder: (_, _) => routedTestPage(
          Center(
            child: Builder(
              builder: (context) => AppButton.primary(
                key: _openKey,
                onPressed: () => unawaited(open(context)),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    ],
  );
  expectSingleTopNavbarAndDockBack(tester);
  await tester.tap(find.byKey(_openKey));
  await pumpScreenFrames(tester);
}

Future<void> tapVisibleScreenControl(WidgetTester tester, Finder target) async {
  await tester.ensureVisible(target);
  await pumpScreenFrames(tester);
  await tester.tap(target);
  await pumpScreenFrames(tester);
}

void expectOverlayControlInViewport(WidgetTester tester, Finder target) {
  expect(target.hitTestable(), findsOneWidget);
  final bounds = tester.getRect(target);
  final size = tester.view.physicalSize / tester.view.devicePixelRatio;
  expect(bounds.topLeft.dx, greaterThanOrEqualTo(0));
  expect(bounds.topLeft.dy, greaterThanOrEqualTo(0));
  expect(bounds.right, lessThanOrEqualTo(size.width));
  expect(bounds.bottom, lessThanOrEqualTo(size.height));
}
