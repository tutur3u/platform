import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/kit/kit.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/documents/workspace_document.dart';
import 'package:mobile/features/documents/documents_labels.dart';
import 'package:mobile/l10n/l10n.dart';

/// One document in the Docs list: title, last edit, owner and visibility.
class DocumentListRow extends StatelessWidget {
  const DocumentListRow({
    required this.document,
    required this.owner,
    required this.locale,
    required this.onTap,
    super.key,
  });

  final WorkspaceDocument document;
  final String owner;
  final String locale;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final editedAt = documentEditedAt(document.editedAtRaw);
    final title = documentDisplayTitle(
      name: document.name,
      untitled: l10n.documentsUntitled,
      editedAt: editedAt,
      locale: locale,
    );
    final edited = editedAt == null
        ? null
        : DateFormat.MMMd(locale).format(editedAt.toLocal());
    final visibility = document.isPublic
        ? l10n.documentsVisibilityPublic
        : l10n.documentsVisibilityPrivate;
    return AppRichRow(
      title: title,
      leading: const AppIconTile(
        icon: LucideIcons.fileText,
        tone: AppTone.primary,
      ),
      meta: [
        if (edited != null) AppMetaItem(icon: LucideIcons.clock, label: edited),
        AppMetaItem(icon: LucideIcons.user, label: owner),
      ],
      trailing: Icon(
        document.isPublic ? LucideIcons.globe : LucideIcons.lock,
        size: 16,
      ),
      semanticLabel: '$title, $owner, $visibility',
      onTap: onTap,
    );
  }
}
