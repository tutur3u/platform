import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/mail/view/mail_action_bar.dart';

import '../../helpers/pump_app.dart';
import 'mail_preview_harness.dart';

void main() {
  for (final (size, sidebar, textScale) in [
    (const Size(320, 720), 0.0, 1.0),
    (const Size(740, 900), 0.0, 1.0),
    (const Size(1500, 920), 240.0, 1.0),
    (const Size(1500, 920), 240.0, 1.5),
  ]) {
    testWidgets('confirmation fits width ${size.width} at scale $textScale', (
      tester,
    ) async {
      setMailSurface(tester, size);
      var undone = false;
      await tester.pumpApp(
        Builder(
          builder: (context) => Padding(
            padding: EdgeInsets.only(left: sidebar),
            child: MediaQuery(
              data: MediaQuery.of(context).copyWith(
                padding: const EdgeInsets.only(bottom: 24),
                textScaler: TextScaler.linear(textScale),
              ),
              child: Align(
                alignment: Alignment.bottomCenter,
                child: MailActionBar(
                  label: 'Archived',
                  liveRegion: true,
                  children: [
                    const Text('Archived', softWrap: false),
                    MailBarButton(
                      icon: Icons.undo,
                      label: 'Undo',
                      onPressed: () => undone = true,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final bar = find.descendant(
        of: find.byType(MailActionBar),
        matching: find.byType(Material),
      );
      final surface = tester.getRect(bar.first);
      final message = tester.getRect(find.text('Archived'));
      final undo = tester.getRect(find.text('Undo'));
      expect(surface.width, inInclusiveRange(144, 640));
      expect(surface.left, greaterThan(sidebar));
      expect(surface.bottom, closeTo(size.height - 36, 1));
      expect(message.right, lessThan(undo.left));
      expect(surface.contains(undo.bottomRight), isTrue);
      expect(message.center.dy, closeTo(undo.center.dy, 3));
      await tester.tap(find.text('Undo'));
      expect(undone, isTrue);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('a near miss beside the bar opens nothing behind it', (
    tester,
  ) async {
    setMailSurface(tester, const Size(1024, 768));
    var opened = 0;
    final scroll = ScrollController();
    addTearDown(scroll.dispose);
    await tester.pumpApp(
      Stack(
        children: [
          ListView(
            controller: scroll,
            children: [
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => opened++,
                child: const SizedBox(height: 3000),
              ),
            ],
          ),
          const Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            child: MailActionBar(
              label: 'Actions',
              fadesContent: true,
              surfaceKey: ValueKey('surface'),
              children: [Text('Archive')],
            ),
          ),
        ],
      ),
    );
    await tester.pumpAndSettle();
    final bar = tester.getRect(find.byKey(const ValueKey('surface')));
    final misses = [
      Offset(bar.left - 40, bar.center.dy),
      Offset(bar.center.dx, bar.top - 6),
      Offset(bar.center.dx, bar.bottom + 6),
    ];
    for (final miss in misses) {
      await tester.tapAt(miss);
      await tester.longPressAt(miss);
      await tester.pumpAndSettle();
    }
    expect(opened, 0);

    await tester.tapAt(Offset(bar.center.dx, bar.top - 40));
    expect(opened, 1);
    await tester.dragFrom(misses.first, const Offset(0, -200));
    await tester.pumpAndSettle();
    expect(scroll.offset, greaterThan(100));
  });
}
