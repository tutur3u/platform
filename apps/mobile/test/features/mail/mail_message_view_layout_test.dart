import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/mail/view/mail_action_bar.dart';
import 'package:mobile/features/mail/view/mail_reader.dart';
import 'package:mobile/features/mail/view/mail_settings_page.dart';
import 'package:mobile/features/shell/view/shell_dock_surface.dart';
import 'package:mobile/l10n/l10n.dart';

import '../../helpers/design_render_harness.dart';
import 'mail_message_view_harness.dart';
import 'mail_preview_harness.dart';

const _sizes = {
  'small-phone': Size(320, 568),
  'phone': Size(390, 844),
  'large-phone': Size(430, 932),
  'landscape-phone': Size(844, 390),
  'tablet': Size(820, 1180),
  'desktop': Size(1440, 900),
};

/// Controls on screen named [label], by tooltip or by visible button text,
/// counted once per place.
Set<Offset> _places(WidgetTester tester, String label) {
  final places = <Offset>{};
  for (final element in [
    ...find.byTooltip(label).hitTestable().evaluate(),
    ...find.text(label).hitTestable().evaluate(),
  ]) {
    final box = element.renderObject! as RenderBox;
    final center = box.localToGlobal(box.size.center(Offset.zero));
    if (!places.any((place) => (place - center).distance < 40)) {
      places.add(center);
    }
  }
  return places;
}

Finder get _scroll => find
    .descendant(of: find.byType(MailReader), matching: find.byType(ListView))
    .first;

/// The fade behind the bar.
Finder get _fade => find.byWidgetPredicate(
  (widget) => widget is ShellDockFade && widget.color == null,
);

/// The floating bar that holds Archive: the shell's dock or Mail's own bar.
Rect _barRect(WidgetTester tester) {
  final own = find.byKey(const ValueKey('mail-reader-bar'));
  return tester.getRect(
    own.evaluate().isNotEmpty ? own : find.byType(ShellDockSurface).last,
  );
}

void main() {
  setUpAll(loadMessageViewFonts);

  for (final MapEntry(key: name, value: size) in _sizes.entries) {
    testWidgets(
      '$name: every command has one home, Archive in the bottom bar',
      (tester) async {
        await pumpMessageView(tester, size: size);
        final l10n = tester.element(find.byType(MailReader)).l10n;
        final commands = [
          l10n.mailArchive,
          l10n.mailReply,
          l10n.mailReplyAll,
          l10n.mailForward,
          l10n.mailLabels,
          l10n.mailMarkUnread,
          l10n.mailStar,
          l10n.commonDelete,
        ];
        // Beside a sidebar only the reader counts: Archive names a folder
        // there too.
        final left = tester.getRect(find.byType(MailReader)).left;
        Set<Offset> inReader(String label) => {
          for (final place in _places(tester, label))
            if (place.dx >= left - 1) place,
        };
        final onPage = {for (final c in commands) c: inReader(c).length};

        final archive = inReader(l10n.mailArchive);
        expect(archive, hasLength(1));
        expect(
          archive.single.dy,
          greaterThan(size.height - 130),
          reason: 'Archive belongs in the bottom bar',
        );
        expect(onPage[l10n.mailReply], 1);

        final more = find.byTooltip(l10n.commonMoreOptions).hitTestable();
        final dockMore = find.byKey(const ValueKey('shell-dock-group-more'));
        await tester.tap(dockMore.evaluate().isNotEmpty ? dockMore : more.last);
        await settleMail(tester);
        final sheet = find.byWidgetPredicate(
          (widget) =>
              widget.runtimeType.toString() == 'AppSheetScaffold' ||
              widget.runtimeType.toString().startsWith('AppActionSheet'),
        );
        for (final command in commands) {
          final inSheet = find
              .descendant(of: sheet.first, matching: find.text(command))
              .evaluate()
              .length;
          expect(
            onPage[command]! + inSheet,
            1,
            reason: '$command must appear exactly once',
          );
        }
        expect(tester.takeException(), isNull);
        await drain(tester);
      },
    );

    testWidgets('$name: the message scrolls full height behind the bar', (
      tester,
    ) async {
      await pumpMessageView(tester, size: size);
      final list = tester.getRect(_scroll);
      expect(list.bottom, closeTo(size.height, 0.5));

      for (var i = 0; i < 12; i++) {
        await tester.drag(_scroll, const Offset(0, -600));
        await tester.pump(const Duration(milliseconds: 50));
      }
      await settleMail(tester);
      final body = tester.getRect(
        find.textContaining(messageViewLastLine).last,
      );
      // The card ends with the last line, link or button of any email,
      // plain text or HTML.
      final card = tester.getRect(
        find.byKey(const ValueKey('mail-message-message-thread-0')),
      );
      final fade = tester.getRect(_fade);
      expect(
        fade.top + ShellDockFade.textFadeHeight,
        lessThanOrEqualTo(_barRect(tester).top + 0.5),
        reason: 'text is gone before it reaches the buttons',
      );
      expect(fade.bottom, closeTo(size.height, 0.5));
      for (final end in [body.bottom, card.bottom]) {
        expect(
          end,
          lessThanOrEqualTo(fade.top),
          reason: 'the end of the message must clear the bar and its fade',
        );
      }
      expect(tester.takeException(), isNull);
      await drain(tester);
    });
  }

  testWidgets('landscape-phone: one compact bar inside the message pane', (
    tester,
  ) async {
    await pumpMessageView(tester, size: _sizes['landscape-phone']!);
    final reader = tester.getRect(find.byType(MailReader));
    final own = find.byKey(const ValueKey('mail-reader-bar'));
    final bar = tester.getRect(own);
    expect(reader.left, greaterThan(200), reason: 'the list stays beside it');
    expect(bar.left, greaterThanOrEqualTo(reader.left));
    expect(bar.right, lessThanOrEqualTo(reader.right));
    expect(bar.height, lessThanOrEqualTo(56));
    expect(
      find.descendant(of: own, matching: find.byType(Text)),
      findsNothing,
      reason: 'icons only',
    );
    expect(find.byType(ShellDockSurface).hitTestable(), findsNothing);

    // Closing the message brings the shell's dock back.
    await tester.tap(find.byKey(const ValueKey('mail-reader-close')));
    await settleMail(tester);
    expect(find.byType(MailReader), findsNothing);
    expect(find.byType(ShellDockSurface).hitTestable(), findsWidgets);
    await drain(tester);
  });

  testWidgets('landscape-phone: message and bar stay clear of the notch', (
    tester,
  ) async {
    final size = _sizes['landscape-phone']!;
    await pumpMessageView(tester, size: size);
    final reader = tester.getRect(find.byType(MailReader));
    final message = tester.getRect(
      find.byKey(const ValueKey('mail-message-message-thread-0')),
    );
    expect(message.right, lessThanOrEqualTo(size.width - 47));
    // The list covers the other side, so no room is lost beside it.
    expect(message.left, reader.left);
    expect(_barRect(tester).right, lessThanOrEqualTo(size.width - 47));
    await drain(tester);
  });

  testWidgets('landscape-phone: Mail settings gets the dock it saves from', (
    tester,
  ) async {
    await pumpMessageView(tester, size: _sizes['landscape-phone']!);
    expect(find.byType(ShellDockSurface).hitTestable(), findsNothing);
    final l10n = tester.element(find.byType(MailReader)).l10n;
    await tester.tap(find.byTooltip(l10n.mailSettings).hitTestable());
    await settleMail(tester);
    expect(find.byType(MailSettingsPage), findsOneWidget);
    expect(find.byTooltip(l10n.commonSave).hitTestable(), findsOneWidget);
    await tester.tap(find.byTooltip(l10n.navBack).hitTestable().first);
    await settleMail(tester);
    expect(find.byType(MailSettingsPage), findsNothing);
    expect(find.byType(MailReader), findsOneWidget);
    expect(find.byType(ShellDockSurface).hitTestable(), findsNothing);
    await drain(tester);
  });

  for (final name in ['phone', 'landscape-phone']) {
    testWidgets('$name: the Undo notice leaves the next message its bar', (
      tester,
    ) async {
      await pumpMessageView(tester, size: _sizes[name]!);
      final l10n = tester.element(find.byType(MailReader)).l10n;
      await tester.tap(find.byTooltip(l10n.mailArchive).hitTestable().last);
      await settleMail(tester);
      expect(find.byType(MailReader), findsOneWidget);
      final undo = find.text(l10n.mailSwipeUndo).hitTestable();
      expect(undo, findsOneWidget);
      final notice = tester.getRect(
        find.ancestor(of: undo, matching: find.byType(Material)).at(1),
      );
      expect(notice.overlaps(_barRect(tester)), isFalse);
      await drain(tester);
    });
  }

  for (final locale in const [Locale('en'), Locale('vi')]) {
    testWidgets('$locale: every icon in the bar has a tooltip and a name', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      for (final name in ['landscape-phone', 'tablet', 'desktop']) {
        await pumpMessageView(tester, size: _sizes[name]!, locale: locale);
        final l10n = tester.element(find.byType(MailReader)).l10n;
        final buttons = find.descendant(
          of: find.byKey(const ValueKey('mail-reader-bar')),
          matching: find.byType(MailBarButton),
        );
        final labels = [
          for (final button in tester.widgetList<MailBarButton>(buttons))
            button.label,
        ];
        expect(
          labels,
          containsAll([
            l10n.mailArchive,
            l10n.mailReply,
            l10n.commonDelete,
            l10n.commonMoreOptions,
          ]),
        );
        for (final label in labels) {
          // With its shortcut, if any: "Reply (R)".
          final named = RegExp('^${RegExp.escape(label)}( \\(.*)?\$');
          expect(
            find.descendant(
              of: find.byKey(const ValueKey('mail-reader-bar')),
              matching: find.byTooltip(named),
            ),
            findsOneWidget,
            reason: '$name: $label needs a tooltip',
          );
          expect(
            find.bySemanticsLabel(named),
            findsWidgets,
            reason: '$name: $label needs a screen-reader name',
          );
        }
        await drain(tester);
      }
      semantics.dispose();
    });
  }

  for (final name in ['small-phone', 'phone', 'large-phone']) {
    testWidgets('$name: content is edge to edge and names the folder once', (
      tester,
    ) async {
      final size = _sizes[name]!;
      await pumpMessageView(tester, size: size);
      final message = tester.getRect(
        find.byKey(const ValueKey('mail-message-message-thread-0')),
      );
      expect(message.left, 0);
      expect(message.right, size.width);
      expect(find.text('Inbox').hitTestable(), findsOneWidget);
      expect(find.text('1 message'), findsNothing);
      expect(tester.takeException(), isNull);
      await drain(tester);
    });
  }

  for (final locale in const [Locale('en'), Locale('vi')]) {
    for (final scale in [1.0, 2.0, 3.0]) {
      testWidgets('$locale at ${scale}x text: 44dp targets, no overflow', (
        tester,
      ) async {
        for (final name in ['small-phone', 'desktop']) {
          await pumpMessageView(
            tester,
            size: _sizes[name]!,
            locale: locale,
            textScale: scale,
            attachment: true,
          );
          final l10n = tester.element(find.byType(MailReader)).l10n;
          for (final label in [l10n.mailArchive, l10n.mailReply]) {
            final target = find
                .bySemanticsLabel(RegExp('^${RegExp.escape(label)}'))
                .last;
            final size = tester.getSize(target);
            expect(size.height, greaterThanOrEqualTo(44), reason: label);
            expect(size.width, greaterThanOrEqualTo(44), reason: label);
          }
          expect(tester.takeException(), isNull);
          await drain(tester);
        }
      });
    }
  }

  for (final brightness in Brightness.values) {
    for (final name in ['phone', 'landscape-phone', 'tablet', 'desktop']) {
      testWidgets('renders $name ${brightness.name}', (tester) async {
        await pumpMessageView(
          tester,
          size: _sizes[name]!,
          brightness: brightness,
          attachment: true,
        );
        await DesignRender.capture(
          tester,
          'message-view/$name-${brightness.name}',
        );
        expect(tester.takeException(), isNull);
        await drain(tester);
      });
    }
  }
}
