import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/layout/page_insets.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/view/custom_navigation_bar.dart';
import 'package:mobile/features/shell/view/floating_shell_dock.dart';
import 'package:mobile/features/shell/view/shell_dock_nav_icon.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/shell/view/shell_navigation_rail.dart';

import 'shell_rail_harness.dart';

// Just below web's md breakpoint (768dp), so portrait keeps the dock.
const _portrait = Size(760, 1180);
const _landscape = Size(1180, 820);

final Finder _routedProbe = find.byWidgetPredicate(
  (widget) => widget is MountProbe && widget.label == Routes.inventorySales,
);

/// Visits the Assistant root tab (kept mounted offstage by the shell), then
/// opens a mini-app route, so tests can check both survive layout changes.
Future<RailShell> _pumpWithVisitedRootTab(
  WidgetTester tester,
  List<String> mounts,
) async {
  final shell = await pumpRailShell(
    tester,
    Routes.assistant,
    assistantPage: (_) => MountProbe(label: 'assistant', mounts: mounts),
    page: (route) => MountProbe(label: route, mounts: mounts),
  );
  shell.router.go(Routes.inventorySales);
  await settleShell(tester);
  return shell;
}

void main() {
  setUp(mockShellBackChannel);

  testWidgets('rotating across the rail breakpoint keeps root tab state', (
    tester,
  ) async {
    useShellWindow(tester, _portrait);
    final mounts = <String>[];
    await pumpRailShell(
      tester,
      Routes.assistant,
      assistantPage: (_) => MountProbe(label: 'assistant', mounts: mounts),
    );
    expect(find.byType(ShellNavigationRail), findsNothing);
    final probe = tester.state(find.byType(MountProbe));
    final dock = tester.state(find.byType(FloatingShellDock));

    for (final size in [_landscape, _portrait, _landscape]) {
      await resizeShellWindow(tester, size);
      final rail = shellNavigationModeFor(size) == ShellNavigationMode.rail;
      expect(find.byType(ShellNavigationRail), rail ? findsOne : findsNothing);
      expect(tester.state(find.byType(MountProbe)), same(probe));
      expect(tester.state(find.byType(FloatingShellDock)), same(dock));
    }
    expect(mounts, ['assistant']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('resizing a desktop window keeps root tab and page state', (
    tester,
  ) async {
    useShellWindow(tester, const Size(900, 700));
    final mounts = <String>[];
    final shell = await _pumpWithVisitedRootTab(tester, mounts);
    expect(find.byType(ShellNavigationRail), findsOneWidget);
    final probe = tester.state(_routedProbe);
    final dock = tester.state(find.byType(FloatingShellDock));
    // Width below 768, then shortest side below 600, then back to the rail.
    for (final size in [
      const Size(760, 700),
      const Size(1000, 560),
      const Size(1000, 700),
    ]) {
      await resizeShellWindow(tester, size);
      expect(tester.state(_routedProbe), same(probe));
      expect(tester.state(find.byType(FloatingShellDock)), same(dock));
    }
    expect(find.byType(ShellNavigationRail), findsOneWidget);
    // The offstage Assistant root tab survives too, not just the routed page.
    expect(mounts, ['assistant', Routes.inventorySales]);
    expect(shell.path, Routes.inventorySales);
  });

  testWidgets('immersive toggles in rail mode keep root tab and page state', (
    tester,
  ) async {
    useShellWindow(tester, _landscape);
    final mounts = <String>[];
    final shell = await _pumpWithVisitedRootTab(tester, mounts);
    final probe = tester.state(_routedProbe);

    shell.actions.register(
      registrationId: 'immersive-video',
      ownerId: 'immersive-video',
      locations: const {Routes.inventorySales},
      actions: const [],
      immersive: true,
    );
    await settleShell(tester);
    expect(find.byType(ShellNavigationRail), findsNothing);
    expect(tester.state(_routedProbe), same(probe));

    shell.actions.unregister('immersive-video');
    await settleShell(tester);
    expect(find.byType(ShellNavigationRail), findsOneWidget);
    expect(tester.state(_routedProbe), same(probe));
    expect(mounts, ['assistant', Routes.inventorySales]);
  });

  testWidgets('rail-mode pages reserve dock clearance only for dock content', (
    tester,
  ) async {
    useShellWindow(tester, _landscape);
    final bottoms = <double>[];
    final shell = await pumpRailShell(
      tester,
      Routes.inventorySales,
      page: (route) => Builder(
        builder: (context) {
          bottoms.add(MediaQuery.paddingOf(context).bottom);
          return const SizedBox.expand();
        },
      ),
    );
    expect(bottoms.last, 0);

    shell.actions.register(
      registrationId: 'sales-create',
      ownerId: 'sales-create',
      locations: const {Routes.inventorySales},
      actions: [
        ShellActionSpec(
          id: 'sales-create',
          icon: Icons.add,
          tooltip: 'Create',
          inDock: true,
          onPressed: () {},
        ),
      ],
    );
    await settleShell(tester);
    expect(bottoms.last, greaterThan(0));

    shell.actions.unregister('sales-create');
    await settleShell(tester);
    expect(
      find.byKey(const ValueKey('persistent-shell-dock-material')),
      findsNothing,
    );
    shell.router.go(Routes.assistant);
    await settleShell(tester);
    final root = tester.element(find.text('assistant'));
    expect(MediaQuery.paddingOf(root).bottom, 0);
  });

  testWidgets('phones keep dock clearance with or without dock actions', (
    tester,
  ) async {
    useShellWindow(tester, const Size(390, 844));
    final bottoms = <double>[];
    await pumpRailShell(
      tester,
      Routes.inventorySales,
      page: (route) => Builder(
        builder: (context) {
          bottoms.add(MediaQuery.paddingOf(context).bottom);
          return const SizedBox.expand();
        },
      ),
    );
    expect(find.byType(MorphingNavigationBar), findsOneWidget);
    expect(bottoms.last, greaterThan(0));
  });

  for (final size in [const Size(390, 844), _landscape]) {
    testWidgets('Settings keeps injected Back at ${size.width}dp', (
      tester,
    ) async {
      useShellWindow(tester, size);
      final backEnabled = ValueNotifier(false);
      addTearDown(backEnabled.dispose);
      var exits = 0;
      final shell = await pumpRailShell(
        tester,
        Routes.settings,
        page: (route) => ValueListenableBuilder<bool>(
          valueListenable: backEnabled,
          builder: (context, enabled, _) => ShellMiniNav(
            ownerId: 'settings-back-test',
            locations: const {Routes.settings},
            items: [
              ShellMiniNavItemSpec(
                id: 'back',
                icon: Icons.chevron_left,
                label: 'Back',
                enabled: enabled,
                onPressed: () => exits++,
              ),
            ],
          ),
        ),
      );

      final back = find.byKey(const ValueKey('shell-dock-back'));
      expect(back, findsOneWidget);
      expect(find.byType(MorphingNavigationBar), findsNothing);
      await tester.tap(back, warnIfMissed: false);
      expect(exits, 0);
      expect(shell.path, Routes.settings);

      backEnabled.value = true;
      await settleShell(tester);
      await tester.longPress(back);
      await settleShell(tester);
      expect(exits, 0);
      expect(shell.path, Routes.settings);
      await tester.tap(back);
      expect(exits, 1);
      expect(shell.path, Routes.settings);
    });
  }

  testWidgets('plain phone Settings keeps only Back in the dock', (
    tester,
  ) async {
    useShellWindow(tester, const Size(390, 844));
    await pumpRailShell(tester, Routes.settings);
    expect(find.byKey(const ValueKey('shell-dock-back')), findsOneWidget);
    expect(find.byType(MorphingNavigationBar), findsNothing);
  });

  testWidgets('dropdown navigation glyph fits the icon and chevron', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Center(
          child: ShellDockNavIcon(
            icon: Icons.more_horiz,
            label: 'More',
            dropdown: true,
          ),
        ),
      ),
    );
    final glyph = tester.getRect(find.byType(ShellDockNavIcon));
    final chevron = tester.getRect(find.byIcon(Icons.expand_more));
    expect(glyph.width, ShellDockMetrics.dropdownGlyphWidth);
    expect(chevron.right, lessThanOrEqualTo(glyph.right));
    expect(tester.takeException(), isNull);
  });

  testWidgets('plain Settings exposes Back in the rail', (tester) async {
    useShellWindow(tester, _landscape);
    await pumpRailShell(tester, Routes.settingsAppearance);
    final rail = find.byType(ShellNavigationRail);
    expect(
      find.descendant(
        of: rail,
        matching: find.byKey(const ValueKey('shell-dock-back')),
      ),
      findsOneWidget,
    );
    expect(
      tester.widget<ShellNavigationRail>(rail).items.map((item) => item.key),
      // Apps opens from the brand switcher and Notifications from the
      // account menu, as on web.
      [const ValueKey('home'), const ValueKey('assistant')],
    );
  });

  testWidgets('right-to-left shells put the rail on the leading edge', (
    tester,
  ) async {
    useShellWindow(tester, _landscape);
    final shell = await pumpRailShell(
      tester,
      Routes.apps,
      textDirection: TextDirection.rtl,
    );
    shell.router.go(Routes.inventorySales);
    await settleShell(tester);
    final rail = tester.getRect(
      find.byKey(const ValueKey('shell-navigation-rail')),
    );
    // The full-height rail sits flush with the leading (right) edge.
    expect(rail.right, closeTo(_landscape.width, 0.5));
    final page = tester.getRect(find.text(Routes.inventorySales));
    expect(page.right, lessThan(rail.left));

    await tester.tap(find.bySemanticsLabel('Back'));
    await settleShell(tester);
    expect(shell.path, Routes.apps);
    expect(tester.takeException(), isNull);
  });

  testWidgets('rail labels appear on long press and pointer hover', (
    tester,
  ) async {
    useShellWindow(tester, _landscape);
    final shell = await pumpRailShell(tester, Routes.apps);
    shell.router.go(Routes.inventorySales);
    await settleShell(tester);
    final l10n = shellL10n(tester);
    final destination = railItem(l10n.inventoryProductsLabel);
    final tooltip = find.descendant(
      of: find.byType(ShellNavigationRail),
      matching: find.byWidgetPredicate(
        (widget) =>
            widget is Tooltip && widget.message == l10n.inventoryProductsLabel,
      ),
    );
    expect(tooltip, findsOneWidget);
    expect(
      tester.widget<Tooltip>(tooltip).triggerMode,
      TooltipTriggerMode.longPress,
    );

    await tester.longPress(destination);
    await settleShell(tester);
    expect(find.text(l10n.inventoryProductsLabel), findsOneWidget);
    Tooltip.dismissAllToolTips();
    await settleShell(tester);
    expect(find.text(l10n.inventoryProductsLabel), findsNothing);

    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    addTearDown(mouse.removePointer);
    await mouse.addPointer(location: Offset.zero);
    await mouse.moveTo(tester.getCenter(destination));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text(l10n.inventoryProductsLabel), findsOneWidget);
    await mouse.moveTo(Offset.zero);
    await tester.pump(const Duration(seconds: 2));
    await settleShell(tester);
  });
}
