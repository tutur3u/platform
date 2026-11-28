import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/kit/illustration/app_illustration.dart';
import 'package:mobile/features/notifications/cubit/notifications_cubit.dart';
import 'package:mobile/features/notifications/widgets/notifications_feed_list.dart';

import '../../../helpers/pump_app.dart';

Widget _host() => sorbetTestApp(
  brightness: Brightness.dark,
  home: Scaffold(
    body: NotificationsFeedList(
      tab: NotificationsTab.inbox,
      feed: const NotificationFeedState(status: NotificationFeedStatus.loaded),
      onRefresh: () async {},
      onLoadMore: () async {},
      itemBuilder: (_) => const SizedBox.shrink(),
      now: DateTime(2026, 11, 19, 10),
    ),
  ),
);

void main() {
  const title = "You're all caught up";

  // USER feedback (2026-11-29): the animated illustration made the empty
  // inbox feel bloated. It is a small icon tile and one line now.
  testWidgets('the all-caught-up state is a calm icon tile and title', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    await tester.pumpWidget(_host());
    await tester.pump();

    expect(find.byType(AppIllustration), findsNothing);
    final tile = find.descendant(
      of: find.byKey(const ValueKey('notifications-empty')),
      matching: find.byType(AppIconTile),
    );
    expect(tile, findsOneWidget);
    expect(tester.getSize(tile).height, lessThanOrEqualTo(56));
    expect(find.text(title), findsOneWidget);
    expect(find.bySemanticsLabel(title), findsOneWidget);
    expect(tester.binding.hasScheduledFrame, isFalse);
    semantics.dispose();
  });
}
