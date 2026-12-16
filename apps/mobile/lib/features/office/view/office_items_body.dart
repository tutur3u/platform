import 'package:flutter/material.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/features/office/office_kind_copy.dart';
import 'package:mobile/features/office/office_list_view.dart';
import 'package:mobile/features/office/view/office_item_row.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/nova_refresh_indicator.dart';

/// Scrollable body of the Office list: admission, loading, error and empty
/// states, then items grouped by recency.
class OfficeItemsBody extends StatelessWidget {
  const OfficeItemsBody({
    required this.copy,
    required this.hasWorkspace,
    required this.admission,
    required this.items,
    required this.sort,
    required this.loading,
    required this.loadingMore,
    required this.hasMore,
    required this.searching,
    required this.error,
    required this.canCreate,
    required this.onRefresh,
    required this.onLoadMore,
    required this.onCreate,
    required this.onOpen,
    required this.onMore,
    super.key,
  });

  final OfficeKindCopy copy;
  final bool hasWorkspace;
  final OfficeContext? admission;
  final List<OfficeItem> items;
  final OfficeSort sort;
  final bool loading;
  final bool loadingMore;
  final bool hasMore;
  final bool searching;
  final String? error;
  final bool canCreate;
  final Future<void> Function() onRefresh;
  final VoidCallback onLoadMore;
  final VoidCallback onCreate;
  final ValueChanged<OfficeItem> onOpen;
  final ValueChanged<OfficeItem> onMore;

  String _groupLabel(AppLocalizations l10n, OfficeDateGroup group) =>
      switch (group) {
        OfficeDateGroup.today => l10n.officeGroupToday,
        OfficeDateGroup.yesterday => l10n.officeGroupYesterday,
        OfficeDateGroup.week => l10n.officeGroupWeek,
        OfficeDateGroup.earlier => l10n.officeGroupEarlier,
      };

  List<Widget> _content(BuildContext context) {
    final l10n = context.l10n;
    if (!hasWorkspace || admission?.available == false) {
      return [
        AppStateMessage(
          icon: copy.icon,
          title: l10n.officeUnavailableTitle,
          message: l10n.officeUnavailableDescription,
        ),
      ];
    }
    if (error != null && items.isEmpty) {
      return [
        AppStateMessage(
          icon: LucideIcons.circleAlert,
          title: l10n.officeLoadErrorTitle,
          message: error,
          tone: AppTone.destructive,
          actionLabel: l10n.commonRetry,
          onAction: onRefresh,
        ),
      ];
    }
    if (loading && items.isEmpty) {
      return const [AppSkeletonRows(count: 6)];
    }
    if (items.isEmpty) {
      return [
        AppStateMessage(
          icon: copy.icon,
          title: searching ? l10n.officeSearchEmpty : copy.emptyTitle(l10n),
          message: searching ? null : copy.emptyDescription(l10n),
          actionLabel: !searching && canCreate ? copy.newLabel(l10n) : null,
          onAction: !searching && canCreate ? onCreate : null,
        ),
      ];
    }
    final sorted = sortOfficeItems(items, sort);
    final groups = groupOfficeItems(sorted, sort, DateTime.now());
    return [
      for (final (group, rows) in groups)
        AppGroupedSection.spaced(
          caption: group == null ? null : _groupLabel(l10n, group),
          children: [
            for (final item in rows)
              OfficeItemRow(
                key: ValueKey(item.id),
                item: item,
                icon: copy.icon,
                onOpen: () => onOpen(item),
                onMore: () => onMore(item),
              ),
          ],
        ),
      if (hasMore)
        Center(
          child: AppButton.secondary(
            onPressed: loadingMore ? null : onLoadMore,
            child: loadingMore
                ? const AppLoadingIndicator.inline()
                : Text(copy.moreLabel(l10n)),
          ),
        ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    return NovaRefreshIndicator(
      onRefresh: onRefresh,
      child: AppPageListView(
        physics: const AlwaysScrollableScrollPhysics(),
        children: _content(context),
      ),
    );
  }
}
