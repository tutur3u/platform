import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/l10n/l10n.dart';

/// Save status of an Office editor, mirroring the web save button states.
enum OfficeSaveState { saved, dirty, saving, error }

String officeSaveLabel(AppLocalizations l10n, OfficeSaveState state) =>
    switch (state) {
      OfficeSaveState.saved => l10n.officeSaved,
      OfficeSaveState.dirty => l10n.officeUnsaved,
      OfficeSaveState.saving => l10n.officeSaving,
      OfficeSaveState.error => l10n.officeSaveFailed,
    };

/// Thin bar above an Office editor: read-only badge or save status, and an
/// optional trailing summary such as the slide count.
class OfficeEditorStatusBar extends StatelessWidget {
  const OfficeEditorStatusBar({
    required this.readOnly,
    required this.saveState,
    this.trailing,
    super.key,
  });

  final bool readOnly;
  final OfficeSaveState saveState;
  final String? trailing;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    final muted = tokens.typography.caption.copyWith(
      color: colors.mutedForeground,
    );
    final statusColor = switch (saveState) {
      OfficeSaveState.error => colors.destructive,
      OfficeSaveState.dirty => colors.foreground,
      _ => colors.mutedForeground,
    };
    return Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.md,
        vertical: AppSpacing.xs,
      ),
      child: Row(
        children: [
          if (readOnly)
            AppBadge.outline(
              leading: const Icon(LucideIcons.eye, size: 12),
              child: Text(l10n.officeReadOnly),
            )
          else
            Semantics(
              liveRegion: true,
              child: Text(
                officeSaveLabel(l10n, saveState),
                style: muted.copyWith(color: statusColor),
              ),
            ),
          const Spacer(),
          if (trailing case final trailing?) Text(trailing, style: muted),
        ],
      ),
    );
  }
}

/// Confirms opening the latest version after a revision conflict. Resolves
/// true when the user chooses to reload, dropping their draft.
Future<bool> confirmOfficeOpenLatest(BuildContext context) {
  final l10n = context.l10n;
  return showAppConfirmDialog(
    context: context,
    title: l10n.officeConflictTitle,
    message: l10n.officeConflictDescription,
    confirmLabel: l10n.officeConflictOpenLatest,
    cancelLabel: l10n.commonCancel,
  );
}

/// Asks before leaving an editor with unsaved changes.
class OfficeUnsavedGuard extends StatelessWidget {
  const OfficeUnsavedGuard({
    required this.dirty,
    required this.child,
    super.key,
  });

  final bool dirty;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !dirty,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final l10n = context.l10n;
        final navigator = Navigator.of(context);
        final discard = await showAppConfirmDialog(
          context: context,
          title: l10n.officeDiscardTitle,
          message: l10n.officeDiscardMessage,
          confirmLabel: l10n.officeDiscard,
          cancelLabel: l10n.commonCancel,
          destructive: true,
        );
        if (discard && navigator.mounted) navigator.pop();
      },
      child: child,
    );
  }
}
