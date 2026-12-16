import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/data/repositories/office_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mocktail/mocktail.dart';

class _Api extends Mock implements ApiClient {}

const _base = '/api/v1/workspaces/ws/office';

void main() {
  late _Api api;
  late OfficeRepository repo;

  setUp(() {
    api = _Api();
    repo = OfficeRepository(apiClient: api);
  });

  test('admission is unavailable when the API hides the kind', () async {
    when(
      () => api.getJson('$_base/context?kind=slides'),
    ).thenThrow(const ApiException(message: 'not found', statusCode: 404));
    expect(
      await repo.context('ws', OfficeKind.slides),
      const OfficeContext.unavailable(),
    );

    when(() => api.getJson('$_base/context?kind=sheet')).thenAnswer(
      (_) async => {'ws_id': 'ws', 'kind': 'sheet', 'can_create': true},
    );
    expect(
      await repo.context('ws', OfficeKind.sheet),
      const OfficeContext(available: true, canCreate: true),
    );
  });

  test('other admission failures still surface', () async {
    when(
      () => api.getJson('$_base/context?kind=slides'),
    ).thenThrow(const ApiException(message: 'boom', statusCode: 500));
    await expectLater(
      repo.context('ws', OfficeKind.slides),
      throwsA(isA<ApiException>()),
    );
  });

  test('lists one kind with the search query and cursor', () async {
    when(
      () => api.getJson('$_base/items?kind=sheet&q=budget&cursor=c1'),
    ).thenAnswer(
      (_) async => {
        'items': [
          {'id': 'a', 'title': 'Budget', 'kind': 'sheet', 'revision': 2},
          {'title': 'no id'},
        ],
        'next_cursor': 'c2',
      },
    );
    final page = await repo.listItems(
      'ws',
      OfficeKind.sheet,
      query: ' budget ',
      cursor: 'c1',
    );
    expect(page.items.map((item) => item.id), ['a']);
    expect(page.nextCursor, 'c2');
  });

  test('saves a checkpoint on the loaded revision', () async {
    when(
      () => api.putJson(any(), any()),
    ).thenAnswer((_) async => {'revision': 4});
    final revision = await repo.saveContent(
      'ws',
      'item',
      content: {'markdown': '# A'},
      baseRevision: 3,
    );
    expect(revision, 4);
    verify(
      () => api.putJson('$_base/items/item/content', {
        'content': {'markdown': '# A'},
        'content_schema_version': 1,
        'base_revision': 3,
        'checkpoint': true,
      }),
    ).called(1);
  });

  test('a stale revision becomes a conflict, other errors rethrow', () async {
    when(
      () => api.putJson(any(), any()),
    ).thenThrow(const ApiException(message: 'conflict', statusCode: 409));
    await expectLater(
      repo.saveContent('ws', 'item', content: const {}, baseRevision: 1),
      throwsA(isA<OfficeRevisionConflict>()),
    );

    when(
      () => api.putJson(any(), any()),
    ).thenThrow(const ApiException(message: 'forbidden', statusCode: 403));
    await expectLater(
      repo.saveContent('ws', 'item', content: const {}, baseRevision: 1),
      throwsA(isA<ApiException>()),
    );
  });

  test('creates with a trimmed title and reads access', () async {
    when(() => api.postJson(any(), any())).thenAnswer(
      (_) async => {
        'item': {'id': 'new', 'title': 'Deck', 'kind': 'slides'},
      },
    );
    final item = await repo.createItem(
      'ws',
      OfficeKind.slides,
      title: '  Deck ',
    );
    expect(item.id, 'new');
    verify(
      () => api.postJson('$_base/items', {'kind': 'slides', 'title': 'Deck'}),
    ).called(1);

    when(() => api.getJson('$_base/items/new')).thenAnswer(
      (_) async => {
        'item': {'id': 'new', 'content': null},
        'access': {'canRead': true, 'canEdit': false, 'canManage': false},
      },
    );
    final detail = await repo.getItem('ws', 'new');
    expect(detail.access.canEdit, isFalse);
    expect(detail.item.hasContent, isTrue);
  });
}
