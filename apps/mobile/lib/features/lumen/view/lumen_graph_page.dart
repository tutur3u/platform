import 'dart:async';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/theme/sorbet/sorbet_tokens.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_state.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/services/lumen_graph_service.dart';
import 'package:mobile/features/lumen/view/lumen_data_dialogs.dart';
import 'package:mobile/features/lumen/view/lumen_shell_frame.dart';
import 'package:mobile/l10n/l10n.dart';

/// Lumen's interactive Knowledge Graph + Graph Review (suggested links,
/// duplicates with field comparison/consolidation, and gaps).
class LumenGraphPage extends StatefulWidget {
  const LumenGraphPage({super.key});

  @override
  State<LumenGraphPage> createState() => _LumenGraphPageState();
}

class _LumenGraphPageState extends State<LumenGraphPage> {
  final TextEditingController _searchController = TextEditingController();
  String? _collectionFilterId;
  bool _showReview = false;

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  List<Color> _collectionPalette(BuildContext context) {
    final sorbet = SorbetTokens.maybeOf(context);
    final c = context.tokens.colorScheme;
    if (sorbet != null) {
      return [
        sorbet.hues.blue.ink,
        sorbet.hues.green.ink,
        sorbet.hues.purple.ink,
        sorbet.hues.orange.ink,
        sorbet.hues.pink.ink,
        sorbet.hues.yellow.ink,
      ];
    }
    return [c.primary, c.info, c.success, c.warning, c.destructive];
  }

  Future<void> _inspectNode(
    BuildContext context,
    LumenWorkspaceState state,
    LumenGraphNode node,
  ) async {
    final rec = state.recordById(node.id);
    final col = rec == null ? null : state.collectionById(rec.collectionId);
    if (rec == null || col == null) return;
    await showLumenRecordInspector(context, collection: col, record: rec);
  }

  Future<void> _showDuplicateConsolidateDialog(
    BuildContext context,
    LumenWorkspaceState state,
    LumenReviewSuggestion item,
  ) async {
    final left = state.recordById(item.leftRecordId);
    final right = item.rightRecordId == null
        ? null
        : state.recordById(item.rightRecordId!);
    final col = left == null ? null : state.collectionById(left.collectionId);
    if (left == null || right == null || col == null) return;
    final l10n = context.l10n;
    final cubit = context.read<LumenWorkspaceCubit>();

    String formatCompare(LumenField f) {
      final compared = l10n.lumenCompareValues(
        '${left.data[f.key] ?? ''}',
        '${right.data[f.key] ?? ''}',
      );
      return '${f.label}: $compared';
    }

    await showAppDialog<void>(
      context: context,
      builder: (dialogContext) {
        final tokens = dialogContext.tokens;
        return AppDialog(
          title: l10n.lumenReviewCompareTitle,
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                l10n.lumenReviewCompareHint,
                style: tokens.typography.caption.copyWith(
                  color: tokens.colorScheme.mutedForeground,
                ),
              ),
              const AppGap(AppSpacing.md),
              for (final f in col.fields)
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.xs),
                  child: Text(
                    formatCompare(f),
                    style: tokens.typography.bodySm,
                  ),
                ),
            ],
          ),
          actions: [
            AppButton.outline(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: Text(l10n.commonCancel),
            ),
            AppButton.primary(
              onPressed: () async {
                final merged = Map<String, dynamic>.from(left.data);
                for (final entry in right.data.entries) {
                  final existing = merged[entry.key];
                  if (existing == null || '$existing'.trim().isEmpty) {
                    merged[entry.key] = entry.value;
                  }
                }
                await cubit.updateRecord(
                  left.id,
                  merged,
                  reason: 'consolidate',
                );
                await cubit.dismissReviewSuggestion(item.key);
                if (dialogContext.mounted) Navigator.of(dialogContext).pop();
              },
              child: Text(l10n.lumenReviewCopyMissingAction),
            ),
          ],
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    return LumenShellFrame(
      section: LumenSection.graph,
      location: Routes.lumenGraph,
      child: BlocBuilder<LumenWorkspaceCubit, LumenWorkspaceState>(
        builder: (context, state) {
          final cubit = context.read<LumenWorkspaceCubit>();
          final projection = cubit.graphService.buildProjection(
            cubit.currentSnapshot,
            collectionFilterId: _collectionFilterId,
            searchQuery: _searchController.text,
          );
          final reviewItems = cubit.graphService.computeReview(
            cubit.currentSnapshot,
            collectionFilterId: _collectionFilterId,
          );
          final palette = _collectionPalette(context);
          final colorByCollection = <String, Color>{
            for (var i = 0; i < state.collections.length; i++)
              state.collections[i].id: palette[i % palette.length],
          };

          return Column(
            children: [
              // Filter + Review toggle bar.
              Padding(
                padding: const EdgeInsets.fromLTRB(
                  AppSpacing.lg,
                  AppSpacing.md,
                  AppSpacing.lg,
                  AppSpacing.sm,
                ),
                child: Wrap(
                  spacing: AppSpacing.sm,
                  runSpacing: AppSpacing.sm,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 260),
                      child: AppSearchField(
                        controller: _searchController,
                        placeholder: l10n.lumenGraphSearchPlaceholder,
                        onChanged: (_) => setState(() {}),
                      ),
                    ),
                    AppChip(
                      label: Text(l10n.lumenAllData),
                      selected: _collectionFilterId == null,
                      onSelected: (_) =>
                          setState(() => _collectionFilterId = null),
                    ),
                    for (final c in state.collections)
                      AppChip(
                        label: Text(c.name),
                        selected: _collectionFilterId == c.id,
                        onSelected: (_) =>
                            setState(() => _collectionFilterId = c.id),
                      ),
                    AppButton.outline(
                      size: AppButtonSize.small,
                      selected: _showReview,
                      leading: const Icon(LucideIcons.scanSearch, size: 14),
                      onPressed: () =>
                          setState(() => _showReview = !_showReview),
                      child: Text(
                        l10n.lumenGraphReviewCount(reviewItems.length),
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: _showReview
                    ? _buildReviewList(
                        context,
                        state,
                        cubit,
                        reviewItems,
                        bottomInset,
                      )
                    : projection.nodes.isEmpty
                    ? Center(
                        child: Text(
                          l10n.lumenGraphEmpty,
                          style: tokens.typography.bodySm.copyWith(
                            color: tokens.colorScheme.mutedForeground,
                          ),
                        ),
                      )
                    : Padding(
                        padding: EdgeInsets.fromLTRB(
                          AppSpacing.lg,
                          0,
                          AppSpacing.lg,
                          AppSpacing.lg + bottomInset,
                        ),
                        child: AppCard(
                          padding: EdgeInsets.zero,
                          child: Stack(
                            children: [
                              InteractiveViewer(
                                minScale: 0.4,
                                maxScale: 3,
                                boundaryMargin: const EdgeInsets.all(200),
                                child: SizedBox(
                                  width: 720,
                                  height: 520,
                                  child: GestureDetector(
                                    onTapUp: (details) {
                                      final pos = details.localPosition;
                                      for (final node in projection.nodes) {
                                        final dx = pos.dx - node.x;
                                        final dy = pos.dy - node.y;
                                        if (sqrt(dx * dx + dy * dy) <= 22) {
                                          unawaited(
                                            _inspectNode(context, state, node),
                                          );
                                          break;
                                        }
                                      }
                                    },
                                    child: CustomPaint(
                                      painter: _LumenGraphPainter(
                                        projection: projection,
                                        colorByCollection: colorByCollection,
                                        edgeColor: tokens.colorScheme.border,
                                        labelColor:
                                            tokens.colorScheme.foreground,
                                        fallbackColor:
                                            tokens.colorScheme.primary,
                                        labelStyle: tokens.typography.caption,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                              Positioned(
                                left: AppSpacing.md,
                                top: AppSpacing.md,
                                child: Wrap(
                                  spacing: AppSpacing.xs,
                                  children: [
                                    for (final area
                                        in projection.areaCounts.entries)
                                      AppBadge(
                                        child: Text(
                                          '${area.key}: ${area.value}',
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
              ),
            ],
          );
        },
      ),
    );
  }

  Widget _buildReviewList(
    BuildContext context,
    LumenWorkspaceState state,
    LumenWorkspaceCubit cubit,
    List<LumenReviewSuggestion> items,
    double bottomInset,
  ) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final strongLinks = items
        .where(
          (i) =>
              i.kind == LumenReviewSuggestionKind.connect &&
              i.strength >= 0.7 &&
              i.rightRecordId != null,
        )
        .take(50)
        .toList();

    return ListView(
      padding: EdgeInsets.fromLTRB(
        AppSpacing.lg,
        AppSpacing.sm,
        AppSpacing.lg,
        AppSpacing.xxl + bottomInset,
      ),
      children: [
        if (strongLinks.isNotEmpty) ...[
          Row(
            children: [
              Text(
                l10n.lumenGraphReviewSummary(items.length),
                style: tokens.typography.caption.copyWith(
                  color: tokens.colorScheme.mutedForeground,
                ),
              ),
              const Spacer(),
              AppButton.primary(
                size: AppButtonSize.small,
                onPressed: () async {
                  for (final s in strongLinks) {
                    await cubit.linkRecords(
                      sourceId: s.leftRecordId,
                      targetId: s.rightRecordId!,
                      label: s.suggestedLabel ?? 'related',
                      origin: LumenRelationshipOrigin.suggestion,
                    );
                  }
                },
                child: Text(l10n.lumenReviewQuickApply(strongLinks.length)),
              ),
            ],
          ),
          const AppGap(AppSpacing.md),
        ],
        if (items.isEmpty)
          AppCard(
            child: Text(
              l10n.lumenGraphReviewEmpty,
              style: tokens.typography.bodySm.copyWith(
                color: tokens.colorScheme.mutedForeground,
              ),
            ),
          )
        else
          for (final item in items) ...[
            AppCard(
              padding: const EdgeInsets.all(AppSpacing.md),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            AppBadge.outline(child: Text(item.kind.name)),
                            const SizedBox(width: AppSpacing.xs),
                            Expanded(
                              child: Text(
                                item.rightTitle == null
                                    ? item.leftTitle
                                    : '${item.leftTitle} ↔ ${item.rightTitle}',
                                style: tokens.typography.ui,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                        const AppGap(AppSpacing.xs),
                        Text(
                          item.reason,
                          style: tokens.typography.caption.copyWith(
                            color: tokens.colorScheme.mutedForeground,
                          ),
                        ),
                      ],
                    ),
                  ),
                  AppButton.ghost(
                    size: AppButtonSize.small,
                    onPressed: () =>
                        unawaited(cubit.dismissReviewSuggestion(item.key)),
                    child: Text(l10n.lumenDismissAction),
                  ),
                  if (item.kind == LumenReviewSuggestionKind.connect &&
                      item.rightRecordId != null)
                    AppButton.primary(
                      size: AppButtonSize.small,
                      onPressed: () => unawaited(
                        cubit.linkRecords(
                          sourceId: item.leftRecordId,
                          targetId: item.rightRecordId!,
                          label: item.suggestedLabel ?? 'related',
                          origin: LumenRelationshipOrigin.suggestion,
                        ),
                      ),
                      child: Text(l10n.lumenLinkAction),
                    )
                  else if (item.kind == LumenReviewSuggestionKind.duplicate)
                    AppButton.outline(
                      size: AppButtonSize.small,
                      onPressed: () => unawaited(
                        _showDuplicateConsolidateDialog(context, state, item),
                      ),
                      child: Text(l10n.lumenReviewCompareAction),
                    ),
                ],
              ),
            ),
            const AppGap(AppSpacing.sm),
          ],
      ],
    );
  }
}

class _LumenGraphPainter extends CustomPainter {
  const _LumenGraphPainter({
    required this.projection,
    required this.colorByCollection,
    required this.edgeColor,
    required this.labelColor,
    required this.fallbackColor,
    required this.labelStyle,
  });

  final LumenGraphProjection projection;
  final Map<String, Color> colorByCollection;
  final Color edgeColor;
  final Color labelColor;
  final Color fallbackColor;
  final TextStyle labelStyle;

  @override
  void paint(Canvas canvas, Size size) {
    final nodeMap = {for (final n in projection.nodes) n.id: n};
    final edgePaint = Paint()
      ..color = edgeColor
      ..strokeWidth = 1.5;

    for (final edge in projection.edges) {
      final src = nodeMap[edge.sourceId];
      final tgt = nodeMap[edge.targetId];
      if (src == null || tgt == null) continue;
      canvas.drawLine(Offset(src.x, src.y), Offset(tgt.x, tgt.y), edgePaint);
    }

    for (final node in projection.nodes) {
      final fill = colorByCollection[node.collectionId] ?? fallbackColor;
      final radius = min<double>(16, 8 + node.degree * 1.4);
      canvas.drawCircle(Offset(node.x, node.y), radius, Paint()..color = fill);
      final tp = TextPainter(
        text: TextSpan(
          text: node.title.length > 22
              ? '${node.title.substring(0, 22)}…'
              : node.title,
          style: labelStyle.copyWith(color: labelColor),
        ),
        textDirection: TextDirection.ltr,
        maxLines: 1,
      )..layout(maxWidth: 140);
      tp.paint(canvas, Offset(node.x - tp.width / 2, node.y + radius + 4));
    }
  }

  @override
  bool shouldRepaint(covariant _LumenGraphPainter oldDelegate) =>
      oldDelegate.projection != projection;
}
