import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/features/office/office_list_view.dart';

OfficeItem _item(String id, String title, DateTime? updatedAt) => OfficeItem(
  id: id,
  wsId: 'ws',
  kind: 'slides',
  title: title,
  contentSchema: 'slides',
  contentSchemaVersion: 1,
  revision: 1,
  visibility: 'workspace',
  updatedAt: updatedAt,
);

void main() {
  final now = DateTime(2026, 12, 16, 15);

  test('buckets by calendar day, not by 24-hour windows', () {
    expect(
      officeDateGroup(DateTime(2026, 12, 16, 0, 5), now),
      OfficeDateGroup.today,
    );
    expect(
      officeDateGroup(DateTime(2026, 12, 15, 23, 59), now),
      OfficeDateGroup.yesterday,
    );
    expect(officeDateGroup(DateTime(2026, 12, 10), now), OfficeDateGroup.week);
    expect(
      officeDateGroup(DateTime(2026, 12, 9), now),
      OfficeDateGroup.earlier,
    );
    expect(officeDateGroup(null, now), OfficeDateGroup.earlier);
  });

  test('edited sort puts the newest first and undated rows last', () {
    final rows = sortOfficeItems([
      _item('a', 'Alpha', DateTime(2026, 12)),
      _item('b', 'beta', null),
      _item('c', 'Gamma', DateTime(2026, 12, 16, 9)),
    ], OfficeSort.edited);
    expect(rows.map((row) => row.id), ['c', 'a', 'b']);
  });

  test('title sort is case-insensitive and stable by id', () {
    final rows = sortOfficeItems([
      _item('2', 'beta', null),
      _item('1', 'Alpha', null),
      _item('0', 'beta', null),
    ], OfficeSort.title);
    expect(rows.map((row) => row.id), ['1', '0', '2']);
  });

  test('groups in recency order and skips empty groups', () {
    final sorted = sortOfficeItems([
      _item('old', 'Old', DateTime(2026, 11)),
      _item('today', 'Today', DateTime(2026, 12, 16, 8)),
    ], OfficeSort.edited);
    final groups = groupOfficeItems(sorted, OfficeSort.edited, now);
    expect(groups.map((group) => group.$1), [
      OfficeDateGroup.today,
      OfficeDateGroup.earlier,
    ]);
    expect(groupOfficeItems(sorted, OfficeSort.title, now).single.$1, isNull);
    expect(groupOfficeItems(const [], OfficeSort.edited, now), isEmpty);
  });

  test('parses API rows, including content presence and revision', () {
    final item = OfficeItem.fromJson(const {
      'id': 'i',
      'ws_id': 'w',
      'kind': 'sheet',
      'title': 'Budget',
      'content_schema': 'sheet',
      'content_schema_version': 1,
      'revision': 7,
      'visibility': 'workspace',
      'updated_at': '2026-12-16T01:00:00Z',
      'content': null,
    });
    expect(item.revision, 7);
    expect(item.hasContent, isTrue);
    expect(item.content, isNull);
    expect(item.updatedAt, DateTime.utc(2026, 12, 16, 1));
    expect(OfficeItem.fromJson(const {'id': 'x'}).hasContent, isFalse);
  });
}
