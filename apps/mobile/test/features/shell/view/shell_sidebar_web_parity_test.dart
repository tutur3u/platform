import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/icons/app_icons.dart' show LucideIcons;
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/settings/cubit/locale_cubit.dart';
import 'package:mobile/features/settings/cubit/theme_cubit.dart';
import 'package:mobile/features/shell/view/shell_navigation_rail.dart';
import 'package:mobile/features/shell/view/shell_sidebar_workspace_switcher.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/features/workspace/widgets/workspace_picker_body.dart';
import 'package:mocktail/mocktail.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show User;

import '../../../helpers/fake_sidebar_preferences.dart';
import 'shell_rail_harness.dart';

const _user = User(
  id: 'lan',
  email: 'lan@example.test',
  appMetadata: {},
  userMetadata: {'display_name': 'Lan Nguyen'},
  aud: 'authenticated',
  createdAt: '',
);

const _desktop = Size(1440, 900);
const _phone = Size(390, 844);

const _design = Workspace(
  id: 'ws-design',
  name: 'Design Studio',
  tier: workspaceTierPro,
);
const _workspaces = WorkspaceState(
  status: WorkspaceStatus.loaded,
  workspaces: [
    _design,
    Workspace(id: 'ws-ops', name: 'Operations'),
  ],
  currentWorkspace: _design,
);

Finder _inRail(Finder matching) =>
    find.descendant(of: find.byType(ShellNavigationRail), matching: matching);

Future<RailShell> _pump(
  WidgetTester tester, {
  Size size = _desktop,
  String location = Routes.home,
  ThemeCubit? theme,
  LocaleCubit? locale,
}) {
  useShellWindow(tester, size);
  return pumpRailShell(
    tester,
    location,
    authState: const AuthState.authenticated(_user),
    workspaceState: _workspaces,
    notificationsPage: (_) => railPlaceholderPage(Routes.notifications),
    homePage: (_) => const SizedBox.shrink(),
    theme: theme,
    locale: locale,
  );
}

Future<void> _openAccountMenu(WidgetTester tester) async {
  await tester.tap(
    _inRail(find.byTooltip(shellL10n(tester).authAccountsTitle)),
  );
  await settleShell(tester);
}

void main() {
  useFakeSidebarPreferences();
  setUp(mockShellBackChannel);

  testWidgets('the account menu lists the web items in order', (tester) async {
    final settings = SettingsRepository();
    final theme = ThemeCubit(settingsRepository: settings);
    final locale = LocaleCubit(settingsRepository: settings);
    addTearDown(theme.close);
    addTearDown(locale.close);
    await _pump(tester, theme: theme, locale: locale);
    final l10n = shellL10n(tester);

    await _openAccountMenu(tester);
    final header = find.byKey(shellAccountMenuHeaderKey);
    expect(
      find.descendant(of: header, matching: find.text('Lan Nguyen')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: header, matching: find.text('lan@example.test')),
      findsOneWidget,
    );
    expect(find.text('Pro'), findsOneWidget);
    expect(
      find.ancestor(
        of: find.text(l10n.accountCurrentPlan),
        matching: find.byType(MenuItemButton),
      ),
      findsNothing,
    );
    final order = [
      l10n.navSettings,
      l10n.appearanceSidebarTitle,
      l10n.settingsLanguage,
      l10n.settingsTheme,
      l10n.accountCurrentPlan,
      l10n.accountFeedback,
      l10n.notificationsTitle,
      l10n.authManageAccounts,
      l10n.authLogOut,
    ];
    final tops = [
      for (final label in order)
        tester
            .getTopLeft(
              label == l10n.navSettings || label == l10n.notificationsTitle
                  ? find.descendant(
                      of: find.byType(MenuItemButton),
                      matching: find.text(label),
                    )
                  : find.text(label),
            )
            .dy,
    ];
    expect(tops.first, greaterThan(tester.getBottomLeft(header).dy - 1));
    for (var i = 1; i < tops.length; i++) {
      expect(tops[i], greaterThan(tops[i - 1]), reason: order[i]);
    }
    // Separators split the rows into the web's groups: Settings | Sidebar,
    // Language, Theme | plan, Feedback, Notifications | accounts | Log out.
    final dividers = find.descendant(
      of: find.ancestor(of: header, matching: find.byType(Material)).last,
      matching: find.byType(Divider),
    );
    final separators = [
      for (var i = 0; i < dividers.evaluate().length; i++)
        tester.getCenter(dividers.at(i)).dy,
    ];
    bool splits(int above) =>
        separators.any((y) => y > tops[above] && y < tops[above + 1]);
    expect(
      [for (var i = 0; i < tops.length - 1; i++) splits(i)],
      [
        true, // Settings | Sidebar
        false,
        false,
        true, // Theme | Current plan
        false,
        false,
        true, // Notifications | Manage accounts
        true, // Manage accounts | Log out
      ],
    );

    // Escape closes the menu without leaving the page.
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await settleShell(tester);
    expect(header, findsNothing);
  });

  testWidgets('pending authentication hides identity and account actions', (
    tester,
  ) async {
    useShellWindow(tester, _desktop);
    await pumpRailShell(
      tester,
      Routes.home,
      authState: const AuthState.mfaRequired(_user),
      workspaceState: _workspaces,
      homePage: (_) => const SizedBox.shrink(),
    );
    final l10n = shellL10n(tester);
    await _openAccountMenu(tester);
    expect(find.text(l10n.appearanceSidebarTitle), findsOneWidget);
    expect(find.byKey(shellAccountMenuHeaderKey), findsNothing);
    expect(find.text(l10n.accountCurrentPlan), findsNothing);
    for (final label in [
      l10n.accountFeedback,
      l10n.notificationsTitle,
      l10n.authManageAccounts,
      l10n.authLogOut,
    ]) {
      expect(
        find.descendant(
          of: find.byType(MenuItemButton),
          matching: find.text(label),
        ),
        findsNothing,
      );
    }
  });

  for (final language in ['en', 'vi']) {
    for (final route in [Routes.settingsFeedback, Routes.notifications]) {
      testWidgets('account menu opens $route ($language)', (tester) async {
        tester.platformDispatcher.localesTestValue = [Locale(language)];
        addTearDown(tester.platformDispatcher.clearLocalesTestValue);
        final shell = await _pump(tester);
        final l10n = shellL10n(tester);
        expect(l10n.localeName, language);
        await _openAccountMenu(tester);
        final feedback = route == Routes.settingsFeedback;
        await tester.tap(
          find.descendant(
            of: find.byType(MenuItemButton),
            matching: find.text(
              feedback ? l10n.accountFeedback : l10n.notificationsTitle,
            ),
          ),
        );
        await settleShell(tester);
        if (feedback) {
          expect(find.text(route), findsOneWidget);
        } else {
          expect(shell.path, route);
        }
        expect(find.byKey(shellAccountMenuHeaderKey), findsNothing);
        expect(tester.takeException(), isNull);
      });
    }
  }

  testWidgets('Sidebar submenu changes the same rail preference', (
    tester,
  ) async {
    await _pump(tester);
    final l10n = shellL10n(tester);
    final rail = find.byKey(const ValueKey('shell-navigation-rail'));
    expect(tester.getSize(rail).width, shellNavigationSidebarExtent);
    await _openAccountMenu(tester);
    await tester.tap(find.text(l10n.appearanceSidebarTitle));
    await settleShell(tester);
    await tester.tap(find.text(l10n.appearanceSidebarCollapsed));
    await settleShell(tester);
    expect(tester.getSize(rail).width, shellNavigationRailExtent);
    expect(find.byKey(shellAccountMenuHeaderKey), findsNothing);
  });

  testWidgets('Settings in the account menu opens Settings', (tester) async {
    await _pump(tester);
    final l10n = shellL10n(tester);

    await _openAccountMenu(tester);
    await tester.tap(
      find.descendant(
        of: find.byType(MenuItemButton),
        matching: find.text(l10n.navSettings),
      ),
    );
    await settleShell(tester);

    expect(find.text(Routes.settings), findsOneWidget);
    expect(find.byKey(shellAccountMenuHeaderKey), findsNothing);
  });

  testWidgets('the Theme submenu changes the theme mode', (tester) async {
    final theme = ThemeCubit(settingsRepository: SettingsRepository());
    addTearDown(theme.close);
    await _pump(tester, theme: theme);
    final l10n = shellL10n(tester);
    expect(theme.state.themeMode.name, ThemeMode.system.name);

    await _openAccountMenu(tester);
    await tester.tap(find.text(l10n.settingsTheme));
    await settleShell(tester);
    await tester.tap(find.text(l10n.settingsThemeDark));
    await settleShell(tester);

    expect(theme.state.themeMode.name, ThemeMode.dark.name);
    expect(find.text(l10n.settingsThemeDark), findsNothing);
  });

  testWidgets('Log out asks before signing out', (tester) async {
    final shell = await _pump(tester);
    final l10n = shellL10n(tester);
    when(shell.auth.signOutCurrentAccount).thenAnswer((_) async => true);

    await _openAccountMenu(tester);
    await tester.tap(find.text(l10n.authLogOut));
    await settleShell(tester);
    expect(find.text(l10n.authLogOutConfirmDialogTitle), findsOneWidget);

    await tester.tap(find.text(l10n.commonCancel));
    await settleShell(tester);
    verifyNever(shell.auth.signOutCurrentAccount);

    await _openAccountMenu(tester);
    await tester.tap(find.text(l10n.authLogOut));
    await settleShell(tester);
    await tester.tap(find.text(l10n.authLogOut).last);
    await settleShell(tester);
    verify(shell.auth.signOutCurrentAccount).called(1);
  });

  testWidgets('the sidebar opens a searchable workspace list', (tester) async {
    await _pump(tester);
    final switcher = _inRail(find.byKey(shellSidebarWorkspaceSwitcherKey));
    expect(switcher, findsOneWidget);
    expect(
      find.descendant(of: switcher, matching: find.text('Design Studio')),
      findsOneWidget,
    );
    final home = _inRail(find.bySemanticsLabel(shellL10n(tester).navHome));
    expect(
      tester.getRect(switcher).bottom,
      lessThanOrEqualTo(tester.getRect(home).top),
    );

    await tester.tap(switcher);
    await settleShell(tester);
    expect(find.byKey(workspacePickerFilterKey), findsOneWidget);
  });

  testWidgets('the sidebar collapses to icons and expands again', (
    tester,
  ) async {
    await _pump(tester);
    final l10n = shellL10n(tester);
    final rail = find.byKey(const ValueKey('shell-navigation-rail'));
    final expandedWidth = tester.getSize(rail).width;
    expect(_inRail(find.text(l10n.navMira)), findsOneWidget);
    // The account menu's Sidebar submenu holds the modes, as on web.
    expect(_inRail(find.byTooltip(l10n.appearanceSidebarTitle)), findsNothing);

    Future<void> choose(String mode) async {
      await _openAccountMenu(tester);
      await tester.tap(find.text(l10n.appearanceSidebarTitle));
      await settleShell(tester);
      await tester.tap(find.text(mode).last);
      await settleShell(tester);
    }

    await choose(l10n.appearanceSidebarCollapsed);
    expect(tester.getSize(rail).width, lessThan(expandedWidth));
    expect(_inRail(find.text(l10n.navMira)), findsNothing);
    expect(_inRail(find.text('Design Studio')), findsNothing);
    expect(_inRail(find.byKey(shellSidebarWorkspaceSwitcherKey)), findsOne);

    await choose(l10n.appearanceSidebarExpanded);
    expect(tester.getSize(rail).width, expandedWidth);
    expect(_inRail(find.text(l10n.navMira)), findsOneWidget);
  });

  testWidgets('a phone shows no sidebar, toggle or drawer', (tester) async {
    final shell = await _pump(tester, size: _phone);
    final l10n = shellL10n(tester);
    expect(find.byType(ShellNavigationRail), findsNothing);
    expect(find.byIcon(LucideIcons.panelLeft), findsNothing);
    expect(find.byTooltip(l10n.appearanceSidebarOpen), findsNothing);
    expect(find.byType(ShellSidebarAccount), findsNothing);
    expect(find.byKey(shellSidebarWorkspaceSwitcherKey), findsNothing);
    for (final scaffold in tester.widgetList<Scaffold>(find.byType(Scaffold))) {
      expect(scaffold.drawer, isNull);
      expect(scaffold.endDrawer, isNull);
    }

    // An edge swipe opens nothing; the dock and Apps grid navigate.
    await tester.dragFrom(const Offset(1, 400), const Offset(300, 0));
    await settleShell(tester);
    expect(find.byType(ShellNavigationRail), findsNothing);
    expect(find.byType(ShellSidebarAccount), findsNothing);
    expect(shell.path, Routes.home);
    expect(tester.takeException(), isNull);
  });
}
