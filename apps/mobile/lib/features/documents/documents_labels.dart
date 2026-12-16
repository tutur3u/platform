import 'package:intl/intl.dart';
import 'package:mobile/data/models/documents/workspace_document.dart';
import 'package:mobile/l10n/l10n.dart';

String documentOwnerLabel(WorkspaceDocument document, AppLocalizations l10n) {
  if (document.ownerIsViewer) return l10n.documentsOwnerYou;
  final name = document.ownerName?.trim();
  return name == null || name.isEmpty ? l10n.documentsOwnerUnknown : name;
}

enum DocumentVisibilityFilter { all, privateOnly, publicOnly }

/// The web Docs list filters: every doc, docs the viewer owns, docs another
/// member owns, and notes a meeting created.
enum DocumentOwnershipFilter { all, mine, shared, meetings }

/// The filters a workspace offers. A personal workspace has one member, so
/// Mine and Shared would only repeat All or stay empty.
List<DocumentOwnershipFilter> documentOwnershipFilters({
  required bool personal,
}) => [
  for (final filter in DocumentOwnershipFilter.values)
    if (!personal ||
        (filter != DocumentOwnershipFilter.mine &&
            filter != DocumentOwnershipFilter.shared))
      filter,
];

bool documentMatchesOwnership(
  WorkspaceDocument document,
  DocumentOwnershipFilter filter,
) => switch (filter) {
  DocumentOwnershipFilter.all => true,
  DocumentOwnershipFilter.mine => document.ownerIsViewer,
  // Documents from former members stay under All only, as on the web.
  DocumentOwnershipFilter.shared =>
    document.ownerIsMember && !document.ownerIsViewer,
  DocumentOwnershipFilter.meetings => document.isMeetingDocument,
};

enum DocumentSort { edited, title }

bool documentNameIsUntitled(String name) {
  final trimmed = name.trim().toLowerCase();
  return trimmed.isEmpty ||
      trimmed == 'untitled' ||
      trimmed == 'untitled document' ||
      trimmed == 'chưa đặt tên' ||
      trimmed == 'tài liệu chưa đặt tên';
}

DateTime? documentEditedAt(String raw) {
  final trimmed = raw.trim();
  if (trimmed.isEmpty) return null;
  return DateTime.tryParse(trimmed);
}

/// Visible title. A blank or placeholder name becomes "Untitled · Nov 19".
String documentDisplayTitle({
  required String name,
  required String untitled,
  required DateTime? editedAt,
  required String locale,
}) {
  if (!documentNameIsUntitled(name)) return name.trim();
  if (editedAt == null) return untitled;
  final date = DateFormat.MMMd(locale).format(editedAt.toLocal());
  return '$untitled · $date';
}
