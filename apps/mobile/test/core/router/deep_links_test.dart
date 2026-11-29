import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/router/deep_links.dart';
import 'package:mobile/core/router/routes.dart';

void main() {
  group('resolveMobileDeepLink', () {
    test(
      'Notes links retain note selection and Documents shares keep their route',
      () {
        for (final route in ['notes', 'documents/notes']) {
          final notes = resolveMobileDeepLink(
            Uri.parse('https://tuturuuu.com/vi/team/$route?noteId=note%2Fid'),
          );
          expect(notes?.workspaceSlug, 'team');
          expect(Uri.parse(notes!.location).path, Routes.notes);
          expect(
            Uri.parse(notes.location).queryParameters['noteId'],
            'note/id',
          );
        }
        final document = resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/en/team/documents/doc-1'),
        );
        expect(document?.location, Routes.documentDetailPath('doc-1'));
        expect(Routes.miniAppRootForLocation(Routes.notes), Routes.documents);
        expect(
          Routes.miniAppRootForLocation(Routes.legacyNotes),
          Routes.documents,
        );
      },
    );

    test('workspace eligibility applies to the two views independently', () {
      expect(
        Routes.documentsViewRedirect(Routes.documents, ['documents']),
        Routes.notes,
      );
      expect(
        Routes.documentsViewRedirect(Routes.legacyNotes, ['notes']),
        Routes.documents,
      );
      expect(
        Routes.documentsViewRedirect(Routes.notes, ['notes', 'documents']),
        Routes.apps,
      );
      expect(
        Routes.documentsViewRedirect('/documents/doc-1', ['documents']),
        Routes.notes,
      );
    });

    test('Fleet access links open a segment and drop anything else', () {
      for (final entry in {
        'mastermind/fleet-access': Routes.mastermindFleetAccess,
        'mastermind/fleet-access/requests':
            '${Routes.mastermindFleetAccess}?view=requests',
        'mastermind/fleet-access/link':
            '${Routes.mastermindFleetAccess}?view=link',
        'mastermind/fleet-access/unknown': Routes.mastermindFleetAccess,
      }.entries) {
        expect(
          resolveMobileDeepLink(
            Uri.parse('https://tuturuuu.com/en/personal/${entry.key}'),
          )?.location,
          entry.value,
        );
      }
    });
    test('platform app links preserve the native meeting destination', () {
      final link = resolveMobileDeepLink(
        Uri.parse(
          'https://tuturuuu.com/personal/meet?room=abc123-def456&token=discarded',
        ),
      );
      expect(link?.location, '/meet?room=abc123-def456');
      expect(link?.workspaceSlug, 'personal');
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/personal/meet?room=%2Fbad'),
        )?.location,
        '/meet',
      );
    });
    test('Settings profile and Offline links preserve native destinations', () {
      for (final entry in {
        'settings/profile': Routes.settingsProfile,
        'settings/accounts': Routes.settingsAccounts,
        'profile/edit': Routes.settingsProfile,
        'profile/accounts': Routes.settingsAccounts,
        'settings/offline': Routes.settingsOffline,
        'settings/offline/finance': Routes.settingsOfflineModulePath('finance'),
        'settings/offline/unknown': Routes.settingsOffline,
      }.entries) {
        expect(
          resolveMobileDeepLink(
            Uri.parse('https://tuturuuu.com/en/personal/${entry.key}'),
          )?.location,
          entry.value,
        );
      }
    });
    test('preserves dedicated native Inventory catalog and period routes', () {
      for (final catalog in [
        'owners',
        'categories',
        'manufacturers',
        'units',
        'warehouses',
        'financeCategories',
      ]) {
        expect(
          resolveMobileDeepLink(
            Uri.parse('https://tuturuuu.com/ws/inventory/manage/$catalog'),
          )?.location,
          Routes.inventoryCatalogPath(catalog),
        );
      }
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/ws/inventory/sales-periods'),
        )?.location,
        Routes.inventorySalesPeriods,
      );
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/ws/inventory/manage/unknown'),
        )?.location,
        Routes.inventoryManage,
      );
    });

    test('preserves meeting room links and rejects other origins', () {
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://meet.tuturuuu.com/vi/r/abc123-def456'),
        )?.location,
        '/meet?room=abc123-def456',
      );
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://meet.tuturuuu.com.evil.test/r/abc123-def456'),
        ),
        isNull,
      );
      expect(
        resolveMobileDeepLink(Uri.parse('https://meet.tuturuuu.com/r/%2Fbad')),
        isNull,
      );
    });
    test('resolves canonical Meet rooms and preserves browser requests', () {
      final link = resolveMobileDeepLink(
        Uri.parse(
          'https://tuturuuu.com/meet/vi/r/abc123-def456?openInBrowser=1',
        ),
      );
      expect(link?.location, '/meet?room=abc123-def456');
      expect(link?.openExternally, isTrue);
      expect(
        resolveMobileDeepLink(Uri.parse('https://tuturuuu.com/meet/r/%2Fbad')),
        isNull,
      );
    });

    test('hands Meet pages the app cannot open back to the browser', () {
      final link = resolveMobileDeepLink(
        Uri.parse(
          'https://tuturuuu.com/meet/personal/meetings/5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
        ),
      );
      expect(link?.openExternally, isTrue);
      expect(
        link?.location,
        'https://tuturuuu.com/meet/personal/meetings/5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
      );
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://meet.tuturuuu.com/personal/meetings'),
        ),
        isNull,
      );
    });

    test('maps canonical web task links to mobile task detail route', () {
      final link = resolveMobileDeepLink(
        Uri.parse(
          'https://tuturuuu.com/en/personal/tasks/boards/board-1?task=task-1',
        ),
      );

      expect(link, isNotNull);
      expect(link!.workspaceSlug, 'personal');
      expect(
        link.location,
        Routes.taskBoardTaskDetailPath('board-1', 'task-1'),
      );
      expect(link.openExternally, isFalse);
    });

    test('maps taskId query links to the same mobile task detail route', () {
      final link = resolveMobileDeepLink(
        Uri.parse(
          'https://tuturuuu.com/workspace-1/tasks/boards/board-1?taskId=task-1',
        ),
      );

      expect(link, isNotNull);
      expect(link!.workspaceSlug, 'workspace-1');
      expect(
        link.location,
        Routes.taskBoardTaskDetailPath('board-1', 'task-1'),
      );
    });

    test('maps board-only links to the mobile board detail route', () {
      final link = resolveMobileDeepLink(
        Uri.parse('https://tuturuuu.com/workspace-1/tasks/boards/board-1'),
      );

      expect(link, isNotNull);
      expect(link!.workspaceSlug, 'workspace-1');
      expect(link.location, Routes.taskBoardDetailPath('board-1'));
    });

    test('preserves board view links', () {
      final link = resolveMobileDeepLink(
        Uri.parse(
          'https://tuturuuu.com/workspace-1/tasks/boards/board-1?view=timeline',
        ),
      );

      expect(link, isNotNull);
      expect(link!.workspaceSlug, 'workspace-1');
      expect(
        link.location,
        Routes.taskBoardDetailViewPath('board-1', 'timeline'),
      );
    });

    test('maps planning and estimates links to Task settings', () {
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/workspace-1/tasks/estimates'),
        )?.location,
        Routes.taskSettings,
      );
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/workspace-1/tasks/planning'),
        )?.location,
        Routes.taskSettings,
      );
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/workspace-1/tasks/portfolio'),
        )?.location,
        Routes.taskSettingsProjects,
      );
    });

    test('maps task app host board links', () {
      final link = resolveMobileDeepLink(
        Uri.parse('https://tasks.tuturuuu.com/workspace-1/boards/board-1'),
      );

      expect(link, isNotNull);
      expect(link!.workspaceSlug, 'workspace-1');
      expect(link.location, Routes.taskBoardDetailPath('board-1'));
    });

    test('maps workspace modules to mobile modules', () {
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/en/workspace-1/calendar'),
        )?.location,
        Routes.calendar,
      );
      expect(
        resolveMobileDeepLink(
          Uri.parse(
            'https://tuturuuu.com/workspace-1/finance/wallets/wallet-1',
          ),
        )?.location,
        Routes.walletDetailPath('wallet-1'),
      );
      expect(
        resolveMobileDeepLink(
          Uri.parse(
            'https://tuturuuu.com/workspace-1/tasks/projects/project-1',
          ),
        )?.location,
        Routes.taskPortfolioProjectPath('project-1'),
      );
      expect(
        resolveMobileDeepLink(
          Uri.parse(
            'https://tuturuuu.com/workspace-1/inventory/storefronts/store-1',
          ),
        )?.location,
        Routes.storefrontDetailPath('store-1'),
      );
    });

    test('maps settings section links to fullscreen section routes', () {
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/workspace-1/settings/experiments'),
        )?.location,
        Routes.settingsExperiments,
      );
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/workspace-1/settings/preferences'),
        )?.location,
        Routes.settingsPreferences,
      );
    });

    test('marks native opt-out links for external opening', () {
      final link = resolveMobileDeepLink(
        Uri.parse(
          'https://tuturuuu.com/en/personal/tasks/boards/board-1?task=task-1&native=0',
        ),
      );

      expect(link, isNotNull);
      expect(link!.openExternally, isTrue);
      expect(
        link.location,
        Routes.taskBoardTaskDetailPath('board-1', 'task-1'),
      );
    });

    test('ignores unsupported hosts and unsupported legacy task paths', () {
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://example.com/en/personal/tasks/boards/board-1'),
        ),
        isNull,
      );
      expect(
        resolveMobileDeepLink(
          Uri.parse('https://tuturuuu.com/personal/tasks/task-1'),
        ),
        isNull,
      );
    });
  });
}
