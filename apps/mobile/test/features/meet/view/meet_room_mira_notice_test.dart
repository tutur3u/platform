import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/meet/data/meet_room_mira_status.dart';
import 'package:mobile/features/meet/view/meet_room_mira_notice.dart';

import '../../../helpers/helpers.dart';

const ValueKey<String> _noticeKey = ValueKey<String>('meet-room-mira-notice');

Map<String, dynamic> _miraLine(String kind, {String? by, String? id}) => {
  'type': 'chat.message',
  'id': id ?? '$kind-${by ?? ''}',
  'userId': '00000000-0000-4000-8000-000000000001',
  'displayName': 'Mira',
  'assistant': true,
  'body': '',
  'notice': {'kind': kind, if (by != null) 'by': by},
};

void main() {
  testWidgets(
    'shows the room Mira notice while room Mira is on and hides it when off',
    (tester) async {
      final status = MeetRoomMiraStatus();
      final revision = ValueNotifier<int>(0);
      addTearDown(revision.dispose);
      void receive(Map<String, dynamic> message) {
        if (status.apply(message)) revision.value++;
      }

      await tester.pumpApp(
        Material(
          child: ValueListenableBuilder<int>(
            valueListenable: revision,
            builder: (context, _, _) => MeetRoomMiraNotice(
              active: status.active,
              acceptorName: status.acceptorName,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(_noticeKey), findsNothing);

      receive(_miraLine('mira.on', by: 'Lan'));
      await tester.pumpAndSettle();
      expect(find.byKey(_noticeKey), findsOneWidget);
      expect(find.text('Mira is on, turned on by Lan'), findsOneWidget);
      expect(
        find.text(
          "When someone asks Mira, Google Gemini may read this room's chat "
          'messages to answer.',
        ),
        findsOneWidget,
      );

      receive(_miraLine('mira.off'));
      await tester.pumpAndSettle();
      expect(find.byKey(_noticeKey), findsNothing);
    },
  );

  testWidgets('names nobody when the room line carries no acceptor', (
    tester,
  ) async {
    await tester.pumpApp(
      const Material(child: MeetRoomMiraNotice(active: true)),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(_noticeKey), findsOneWidget);
    expect(find.text('Mira is on in this meeting'), findsOneWidget);
  });

  testWidgets('Details explains what Mira sends to Google Gemini', (
    tester,
  ) async {
    await tester.pumpApp(
      const Material(
        child: MeetRoomMiraNotice(active: true, acceptorName: 'Lan'),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const ValueKey<String>('meet-room-mira-notice-details')),
    );
    await tester.pumpAndSettle();
    expect(find.text('Mira in this meeting'), findsOneWidget);
    expect(
      find.textContaining(
        "which can include other participants' messages, to Google Gemini",
      ),
      findsOneWidget,
    );
    expect(
      find.textContaining(
        'Only the person who asks needs to allow sharing with Google Gemini.',
      ),
      findsOneWidget,
    );
  });

  test('replayed room chat leaves the latest Mira line in effect', () {
    final status = MeetRoomMiraStatus()
      ..apply(_miraLine('mira.on', by: 'Lan', id: 'm1'))
      ..apply(_miraLine('mira.off', id: 'm2'))
      ..apply(_miraLine('mira.on', by: 'Minh', id: 'm3'));
    expect(status.active, isTrue);
    expect(status.acceptorName, 'Minh');
    expect(status.apply(_miraLine('mira.off', id: 'm4')), isTrue);
    expect(status.active, isFalse);
  });

  test('a reconnect replay of older Mira lines keeps the latest state', () {
    final on = _miraLine('mira.on', by: 'Lan', id: 'm1');
    final off = _miraLine('mira.off', id: 'm2');
    final status = MeetRoomMiraStatus()
      ..apply(on)
      ..apply(off);
    expect(status.apply(on), isFalse);
    expect(status.apply(off), isFalse);
    expect(status.active, isFalse);
  });

  test('a room end forgets applied lines for the next room', () {
    final on = _miraLine('mira.on', by: 'Lan', id: 'm1');
    final status = MeetRoomMiraStatus()
      ..apply(on)
      ..reset();
    expect(status.active, isFalse);
    expect(status.apply(on), isTrue);
  });

  test('ignores a participant message that imitates a Mira line', () {
    final status = MeetRoomMiraStatus();
    final forged = {..._miraLine('mira.on', by: 'Lan'), 'assistant': false};
    expect(status.apply(forged), isFalse);
    expect(status.active, isFalse);
  });
}
