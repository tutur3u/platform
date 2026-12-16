import 'dart:ui' show PointerDeviceKind;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/theme/sorbet/sorbet_preferences.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/core/ui/overlays/show_app_sheet.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/settings/cubit/locale_cubit.dart';
import 'package:mobile/features/settings/cubit/theme_cubit.dart';
import 'package:mobile/features/shell/cubit/sidebar_behavior.dart';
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
  final settings = SettingsRepository();
  final theme = ThemeCubit(settingsRepository: settings);
  final locale = LocaleCubit(settingsRepository: settings);
  addTearDown(theme.close);
  addTearDown(locale.close);
  return await pumpRailShell(
    tester,
    location,
    authState: const AuthState.authenticated(_user),
    workspaceState: _workspace,
    theme: theme,
    locale: locale,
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
    testWidgets('$device nested menus stay anchored and dismiss cleanly', (
      tester,
    ) async {
      // Preserve actual menu shadows in the review captures.
      final shadows = debugDisableShadows;
      debugDisableShadows = false;
      addTearDown(() => debugDisableShadows = shadows);
      final shell = await _pump(
        tester,
        location: Routes.tasks,
        tablet: tablet,
        language: tablet ? 'vi' : 'en',
        brightness: tablet ? Brightness.dark : Brightness.light,
      );
      final l10n = shellL10n(tester);
      final rail = tester.getRect(find.byType(ShellNavigationRail));
      final window =
          Offset.zero &
          (tester.view.physicalSize / tester.view.devicePixelRatio);
      final outside = window.topRight + const Offset(-24, 160);
      Future<void> tap(Finder target) async {
        await tester.tap(target);
        await settleShell(tester);
      }

      Future<void> dismiss() async {
        if (tablet) {
          await tester.tapAt(outside);
        } else {
          await tester.sendKeyEvent(LogicalKeyboardKey.escape);
        }
        await settleShell(tester);
        expect(shell.path, Routes.tasks);
      }

      Future<void> capture(String name) async {
        await precacheVisibleImages(tester);
        await captureRailShell(tester, '${device}_$name');
      }

      void withinWindow(Finder target) {
        final rect = tester.getRect(target);
        expect(rect.intersect(window), rect);
      }

      final switcher = find.byKey(shellSidebarWorkspaceSwitcherKey);
      final filter = find.byKey(workspacePickerFilterKey);
      final workspaceFocus = Focus.of(
        tester.element(_inRail(find.byType(WorkspaceAvatar))),
      );
      if (!tablet) {
        workspaceFocus.requestFocus();
        await tester.pump();
        await tester.sendKeyEvent(LogicalKeyboardKey.enter);
        await settleShell(tester);
      } else {
        await tap(switcher);
      }
      withinWindow(filter);
      final picker = find.ancestor(
        of: filter,
        matching: find.byType(AppSheetSurface),
      );
      expect(tester.getSize(picker).width, 576);
      expect(tester.widget<AppSheetSurface>(picker).dialogRadius, 18);
      expect(tester.getCenter(filter).dx, closeTo(window.center.dx, 2));
      expect(tester.getSize(filter).height, tablet ? 48 : 44);
      for (final id in ['studio', 'sandbox']) {
        final row = find.byKey(workspacePickerRowKey(id));
        expect(tester.getSize(row).height, inInclusiveRange(48, 52));
      }
      final edit = find.descendant(
        of: filter,
        matching: find.byType(EditableText),
      );
      expect(tester.widget<EditableText>(edit).focusNode.hasFocus, !tablet);
      await capture('workspace');
      await tester.enterText(edit, 'sandbox');
      await settleShell(tester);
      expect(find.byKey(workspacePickerRowKey('sandbox')), findsOneWidget);
      expect(find.byKey(workspacePickerRowKey('studio')), findsNothing);
      await dismiss();
      expect(filter, findsNothing);
      if (!tablet) expect(workspaceFocus.hasFocus, isTrue);

      await tap(switcher);
      await tap(find.byKey(const ValueKey('workspace-picker-create')));
      withinWindow(find.text(l10n.workspaceCreateCancel));
      await capture('create_workspace');
      await tap(find.text(l10n.workspaceCreateCancel));
      expect(shell.path, Routes.tasks);
      expect(find.text(l10n.workspaceCreateCancel), findsNothing);

      await tap(switcher);
      await tap(find.byKey(const ValueKey('workspace-picker-manage')));
      final current = find.byKey(const ValueKey('workspace-visible-studio'));
      withinWindow(current);
      await capture('manage_workspaces');
      await dismiss();
      expect(current, findsNothing);

      final mode = find.byTooltip(l10n.appearanceSidebarTitle);
      final options = find.byType(CheckedPopupMenuItem<SidebarBehavior>);
      final modeRect = tester.getRect(mode);
      final modeFocus = Focus.of(
        tester.element(_inRail(find.byIcon(LucideIcons.panelLeft))),
      );
      if (!tablet) {
        modeFocus.requestFocus();
        await tester.pump();
        await tester.sendKeyEvent(LogicalKeyboardKey.enter);
        await settleShell(tester);
      } else {
        await tap(mode);
      }
      expect(options, findsNWidgets(4));
      withinWindow(options.first);
      withinWindow(options.last);
      final menu = tester
          .getRect(options.first)
          .expandToInclude(tester.getRect(options.last));
      expect(menu.left, closeTo(rail.right, 1));
      expect(menu.bottom, closeTo(modeRect.bottom, 8));
      await capture('mode');
      await dismiss();
      expect(options, findsNothing);
      if (!tablet) expect(modeFocus.hasFocus, isTrue);

      final account = _inRail(find.byTooltip(l10n.authAccountsTitle));
      final header = find.byKey(shellAccountMenuHeaderKey);
      final accountFocus = tester
          .widget<InkWell>(
            find.descendant(of: account, matching: find.byType(InkWell)).first,
          )
          .focusNode!;
      if (!tablet) {
        accountFocus.requestFocus();
        await tester.pump();
        await tester.sendKeyEvent(LogicalKeyboardKey.enter);
        await settleShell(tester);
      } else {
        await tap(account);
      }
      withinWindow(header);
      final panel = find
          .ancestor(of: header, matching: find.byType(Material))
          .first;
      final bounds = tester.getRect(panel);
      expect(bounds.width, 224);
      expect(bounds.left, closeTo(rail.right - 5, 1));
      expect(tester.getRect(header).left, bounds.left + 4);
      expect(tester.getRect(header).right, bounds.right - 4);
      // Web separators (`my-1`) and the 48dp name header set the height.
      if (!tablet) expect(bounds.height, closeTo(397, 1));
      for (final label in [
        l10n.accountFeedback,
        l10n.authManageAccounts,
        l10n.authLogOut,
      ]) {
        final button = find.ancestor(
          of: find.text(label),
          matching: find.byType(MenuItemButton),
        );
        withinWindow(button);
        expect(tester.getSize(button).height, tablet ? 48 : 32);
      }
      expect(find.text(l10n.accountFreePlan), findsOneWidget);
      await capture('account');
      await tap(find.text(l10n.settingsTheme));
      final theme = find.text(l10n.settingsThemeDark);
      withinWindow(theme);
      final option = find.ancestor(
        of: theme,
        matching: find.byType(MenuItemButton),
      );
      final themePanel = find
          .ancestor(of: option, matching: find.byType(Material))
          .first;
      expect(tester.getSize(option).height, tablet ? 48 : 32);
      if (!tablet) expect(tester.getSize(themePanel), const Size(128, 113));
      expect(
        tester.getTopLeft(theme).dx,
        greaterThan(tester.getTopRight(header).dx),
      );
      await capture('theme');
      await dismiss();
      if (header.evaluate().isNotEmpty) await dismiss();
      expect(header, findsNothing);
      expect(theme, findsNothing);
      if (!tablet) expect(accountFocus.hasFocus, isTrue);

      await tap(railItem(l10n.taskSettingsTitle));
      expect(shell.path, Routes.taskSettings);
      await capture('task_settings');
      await tap(railItem(l10n.navBack));
      // A cold start in a peer section returns to Home.
      expect(shell.path, Routes.home);
      await tap(find.byKey(const ValueKey('sidebar-app-tasks')));
      expect(shell.path, Routes.tasks);
      await tap(find.byKey(const ValueKey('sidebar-app-launcher')));
      expect(shell.path, Routes.apps);
      final search = find.descendant(
        of: find.byKey(const ValueKey('apps-search-field')),
        matching: find.byType(EditableText),
      );
      expect(tester.widget<EditableText>(search).focusNode.hasFocus, isTrue);
      await tester.enterText(search, l10n.navTasks);
      await settleShell(tester);
      await capture('apps_search');
      await tester.testTextInput.receiveAction(TextInputAction.search);
      await settleShell(tester);
      expect(shell.path, Routes.tasks);
      expect(tester.takeException(), isNull);
    });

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
          if (tablet) {
            for (final target in [
              find.byKey(shellSidebarWorkspaceSwitcherKey),
              find.byTooltip(l10n.appearanceSidebarTitle),
              if (expanded)
                find.ancestor(
                  of: _inRail(find.text(l10n.appsCategoryWork.toUpperCase())),
                  matching: find.byType(InkWell),
                ),
            ]) {
              final size = tester.getSize(target);
              expect(
                size.width,
                greaterThanOrEqualTo(48),
                reason: target.toString(),
              );
              expect(
                size.height,
                greaterThanOrEqualTo(48),
                reason: target.toString(),
              );
            }
          }
          await precacheVisibleImages(tester);
          await captureRailShell(tester, name);
          if (!expanded) {
            final modeButton = find.byTooltip(l10n.appearanceSidebarTitle);
            await tester.tap(modeButton);
            await settleShell(tester);
            final choices = find.byType(CheckedPopupMenuItem<SidebarBehavior>);
            expect(tester.getTopLeft(choices.first).dx, closeTo(64, 1));
            await tester.tapAt(const Offset(590, 160));
            await settleShell(tester);
            expect(choices, findsNothing);
            expect(shell.path, Routes.apps);
          }
          await tester.tap(find.byKey(const ValueKey('sidebar-app-tasks')));
          await settleShell(tester);
          expect(shell.path, Routes.tasks);
          expect(railItem(l10n.navBack), findsOneWidget);
          expect(railItem(l10n.taskSettingsTitle), findsOneWidget);
          expect(railItem(l10n.navSettings), findsOneWidget);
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

  testWidgets(
    'hover keeps the account menu and its submenu mounted off the rail',
    (tester) async {
      await _pump(tester, mode: 'hover');
      final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
      await mouse.addPointer(location: const Offset(600, 300));
      addTearDown(mouse.removePointer);
      await mouse.moveTo(const Offset(32, 820));
      await settleShell(tester);
      final panel = find.byKey(const ValueKey('shell-sidebar-overlay'));
      final l10n = shellL10n(tester);
      final trigger = find.descendant(
        of: panel,
        matching: find.byTooltip(l10n.authAccountsTitle),
      );
      await mouse.moveTo(tester.getCenter(trigger));
      await mouse.down(tester.getCenter(trigger));
      await mouse.up();
      await settleShell(tester);
      await mouse.moveTo(tester.getCenter(find.text(l10n.settingsLanguage)));
      await settleShell(tester);
      expect(panel, findsOneWidget);
      final language = find.text(l10n.settingsLanguageVietnamese);
      expect(language.hitTestable(), findsOneWidget);
      await mouse.moveTo(tester.getCenter(language));
      await settleShell(tester);
      expect(language.hitTestable(), findsOneWidget);
      await captureRailShell(tester, 'desktop_hover_language');
      await tester.tapAt(const Offset(900, 140));
      await settleShell(tester);
      expect(find.byKey(shellAccountMenuHeaderKey), findsNothing);
    },
  );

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
