import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_state.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/models/lumen_workspace_models.dart';
import 'package:mobile/features/lumen/services/lumen_graph_service.dart';
import 'package:mobile/features/lumen/view/lumen_shell_frame.dart';
import 'package:mobile/l10n/l10n.dart';

/// Lumen Studio: per-project reusable Memories & Skills (selectable in Chat,
/// auto-revoked on edit) plus Dreaming on-demand link discovery.
class LumenStudioPage extends StatefulWidget {
  const LumenStudioPage({super.key});

  @override
  State<LumenStudioPage> createState() => _LumenStudioPageState();
}

class _LumenStudioPageState extends State<LumenStudioPage> {
  List<LumenReviewSuggestion>? _dreamProposals;

  Future<void> _showEntryDialog(
    BuildContext context, {
    required LumenStudioKind kind,
    LumenStudioEntry? existing,
  }) async {
    final l10n = context.l10n;
    final cubit = context.read<LumenWorkspaceCubit>();
    final titleCtrl = TextEditingController(text: existing?.title ?? '');
    final bodyCtrl = TextEditingController(text: existing?.body ?? '');
    try {
      await showAppDialog<void>(
        context: context,
        builder: (dialogContext) => AppDialog(
          title: existing == null
              ? (kind == LumenStudioKind.memory
                    ? l10n.lumenStudioNewMemory
                    : l10n.lumenStudioNewSkill)
              : existing.title,
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              AppTextField(
                controller: titleCtrl,
                label: l10n.lumenStudioEntryTitleLabel,
                placeholder: l10n.lumenStudioEntryTitlePlaceholder,
              ),
              const AppGap(AppSpacing.md),
              AppTextField(
                controller: bodyCtrl,
                label: l10n.lumenStudioEntryBodyLabel,
                placeholder: l10n.lumenStudioEntryBodyPlaceholder,
                minLines: 4,
                maxLines: 8,
              ),
            ],
          ),
          actions: [
            AppButton.outline(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: Text(l10n.commonCancel),
            ),
            AppButton.primary(
              onPressed: () {
                if (titleCtrl.text.trim().isEmpty ||
                    bodyCtrl.text.trim().isEmpty) {
                  return;
                }
                Navigator.of(dialogContext).pop();
                unawaited(
                  cubit.upsertStudioEntry(
                    id: existing?.id,
                    kind: kind,
                    title: titleCtrl.text,
                    body: bodyCtrl.text,
                  ),
                );
              },
              child: Text(l10n.commonSave),
            ),
          ],
        ),
      );
    } finally {
      titleCtrl.dispose();
      bodyCtrl.dispose();
    }
  }

  void _runDreaming(LumenWorkspaceCubit cubit) {
    final suggestions = cubit.graphService
        .computeReview(cubit.currentSnapshot)
        .where((s) => s.kind == LumenReviewSuggestionKind.connect)
        .toList();
    setState(() => _dreamProposals = suggestions);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    return LumenShellFrame(
      section: LumenSection.studio,
      location: Routes.lumenStudio,
      child: BlocBuilder<LumenWorkspaceCubit, LumenWorkspaceState>(
        builder: (context, state) {
          final cubit = context.read<LumenWorkspaceCubit>();
          final memories = state.studioEntries
              .where((e) => e.kind == LumenStudioKind.memory)
              .toList();
          final skills = state.studioEntries
              .where((e) => e.kind == LumenStudioKind.skill)
              .toList();

          return ListView(
            padding: EdgeInsets.fromLTRB(
              AppSpacing.lg,
              AppSpacing.md,
              AppSpacing.lg,
              AppSpacing.xxl + bottomInset,
            ),
            children: [
              Text(
                l10n.lumenStudioSubtitle,
                style: tokens.typography.bodySm.copyWith(
                  color: tokens.colorScheme.mutedForeground,
                ),
              ),
              const AppGap(AppSpacing.lg),
              // Memories section.
              Row(
                children: [
                  Text(
                    l10n.lumenStudioMemoriesTitle,
                    style: tokens.typography.heading,
                  ),
                  const Spacer(),
                  AppButton.outline(
                    size: AppButtonSize.small,
                    leading: const Icon(LucideIcons.plus, size: 14),
                    onPressed: () => unawaited(
                      _showEntryDialog(context, kind: LumenStudioKind.memory),
                    ),
                    child: Text(l10n.lumenStudioNewMemory),
                  ),
                ],
              ),
              const AppGap(AppSpacing.sm),
              if (memories.isEmpty)
                AppCard(
                  child: Text(
                    l10n.lumenStudioNoMemories,
                    style: tokens.typography.bodySm.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                )
              else
                for (final entry in memories) ...[
                  _StudioEntryCard(
                    entry: entry,
                    onEdit: () => unawaited(
                      _showEntryDialog(
                        context,
                        kind: LumenStudioKind.memory,
                        existing: entry,
                      ),
                    ),
                    onDelete: () =>
                        unawaited(cubit.deleteStudioEntry(entry.id)),
                  ),
                  const AppGap(AppSpacing.sm),
                ],
              const AppGap(AppSpacing.lg),
              // Skills section.
              Row(
                children: [
                  Text(
                    l10n.lumenStudioSkillsTitle,
                    style: tokens.typography.heading,
                  ),
                  const Spacer(),
                  AppButton.outline(
                    size: AppButtonSize.small,
                    leading: const Icon(LucideIcons.plus, size: 14),
                    onPressed: () => unawaited(
                      _showEntryDialog(context, kind: LumenStudioKind.skill),
                    ),
                    child: Text(l10n.lumenStudioNewSkill),
                  ),
                ],
              ),
              const AppGap(AppSpacing.sm),
              if (skills.isEmpty)
                AppCard(
                  child: Text(
                    l10n.lumenStudioNoSkills,
                    style: tokens.typography.bodySm.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                )
              else
                for (final entry in skills) ...[
                  _StudioEntryCard(
                    entry: entry,
                    onEdit: () => unawaited(
                      _showEntryDialog(
                        context,
                        kind: LumenStudioKind.skill,
                        existing: entry,
                      ),
                    ),
                    onDelete: () =>
                        unawaited(cubit.deleteStudioEntry(entry.id)),
                  ),
                  const AppGap(AppSpacing.sm),
                ],
              const AppGap(AppSpacing.lg),
              // Dreaming section.
              Row(
                children: [
                  Text(
                    l10n.lumenDreamingTitle,
                    style: tokens.typography.heading,
                  ),
                  const Spacer(),
                  AppButton.primary(
                    size: AppButtonSize.small,
                    leading: const Icon(LucideIcons.sparkles, size: 14),
                    onPressed: () => _runDreaming(cubit),
                    child: Text(l10n.lumenDreamingRunAction),
                  ),
                ],
              ),
              const AppGap(AppSpacing.xs),
              Text(
                l10n.lumenDreamingSubtitle,
                style: tokens.typography.caption.copyWith(
                  color: tokens.colorScheme.mutedForeground,
                ),
              ),
              const AppGap(AppSpacing.sm),
              if (_dreamProposals != null)
                if (_dreamProposals!.isEmpty)
                  AppCard(
                    child: Text(
                      l10n.lumenDreamingNone,
                      style: tokens.typography.bodySm.copyWith(
                        color: tokens.colorScheme.mutedForeground,
                      ),
                    ),
                  )
                else
                  for (final s in _dreamProposals!) ...[
                    AppCard(
                      padding: const EdgeInsets.all(AppSpacing.md),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${s.leftTitle} ↔ ${s.rightTitle ?? ''}',
                                  style: tokens.typography.ui,
                                ),
                                Text(
                                  s.reason,
                                  style: tokens.typography.caption.copyWith(
                                    color: tokens.colorScheme.mutedForeground,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          AppButton.ghost(
                            size: AppButtonSize.small,
                            onPressed: () {
                              unawaited(cubit.dismissReviewSuggestion(s.key));
                              setState(
                                () => _dreamProposals = _dreamProposals!
                                    .where((x) => x.key != s.key)
                                    .toList(),
                              );
                            },
                            child: Text(l10n.lumenDismissAction),
                          ),
                          AppButton.primary(
                            size: AppButtonSize.small,
                            onPressed: () async {
                              if (s.rightRecordId == null) return;
                              await cubit.linkRecords(
                                sourceId: s.leftRecordId,
                                targetId: s.rightRecordId!,
                                label: s.suggestedLabel ?? 'related',
                                origin: LumenRelationshipOrigin.suggestion,
                              );
                              if (mounted) {
                                setState(
                                  () => _dreamProposals = _dreamProposals!
                                      .where((x) => x.key != s.key)
                                      .toList(),
                                );
                              }
                            },
                            child: Text(l10n.lumenLinkAction),
                          ),
                        ],
                      ),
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

class _StudioEntryCard extends StatelessWidget {
  const _StudioEntryCard({
    required this.entry,
    required this.onEdit,
    required this.onDelete,
  });

  final LumenStudioEntry entry;
  final VoidCallback onEdit;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final l10n = context.l10n;
    return AppCard(
      onTap: onEdit,
      padding: const EdgeInsets.all(AppSpacing.md),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(entry.title, style: tokens.typography.ui),
                const AppGap(AppSpacing.xs),
                Text(
                  entry.body,
                  style: tokens.typography.bodySm.copyWith(
                    color: tokens.colorScheme.mutedForeground,
                  ),
                  maxLines: 3,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
          AppIconButton(
            icon: const Icon(LucideIcons.trash2, size: 15),
            tooltip: l10n.commonDelete,
            onPressed: onDelete,
          ),
        ],
      ),
    );
  }
}
