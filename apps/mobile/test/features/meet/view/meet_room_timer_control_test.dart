import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/theme/sorbet/sorbet_preferences.dart';
import 'package:mobile/features/meet/data/meet_call_controller.dart';
import 'package:mobile/features/meet/view/meet_room_content_header.dart';
import 'package:mobile/features/meet/view/meet_room_timer_control.dart';
import 'package:mobile/features/meet/view/meet_time_format.dart';
import 'package:mobile/l10n/gen/app_localizations.dart';

import '../../../helpers/design_render_harness.dart';
import '../../../helpers/pump_app.dart';

Future<void> _captureBoundary(
  WidgetTester tester,
  GlobalKey key,
  String outPath,
) async {
  await tester.runAsync(() async {
    final boundary =
        key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: 2);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    final file = File(outPath);
    await file.parent.create(recursive: true);
    await file.writeAsBytes(bytes!.buffer.asUint8List());
    image.dispose();
  });
}

void main() {
  final fixedNow = DateTime.utc(2026, 12, 16, 10);

  group('meet_time_format policy', () {
    test(
      'hides timer at 60:00, reveals at 59:59, and stays hidden for unlimited',
      () {
        expect(meetRoomTimerRevealThreshold, const Duration(hours: 1));

        final at60 = resolveMeetRoomTimerState(
          deadline: fixedNow.add(const Duration(hours: 1)),
          startedAt: fixedNow,
          now: fixedNow,
        );
        expect(at60.kind, MeetRoomTimerKind.hidden);
        expect(at60.isTimerVisible, isFalse);
        expect(
          formatMeetRemainingTime(
            fixedNow.add(const Duration(hours: 1)),
            now: fixedNow,
          ),
          isNull,
        );

        final at5959 = resolveMeetRoomTimerState(
          deadline: fixedNow.add(const Duration(minutes: 59, seconds: 59)),
          startedAt: fixedNow,
          now: fixedNow,
        );
        expect(at5959.kind, MeetRoomTimerKind.visible);
        expect(at5959.isTimerVisible, isTrue);
        expect(at5959.urgency, MeetRoomTimerUrgency.normal);
        expect(
          formatMeetRemainingTime(
            fixedNow.add(const Duration(minutes: 59, seconds: 59)),
            now: fixedNow,
          ),
          '59:59',
        );

        final unlimited = resolveMeetRoomTimerState(
          deadline: null,
          startedAt: fixedNow,
          now: fixedNow,
        );
        expect(unlimited.kind, MeetRoomTimerKind.unlimited);
        expect(unlimited.isTimerVisible, isFalse);
        expect(formatMeetRemainingTime(null, now: fixedNow), isNull);
      },
    );

    test('applies warning at <=5m and critical at <=1m and announces once', () {
      final announced = <MeetRoomTimerAnnouncement>{};
      final hidden = resolveMeetRoomTimerState(
        deadline: fixedNow.add(const Duration(hours: 1)),
        startedAt: fixedNow,
        now: fixedNow,
      );
      final normal = resolveMeetRoomTimerState(
        deadline: fixedNow.add(const Duration(minutes: 59, seconds: 59)),
        startedAt: fixedNow,
        now: fixedNow,
      );
      final warning = resolveMeetRoomTimerState(
        deadline: fixedNow.add(const Duration(minutes: 5)),
        startedAt: fixedNow,
        now: fixedNow,
      );
      final critical = resolveMeetRoomTimerState(
        deadline: fixedNow.add(const Duration(minutes: 1)),
        startedAt: fixedNow,
        now: fixedNow,
      );

      expect(warning.urgency, MeetRoomTimerUrgency.warning);
      expect(critical.urgency, MeetRoomTimerUrgency.critical);

      expect(
        nextMeetRoomTimerAnnouncement(hidden, normal, announced),
        MeetRoomTimerAnnouncement.revealed,
      );
      announced.add(MeetRoomTimerAnnouncement.revealed);
      expect(nextMeetRoomTimerAnnouncement(hidden, normal, announced), isNull);

      expect(
        nextMeetRoomTimerAnnouncement(normal, warning, announced),
        MeetRoomTimerAnnouncement.warning,
      );
      announced.add(MeetRoomTimerAnnouncement.warning);
      expect(
        nextMeetRoomTimerAnnouncement(warning, warning, announced),
        isNull,
      );

      expect(
        nextMeetRoomTimerAnnouncement(warning, critical, announced),
        MeetRoomTimerAnnouncement.critical,
      );
      announced.add(MeetRoomTimerAnnouncement.critical);
      expect(
        nextMeetRoomTimerAnnouncement(critical, critical, announced),
        isNull,
      );
    });

    test('formats duration limits and upgrade hint relevance', () {
      expect(formatMeetLimitDuration(7200), (unit: 'hours', value: 2));
      expect(formatMeetLimitDuration(36000), (unit: 'hours', value: 10));
      expect(formatMeetLimitDuration(86400), (unit: 'days', value: 1));
      expect(formatMeetLimitDuration(null), isNull);
      expect(shouldShowMeetUpgradeHint('FREE'), isTrue);
      expect(shouldShowMeetUpgradeHint('PRO'), isFalse);
      expect(shouldShowMeetUpgradeHint('ENTERPRISE'), isFalse);
    });

    test('plan hint never suggests an upgrade on Apple store platforms', () {
      final l10n = lookupAppLocalizations(const Locale('en'));
      for (final platform in [TargetPlatform.iOS, TargetPlatform.macOS]) {
        expect(
          meetPlanHintText(l10n, platform: platform),
          l10n.meetTimePlanUpgradeHintApple,
        );
      }
      expect(
        meetPlanHintText(l10n, platform: TargetPlatform.android),
        l10n.meetTimePlanUpgradeHint,
      );
    });
  });

  group('MeetRoomTimerControl widget', () {
    testWidgets(
      'hides countdown at 60:00 and tier from chrome, opens popover on tap',
      (tester) async {
        await tester.pumpWidget(
          sorbetTestApp(
            sorbet: const SorbetTheme(),
            home: Scaffold(
              body: Align(
                alignment: Alignment.topRight,
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: MeetRoomTimerControl(
                    expiresAt: fixedNow.add(const Duration(hours: 1)),
                    maxRoomDurationSeconds: 7200,
                    workspaceTier: 'FREE',
                    workspaceName: 'Acme',
                    now: fixedNow,
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.byKey(MeetRoomTimerControl.triggerKey), findsOneWidget);
        expect(find.byKey(MeetRoomTimerControl.readoutKey), findsNothing);
        expect(find.byKey(MeetRoomTimerControl.tierPillKey), findsNothing);

        await tester.tap(find.byKey(MeetRoomTimerControl.triggerKey));
        await tester.pumpAndSettle();

        expect(find.byKey(MeetRoomTimerControl.popoverKey), findsOneWidget);
        expect(find.byKey(MeetRoomTimerControl.tierPillKey), findsOneWidget);
        expect(find.text('FREE'), findsOneWidget);
        expect(find.text('2 hours'), findsOneWidget);
        expect(find.byKey(MeetRoomTimerControl.upgradeHintKey), findsOneWidget);
        expect(
          find.text('Upgrade your plan for longer meetings and AI features.'),
          findsOneWidget,
        );

        // Escape dismisses the popover cleanly.
        await tester.sendKeyEvent(LogicalKeyboardKey.escape);
        await tester.pumpAndSettle();
        expect(find.byKey(MeetRoomTimerControl.popoverKey), findsNothing);
      },
    );

    testWidgets('states the current access instead of an upgrade on iOS', (
      tester,
    ) async {
      await tester.pumpWidget(
        sorbetTestApp(
          sorbet: const SorbetTheme(),
          home: Scaffold(
            body: Align(
              alignment: Alignment.topRight,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: MeetRoomTimerControl(
                  expiresAt: fixedNow.add(const Duration(hours: 1)),
                  maxRoomDurationSeconds: 7200,
                  workspaceTier: 'FREE',
                  workspaceName: 'Acme',
                  now: fixedNow,
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(MeetRoomTimerControl.triggerKey));
      await tester.pumpAndSettle();

      expect(find.byKey(MeetRoomTimerControl.upgradeHintKey), findsOneWidget);
      expect(
        find.text(
          "Longer meetings and AI features aren't included with your "
          'current access.',
        ),
        findsOneWidget,
      );
      expect(find.textContaining('Upgrade'), findsNothing);
    }, variant: TargetPlatformVariant.only(TargetPlatform.iOS));

    testWidgets(
      'shows 59:59 countdown when below 1 hour and omits upgrade hint on PRO',
      (tester) async {
        await tester.pumpWidget(
          sorbetTestApp(
            sorbet: const SorbetTheme(),
            brightness: Brightness.dark,
            home: Scaffold(
              body: Align(
                alignment: Alignment.topRight,
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: MeetRoomTimerControl(
                    expiresAt: fixedNow.add(
                      const Duration(minutes: 59, seconds: 59),
                    ),
                    maxRoomDurationSeconds: 86400,
                    workspaceTier: 'PRO',
                    workspaceName: 'Tuturuuu',
                    now: fixedNow,
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.byKey(MeetRoomTimerControl.readoutKey), findsOneWidget);
        expect(find.text('59:59'), findsOneWidget);
        expect(find.byKey(MeetRoomTimerControl.tierPillKey), findsNothing);

        await tester.tap(find.byKey(MeetRoomTimerControl.triggerKey));
        await tester.pumpAndSettle();

        expect(find.byKey(MeetRoomTimerControl.tierPillKey), findsOneWidget);
        expect(find.text('PRO'), findsOneWidget);
        expect(find.text('1 day'), findsOneWidget);
        expect(find.byKey(MeetRoomTimerControl.upgradeHintKey), findsNothing);
      },
    );

    testWidgets(
      'never shows countdown for unlimited room while keeping popover',
      (tester) async {
        await tester.pumpWidget(
          sorbetTestApp(
            sorbet: const SorbetTheme(),
            home: Scaffold(
              body: Align(
                alignment: Alignment.topRight,
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: MeetRoomTimerControl(
                    expiresAt: null,
                    workspaceTier: 'ENTERPRISE',
                    workspaceName: 'Tuturuuu',
                    now: fixedNow,
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.byKey(MeetRoomTimerControl.triggerKey), findsOneWidget);
        expect(find.byKey(MeetRoomTimerControl.readoutKey), findsNothing);

        await tester.tap(find.byKey(MeetRoomTimerControl.triggerKey));
        await tester.pumpAndSettle();

        expect(find.text('ENTERPRISE'), findsOneWidget);
        expect(find.text('No time limit'), findsOneWidget);
        expect(find.text('Unlimited'), findsOneWidget);
      },
    );
  });

  group('MeetRoomContentHeader Sorbet captures', () {
    final captureDir = Platform.environment['DESIGN_RENDER_DIR'];

    setUpAll(() async {
      await DesignRender.loadFonts();
    });

    final scenarios = <(String, Duration?, bool, Brightness)>[
      ('gt1h', const Duration(hours: 1, minutes: 45), false, Brightness.light),
      ('lt1h', const Duration(minutes: 42), false, Brightness.light),
      (
        'lt5m',
        const Duration(minutes: 4, seconds: 15),
        false,
        Brightness.light,
      ),
      ('popover', const Duration(minutes: 42), true, Brightness.light),
      (
        'gt1h-dark',
        const Duration(hours: 1, minutes: 45),
        false,
        Brightness.dark,
      ),
      (
        'lt5m-dark',
        const Duration(minutes: 4, seconds: 15),
        false,
        Brightness.dark,
      ),
      (
        'popover-dark',
        const Duration(hours: 1, minutes: 45),
        true,
        Brightness.dark,
      ),
    ];

    for (final device in <(String, Size)>[
      ('phone', const Size(390, 420)),
      ('desktop', const Size(1280, 420)),
    ]) {
      for (final (name, offset, openPopover, brightness) in scenarios) {
        testWidgets('renders ${device.$1} $name', (tester) async {
          DesignRender.setSize(tester, device.$2);
          final call = MeetCallController(workspaceId: 'ws-1', meetingId: 'm-1')
            ..title = 'Weekly Product Sync'
            ..roomExpiresAt = offset == null ? null : fixedNow.add(offset)
            ..maxRoomDurationSeconds = 7200;
          addTearDown(call.dispose);

          final boundaryKey = GlobalKey();
          await tester.pumpWidget(
            sorbetTestApp(
              sorbet: const SorbetTheme(),
              brightness: brightness,
              boundaryKey: boundaryKey,
              home: Scaffold(
                body: Column(
                  children: [
                    MeetRoomContentHeader(
                      call: call,
                      joinRequested: true,
                      onLeave: () {},
                      workspaceTier: 'FREE',
                      workspaceName: 'Tuturuuu',
                      now: fixedNow,
                    ),
                  ],
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();

          if (openPopover) {
            await tester.tap(find.byKey(MeetRoomTimerControl.triggerKey));
            await tester.pumpAndSettle();
            expect(find.byKey(MeetRoomTimerControl.popoverKey), findsOneWidget);
          }

          if (captureDir != null) {
            await _captureBoundary(
              tester,
              boundaryKey,
              '$captureDir/flutter-${device.$1}-$name.png',
            );
          }
        });
      }
    }
  });
}
