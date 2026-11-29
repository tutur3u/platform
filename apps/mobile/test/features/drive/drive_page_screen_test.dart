import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/drive/drive_models.dart';
import 'package:mobile/data/repositories/drive_repository.dart';
import 'package:mobile/data/repositories/workspace_permissions_repository.dart';
import 'package:mobile/features/drive/view/drive_page.dart';

import '../../helpers/mobile_screen_test_harness.dart';
import '../../helpers/pump_app.dart';

class _Drive extends Fake implements DriveRepository {
  final firstLoad = Completer<DriveListResult>();
  final requests = <(String, String?, String?)>[];

  @override
  Future<DriveListResult> listDirectory(
    String wsId, {
    String? path,
    String? search,
    int limit = 50,
    int offset = 0,
    String sortBy = 'name',
    String sortOrder = 'asc',
  }) async {
    requests.add((wsId, path, search));
    if (requests.length == 1) return await firstLoad.future;
    final entries = [
      if (path == 'Reports')
        const DriveEntry(name: 'Quarterly archive', isFolder: true)
      else if (search == 'report')
        const DriveEntry(name: 'Reports', isFolder: true),
    ];
    return DriveListResult(
      entries: entries,
      total: entries.length,
      limit: limit,
      offset: offset,
    );
  }
}

class _Permissions extends Fake implements WorkspacePermissionsRepository {
  @override
  Future<WorkspacePermissions> getPermissions({
    required String wsId,
    String? userId,
  }) async => const WorkspacePermissions(
    permissions: {'manage_drive'},
    isCreator: false,
  );
}

void main() {
  setUpAll(initScreenTestSupabase);

  testWidgets('Drive searches, opens a folder and returns via dock Back', (
    tester,
  ) async {
    final repo = _Drive();
    final handle = await pumpScreenInShell(
      tester,
      initialLocation: Routes.drive,
      locale: const Locale('vi'),
      routes: [
        GoRoute(
          path: Routes.drive,
          builder: (_, _) => routedTestPage(
            DrivePage(repository: repo, permissionsRepository: _Permissions()),
          ),
        ),
      ],
    );
    final l10n = screenL10n(tester);
    expect(l10n.localeName, 'vi');
    final loading = find.byType(AppSkeletonRows);
    final empty = find.text(l10n.driveEmptyState);
    final error = find.text(l10n.commonSomethingWentWrong);
    expect(loading, findsOneWidget);
    expect(empty, findsNothing);

    repo.firstLoad.completeError(StateError('Drive unavailable'));
    await pumpScreenFrames(tester);
    expect(error, findsOneWidget);
    expect(loading, findsNothing);
    await tester.drag(find.byType(AppPageListView), const Offset(0, 300));
    await pumpScreenFrames(tester);
    expect(empty, findsOneWidget);
    expect(error, findsNothing);

    final search = find.byKey(const ValueKey('shell-search-query'));
    await tapScreenShellAction(
      tester,
      id: 'drive-search',
      label: l10n.driveSearchHint,
    );
    expect(
      tester.widget<AppSearchField>(search).placeholder,
      l10n.driveSearchHint,
    );
    expect(find.byType(EditableText), findsOneWidget);
    await tester.enterText(search, 'report');
    await pumpScreenFrames(tester);
    expect(repo.requests.last, (screenTestWorkspace.id, '', 'report'));
    final reports = find.text('Reports');
    expect(reports, findsOneWidget);
    expect(empty, findsNothing);

    await tester.tap(reports);
    await pumpScreenFrames(tester);
    expect(repo.requests.last, (screenTestWorkspace.id, 'Reports', ''));
    final archive = find.text('Quarterly archive');
    expect(archive, findsOneWidget);
    expect(search, findsNothing);
    await expectPhoneScreenMatrix(tester);
    await expectReachableAboveFloatingDock(
      tester,
      find.byKey(const ValueKey('Quarterly archive')),
    );

    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.drive);
    expect(repo.requests.last, (screenTestWorkspace.id, '', ''));
    expect(archive, findsNothing);
    expect(empty, findsOneWidget);
    expectNoLayoutOrFrameworkErrors(tester);
  });
}
