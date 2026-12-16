import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_state.dart';
import 'package:mobile/features/lumen/models/lumen_workspace_models.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';
import 'package:mobile/features/lumen/view/lumen_data_dialogs.dart';
import 'package:mobile/features/lumen/view/lumen_shell_frame.dart';
import 'package:mobile/l10n/l10n.dart';

/// Lumen's record-scoped Chat workspace: threads, scope picker, Studio memory/
/// skill selection, Research/Thinking/Action-Plan modes, clickable citations,
/// AI Action Plan preview/confirm/undo, and Learning proposals.
class LumenChatPage extends StatefulWidget {
  const LumenChatPage({super.key});

  @override
  State<LumenChatPage> createState() => _LumenChatPageState();
}

class _LumenChatPageState extends State<LumenChatPage> {
  final TextEditingController _composerController = TextEditingController();
  String? _activeThreadId;
  bool _requestActionPlan = false;
  String? _draftProvider;
  String? _draftModel;

  @override
  void dispose() {
    _composerController.dispose();
    super.dispose();
  }

  Future<void> _send(LumenWorkspaceState state) async {
    final text = _composerController.text.trim();
    if (text.isEmpty || state.busy) return;
    final cubit = context.read<LumenWorkspaceCubit>();
    var threadId = _activeThreadId;
    if (threadId == null || !state.threads.any((t) => t.id == threadId)) {
      final created = await cubit.createChatThread(
        defaultTitle: context.l10n.lumenNewConversationTitle,
      );
      threadId = created.id;
      if (mounted) setState(() => _activeThreadId = threadId);
    }
    _composerController.clear();
    final provider = _draftProvider ?? state.settings.selectedProvider;
    final model = _draftModel ?? state.settings.selectedModel;
    try {
      await cubit.sendChatMessage(
        threadId: threadId,
        question: text,
        provider: provider,
        model: model,
        requestActionPlan: _requestActionPlan,
      );
    } on Object catch (error) {
      if (mounted) {
        showAppToast(
          context,
          message: '$error',
          variant: AppAlertVariant.destructive,
        );
      }
    }
  }

  Future<void> _showScopeDialog(
    BuildContext context,
    LumenWorkspaceState state,
    LumenChatThread thread,
  ) async {
    final l10n = context.l10n;
    final cubit = context.read<LumenWorkspaceCubit>();
    var scopedCollectionId = thread.scopedCollectionId;
    final selectedStudio = thread.selectedStudioEntryIds.toSet();

    await showAppDialog<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) {
          final tokens = dialogContext.tokens;
          return AppDialog(
            title: l10n.lumenChatScopeTitle,
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppSelect<String>(
                  title: l10n.lumenChatScopeTitle,
                  value: scopedCollectionId ?? '__all__',
                  placeholder: l10n.lumenAllData,
                  options: [
                    AppSelectOption(value: '__all__', label: l10n.lumenAllData),
                    for (final c in state.collections)
                      AppSelectOption(value: c.id, label: c.name),
                  ],
                  onChanged: (value) => setDialogState(
                    () =>
                        scopedCollectionId = value == '__all__' ? null : value,
                  ),
                ),
                if (state.studioEntries.isNotEmpty) ...[
                  const AppGap(AppSpacing.md),
                  Text(
                    l10n.lumenStudioContextHint,
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                  const AppGap(AppSpacing.xs),
                  for (final entry in state.studioEntries)
                    AppCheckboxRow(
                      value: selectedStudio.contains(entry.id),
                      title: Text('[${entry.kind.name}] ${entry.title}'),
                      onChanged: (checked) => setDialogState(() {
                        if (checked == true) {
                          if (selectedStudio.length < 7) {
                            selectedStudio.add(entry.id);
                          }
                        } else {
                          selectedStudio.remove(entry.id);
                        }
                      }),
                    ),
                ],
              ],
            ),
            actions: [
              AppButton.outline(
                onPressed: () => Navigator.of(dialogContext).pop(),
                child: Text(l10n.commonCancel),
              ),
              AppButton.primary(
                onPressed: () {
                  Navigator.of(dialogContext).pop();
                  unawaited(
                    cubit.updateChatThread(
                      thread.copyWith(
                        scopedCollectionId: scopedCollectionId,
                        clearScopedCollection: scopedCollectionId == null,
                        selectedStudioEntryIds: selectedStudio.toList(),
                      ),
                    ),
                  );
                },
                child: Text(l10n.commonSave),
              ),
            ],
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    return LumenShellFrame(
      section: LumenSection.chat,
      location: Routes.lumenChat,
      child: BlocBuilder<LumenWorkspaceCubit, LumenWorkspaceState>(
        builder: (context, state) {
          final cubit = context.read<LumenWorkspaceCubit>();
          if (_activeThreadId == null &&
              state.settings.resumeLastChat &&
              state.threads.isNotEmpty) {
            _activeThreadId = state.threads.first.id;
          }
          final activeThread = _activeThreadId == null
              ? null
              : state.threads.where((t) => t.id == _activeThreadId).firstOrNull;
          final provider = _draftProvider ?? state.settings.selectedProvider;

          return Column(
            children: [
              // Thread bar & controls.
              Padding(
                padding: const EdgeInsets.fromLTRB(
                  AppSpacing.lg,
                  AppSpacing.sm,
                  AppSpacing.lg,
                  AppSpacing.xs,
                ),
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: [
                      AppButton.primary(
                        size: AppButtonSize.small,
                        leading: const Icon(LucideIcons.plus, size: 14),
                        onPressed: () async {
                          final created = await cubit.createChatThread(
                            defaultTitle: l10n.lumenNewConversationTitle,
                          );
                          if (mounted) {
                            setState(() => _activeThreadId = created.id);
                          }
                        },
                        child: Text(l10n.lumenChatNew),
                      ),
                      const SizedBox(width: AppSpacing.sm),
                      for (final thread in state.threads.take(8)) ...[
                        AppChip(
                          label: Text(thread.title),
                          selected: activeThread?.id == thread.id,
                          onSelected: (_) =>
                              setState(() => _activeThreadId = thread.id),
                        ),
                        const SizedBox(width: AppSpacing.xs),
                      ],
                    ],
                  ),
                ),
              ),
              if (activeThread != null)
                Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpacing.lg,
                    vertical: AppSpacing.xs,
                  ),
                  child: Wrap(
                    spacing: AppSpacing.xs,
                    runSpacing: AppSpacing.xs,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      AppChip(
                        label: Text(
                          activeThread.scopedCollectionId == null
                              ? l10n.lumenScopeAll
                              : (state
                                        .collectionById(
                                          activeThread.scopedCollectionId!,
                                        )
                                        ?.name ??
                                    l10n.lumenScopeAll),
                        ),
                        onPressed: () => unawaited(
                          _showScopeDialog(context, state, activeThread),
                        ),
                      ),
                      AppChip(
                        label: Text(l10n.lumenModeResearch),
                        selected: activeThread.researchMode,
                        onSelected: (_) => unawaited(
                          cubit.updateChatThread(
                            activeThread.copyWith(
                              researchMode: !activeThread.researchMode,
                            ),
                          ),
                        ),
                      ),
                      AppChip(
                        label: Text(l10n.lumenModeThinking),
                        selected: activeThread.thinkingMode,
                        onSelected: (_) => unawaited(
                          cubit.updateChatThread(
                            activeThread.copyWith(
                              thinkingMode: !activeThread.thinkingMode,
                            ),
                          ),
                        ),
                      ),
                      AppChip(
                        label: Text(l10n.lumenModeActionPlan),
                        selected: _requestActionPlan,
                        onSelected: (_) => setState(
                          () => _requestActionPlan = !_requestActionPlan,
                        ),
                      ),
                      AppIconButton(
                        icon: const Icon(LucideIcons.trash2, size: 15),
                        tooltip: l10n.commonDelete,
                        onPressed: () {
                          final id = activeThread.id;
                          setState(() => _activeThreadId = null);
                          unawaited(cubit.deleteChatThread(id));
                        },
                      ),
                    ],
                  ),
                ),
              const Divider(height: 1),
              Expanded(
                child: activeThread == null || activeThread.messages.isEmpty
                    ? Center(
                        child: Padding(
                          padding: const EdgeInsets.all(AppSpacing.xl),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                LucideIcons.messageSquare,
                                size: 28,
                                color: tokens.colorScheme.mutedForeground,
                              ),
                              const AppGap(AppSpacing.sm),
                              Text(
                                l10n.lumenChatEmptyTitle,
                                style: tokens.typography.heading,
                              ),
                              const AppGap(AppSpacing.xs),
                              Text(
                                l10n.lumenChatEmptyBody,
                                style: tokens.typography.bodySm.copyWith(
                                  color: tokens.colorScheme.mutedForeground,
                                ),
                                textAlign: TextAlign.center,
                              ),
                            ],
                          ),
                        ),
                      )
                    : ListView.separated(
                        padding: const EdgeInsets.all(AppSpacing.lg),
                        itemCount: activeThread.messages.length,
                        separatorBuilder: (_, _) => const AppGap(AppSpacing.md),
                        itemBuilder: (context, index) => _ChatBubble(
                          threadId: activeThread.id,
                          message: activeThread.messages[index],
                          state: state,
                        ),
                      ),
              ),
              // Composer.
              Padding(
                padding: EdgeInsets.fromLTRB(
                  AppSpacing.lg,
                  AppSpacing.sm,
                  AppSpacing.lg,
                  AppSpacing.md + bottomInset,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        SizedBox(
                          width: 170,
                          child: AppSelect<String>(
                            title: l10n.lumenProviderPlaceholder,
                            value: provider,
                            placeholder: l10n.lumenProviderPlaceholder,
                            options: [
                              AppSelectOption(
                                value: 'sample',
                                label: l10n.lumenProviderOfflineSample,
                              ),
                              for (final spec in lumenCloudProviders)
                                AppSelectOption(
                                  value: spec.id,
                                  label: spec.label,
                                ),
                              const AppSelectOption(
                                value: 'ollama',
                                label: 'Ollama',
                              ),
                              const AppSelectOption(
                                value: 'lmstudio',
                                label: 'LM Studio',
                              ),
                            ],
                            onChanged: (value) {
                              final spec = lumenCloudProviders
                                  .where((p) => p.id == value)
                                  .firstOrNull;
                              setState(() {
                                _draftProvider = value;
                                _draftModel = value == 'sample'
                                    ? 'offline-sample'
                                    : (spec?.defaultModel ??
                                          state
                                              .localProbes[value]
                                              ?.models
                                              .firstOrNull ??
                                          'llama3.2');
                              });
                            },
                          ),
                        ),
                        const SizedBox(width: AppSpacing.sm),
                        Expanded(
                          child: AppTextField(
                            controller: _composerController,
                            placeholder: l10n.lumenChatInputPlaceholder,
                            onSubmitted: (_) => unawaited(_send(state)),
                          ),
                        ),
                        const SizedBox(width: AppSpacing.sm),
                        AppButton.primary(
                          loading: state.busy,
                          onPressed: () => unawaited(_send(state)),
                          child: Text(l10n.lumenSendAction),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _ChatBubble extends StatelessWidget {
  const _ChatBubble({
    required this.threadId,
    required this.message,
    required this.state,
  });

  final String threadId;
  final LumenChatMessage message;
  final LumenWorkspaceState state;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final l10n = context.l10n;
    final isUser = message.role == 'user';
    final cubit = context.read<LumenWorkspaceCubit>();

    return Align(
      alignment: isUser
          ? AlignmentDirectional.centerEnd
          : AlignmentDirectional.centerStart,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 720),
        child: AppCard(
          fillColor: isUser
              ? tokens.colorScheme.secondary
              : tokens.colorScheme.card,
          padding: const EdgeInsets.all(AppSpacing.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (message.thinkingSummary != null) ...[
                Text(
                  message.thinkingSummary!,
                  style: tokens.typography.caption.copyWith(
                    color: tokens.colorScheme.mutedForeground,
                  ),
                ),
                const AppGap(AppSpacing.xs),
              ],
              MarkdownBody(data: message.content, selectable: true),
              if (message.citations.isNotEmpty) ...[
                const AppGap(AppSpacing.sm),
                Wrap(
                  spacing: AppSpacing.xs,
                  runSpacing: AppSpacing.xs,
                  children: [
                    for (final c in message.citations)
                      GestureDetector(
                        onTap: () {
                          final rec = state.recordById(c.recordId);
                          final col = state.collectionById(c.collectionId);
                          if (rec != null && col != null) {
                            unawaited(
                              showLumenRecordInspector(
                                context,
                                collection: col,
                                record: rec,
                              ),
                            );
                          }
                        },
                        child: AppBadge.outline(
                          child: Text('[${c.index}] ${c.title}'),
                        ),
                      ),
                  ],
                ),
              ],
              if (message.plan != null) ...[
                const AppGap(AppSpacing.md),
                _ActionPlanCard(
                  plan: message.plan!,
                  onApply: () =>
                      unawaited(cubit.applyChatPlan(threadId, message.id)),
                  onUndo: () =>
                      unawaited(cubit.undoChatPlan(threadId, message.id)),
                ),
              ],
              if (message.proposals.isNotEmpty) ...[
                const AppGap(AppSpacing.md),
                for (final proposal in message.proposals)
                  Padding(
                    padding: const EdgeInsets.only(top: AppSpacing.xs),
                    child: AppCard(
                      padding: const EdgeInsets.all(AppSpacing.sm),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  proposal.title,
                                  style: tokens.typography.ui,
                                ),
                                Text(
                                  proposal.summary,
                                  style: tokens.typography.caption.copyWith(
                                    color: tokens.colorScheme.mutedForeground,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          if (proposal.status == 'pending') ...[
                            AppButton.ghost(
                              size: AppButtonSize.small,
                              onPressed: () => unawaited(
                                cubit.decideLearningProposal(
                                  threadId,
                                  message.id,
                                  proposal.id,
                                  accept: false,
                                ),
                              ),
                              child: Text(l10n.lumenSkipAction),
                            ),
                            AppButton.primary(
                              size: AppButtonSize.small,
                              onPressed: () => unawaited(
                                cubit.decideLearningProposal(
                                  threadId,
                                  message.id,
                                  proposal.id,
                                  accept: true,
                                ),
                              ),
                              child: Text(l10n.lumenAcceptAction),
                            ),
                          ] else
                            AppBadge(child: Text(proposal.status)),
                        ],
                      ),
                    ),
                  ),
              ],
              if (!isUser && message.provider != null) ...[
                const AppGap(AppSpacing.xs),
                Text(
                  '${message.provider}/${message.model ?? ''} · '
                  '${message.contextCount ?? 0} ctx · '
                  '${message.durationMs ?? 0}ms',
                  style: tokens.typography.caption.copyWith(
                    color: tokens.colorScheme.mutedForeground,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _ActionPlanCard extends StatelessWidget {
  const _ActionPlanCard({
    required this.plan,
    required this.onApply,
    required this.onUndo,
  });

  final LumenActionPlan plan;
  final VoidCallback onApply;
  final VoidCallback onUndo;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final l10n = context.l10n;
    return AppCard(
      padding: const EdgeInsets.all(AppSpacing.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(l10n.lumenActionPlanTitle, style: tokens.typography.ui),
              const Spacer(),
              AppBadge(child: Text(plan.status)),
            ],
          ),
          const AppGap(AppSpacing.xs),
          for (final step in plan.steps)
            Text('• ${step.summary}', style: tokens.typography.bodySm),
          const AppGap(AppSpacing.sm),
          if (plan.status == 'pending')
            AppButton.primary(
              size: AppButtonSize.small,
              onPressed: onApply,
              child: Text(l10n.lumenConfirmPlanAction),
            )
          else if (plan.status == 'applied')
            AppButton.outline(
              size: AppButtonSize.small,
              onPressed: onUndo,
              child: Text(l10n.lumenUndoAction),
            ),
        ],
      ),
    );
  }
}
