part of 'appearance_root_tabs_render_test.dart';

/// Home sizes: the shared phone, portrait tablet and laptop, plus a
/// landscape iPad, a 768dp portrait tablet (icon rail) and a wide desktop
/// (sidebar).
final _homeRenderSizes = <String, Size>{
  ...renderSizes,
  'tablet-landscape': const Size(1180, 820),
  // The narrowest portrait tablet with the rail (web md).
  'tablet-md': const Size(768, 1024),
  'wide': const Size(1920, 1080),
};

final List<AssistantChatRecord> _recentChats = [
  for (final (index, title) in [
    'Plan the Q4 offsite agenda',
    'Summarize the design critique',
    'Draft the onboarding email',
  ].indexed)
    AssistantChatRecord(
      id: 'chat-$index',
      title: title,
      updatedAt: DateTime.now().subtract(Duration(hours: index * 5 + 1)),
    ),
];

HomeRecentChatsLoader _recentsFrom(
  Future<List<AssistantChatRecord>> Function() load,
) =>
    (_, {forceRefresh = false}) => load();

/// Home under the real shell: phone, tablets, laptop and a wide desktop in
/// Classic light/dark, a gradient and a blob theme. Captures are written only
/// when `SETTINGS_RENDER_DIR` is set; layout assertions always run.
void _homeRenderCases() {
  testWidgets('Home can select a workspace from its empty state', (
    tester,
  ) async {
    await pumpShellRender(
      tester,
      location: Routes.home,
      size: renderSizes['phone']!,
      appearance: const AppearanceSettings(),
      themeMode: shad.ThemeMode.light,
      workspaceState: const WorkspaceState(status: WorkspaceStatus.loaded),
    );
    final l10n = tester.element(find.byType(HomePage)).l10n;
    expect(find.text(l10n.workspaceSelectEmpty), findsOneWidget);
    await tester.tap(find.text(l10n.workspaceSelectTitle));
    await settleShell(tester);
    expect(find.byType(AppSheetScaffold), findsOneWidget);
  });

  for (final size in _homeRenderSizes.entries) {
    for (final look in renderAppearances.entries) {
      testWidgets('Home renders on ${size.key} in ${look.key}', (tester) async {
        await pumpShellRender(
          tester,
          location: Routes.home,
          size: size.value,
          appearance: look.value.$1,
          themeMode: look.value.$2,
          homePageBuilder: (token) => HomePage(
            replayToken: token,
            recentChats: _recentsFrom(() async => _recentChats),
          ),
        );

        expect(find.byType(DashboardPage), findsOneWidget);
        final prompt = find.byKey(const ValueKey('home-mira-prompt'));
        expect(prompt, findsOneWidget);
        expect(
          find.byKey(const ValueKey('assistant-quick-actions')),
          findsOneWidget,
        );
        for (final chat in _recentChats) {
          expect(find.text(chat.title!), findsOneWidget);
        }
        final promptRect = tester.getRect(prompt);
        if (size.key == 'phone') {
          // One column on the standard 16dp gutter.
          final gutter = AppLayout.gutter(DeviceClass.compact);
          expect(promptRect.left, gutter);
          expect(promptRect.right, size.value.width - gutter);
        } else {
          // Wider windows keep one calm reading column.
          expect(promptRect.width, lessThanOrEqualTo(720));
        }
        final wide =
            shellNavigationModeFor(size.value) == ShellNavigationMode.rail;
        final workspacePicker = find.byType(ShellWorkspacePicker);
        final account = find.byType(ShellSidebarAccount);
        expect(workspacePicker, wide ? findsNothing : findsOneWidget);
        expect(account, wide ? findsOneWidget : findsNothing);
        expect(
          tester.getSize(wide ? account : workspacePicker).height,
          greaterThanOrEqualTo(44),
        );
        await _capture(tester, 'home-${size.key}-${look.key}');
        expect(tester.takeException(), isNull);
      });
    }
  }

  for (final look in ['classic-light', 'classic-dark']) {
    testWidgets('Home recents loading and error states render in $look', (
      tester,
    ) async {
      final pending = Completer<List<AssistantChatRecord>>();
      var loads = 0;
      final appearance = renderAppearances[look]!;
      await pumpShellRender(
        tester,
        location: Routes.home,
        size: renderSizes['phone']!,
        appearance: appearance.$1,
        themeMode: appearance.$2,
        homePageBuilder: (token) => HomePage(
          replayToken: token,
          recentChats: _recentsFrom(() {
            loads++;
            return loads == 1 ? pending.future : Future.value(_recentChats);
          }),
        ),
      );
      expect(find.byType(AppSkeletonRows), findsOneWidget);

      pending.completeError(Exception('offline'));
      await settleShell(tester);
      // A failed list says so and offers Retry; it never asks for a pull
      // gesture that desktops and keyboards do not have.
      expect(
        find.text('Your data is safe. Try again in a moment.'),
        findsOneWidget,
      );
      expect(find.textContaining('Pull down'), findsNothing);
      await _capture(tester, 'home-phone-$look-states');

      await tester.ensureVisible(find.text('Retry'));
      await tester.tap(find.text('Retry'));
      await settleShell(tester);
      expect(loads, 2);
      expect(find.text(_recentChats.first.title!), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('Home controls are activatable by screen readers', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    final appearance = renderAppearances['classic-light']!;
    await pumpShellRender(
      tester,
      location: Routes.home,
      size: renderSizes['phone']!,
      appearance: appearance.$1,
      themeMode: appearance.$2,
      homePageBuilder: (token) => HomePage(
        replayToken: token,
        recentChats: _recentsFrom(() async => _recentChats),
      ),
    );

    // The workspace header and a recent chat both accept a screen reader's
    // tap action.
    final workspace = find.descendant(
      of: find.byType(ShellWorkspacePicker),
      matching: find.bySemanticsLabel(renderWorkspace.name!),
    );
    final recent = find.descendant(
      of: find.byType(HomePage),
      matching: find.bySemanticsLabel(
        RegExp(RegExp.escape(_recentChats.first.title!)),
      ),
    );
    for (final control in [workspace, recent]) {
      final data = tester.getSemantics(control).getSemanticsData();
      expect(data.hasAction(SemanticsAction.tap), isTrue);
    }

    final workspaceNode = tester.getSemantics(workspace).id;
    tester.semantics.tap(
      find.semantics.byPredicate((node) => node.id == workspaceNode),
    );
    await settleShell(tester);
    expect(find.byType(AppSheetScaffold), findsOneWidget);
    expect(tester.takeException(), isNull);
    semantics.dispose();
  });
}
