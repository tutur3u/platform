part of 'task_boards_view.dart';

enum _BoardSort {
  original,
  nameAsc,
  nameDesc,
  newest,
  oldest;

  String label(AppLocalizations l10n) => switch (this) {
    original => l10n.taskBoardsSortDefault,
    nameAsc => l10n.taskBoardsSortNameAsc,
    nameDesc => l10n.taskBoardsSortNameDesc,
    newest => l10n.taskBoardsSortNewest,
    oldest => l10n.taskBoardsSortOldest,
  };

  int compare(TaskBoardSummary a, TaskBoardSummary b) {
    // Missing names and dates stay last in either direction.
    int ordered<T>(T? left, T? right, int Function(T, T) compareValues) {
      if (left == null || right == null) {
        if (left == right) return a.id.compareTo(b.id);
        return left == null ? 1 : -1;
      }
      final order = compareValues(left, right);
      if (order == 0) return a.id.compareTo(b.id);
      return this == nameDesc || this == newest ? -order : order;
    }

    if (this == nameAsc || this == nameDesc) {
      return ordered<String>(
        a.name?.toLowerCase(),
        b.name?.toLowerCase(),
        (left, right) => left.compareTo(right),
      );
    }
    return ordered<DateTime>(
      a.createdAt,
      b.createdAt,
      (left, right) => left.compareTo(right),
    );
  }
}
