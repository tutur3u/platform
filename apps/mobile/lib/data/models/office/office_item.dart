import 'package:equatable/equatable.dart';

/// Office item kinds served by `/api/v1/workspaces/{wsId}/office`.
///
/// [wire] is the `kind` value the API expects; Sheets use the singular
/// `sheet` on the wire.
enum OfficeKind {
  slides('slides'),
  sheet('sheet');

  const OfficeKind(this.wire);

  final String wire;

  static OfficeKind? fromWire(String? value) {
    for (final kind in values) {
      if (kind.wire == value) return kind;
    }
    return null;
  }
}

/// Content schema version every Office editor reads and writes.
const int officeContentSchemaVersion = 1;

String _string(Object? value) => value is String ? value : '';

int _int(Object? value) => switch (value) {
  final int number => number,
  final num number => number.toInt(),
  final String text => int.tryParse(text) ?? 0,
  _ => 0,
};

DateTime? _date(Object? value) =>
    value is String ? DateTime.tryParse(value) : null;

/// One row of the Office list. [content] is only present on a single-item
/// read; list rows leave it null.
class OfficeItem extends Equatable {
  const OfficeItem({
    required this.id,
    required this.wsId,
    required this.kind,
    required this.title,
    required this.contentSchema,
    required this.contentSchemaVersion,
    required this.revision,
    required this.visibility,
    this.createdAt,
    this.updatedAt,
    this.content,
    this.hasContent = false,
  });

  factory OfficeItem.fromJson(Map<String, dynamic> json) {
    return OfficeItem(
      id: _string(json['id']),
      wsId: _string(json['ws_id']),
      kind: _string(json['kind']),
      title: _string(json['title']),
      contentSchema: _string(json['content_schema']),
      contentSchemaVersion: _int(json['content_schema_version']),
      revision: _int(json['revision']),
      visibility: _string(json['visibility']),
      createdAt: _date(json['created_at']),
      updatedAt: _date(json['updated_at']),
      content: json['content'],
      hasContent: json.containsKey('content'),
    );
  }

  final String id;
  final String wsId;
  final String kind;
  final String title;
  final String contentSchema;
  final int contentSchemaVersion;

  /// Optimistic-lock revision; every content save sends it as
  /// `base_revision`.
  final int revision;
  final String visibility;
  final DateTime? createdAt;
  final DateTime? updatedAt;

  /// Raw JSON content: `null` for a new item, otherwise the schema payload.
  final Object? content;
  final bool hasContent;

  OfficeItem copyWith({String? title, int? revision, DateTime? updatedAt}) {
    return OfficeItem(
      id: id,
      wsId: wsId,
      kind: kind,
      title: title ?? this.title,
      contentSchema: contentSchema,
      contentSchemaVersion: contentSchemaVersion,
      revision: revision ?? this.revision,
      visibility: visibility,
      createdAt: createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
      content: content,
      hasContent: hasContent,
    );
  }

  @override
  List<Object?> get props => [
    id,
    wsId,
    kind,
    title,
    contentSchema,
    contentSchemaVersion,
    revision,
    visibility,
    createdAt,
    updatedAt,
  ];
}

/// What the signed-in member may do with one item.
class OfficeAccess extends Equatable {
  const OfficeAccess({
    required this.canRead,
    required this.canEdit,
    required this.canManage,
  });

  factory OfficeAccess.fromJson(Object? json) {
    final map = json is Map<String, dynamic> ? json : const <String, dynamic>{};
    return OfficeAccess(
      canRead: map['canRead'] == true,
      canEdit: map['canEdit'] == true,
      canManage: map['canManage'] == true,
    );
  }

  final bool canRead;
  final bool canEdit;
  final bool canManage;

  @override
  List<Object?> get props => [canRead, canEdit, canManage];
}

class OfficeItemDetail extends Equatable {
  const OfficeItemDetail({required this.item, required this.access});

  final OfficeItem item;
  final OfficeAccess access;

  @override
  List<Object?> get props => [item, access];
}

class OfficeItemsResult extends Equatable {
  const OfficeItemsResult({required this.items, this.nextCursor});

  final List<OfficeItem> items;
  final String? nextCursor;

  @override
  List<Object?> get props => [items, nextCursor];
}

/// Admission for one kind in the current workspace. A workspace without the
/// feature, or a non-member, gets [available] false.
class OfficeContext extends Equatable {
  const OfficeContext({required this.available, required this.canCreate});

  const OfficeContext.unavailable() : available = false, canCreate = false;

  final bool available;
  final bool canCreate;

  @override
  List<Object?> get props => [available, canCreate];
}

/// A content save lost the optimistic-lock race: someone saved a newer
/// revision since this editor loaded.
class OfficeRevisionConflict implements Exception {
  const OfficeRevisionConflict();
}
