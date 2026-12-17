import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/mail/view/mail_html_zoom.dart';

void main() {
  Future<({ScrollController list, List<String> won})> pump(
    WidgetTester tester,
  ) async {
    final list = ScrollController();
    addTearDown(list.dispose);
    final won = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: ListView(
          controller: list,
          children: [
            RawGestureDetector(
              gestures: {
                _Recorder: GestureRecognizerFactoryWithHandlers<_Recorder>(
                  () => _Recorder(won),
                  (_) {},
                ),
              },
              child: Container(height: 3000, color: const Color(0xff336699)),
            ),
          ],
        ),
      ),
    );
    return (list: list, won: won);
  }

  testWidgets('one finger on an email scrolls the conversation', (
    tester,
  ) async {
    final page = await pump(tester);
    await tester.dragFrom(const Offset(200, 400), const Offset(0, -200));
    await tester.pump();
    expect(page.list.offset, greaterThan(100));
    expect(page.won, isEmpty);
  });

  testWidgets('a second finger gives the gesture to the email', (tester) async {
    final page = await pump(tester);
    final first = await tester.startGesture(const Offset(200, 300));
    final second = await tester.startGesture(const Offset(200, 400));
    await tester.pump();
    expect(page.won, hasLength(2));
    await first.moveBy(const Offset(0, -120));
    await second.moveBy(const Offset(0, 120));
    await tester.pump();
    expect(page.list.offset, 0);
    await first.up();
    await second.up();

    // The next single finger scrolls again.
    await tester.dragFrom(const Offset(200, 400), const Offset(0, -200));
    await tester.pump();
    expect(page.list.offset, greaterThan(100));
  });

  test('the words on screen stay put when the zoom settles', () {
    expect(
      mailZoomScrollDelta(from: 1, to: 2, nativeOffset: 340, visibleTop: 100),
      340,
    );
    expect(
      mailZoomScrollDelta(from: 2, to: 1, nativeOffset: 0, visibleTop: 800),
      -400,
    );
    // The email's top is still below the top of the screen.
    expect(
      mailZoomScrollDelta(from: 2, to: 1, nativeOffset: 0, visibleTop: -60),
      0,
    );
  });
}

class _Recorder extends MailPinchRecognizer {
  _Recorder(this.won);

  final List<String> won;

  @override
  void acceptGesture(int pointer) {
    super.acceptGesture(pointer);
    won.add('$pointer');
  }
}
