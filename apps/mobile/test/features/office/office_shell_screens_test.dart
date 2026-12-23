import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/office_routes.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/data/repositories/office_repository.dart';
import 'package:mobile/features/office/view/office_items_page.dart';
import 'package:mobile/features/office_slides/view/slides_deck_page.dart';
import 'package:mocktail/mocktail.dart';

import '../../helpers/design_render_harness.dart';
import '../../helpers/mobile_screen_test_harness.dart';

class _Repo extends Mock implements OfficeRepository {}

const ValueKey<String> _shot = ValueKey('office-shot');
const _desktop = Size(1440, 900);

OfficeItem _item(String id, String title, DateTime updatedAt) => OfficeItem(
  id: id,
  wsId: screenTestWorkspace.id,
  kind: 'slides',
  title: title,
  contentSchema: 'slides',
  contentSchemaVersion: 1,
  revision: 3,
  visibility: 'workspace',
  updatedAt: updatedAt,
);

const _deck = '''
# Quarterly review

- Revenue up **18%**
- Two new markets
<!-- notes -->
Open with the headline number.
---
## Roadmap

1. Docs, Slides and Sheets on desktop
2. Offline editing
---
> Ship small, ship often.
''';

_Repo _repo({String kind = 'slides', int revision = 3}) {
  final repo = _Repo();
  final now = DateTime.now();
  when(() => repo.context(any(), any())).thenAnswer(
    (_) async => const OfficeContext(available: true, canCreate: true),
  );
  when(
    () => repo.listItems(
      any(),
      any(),
      query: any(named: 'query'),
      cursor: any(named: 'cursor'),
    ),
  ).thenAnswer(
    (_) async => OfficeItemsResult(
      items: [
        // Not an hour ago: just after midnight that would be yesterday.
        _item('d1', 'Quarterly review', now),
        _item('d2', 'Team offsite', now.subtract(const Duration(days: 1))),
        _item('d3', 'Product launch', now.subtract(const Duration(days: 3))),
        _item('d4', 'Onboarding', now.subtract(const Duration(days: 40))),
      ],
    ),
  );
  when(() => repo.getItem(any(), any())).thenAnswer(
    (_) async => OfficeItemDetail(
      item: OfficeItem.fromJson({
        'id': 'd1',
        'ws_id': screenTestWorkspace.id,
        'kind': kind,
        'title': 'Quarterly review',
        'content_schema': 'slides',
        'content_schema_version': 1,
        'revision': revision,
        'content': const {'markdown': _deck},
      }),
      access: const OfficeAccess(canRead: true, canEdit: true, canManage: true),
    ),
  );
  return repo;
}

Future<void> _capture(WidgetTester tester, String name) async {
  final output = DesignRender.outputDir;
  if (output == null) return;
  await tester.runAsync(() async {
    final boundary = tester.renderObject<RenderRepaintBoundary>(
      find.byKey(_shot),
    );
    final image = await boundary.toImage(pixelRatio: 2);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    final file = File('$output/$name.png');
    await file.parent.create(recursive: true);
    await file.writeAsBytes(bytes!.buffer.asUint8List());
  });
}

Future<void> _pump(
  WidgetTester tester, {
  required String location,
  required Size size,
  required OfficeRepository repo,
}) async {
  await pumpScreenInShell(
    tester,
    initialLocation: location,
    surfaceSize: size,
    wrapProviders: (app) => RepaintBoundary(key: _shot, child: app),
    routes: [
      GoRoute(
        path: Routes.slides,
        builder: (_, _) =>
            OfficeItemsPage(kind: OfficeKind.slides, repository: repo),
      ),
      ...officeRoutes(repository: repo),
    ],
  );
  await pumpScreenFrames(tester, count: 20);
}

void main() {
  setUpAll(() async {
    await initScreenTestSupabase();
    registerFallbackValue(OfficeKind.slides);
    await DesignRender.loadFonts();
  });

  for (final (name, size) in [
    ('desktop', _desktop),
    ('phone', standardPhoneSize),
  ]) {
    testWidgets('Slides list puts New and All in the app navigation ($name)', (
      tester,
    ) async {
      await _pump(tester, location: Routes.slides, size: size, repo: _repo());

      expect(find.text('New deck'), findsWidgets);
      expect(find.text('Quarterly review'), findsOneWidget);
      expect(find.text('Today'), findsOneWidget);
      expect(find.text('Earlier'), findsOneWidget);
      await _capture(tester, 'slides-list-$name');
    });

    testWidgets('deck editor shows slides, preview and notes ($name)', (
      tester,
    ) async {
      await _pump(
        tester,
        location: Routes.slideDeckPath('d1'),
        size: size,
        repo: _repo(),
      );

      expect(find.text('3 slides'), findsWidgets);
      expect(find.text('Saved'), findsOneWidget);
      await _capture(tester, 'slides-deck-$name');
    });
  }

  testWidgets('editing marks the deck unsaved and Cmd+S saves it', (
    tester,
  ) async {
    final repo = _repo();
    when(
      () => repo.saveContent(
        any(),
        any(),
        content: any(named: 'content'),
        baseRevision: any(named: 'baseRevision'),
      ),
    ).thenAnswer((_) async => 4);
    await _pump(
      tester,
      location: Routes.slideDeckPath('d1'),
      size: _desktop,
      repo: repo,
    );

    await tester.enterText(find.byType(EditableText).first, '# Only slide');
    await pumpScreenFrames(tester);
    expect(find.text('Unsaved changes'), findsOneWidget);
    expect(find.text('1 slide'), findsWidgets);

    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyS);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    await pumpScreenFrames(tester);

    verify(
      () => repo.saveContent(
        screenTestWorkspace.id,
        'd1',
        content: {'markdown': '# Only slide'},
        baseRevision: 3,
      ),
    ).called(1);
    expect(find.text('Saved'), findsOneWidget);
  });

  testWidgets('a revision conflict asks before reloading the latest version', (
    tester,
  ) async {
    final repo = _repo();
    when(
      () => repo.saveContent(
        any(),
        any(),
        content: any(named: 'content'),
        baseRevision: any(named: 'baseRevision'),
      ),
    ).thenThrow(const OfficeRevisionConflict());
    await _pump(
      tester,
      location: Routes.slideDeckPath('d1'),
      size: _desktop,
      repo: repo,
    );

    await tester.enterText(find.byType(EditableText).first, '# Draft');
    await pumpScreenFrames(tester);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyS);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    await pumpScreenFrames(tester);

    expect(find.text('A newer version is available'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await pumpScreenFrames(tester);
    expect(find.text('Could not save'), findsOneWidget);
    verify(() => repo.getItem(any(), any())).called(1);
  });

  testWidgets('Open latest version replaces the draft with the saved deck', (
    tester,
  ) async {
    final repo = _repo();
    when(
      () => repo.saveContent(
        any(),
        any(),
        content: any(named: 'content'),
        baseRevision: any(named: 'baseRevision'),
      ),
    ).thenThrow(const OfficeRevisionConflict());
    await _pump(
      tester,
      location: Routes.slideDeckPath('d1'),
      size: _desktop,
      repo: repo,
    );

    await tester.enterText(find.byType(EditableText).first, '# Draft');
    await pumpScreenFrames(tester);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyS);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    await pumpScreenFrames(tester);
    await tester.tap(find.text('Open latest version'));
    await pumpScreenFrames(tester);

    expect(find.text('3 slides'), findsWidgets);
    expect(find.text('Saved'), findsOneWidget);
    verify(() => repo.getItem(any(), any())).called(2);
  });

  testWidgets('leaving the deck with unsaved edits asks first', (tester) async {
    await _pump(
      tester,
      location: Routes.slideDeckPath('d1'),
      size: _desktop,
      repo: _repo(),
    );
    await tester.enterText(find.byType(EditableText).first, '# Draft');
    await pumpScreenFrames(tester);
    void leave() => GoRouter.of(
      tester.element(find.byType(SlidesDeckPage)),
    ).go(Routes.slides);

    leave();
    await pumpScreenFrames(tester);
    expect(find.text('Discard unsaved changes?'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await pumpScreenFrames(tester);
    expect(find.byType(SlidesDeckPage), findsOneWidget);
    expect(find.text('Unsaved changes'), findsOneWidget);

    leave();
    await pumpScreenFrames(tester);
    await tester.tap(find.text('Discard'));
    await pumpScreenFrames(tester, count: 20);
    expect(find.byType(SlidesDeckPage), findsNothing);
    expect(find.text('Team offsite'), findsOneWidget);
  });

  testWidgets('a deck on revision 0 opens read only', (tester) async {
    await _pump(
      tester,
      location: Routes.slideDeckPath('d1'),
      size: _desktop,
      repo: _repo(revision: 0),
    );

    expect(find.text('Read only'), findsOneWidget);
    expect(find.byTooltip('Add slide'), findsNothing);
  });

  testWidgets('an item of another kind does not open as a deck', (
    tester,
  ) async {
    await _pump(
      tester,
      location: Routes.slideDeckPath('d1'),
      size: _desktop,
      repo: _repo(kind: 'sheet'),
    );

    expect(find.text('This file cannot be opened'), findsOneWidget);
    expect(find.text('3 slides'), findsNothing);
  });
}
