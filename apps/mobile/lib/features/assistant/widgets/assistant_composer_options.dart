import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/assistant/cubit/assistant_chat_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_shell_cubit.dart';
import 'package:mobile/features/assistant/data/assistant_repository.dart';
import 'package:mobile/features/assistant/models/assistant_model_eligibility.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/assistant/widgets/assistant_attachment_preview.dart';
import 'package:mobile/features/assistant/widgets/assistant_model_picker_sheet.dart';
import 'package:mobile/l10n/l10n.dart';

enum _ComposerOption { attach, model, mode, local, source, close }

/// Opens the gateway model picker and applies the chosen model.
Future<void> showAssistantModelPicker(
  BuildContext context, {
  required AssistantShellState shellState,
  required Future<void> Function(AssistantGatewayModel) onModelSelected,
  AssistantRepository? repository,
}) async {
  final choice = await showAppSheet<AssistantGatewayModel>(
    context: context,
    builder: (_) => AssistantModelPickerSheet(
      selected: shellState.selectedModel,
      models: shellState.availableModels,
      isAllowed: (model) => isAssistantModelAllowed(
        model,
        shellState.activeCredits.allowedModels,
      ),
      repository: repository,
      workspaceId: shellState.workspace?.id,
    ),
  );
  if (choice != null) await onModelSelected(choice);
}

/// Secondary controls share a sheet so the composer stays a single compact row
/// and Back returns to the prompt.
class AssistantComposerOptions extends StatelessWidget {
  const AssistantComposerOptions({
    required this.chatState,
    required this.shellState,
    required this.onOpenAttachments,
    required this.onModelSelected,
    required this.onOpenCreditSourceSheet,
    required this.onRemoveAttachment,
    required this.onCloseComposer,
    this.onThinkingModeChanged,
    this.modeEnabled = true,
    this.modelEnabled = true,
    this.repository,
    this.chatCubit,
    this.onDismissKeyboard,
    this.hasDirectAttachment = false,
    this.localOnly = false,
    this.localModelLabel,
    this.onOpenLocalModels,
    super.key,
  });
  final bool localOnly;
  final bool hasDirectAttachment;
  final String? localModelLabel;
  final Future<void> Function()? onOpenLocalModels;
  final VoidCallback onCloseComposer;
  final VoidCallback? onDismissKeyboard;
  final AssistantChatState chatState;
  final AssistantChatCubit? chatCubit;
  final AssistantShellState shellState;
  final AssistantRepository? repository;
  final Future<void> Function() onOpenAttachments;
  final Future<void> Function(AssistantGatewayModel) onModelSelected;
  final Future<void> Function(AssistantThinkingMode)? onThinkingModeChanged;
  final bool modeEnabled;
  final bool modelEnabled;
  final Future<void> Function() onOpenCreditSourceSheet;
  final Future<void> Function(String) onRemoveAttachment;

  Future<void> _select(BuildContext context, _ComposerOption option) async {
    switch (option) {
      case _ComposerOption.local:
        await onOpenLocalModels?.call();
      case _ComposerOption.close:
        onCloseComposer();
      case _ComposerOption.attach:
        if (!localOnly) await onOpenAttachments();
      case _ComposerOption.source:
        if (!localOnly) await onOpenCreditSourceSheet();
      case _ComposerOption.model:
        if (localOnly) {
          await onOpenLocalModels?.call();
        } else {
          await showAssistantModelPicker(
            context,
            shellState: shellState,
            repository: repository,
            onModelSelected: onModelSelected,
          );
        }
      case _ComposerOption.mode:
        final nextMode =
            shellState.thinkingMode == AssistantThinkingMode.thinking
            ? AssistantThinkingMode.fast
            : AssistantThinkingMode.thinking;
        await onThinkingModeChanged?.call(nextMode);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final source = shellState.creditSource == AssistantCreditSource.personal
        ? l10n.assistantSourcePersonal
        : l10n.assistantSourceWorkspace;
    final modelLabel =
        '${l10n.assistantModelLabel}: '
        '${localModelLabel ?? shellState.selectedModel.label}';
    final thinking = shellState.thinkingMode == AssistantThinkingMode.thinking;
    final modeLabel =
        '${l10n.assistantResponseModeLabel}: '
        '${thinking ? l10n.assistantModeThinking : l10n.assistantModeFast}';
    final title = l10n.assistantComposerTools;
    return AppIconButton(
      key: const ValueKey('assistant-composer-options'),
      tooltip: title,
      icon: Icon(
        hasDirectAttachment ? LucideIcons.slidersHorizontal : LucideIcons.plus,
      ),
      onPressed: () {
        final owningChat = chatCubit ?? context.read<AssistantChatCubit?>();
        onDismissKeyboard?.call();
        unawaited(
          showAppSheet<void>(
            context: context,
            builder: (sheetContext) {
              Widget option(
                _ComposerOption value,
                IconData icon,
                String title, {
                Key? key,
                bool enabled = true,
              }) => AppOptionTile(
                key: key,
                title: title,
                leading: Icon(icon),
                onTap: enabled
                    ? () {
                        Navigator.of(sheetContext).pop();
                        unawaited(_select(context, value));
                      }
                    : null,
              );
              Widget body(AssistantChatState currentChat) => AppSheetScaffold(
                title: title,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (!localOnly) ...[
                      for (final attachment in currentChat.composerAttachments)
                        AssistantAttachmentPreview(
                          attachment: attachment,
                          onRemove: () {
                            Navigator.of(sheetContext).pop();
                            unawaited(onRemoveAttachment(attachment.id));
                          },
                        ),
                      if (!hasDirectAttachment)
                        option(
                          _ComposerOption.attach,
                          LucideIcons.paperclip,
                          sheetContext.l10n.assistantAttachFilesAction,
                        ),
                    ],
                    option(
                      _ComposerOption.model,
                      localOnly ? LucideIcons.cpu : LucideIcons.sparkles,
                      modelLabel,
                      key: const ValueKey('assistant-composer-model'),
                      enabled: localOnly
                          ? onOpenLocalModels != null
                          : modelEnabled &&
                                shellState.availableModels.isNotEmpty,
                    ),
                    if (onThinkingModeChanged != null)
                      option(
                        _ComposerOption.mode,
                        thinking ? LucideIcons.sparkles : LucideIcons.zap,
                        modeLabel,
                        key: const ValueKey('assistant-composer-mode'),
                        enabled: modeEnabled,
                      ),
                    if (!localOnly && onOpenLocalModels != null)
                      option(
                        _ComposerOption.local,
                        LucideIcons.cpu,
                        l10n.assistantLocalModeAction,
                      ),
                    if (!localOnly)
                      option(
                        _ComposerOption.source,
                        LucideIcons.coins,
                        '${l10n.assistantSourceLabel}: $source',
                      ),
                    const AppDivider(),
                    option(
                      _ComposerOption.close,
                      LucideIcons.keyboardOff,
                      sheetContext.l10n.assistantCloseComposer,
                    ),
                  ],
                ),
              );
              return owningChat == null
                  ? body(chatState)
                  : BlocBuilder<AssistantChatCubit, AssistantChatState>(
                      bloc: owningChat,
                      buildWhen: (previous, next) =>
                          previous.composerAttachments !=
                          next.composerAttachments,
                      builder: (_, state) => body(state),
                    );
            },
          ),
        );
      },
    );
  }
}
