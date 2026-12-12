import 'dart:ui' show PointerDeviceKind;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/theme/sorbet/sorbet_preferences.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/shell/view/shell_navigation_rail.dart';
import 'package:mobile/features/shell/view/shell_sidebar_workspace_switcher.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/features/workspace/widgets/workspace_avatar.dart';
import 'package:mobile/features/workspace/widgets/workspace_picker_body.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show User;

import '../../../helpers/design_render_harness.dart';
import '../../../helpers/fake_sidebar_preferences.dart';
import '../../../helpers/precache_images.dart';
import 'shell_rail_harness.dart';

const _user = User(
  id: 'sidebar-fixture',
  email: 'linh@example.test',
  appMetadata: {},
  userMetadata: {'display_name': 'Linh Tran'},
  aud: 'authenticated',
  createdAt: '',
);
const _studio = Workspace(id: 'studio', name: 'Sorbet Studio');
const _workspace = WorkspaceState(
  status: WorkspaceStatus.loaded,
  currentWorkspace: _studio,
  workspaces: [
    _studio,
    Workspace(id: 'sandbox', name: 'Sandbox'),
  ],
  hiddenModuleIds: ['drive'],
);

Finder _inRail(Finder finder) =>
    find.descendant(of: find.byType(ShellNavigationRail), matching: finder);

Future<RailShell> _pump(
  WidgetTester tester, {
  String location = Routes.apps,
  String mode = 'expanded',
  bool tablet = false,
  String language = 'en',
  Brightness brightness = Brightness.light,
}) async {
  debugDefaultTargetPlatformOverride = tablet
      ? TargetPlatform.iOS
      : TargetPlatform.macOS;
  addTearDown(() => debugDefaultTargetPlatformOverride = null);
  tester.platformDispatcher.localesTestValue = [Locale(language)];
  addTearDown(tester.platformDispatcher.clearLocalesTestValue);
  useShellWindow(
    tester,
    tablet ? const Size(834, 1194) : const Size(1440, 900),
  );
  return await pumpRailShell(
    tester,
    location,
    authState: const AuthState.authenticated(_user),
    workspaceState: _workspace,
    brightness: brightness,
    sorbet: const SorbetTheme(),
    sidebarBehavior: 'override:$mode',
    homePage: (_) => const SizedBox.shrink(),
    page: (route) => route == Routes.settings
        ? const Text(Routes.settings)
        : Builder(
            builder: (context) => Center(child: Text(context.l10n.navTasks)),
          ),
  );
}

void main() {
  useFakeSidebarPreferences();
  setUp(mockShellBackChannel);
  setUpAll(() => DesignRender.loadFonts(forGoldens: true));

  // RepaintBoundary captures are exported only with DESIGN_RENDER_DIR.
  for (final (device, tablet) in [('desktop', false), ('tablet', true)]) {
    for (final (language, brightness) in [
      ('en', Brightness.light),
      ('vi', Brightness.dark),
    ]) {
      for (final mode in ['expanded', 'collapsed']) {
        final name = '${device}_${mode}_${brightness.name}_$language';
        testWidgets(name, (tester) async {
          final shell = await _pump(
            tester,
            tablet: tablet,
            language: language,
            brightness: brightness,
            mode: mode,
          );
          final expanded = mode == 'expanded';
          final l10n = shellL10n(tester);
          expect(l10n.localeName, language);
          expect(
            tester.getSize(find.byType(ShellNavigationRail)).width,
            expanded ? 256 : 64,
          );
          final icon = _inRail(find.byIcon(LucideIcons.house));
          expect(tester.getCenter(icon).dx, closeTo(31.5, .01));
          expect(
            tester.getCenter(_inRail(find.byType(WorkspaceAvatar))).dx,
            closeTo(31.5, .01),
          );
          expect(
            tester.getCenter(_inRail(find.byType(Image)).first).dx,
            closeTo(31.5, .01),
          );
          expect(
            tester.getSize(railItem(l10n.navHome)).height,
            tablet ? 48 : 36,
          );
          expect(
            _inRail(find.text(l10n.navHome)),
            expanded ? findsOneWidget : findsNothing,
          );
          expect(find.byKey(const ValueKey('sidebar-app-drive')), findsNothing);
          expect(
            find.byKey(const ValueKey('sidebar-app-inventory')),
            findsNothing,
          );
          await precacheVisibleImages(tester);
          await captureRailShell(tester, name);
          await tester.tap(find.byKey(const ValueKey('sidebar-app-tasks')));
          await settleShell(tester);
          expect(shell.path, Routes.tasks);
          expect(railItem(l10n.navBack), findsOneWidget);
          expect(
            _inRail(find.byKey(shellSidebarWorkspaceSwitcherKey)),
            findsOneWidget,
          );
          expect(
            _inRail(find.text(l10n.navTasks.toUpperCase())),
            expanded ? findsOneWidget : findsNothing,
          );
          await precacheVisibleImages(tester);
          await captureRailShell(tester, '${name}_nested');
          await tester.tap(railItem(l10n.navBack));
          await settleShell(tester);
          expect(shell.path, Routes.apps);
          expect(tester.takeException(), isNull);
        });
      }
    }
  }

  testWidgets('groups, live visibility, logo and launcher use native routing', (
    tester,
  ) async {
    final shell = await _pump(tester);
    final l10n = shellL10n(tester);
    final group = _inRail(find.text(l10n.appsCategoryWork.toUpperCase()));
    final tasks = find.byKey(const ValueKey('sidebar-app-tasks'));
    await tester.tap(group);
    await settleShell(tester);
    expect(tasks, findsNothing);
    await tester.tap(group);
    await settleShell(tester);
    expect(tasks, findsOneWidget);
    final tabs = tester.element(tasks).read<AppTabCubit>();
    expect(find.byKey(const ValueKey('sidebar-app-timer')), findsOneWidget);
    await tabs.setAppHidden('timer', hidden: true);
    await settleShell(tester);
    expect(find.byKey(const ValueKey('sidebar-app-timer')), findsNothing);
    await tester.tap(find.byKey(const ValueKey('sidebar-brand-home')));
    await settleShell(tester);
    expect(shell.path, Routes.home);
    await tester.tap(find.byKey(const ValueKey('sidebar-app-launcher')));
    await settleShell(tester);
    expect(shell.path, Routes.apps);
    await tester.tap(find.byKey(const ValueKey('sidebar-settings')));
    await settleShell(tester);
    expect(find.text(Routes.settings), findsOneWidget);
  });

  testWidgets('edge toggle keeps the icon column in place', (tester) async {
    await _pump(tester);
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: const Offset(500, 200));
    addTearDown(mouse.removePointer);
    final home = _inRail(find.byIcon(LucideIcons.house));
    final center = tester.getCenter(home);
    await mouse.moveTo(center);
    await settleShell(tester);
    final toggle = find.byKey(const ValueKey('sidebar-edge-toggle'));
    await mouse.moveTo(tester.getCenter(toggle));
    await tester.tap(toggle);
    await settleShell(tester);
    expect(tester.getSize(find.byType(ShellNavigationRail)).width, 64);
    expect(tester.getCenter(home), center);
  });

  for (final mode in ['hover', 'minimal']) {
    testWidgets(
      '$mode touch reveal and outside dismissal keep the page in place',
      (tester) async {
        await _pump(
          tester,
          tablet: true,
          mode: mode,
          language: 'vi',
          brightness: Brightness.dark,
        );
        final body = find.byKey(const ValueKey('apps-screen'));
        final before = tester.getRect(body);
        final overlay = find.byKey(const ValueKey('shell-sidebar-overlay'));
        await tester.tap(
          find.byTooltip(shellL10n(tester).appearanceSidebarOpen),
        );
        await settleShell(tester);
        expect(overlay, findsOneWidget);
        expect(tester.getRect(body), before);
        await precacheVisibleImages(tester);
        await captureRailShell(tester, 'tablet_${mode}_dark_vi');
        await tester.tapAt(const Offset(600, 1000));
        await settleShell(tester);
        expect(overlay, findsNothing);
        expect(tester.getRect(body), before);
      },
    );
  }

  testWidgets(
    'large text keeps Back and Settings accessible on a short tablet',
    (tester) async {
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await _pump(tester, tablet: true, location: Routes.tasks, language: 'vi');
      await resizeShellWindow(tester, const Size(960, 600));
      expect(railItem(shellL10n(tester).navBack).hitTestable(), findsOneWidget);
      expect(
        find.byKey(const ValueKey('sidebar-settings')).hitTestable(),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('Cmd Shift K opens workspace search from a nested route', (
    tester,
  ) async {
    await _pump(tester, location: Routes.tasks);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyK);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    await settleShell(tester);
    expect(find.byKey(workspacePickerFilterKey), findsOneWidget);
    await captureRailShell(tester, 'desktop_workspace_search');
  });
}
