import 'package:equatable/equatable.dart';

/// Field types supported by Lumen collections and custom datasets, matching
/// `tutur3u/lumen/src/domain/field-types.ts`.
enum LumenFieldType {
  text,
  longtext,
  number,
  boolean,
  date,
  choice,
  relation;

  static LumenFieldType? tryParse(String? raw) {
    for (final value in values) {
      if (value.name == raw) return value;
    }
    return null;
  }
}

/// Collection kinds matching `tutur3u/lumen/src/domain/templates.ts`.
enum LumenCollectionKind {
  notes,
  tasks,
  contacts,
  dataset;

  static LumenCollectionKind? tryParse(String? raw) {
    for (final value in values) {
      if (value.name == raw) return value;
    }
    return null;
  }
}

/// Hard safety bounds mirroring `tutur3u/lumen/src/domain/fields.ts` & SPEC S-9.
abstract final class LumenLimits {
  static const int maxCollections = 200;
  static const int maxFieldsPerCollection = 40;
  static const int maxRecordsPerProject = 20000;
  static const int maxRecordBytes = 64 * 1024;
  static const int maxLongTextChars = 20000;
  static const int maxTextChars = 1000;
  static const int maxRelationLabelChars = 80;
  static const int maxRelationshipsPerRecord = 100;
  static const int maxGenerateCount = 50;
  static const int maxLogEntries = 50000;
  static const int defaultLogRetentionDays = 14;
  static const int maxStudioMemoriesPerChat = 6;
}

class LumenField extends Equatable {
  const LumenField({
    required this.key,
    required this.label,
    required this.type,
    this.options = const [],
    this.target,
  });

  factory LumenField.fromJson(Map<String, dynamic> json) {
    final type =
        LumenFieldType.tryParse(json['type'] as String?) ?? LumenFieldType.text;
    final rawOptions = json['options'];
    return LumenField(
      key: (json['key'] as String? ?? '').trim(),
      label: (json['label'] as String? ?? '').trim(),
      type: type,
      options: rawOptions is List
          ? rawOptions.whereType<String>().toList(growable: false)
          : const [],
      target: json['target'] as String?,
    );
  }

  final String key;
  final String label;
  final LumenFieldType type;
  final List<String> options;

  /// Target collection id when [type] is [LumenFieldType.relation].
  final String? target;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'key': key,
    'label': label,
    'type': type.name,
    if (options.isNotEmpty) 'options': options,
    if (target != null && target!.isNotEmpty) 'target': target,
  };

  LumenField copyWith({
    String? key,
    String? label,
    LumenFieldType? type,
    List<String>? options,
    String? target,
    bool clearTarget = false,
  }) => LumenField(
    key: key ?? this.key,
    label: label ?? this.label,
    type: type ?? this.type,
    options: options ?? this.options,
    target: clearTarget ? null : (target ?? this.target),
  );

  @override
  List<Object?> get props => [key, label, type, options, target];
}

class LumenCollection extends Equatable {
  const LumenCollection({
    required this.id,
    required this.kind,
    required this.name,
    required this.fields,
    required this.createdAt,
    required this.updatedAt,
    this.icon,
    this.deleted = false,
  });

  factory LumenCollection.fromJson(Map<String, dynamic> json) {
    final rawFields = json['fields'] as List<dynamic>? ?? const [];
    return LumenCollection(
      id: json['id'] as String,
      kind:
          LumenCollectionKind.tryParse(json['kind'] as String?) ??
          LumenCollectionKind.dataset,
      name: json['name'] as String? ?? '',
      fields: rawFields
          .whereType<Map<String, dynamic>>()
          .map(LumenField.fromJson)
          .toList(growable: false),
      createdAt: (json['createdAt'] as num?)?.toInt() ?? 0,
      updatedAt: (json['updatedAt'] as num?)?.toInt() ?? 0,
      icon: json['icon'] as String?,
      deleted: json['deleted'] as bool? ?? false,
    );
  }

  final String id;
  final LumenCollectionKind kind;
  final String name;
  final List<LumenField> fields;
  final int createdAt;
  final int updatedAt;
  final String? icon;
  final bool deleted;

  bool get isBuiltIn => kind != LumenCollectionKind.dataset;

  LumenField? get titleField => fields.isNotEmpty ? fields.first : null;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'kind': kind.name,
    'name': name,
    'fields': [for (final f in fields) f.toJson()],
    'createdAt': createdAt,
    'updatedAt': updatedAt,
    if (icon != null) 'icon': icon,
    'deleted': deleted,
  };

  LumenCollection copyWith({
    String? name,
    List<LumenField>? fields,
    int? updatedAt,
    String? icon,
    bool clearIcon = false,
    bool? deleted,
  }) => LumenCollection(
    id: id,
    kind: kind,
    name: name ?? this.name,
    fields: fields ?? this.fields,
    createdAt: createdAt,
    updatedAt: updatedAt ?? this.updatedAt,
    icon: clearIcon ? null : (icon ?? this.icon),
    deleted: deleted ?? this.deleted,
  );

  @override
  List<Object?> get props => [
    id,
    kind,
    name,
    fields,
    createdAt,
    updatedAt,
    icon,
    deleted,
  ];
}

class LumenRecordRevision extends Equatable {
  const LumenRecordRevision({
    required this.id,
    required this.timestamp,
    required this.data,
    required this.reason,
  });

  factory LumenRecordRevision.fromJson(Map<String, dynamic> json) =>
      LumenRecordRevision(
        id: json['id'] as String? ?? '',
        timestamp: (json['timestamp'] as num?)?.toInt() ?? 0,
        data: Map<String, dynamic>.from(
          json['data'] as Map<dynamic, dynamic>? ?? const {},
        ),
        reason: json['reason'] as String? ?? 'edit',
      );

  final String id;
  final int timestamp;
  final Map<String, dynamic> data;
  final String reason;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'timestamp': timestamp,
    'data': data,
    'reason': reason,
  };

  @override
  List<Object?> get props => [id, timestamp, data, reason];
}

class LumenRecord extends Equatable {
  const LumenRecord({
    required this.id,
    required this.collectionId,
    required this.data,
    required this.createdAt,
    required this.updatedAt,
    this.synthetic = false,
    this.deleted = false,
    this.history = const [],
  });

  factory LumenRecord.fromJson(Map<String, dynamic> json) {
    final rawHistory = json['history'] as List<dynamic>? ?? const [];
    return LumenRecord(
      id: json['id'] as String,
      collectionId: json['collectionId'] as String,
      data: Map<String, dynamic>.from(
        json['data'] as Map<dynamic, dynamic>? ?? const {},
      ),
      createdAt: (json['createdAt'] as num?)?.toInt() ?? 0,
      updatedAt: (json['updatedAt'] as num?)?.toInt() ?? 0,
      synthetic: json['synthetic'] as bool? ?? false,
      deleted: json['deleted'] as bool? ?? false,
      history: rawHistory
          .whereType<Map<String, dynamic>>()
          .map(LumenRecordRevision.fromJson)
          .toList(growable: false),
    );
  }

  final String id;
  final String collectionId;
  final Map<String, dynamic> data;
  final int createdAt;
  final int updatedAt;
  final bool synthetic;
  final bool deleted;
  final List<LumenRecordRevision> history;

  String titleFor(LumenCollection? collection) {
    final titleKey = collection?.titleField?.key;
    if (titleKey != null) {
      final value = data[titleKey];
      if (value != null && '$value'.trim().isNotEmpty) {
        return '$value'.trim();
      }
    }
    for (final candidate in const ['title', 'name']) {
      final value = data[candidate];
      if (value != null && '$value'.trim().isNotEmpty) {
        return '$value'.trim();
      }
    }
    return id.length > 8 ? id.substring(0, 8) : id;
  }

  List<String> get tags {
    final raw = data['tags'];
    if (raw is! String || raw.trim().isEmpty) return const [];
    return raw
        .split(',')
        .map((tag) => tag.trim())
        .where((tag) => tag.isNotEmpty)
        .toSet()
        .toList(growable: false);
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'collectionId': collectionId,
    'data': data,
    'createdAt': createdAt,
    'updatedAt': updatedAt,
    'synthetic': synthetic,
    'deleted': deleted,
    if (history.isNotEmpty) 'history': [for (final h in history) h.toJson()],
  };

  LumenRecord copyWith({
    String? collectionId,
    Map<String, dynamic>? data,
    int? updatedAt,
    bool? synthetic,
    bool? deleted,
    List<LumenRecordRevision>? history,
  }) => LumenRecord(
    id: id,
    collectionId: collectionId ?? this.collectionId,
    data: data ?? this.data,
    createdAt: createdAt,
    updatedAt: updatedAt ?? this.updatedAt,
    synthetic: synthetic ?? this.synthetic,
    deleted: deleted ?? this.deleted,
    history: history ?? this.history,
  );

  @override
  List<Object?> get props => [
    id,
    collectionId,
    data,
    createdAt,
    updatedAt,
    synthetic,
    deleted,
    history,
  ];
}

enum LumenRelationshipOrigin { user, suggestion, plan, imported }

class LumenRelationship extends Equatable {
  const LumenRelationship({
    required this.id,
    required this.sourceId,
    required this.targetId,
    required this.label,
    required this.createdAt,
    required this.updatedAt,
    this.origin = LumenRelationshipOrigin.user,
    this.originRef,
    this.removed = false,
  });

  factory LumenRelationship.fromJson(Map<String, dynamic> json) {
    final originRaw = json['origin'] as String? ?? 'user';
    final origin = LumenRelationshipOrigin.values.firstWhere(
      (v) => v.name == originRaw,
      orElse: () => LumenRelationshipOrigin.user,
    );
    return LumenRelationship(
      id: json['id'] as String,
      sourceId: json['sourceId'] as String,
      targetId: json['targetId'] as String,
      label: json['label'] as String? ?? 'related',
      createdAt: (json['createdAt'] as num?)?.toInt() ?? 0,
      updatedAt: (json['updatedAt'] as num?)?.toInt() ?? 0,
      origin: origin,
      originRef: json['originRef'] as String?,
      removed: json['removed'] as bool? ?? false,
    );
  }

  final String id;
  final String sourceId;
  final String targetId;
  final String label;
  final int createdAt;
  final int updatedAt;
  final LumenRelationshipOrigin origin;
  final String? originRef;
  final bool removed;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'sourceId': sourceId,
    'targetId': targetId,
    'label': label,
    'createdAt': createdAt,
    'updatedAt': updatedAt,
    'origin': origin.name,
    if (originRef != null) 'originRef': originRef,
    'removed': removed,
  };

  LumenRelationship copyWith({String? label, int? updatedAt, bool? removed}) =>
      LumenRelationship(
        id: id,
        sourceId: sourceId,
        targetId: targetId,
        label: label ?? this.label,
        createdAt: createdAt,
        updatedAt: updatedAt ?? this.updatedAt,
        origin: origin,
        originRef: originRef,
        removed: removed ?? this.removed,
      );

  @override
  List<Object?> get props => [
    id,
    sourceId,
    targetId,
    label,
    createdAt,
    updatedAt,
    origin,
    originRef,
    removed,
  ];
}

/// Default built-in collections matching `tutur3u/lumen/src/domain/templates.ts`.
List<LumenCollection> createDefaultLumenCollections(int nowMs) => [
  LumenCollection(
    id: 'default-notes',
    kind: LumenCollectionKind.notes,
    name: 'Notes',
    createdAt: nowMs,
    updatedAt: nowMs,
    fields: const [
      LumenField(key: 'title', label: 'Title', type: LumenFieldType.text),
      LumenField(key: 'body', label: 'Body', type: LumenFieldType.longtext),
      LumenField(key: 'tags', label: 'Tags', type: LumenFieldType.text),
    ],
  ),
  LumenCollection(
    id: 'default-tasks',
    kind: LumenCollectionKind.tasks,
    name: 'Tasks',
    createdAt: nowMs,
    updatedAt: nowMs,
    fields: const [
      LumenField(key: 'title', label: 'Title', type: LumenFieldType.text),
      LumenField(
        key: 'details',
        label: 'Details',
        type: LumenFieldType.longtext,
      ),
      LumenField(
        key: 'priority',
        label: 'Priority',
        type: LumenFieldType.choice,
        options: ['low', 'medium', 'high'],
      ),
      LumenField(key: 'due_date', label: 'Due date', type: LumenFieldType.date),
      LumenField(key: 'done', label: 'Done', type: LumenFieldType.boolean),
    ],
  ),
  LumenCollection(
    id: 'default-contacts',
    kind: LumenCollectionKind.contacts,
    name: 'Contacts',
    createdAt: nowMs,
    updatedAt: nowMs,
    fields: const [
      LumenField(key: 'name', label: 'Name', type: LumenFieldType.text),
      LumenField(key: 'email', label: 'Email', type: LumenFieldType.text),
      LumenField(key: 'phone', label: 'Phone', type: LumenFieldType.text),
      LumenField(
        key: 'organisation',
        label: 'Organisation',
        type: LumenFieldType.text,
      ),
      LumenField(key: 'note', label: 'Note', type: LumenFieldType.longtext),
    ],
  ),
];

/// Extracts `[[Title]]` wikilinks from text/longtext fields.
List<String> extractWikilinks(String text) {
  final regex = RegExp(r'\[\[([^\[\]\n]{1,120})\]\]');
  final found = <String>[];
  for (final match in regex.allMatches(text)) {
    final label = match.group(1)?.trim();
    if (label != null && label.isNotEmpty && !found.contains(label)) {
      found.add(label);
    }
  }
  return found;
}
