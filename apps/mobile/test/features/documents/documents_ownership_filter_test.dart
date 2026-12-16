import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/documents/workspace_document.dart';
import 'package:mobile/features/documents/documents_labels.dart';

WorkspaceDocument _doc(Map<String, dynamic> json) =>
    WorkspaceDocument.fromJson({'id': 'd', 'name': 'Doc', ...json});

/// Mirrors packages/docs-core/src/list/view.ts `filterDocs`.
void main() {
  final mine = _doc({
    'owner': {'user_id': 'me', 'full_name': 'Me'},
    'owner_is_viewer': true,
  });
  final theirs = _doc({
    'owner': {'user_id': 'them', 'full_name': 'Them'},
    'owner_is_viewer': false,
  });
  final ownerless = _doc({'owner': null});
  final meeting = _doc({
    'owner': {'user_id': 'them', 'full_name': 'Them'},
    'source': 'meeting',
  });

  bool matches(WorkspaceDocument doc, DocumentOwnershipFilter filter) =>
      documentMatchesOwnership(doc, filter);

  test('all keeps every document', () {
    for (final doc in [mine, theirs, ownerless, meeting]) {
      expect(matches(doc, DocumentOwnershipFilter.all), isTrue);
    }
  });

  test('mine keeps only documents the viewer owns', () {
    expect(matches(mine, DocumentOwnershipFilter.mine), isTrue);
    expect(matches(theirs, DocumentOwnershipFilter.mine), isFalse);
  });

  test('shared needs another member as owner', () {
    expect(matches(theirs, DocumentOwnershipFilter.shared), isTrue);
    expect(matches(mine, DocumentOwnershipFilter.shared), isFalse);
    expect(matches(ownerless, DocumentOwnershipFilter.shared), isFalse);
  });

  test('meetings keeps documents a meeting created', () {
    expect(matches(meeting, DocumentOwnershipFilter.meetings), isTrue);
    expect(matches(theirs, DocumentOwnershipFilter.meetings), isFalse);
    expect(meeting.ownerId, 'them');
  });

  test("a former member's document stays under All only", () {
    final former = _doc({'owner_id': 'gone', 'owner': null});
    expect(former.ownerId, 'gone');
    expect(matches(former, DocumentOwnershipFilter.all), isTrue);
    expect(matches(former, DocumentOwnershipFilter.shared), isFalse);
    expect(matches(former, DocumentOwnershipFilter.mine), isFalse);
  });

  test('personal workspaces offer All and Meetings only', () {
    expect(documentOwnershipFilters(personal: true), [
      DocumentOwnershipFilter.all,
      DocumentOwnershipFilter.meetings,
    ]);
    expect(
      documentOwnershipFilters(personal: false),
      DocumentOwnershipFilter.values,
    );
  });
}
