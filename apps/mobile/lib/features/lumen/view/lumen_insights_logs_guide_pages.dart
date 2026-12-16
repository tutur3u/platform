import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_state.dart';
import 'package:mobile/features/lumen/view/lumen_shell_frame.dart';
import 'package:mobile/l10n/l10n.dart';

/// Lumen Insights: Usage & spend analytics, monthly budget alert status, Audit
/// log, and Retention cleanup.
class LumenInsightsPage extends StatefulWidget {
  const LumenInsightsPage({super.key});

  @override
  State<LumenInsightsPage> createState() => _LumenInsightsPageState();
}

class _LumenInsightsPageState extends State<LumenInsightsPage> {
  String _tab = 'usage';

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    return LumenShellFrame(
      section: LumenSection.insights,
      location: Routes.lumenInsights,
      child: BlocBuilder<LumenWorkspaceCubit, LumenWorkspaceState>(
        builder: (context, state) {
          final totalTokens = state.usage.fold<int>(
            0,
            (sum, u) => sum + u.totalTokens,
          );
          final spend = state.monthlySpendUsd;
          final alertLimit = state.settings.budget.monthlyAlertAmount;

          return ListView(
            padding: EdgeInsets.fromLTRB(
              AppSpacing.lg,
              AppSpacing.md,
              AppSpacing.lg,
              AppSpacing.xxl + bottomInset,
            ),
            children: [
              Wrap(
                spacing: AppSpacing.xs,
                children: [
                  AppChip(
                    label: Text(l10n.lumenInsightsUsageTab),
                    selected: _tab == 'usage',
                    onSelected: (_) => setState(() => _tab = 'usage'),
                  ),
                  AppChip(
                    label: Text(l10n.lumenInsightsAuditTab),
                    selected: _tab == 'audit',
                    onSelected: (_) => setState(() => _tab = 'audit'),
                  ),
                  AppChip(
                    label: Text(l10n.lumenInsightsRetentionTab),
                    selected: _tab == 'retention',
                    onSelected: (_) => setState(() => _tab = 'retention'),
                  ),
                ],
              ),
              const AppGap(AppSpacing.md),
              if (_tab == 'usage') ...[
                AppCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        l10n.lumenInsightsMonthlySpend,
                        style: tokens.typography.caption.copyWith(
                          color: tokens.colorScheme.mutedForeground,
                        ),
                      ),
                      const AppGap(AppSpacing.xs),
                      Text(
                        l10n.lumenUsageSummary(
                          spend.toStringAsFixed(4),
                          state.settings.budget.currency,
                          totalTokens,
                        ),
                        style: tokens.typography.title,
                      ),
                      if (alertLimit != null) ...[
                        const AppGap(AppSpacing.xs),
                        Text(
                          l10n.lumenBudgetAlertLabel(
                            alertLimit.toStringAsFixed(2),
                            state.settings.budget.currency,
                          ),
                          style: tokens.typography.caption.copyWith(
                            color: spend >= alertLimit
                                ? tokens.colorScheme.destructive
                                : tokens.colorScheme.mutedForeground,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const AppGap(AppSpacing.md),
                if (state.usage.isEmpty)
                  AppCard(
                    child: Text(
                      l10n.lumenInsightsNoUsage,
                      style: tokens.typography.bodySm.copyWith(
                        color: tokens.colorScheme.mutedForeground,
                      ),
                    ),
                  )
                else
                  for (final entry in state.usage.take(30)) ...[
                    AppCard(
                      padding: const EdgeInsets.all(AppSpacing.md),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${entry.operation} · ${entry.provider}/${entry.model}',
                                  style: tokens.typography.ui,
                                ),
                                Text(
                                  l10n.lumenUsageEntryStats(
                                    entry.totalTokens,
                                    entry.costUsd.toStringAsFixed(4),
                                  ),
                                  style: tokens.typography.caption.copyWith(
                                    color: tokens.colorScheme.mutedForeground,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                    const AppGap(AppSpacing.xs),
                  ],
              ] else if (_tab == 'audit') ...[
                if (state.audit.isEmpty)
                  AppCard(
                    child: Text(
                      l10n.lumenInsightsNoAudit,
                      style: tokens.typography.bodySm.copyWith(
                        color: tokens.colorScheme.mutedForeground,
                      ),
                    ),
                  )
                else
                  for (final a in state.audit.take(50)) ...[
                    AppCard(
                      padding: const EdgeInsets.all(AppSpacing.md),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(a.action, style: tokens.typography.ui),
                                Text(
                                  '${a.actor} · ${a.outcome}'
                                  '${a.entity == null ? '' : ' · ${a.entity}'}',
                                  style: tokens.typography.caption.copyWith(
                                    color: tokens.colorScheme.mutedForeground,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                    const AppGap(AppSpacing.xs),
                  ],
              ] else ...[
                AppCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        l10n.lumenRetentionTitle,
                        style: tokens.typography.heading,
                      ),
                      const AppGap(AppSpacing.xs),
                      Text(
                        l10n.lumenRetentionDescription(
                          state.settings.logRetentionDays,
                        ),
                        style: tokens.typography.bodySm.copyWith(
                          color: tokens.colorScheme.mutedForeground,
                        ),
                      ),
                      const AppGap(AppSpacing.md),
                      AppButton.outline(
                        size: AppButtonSize.small,
                        onPressed: () async {
                          final removed = await context
                              .read<LumenWorkspaceCubit>()
                              .pruneRetention(state.settings.logRetentionDays);
                          if (context.mounted) {
                            showAppToast(
                              context,
                              message: l10n.lumenRetentionPruned(removed),
                            );
                          }
                        },
                        child: Text(l10n.lumenRetentionPruneAction),
                      ),
                    ],
                  ),
                ),
              ],
            ],
          );
        },
      ),
    );
  }
}

/// Lumen Logs: redacted operational log viewer with level/source/search
/// filters, export, and clear.
class LumenLogsPage extends StatefulWidget {
  const LumenLogsPage({super.key});

  @override
  State<LumenLogsPage> createState() => _LumenLogsPageState();
}

class _LumenLogsPageState extends State<LumenLogsPage> {
  final TextEditingController _searchController = TextEditingController();
  String _levelFilter = 'all';

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    return LumenShellFrame(
      section: LumenSection.logs,
      location: Routes.lumenLogs,
      child: BlocBuilder<LumenWorkspaceCubit, LumenWorkspaceState>(
        builder: (context, state) {
          final q = _searchController.text.trim().toLowerCase();
          final entries = state.logs.where((entry) {
            if (_levelFilter != 'all' && entry.level != _levelFilter) {
              return false;
            }
            if (q.isNotEmpty) {
              return entry.message.toLowerCase().contains(q) ||
                  entry.event.toLowerCase().contains(q) ||
                  entry.source.toLowerCase().contains(q);
            }
            return true;
          }).toList();

          return ListView(
            padding: EdgeInsets.fromLTRB(
              AppSpacing.lg,
              AppSpacing.md,
              AppSpacing.lg,
              AppSpacing.xxl + bottomInset,
            ),
            children: [
              Wrap(
                spacing: AppSpacing.sm,
                runSpacing: AppSpacing.sm,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 260),
                    child: AppSearchField(
                      controller: _searchController,
                      placeholder: l10n.lumenLogsSearchPlaceholder,
                      onChanged: (_) => setState(() {}),
                    ),
                  ),
                  for (final lvl in const ['all', 'info', 'warn', 'error'])
                    AppChip(
                      label: Text(lvl),
                      selected: _levelFilter == lvl,
                      onSelected: (_) => setState(() => _levelFilter = lvl),
                    ),
                  AppButton.outline(
                    size: AppButtonSize.small,
                    onPressed: () {
                      final jsonl = entries
                          .map((e) => jsonEncode(e.toJson()))
                          .join('\n');
                      unawaited(Clipboard.setData(ClipboardData(text: jsonl)));
                      showAppToast(context, message: l10n.lumenLogsCopied);
                    },
                    child: Text(l10n.lumenExportJson),
                  ),
                  AppButton.ghost(
                    size: AppButtonSize.small,
                    onPressed: () => unawaited(
                      context.read<LumenWorkspaceCubit>().clearLogs(),
                    ),
                    child: Text(l10n.lumenLogsClearAction),
                  ),
                ],
              ),
              const AppGap(AppSpacing.md),
              if (entries.isEmpty)
                AppCard(
                  child: Text(
                    l10n.lumenLogsEmpty,
                    style: tokens.typography.bodySm.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                )
              else
                for (final entry in entries.take(100)) ...[
                  AppCard(
                    padding: const EdgeInsets.all(AppSpacing.md),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            AppBadge(
                              variant: entry.level == 'error'
                                  ? AppBadgeVariant.destructive
                                  : entry.level == 'warn'
                                  ? AppBadgeVariant.warning
                                  : AppBadgeVariant.secondary,
                              child: Text(entry.level),
                            ),
                            const SizedBox(width: AppSpacing.xs),
                            Text(
                              '${entry.source} · ${entry.event}',
                              style: tokens.typography.caption.copyWith(
                                color: tokens.colorScheme.mutedForeground,
                              ),
                            ),
                          ],
                        ),
                        const AppGap(AppSpacing.xs),
                        Text(entry.message, style: tokens.typography.bodySm),
                      ],
                    ),
                  ),
                  const AppGap(AppSpacing.xs),
                ],
            ],
          );
        },
      ),
    );
  }
}

/// Lumen Guide & Changelog: walkthrough, one-tap starter scenario, and version
/// history.
class LumenGuidePage extends StatelessWidget {
  const LumenGuidePage({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    return LumenShellFrame(
      section: LumenSection.guide,
      location: Routes.lumenGuide,
      child: ListView(
        padding: EdgeInsets.fromLTRB(
          AppSpacing.lg,
          AppSpacing.md,
          AppSpacing.lg,
          AppSpacing.xxl + bottomInset,
        ),
        children: [
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  l10n.lumenGuideWelcomeTitle,
                  style: tokens.typography.title,
                ),
                const AppGap(AppSpacing.xs),
                Text(
                  l10n.lumenGuideWelcomeBody,
                  style: tokens.typography.bodySm.copyWith(
                    color: tokens.colorScheme.mutedForeground,
                  ),
                ),
                const AppGap(AppSpacing.md),
                Wrap(
                  spacing: AppSpacing.sm,
                  runSpacing: AppSpacing.sm,
                  children: [
                    AppButton.primary(
                      size: AppButtonSize.small,
                      onPressed: () async {
                        await context
                            .read<LumenWorkspaceCubit>()
                            .loadStarterScenario();
                        if (context.mounted) {
                          context.go(Routes.lumen);
                        }
                      },
                      child: Text(l10n.lumenLoadStarterScenario),
                    ),
                    AppButton.outline(
                      size: AppButtonSize.small,
                      onPressed: () => context.go(Routes.lumenSettings),
                      child: Text(l10n.lumenGuideConfigureModels),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const AppGap(AppSpacing.md),
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  l10n.lumenChangelogTitle,
                  style: tokens.typography.heading,
                ),
                const AppGap(AppSpacing.sm),
                Text(
                  'v0.4.0 — Retrieval modes (Classic, Keywords, Outline, '
                  'Hybrid), built-in EN/VI benchmarks, Graph Review (links, '
                  'duplicates, gaps), Studio memories/skills + Dreaming, '
                  'multi-project workspaces, OS-keychain BYOK keys, and '
                  'encrypted backups.',
                  style: tokens.typography.bodySm.copyWith(
                    color: tokens.colorScheme.mutedForeground,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
