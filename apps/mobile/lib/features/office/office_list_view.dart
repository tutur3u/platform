import 'package:mobile/data/models/office/office_item.dart';

enum OfficeSort { edited, title }

/// Recency buckets shown as list section headers, matching the web Docs
/// list (today, yesterday, previous 7 days, earlier).
enum OfficeDateGroup { today, yesterday, week, earlier }

OfficeDateGroup officeDateGroup(DateTime? updatedAt, DateTime now) {
  if (updatedAt == null) return OfficeDateGroup.earlier;
  final local = updatedAt.toLocal();
  final today = DateTime(now.year, now.month, now.day);
  final day = DateTime(local.year, local.month, local.day);
  final days = today.difference(day).inDays;
  if (days <= 0) return OfficeDateGroup.today;
  if (days == 1) return OfficeDateGroup.yesterday;
  if (days < 7) return OfficeDateGroup.week;
  return OfficeDateGroup.earlier;
}

/// Sorted copy of [items]. The API pages by id, so recency order is applied
/// on the loaded rows.
List<OfficeItem> sortOfficeItems(List<OfficeItem> items, OfficeSort sort) {
  final sorted = [...items];
  if (sort == OfficeSort.title) {
    sorted.sort((a, b) {
      final byTitle = a.title.toLowerCase().compareTo(b.title.toLowerCase());
      return byTitle != 0 ? byTitle : a.id.compareTo(b.id);
    });
    return sorted;
  }
  sorted.sort((a, b) {
    final aTime = a.updatedAt ?? a.createdAt;
    final bTime = b.updatedAt ?? b.createdAt;
    if (aTime == null && bTime == null) return a.id.compareTo(b.id);
    if (aTime == null) return 1;
    if (bTime == null) return -1;
    final byTime = bTime.compareTo(aTime);
    return byTime != 0 ? byTime : a.id.compareTo(b.id);
  });
  return sorted;
}

/// Groups already-sorted [items] by recency, keeping group order stable.
/// Title sort returns one unlabelled group.
List<(OfficeDateGroup?, List<OfficeItem>)> groupOfficeItems(
  List<OfficeItem> items,
  OfficeSort sort,
  DateTime now,
) {
  if (items.isEmpty) return const [];
  if (sort == OfficeSort.title) return [(null, items)];
  final groups = <OfficeDateGroup, List<OfficeItem>>{};
  for (final item in items) {
    groups
        .putIfAbsent(
          officeDateGroup(item.updatedAt ?? item.createdAt, now),
          () => [],
        )
        .add(item);
  }
  return [
    for (final group in OfficeDateGroup.values)
      if (groups[group] case final rows?) (group, rows),
  ];
}
