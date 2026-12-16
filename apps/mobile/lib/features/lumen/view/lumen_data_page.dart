import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_state.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/view/lumen_data_dialogs.dart';
import 'package:mobile/features/lumen/view/lumen_shell_frame.dart';
import 'package:mobile/l10n/l10n.dart';

/// Lumen's Data workspace: All Data + built-in Notes/Tasks/Contacts + custom
/// Datasets, search, tag/task filtering, inline task completion, Add/Generate/
/// Analyze/Import/Export actions, and record side-inspector.
class LumenDataPage extends StatefulWidget {
  const LumenDataPage({this.initialCollectionId, super.key});

  final String? initialCollectionId;

  @override
  State<LumenDataPage> createState() => _LumenDataPageState();
}

class _LumenDataPageState extends State<LumenDataPage> {
  final TextEditingController _searchController = TextEditingController();
  String? _selectedCollectionId;
  String? _selectedTag;
  String _taskStatusFilter = 'all';

  @override
  void initState() {
    super.initState();
    _selectedCollectionId = widget.initialCollectionId;
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  List<LumenRecord> _filterRecords(
    LumenWorkspaceState state,
    LumenCollection? activeCollection,
  ) {
    final query = _searchController.text.trim().toLowerCase();
    final todayStr = DateTime.now().toIso8601String().substring(0, 10);
    return state.records.where((r) {
      if (r.deleted) return false;
      if (activeCollection != null && r.collectionId != activeCollection.id) {
        return false;
      }
      if (_selectedTag != null && !r.tags.contains(_selectedTag)) {
        return false;
      }
      if (activeCollection?.kind == LumenCollectionKind.tasks &&
          _taskStatusFilter != 'all') {
        final done = r.data['done'] == true;
        final due = r.data['due_date'] as String? ?? '';
        if (_taskStatusFilter == 'done' && !done) return false;
        if (_taskStatusFilter == 'open' && done) return false;
        if (_taskStatusFilter == 'overdue' &&
            (done || due.isEmpty || due.compareTo(todayStr) >= 0)) {
          return false;
        }
      }
      if (query.isNotEmpty) {
        final combined = r.data.values.map((v) => '$v').join(' ').toLowerCase();
        if (!combined.contains(query)) return false;
      }
      return true;
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    return LumenShellFrame(
      section: LumenSection.data,
      location: Routes.lumen,
      child: BlocBuilder<LumenWorkspaceCubit, LumenWorkspaceState>(
        builder: (context, state) {
          final activeCollection = _selectedCollectionId == null
              ? null
              : state.collectionById(_selectedCollectionId!);
          final targetForCreate =
              activeCollection ?? state.collections.firstOrNull;
          final filtered = _filterRecords(state, activeCollection);
          final allTags = <String>{
            for (final r in state.records) ...r.tags,
          }.toList()..sort();

          return ListView(
            padding: EdgeInsets.fromLTRB(
              AppSpacing.lg,
              AppSpacing.md,
              AppSpacing.lg,
              AppSpacing.xxl + bottomInset,
            ),
            children: [
              // Collection selector bar.
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    AppChip(
                      label: Text(l10n.lumenAllData),
                      selected: activeCollection == null,
                      onSelected: (_) => setState(() {
                        _selectedCollectionId = null;
                        _taskStatusFilter = 'all';
                      }),
                    ),
                    for (final col in state.collections) ...[
                      const SizedBox(width: AppSpacing.xs),
                      AppChip(
                        label: Text(
                          '${col.name} '
                          '(${state.recordsForCollection(col.id).length})',
                        ),
                        selected: activeCollection?.id == col.id,
                        onSelected: (_) => setState(() {
                          _selectedCollectionId = col.id;
                          _taskStatusFilter = 'all';
                        }),
                      ),
                    ],
                    const SizedBox(width: AppSpacing.sm),
                    AppButton.outline(
                      size: AppButtonSize.small,
                      leading: const Icon(LucideIcons.plus, size: 14),
                      onPressed: () =>
                          unawaited(showLumenNewDatasetDialog(context)),
                      child: Text(l10n.lumenNewDatasetAction),
                    ),
                  ],
                ),
              ),
              const AppGap(AppSpacing.md),
              // Search + action toolbar.
              Wrap(
                spacing: AppSpacing.sm,
                runSpacing: AppSpacing.sm,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 320),
                    child: AppSearchField(
                      controller: _searchController,
                      placeholder: l10n.lumenSearchRecordsPlaceholder,
                      onChanged: (_) => setState(() {}),
                    ),
                  ),
                  if (targetForCreate != null) ...[
                    AppButton.primary(
                      size: AppButtonSize.small,
                      leading: const Icon(LucideIcons.plus, size: 14),
                      onPressed: () => unawaited(
                        showLumenRecordInspector(
                          context,
                          collection: targetForCreate,
                        ),
                      ),
                      child: Text(l10n.lumenAddAction),
                    ),
                    AppButton.secondary(
                      size: AppButtonSize.small,
                      leading: const Icon(LucideIcons.sparkles, size: 14),
                      onPressed: () => unawaited(
                        showLumenGenerateDialog(
                          context,
                          collection: targetForCreate,
                        ),
                      ),
                      child: Text(l10n.lumenGenerateAction),
                    ),
                    AppButton.outline(
                      size: AppButtonSize.small,
                      leading: const Icon(LucideIcons.barChart3, size: 14),
                      onPressed: () => unawaited(
                        showLumenAnalyzeSheet(
                          context,
                          collection: targetForCreate,
                          records: state.recordsForCollection(
                            targetForCreate.id,
                          ),
                        ),
                      ),
                      child: Text(l10n.lumenAnalyzeAction),
                    ),
                    AppButton.outline(
                      size: AppButtonSize.small,
                      leading: const Icon(LucideIcons.arrowLeftRight, size: 14),
                      onPressed: () => unawaited(
                        showLumenImportExportDialog(
                          context,
                          activeCollection: targetForCreate,
                        ),
                      ),
                      child: Text(l10n.lumenImportExportAction),
                    ),
                    AppButton.ghost(
                      size: AppButtonSize.small,
                      leading: const Icon(LucideIcons.messageSquare, size: 14),
                      onPressed: () => context.go(Routes.lumenChat),
                      child: Text(l10n.lumenAskAction),
                    ),
                  ],
                ],
              ),
              if (activeCollection?.kind == LumenCollectionKind.tasks) ...[
                const AppGap(AppSpacing.sm),
                Wrap(
                  spacing: AppSpacing.xs,
                  children: [
                    for (final status in const [
                      'all',
                      'open',
                      'overdue',
                      'done',
                    ])
                      AppChip(
                        label: Text(status),
                        selected: _taskStatusFilter == status,
                        onSelected: (_) =>
                            setState(() => _taskStatusFilter = status),
                      ),
                  ],
                ),
              ],
              if (allTags.isNotEmpty) ...[
                const AppGap(AppSpacing.sm),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: [
                      if (_selectedTag != null) ...[
                        AppChip(
                          label: Text(l10n.lumenClearTagFilter(_selectedTag!)),
                          selected: true,
                          onSelected: (_) =>
                              setState(() => _selectedTag = null),
                        ),
                        const SizedBox(width: AppSpacing.xs),
                      ],
                      for (final tag in allTags.take(12)) ...[
                        AppChip(
                          label: Text('#$tag'),
                          selected: _selectedTag == tag,
                          onSelected: (_) => setState(
                            () =>
                                _selectedTag = _selectedTag == tag ? null : tag,
                          ),
                        ),
                        const SizedBox(width: AppSpacing.xs),
                      ],
                    ],
                  ),
                ),
              ],
              if (state.lastUndoRecordId != null) ...[
                const AppGap(AppSpacing.sm),
                AppCard(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpacing.md,
                    vertical: AppSpacing.sm,
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          l10n.lumenRecordDeletedNotice,
                          style: tokens.typography.bodySm,
                        ),
                      ),
                      AppButton.outline(
                        size: AppButtonSize.small,
                        onPressed: () => unawaited(
                          context.read<LumenWorkspaceCubit>().undoLastDelete(),
                        ),
                        child: Text(l10n.lumenUndoAction),
                      ),
                    ],
                  ),
                ),
              ],
              const AppGap(AppSpacing.md),
              if (filtered.isEmpty)
                AppCard(
                  child: Column(
                    children: [
                      Icon(
                        LucideIcons.database,
                        size: 28,
                        color: tokens.colorScheme.mutedForeground,
                      ),
                      const AppGap(AppSpacing.sm),
                      Text(
                        l10n.lumenEmptyDataTitle,
                        style: tokens.typography.heading,
                      ),
                      const AppGap(AppSpacing.xs),
                      Text(
                        l10n.lumenEmptyDataBody,
                        style: tokens.typography.bodySm.copyWith(
                          color: tokens.colorScheme.mutedForeground,
                        ),
                        textAlign: TextAlign.center,
                      ),
                      const AppGap(AppSpacing.md),
                      Wrap(
                        spacing: AppSpacing.sm,
                        runSpacing: AppSpacing.sm,
                        alignment: WrapAlignment.center,
                        children: [
                          if (targetForCreate != null)
                            AppButton.primary(
                              size: AppButtonSize.small,
                              onPressed: () => unawaited(
                                showLumenRecordInspector(
                                  context,
                                  collection: targetForCreate,
                                ),
                              ),
                              child: Text(l10n.lumenAddAction),
                            ),
                          AppButton.outline(
                            size: AppButtonSize.small,
                            onPressed: () => unawaited(
                              context
                                  .read<LumenWorkspaceCubit>()
                                  .loadStarterScenario(),
                            ),
                            child: Text(l10n.lumenLoadStarterScenario),
                          ),
                        ],
                      ),
                    ],
                  ),
                )
              else
                for (final rec in filtered) ...[
                  _LumenRecordRowCard(
                    record: rec,
                    collection: state.collectionById(rec.collectionId),
                    onTap: () {
                      final col = state.collectionById(rec.collectionId);
                      if (col != null) {
                        unawaited(
                          showLumenRecordInspector(
                            context,
                            collection: col,
                            record: rec,
                          ),
                        );
                      }
                    },
                    onTagTap: (tag) => setState(() => _selectedTag = tag),
                  ),
                  const AppGap(AppSpacing.sm),
                ],
            ],
          );
        },
      ),
    );
  }
}

class _LumenRecordRowCard extends StatelessWidget {
  const _LumenRecordRowCard({
    required this.record,
    required this.collection,
    required this.onTap,
    required this.onTagTap,
  });

  final LumenRecord record;
  final LumenCollection? collection;
  final VoidCallback onTap;
  final ValueChanged<String> onTagTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final l10n = context.l10n;
    final isTask = collection?.kind == LumenCollectionKind.tasks;
    final done = record.data['done'] == true;
    final previewParts = <String>[];
    if (collection != null) {
      for (final field in collection!.fields.skip(1).take(3)) {
        final v = record.data[field.key];
        if (v != null && '$v'.trim().isNotEmpty && field.key != 'tags') {
          previewParts.add('${field.label}: $v');
        }
      }
    }

    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(AppSpacing.md),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (isTask) ...[
            GestureDetector(
              onTap: () {
                final updated = Map<String, dynamic>.from(record.data)
                  ..['done'] = !done;
                unawaited(
                  context.read<LumenWorkspaceCubit>().updateRecord(
                    record.id,
                    updated,
                  ),
                );
              },
              child: Padding(
                padding: const EdgeInsets.only(right: AppSpacing.sm, top: 2),
                child: Icon(
                  done ? LucideIcons.circleCheck : LucideIcons.circle,
                  size: 18,
                  color: done
                      ? tokens.colorScheme.success
                      : tokens.colorScheme.mutedForeground,
                ),
              ),
            ),
          ],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        record.titleFor(collection),
                        style: tokens.typography.ui.copyWith(
                          decoration: isTask && done
                              ? TextDecoration.lineThrough
                              : null,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (collection != null) ...[
                      const SizedBox(width: AppSpacing.xs),
                      AppBadge.outline(child: Text(collection!.name)),
                    ],
                    if (record.synthetic) ...[
                      const SizedBox(width: AppSpacing.xs),
                      AppBadge(
                        variant: AppBadgeVariant.warning,
                        child: Text(l10n.lumenSyntheticBadge),
                      ),
                    ],
                  ],
                ),
                if (previewParts.isNotEmpty) ...[
                  const AppGap(AppSpacing.xs),
                  Text(
                    previewParts.join(' · '),
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
                if (record.tags.isNotEmpty) ...[
                  const AppGap(AppSpacing.xs),
                  Wrap(
                    spacing: AppSpacing.xs,
                    runSpacing: AppSpacing.xs,
                    children: [
                      for (final tag in record.tags)
                        GestureDetector(
                          onTap: () => onTagTap(tag),
                          child: AppBadge(child: Text('#$tag')),
                        ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
