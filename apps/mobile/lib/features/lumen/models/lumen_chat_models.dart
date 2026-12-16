import 'package:equatable/equatable.dart';

class LumenChatCitation extends Equatable {
  const LumenChatCitation({
    required this.index,
    required this.recordId,
    required this.collectionId,
    required this.title,
    this.linked = false,
  });

  factory LumenChatCitation.fromJson(Map<String, dynamic> json) =>
      LumenChatCitation(
        index: (json['index'] as num?)?.toInt() ?? 1,
        recordId: json['recordId'] as String? ?? '',
        collectionId: json['collectionId'] as String? ?? '',
        title: json['title'] as String? ?? '',
        linked: json['linked'] as bool? ?? false,
      );

  final int index;
  final String recordId;
  final String collectionId;
  final String title;
  final bool linked;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'index': index,
    'recordId': recordId,
    'collectionId': collectionId,
    'title': title,
    'linked': linked,
  };

  @override
  List<Object?> get props => [index, recordId, collectionId, title, linked];
}

class LumenPlanStep extends Equatable {
  const LumenPlanStep({
    required this.kind,
    required this.summary,
    this.collectionId,
    this.recordData = const {},
    this.sourceRecordId,
    this.targetRecordId,
    this.linkLabel,
  });

  factory LumenPlanStep.fromJson(Map<String, dynamic> json) => LumenPlanStep(
    kind: json['kind'] as String? ?? 'create_record',
    summary: json['summary'] as String? ?? '',
    collectionId: json['collectionId'] as String?,
    recordData: Map<String, dynamic>.from(
      json['recordData'] as Map<dynamic, dynamic>? ?? const {},
    ),
    sourceRecordId: json['sourceRecordId'] as String?,
    targetRecordId: json['targetRecordId'] as String?,
    linkLabel: json['linkLabel'] as String?,
  );

  /// `create_record` or `link_records`.
  final String kind;
  final String summary;
  final String? collectionId;
  final Map<String, dynamic> recordData;
  final String? sourceRecordId;
  final String? targetRecordId;
  final String? linkLabel;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'kind': kind,
    'summary': summary,
    if (collectionId != null) 'collectionId': collectionId,
    if (recordData.isNotEmpty) 'recordData': recordData,
    if (sourceRecordId != null) 'sourceRecordId': sourceRecordId,
    if (targetRecordId != null) 'targetRecordId': targetRecordId,
    if (linkLabel != null) 'linkLabel': linkLabel,
  };

  @override
  List<Object?> get props => [
    kind,
    summary,
    collectionId,
    recordData,
    sourceRecordId,
    targetRecordId,
    linkLabel,
  ];
}

class LumenActionPlan extends Equatable {
  const LumenActionPlan({
    required this.id,
    required this.steps,
    this.status = 'pending',
    this.createdRecordIds = const [],
    this.createdRelationshipIds = const [],
  });

  factory LumenActionPlan.fromJson(Map<String, dynamic> json) =>
      LumenActionPlan(
        id: json['id'] as String? ?? '',
        steps: (json['steps'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(LumenPlanStep.fromJson)
            .toList(growable: false),
        status: json['status'] as String? ?? 'pending',
        createdRecordIds:
            (json['createdRecordIds'] as List<dynamic>? ?? const [])
                .whereType<String>()
                .toList(growable: false),
        createdRelationshipIds:
            (json['createdRelationshipIds'] as List<dynamic>? ?? const [])
                .whereType<String>()
                .toList(growable: false),
      );

  final String id;
  final List<LumenPlanStep> steps;

  /// `pending`, `applied`, `undone`, or `dismissed`.
  final String status;
  final List<String> createdRecordIds;
  final List<String> createdRelationshipIds;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'steps': [for (final s in steps) s.toJson()],
    'status': status,
    if (createdRecordIds.isNotEmpty) 'createdRecordIds': createdRecordIds,
    if (createdRelationshipIds.isNotEmpty)
      'createdRelationshipIds': createdRelationshipIds,
  };

  LumenActionPlan copyWith({
    String? status,
    List<String>? createdRecordIds,
    List<String>? createdRelationshipIds,
  }) => LumenActionPlan(
    id: id,
    steps: steps,
    status: status ?? this.status,
    createdRecordIds: createdRecordIds ?? this.createdRecordIds,
    createdRelationshipIds:
        createdRelationshipIds ?? this.createdRelationshipIds,
  );

  @override
  List<Object?> get props => [
    id,
    steps,
    status,
    createdRecordIds,
    createdRelationshipIds,
  ];
}

class LumenLearningProposal extends Equatable {
  const LumenLearningProposal({
    required this.id,
    required this.collectionId,
    required this.title,
    required this.summary,
    required this.data,
    this.status = 'pending',
    this.savedRecordId,
  });

  factory LumenLearningProposal.fromJson(Map<String, dynamic> json) =>
      LumenLearningProposal(
        id: json['id'] as String? ?? '',
        collectionId: json['collectionId'] as String? ?? 'default-notes',
        title: json['title'] as String? ?? '',
        summary: json['summary'] as String? ?? '',
        data: Map<String, dynamic>.from(
          json['data'] as Map<dynamic, dynamic>? ?? const {},
        ),
        status: json['status'] as String? ?? 'pending',
        savedRecordId: json['savedRecordId'] as String?,
      );

  final String id;
  final String collectionId;
  final String title;
  final String summary;
  final Map<String, dynamic> data;

  /// `pending`, `accepted`, `skipped`, `undone`.
  final String status;
  final String? savedRecordId;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'collectionId': collectionId,
    'title': title,
    'summary': summary,
    'data': data,
    'status': status,
    if (savedRecordId != null) 'savedRecordId': savedRecordId,
  };

  LumenLearningProposal copyWith({String? status, String? savedRecordId}) =>
      LumenLearningProposal(
        id: id,
        collectionId: collectionId,
        title: title,
        summary: summary,
        data: data,
        status: status ?? this.status,
        savedRecordId: savedRecordId ?? this.savedRecordId,
      );

  @override
  List<Object?> get props => [
    id,
    collectionId,
    title,
    summary,
    data,
    status,
    savedRecordId,
  ];
}

class LumenChatMessage extends Equatable {
  const LumenChatMessage({
    required this.id,
    required this.role,
    required this.content,
    required this.createdAt,
    this.provider,
    this.model,
    this.thinkingSummary,
    this.citations = const [],
    this.plan,
    this.proposals = const [],
    this.durationMs,
    this.contextCount,
  });

  factory LumenChatMessage.fromJson(Map<String, dynamic> json) =>
      LumenChatMessage(
        id: json['id'] as String? ?? '',
        role: json['role'] as String? ?? 'user',
        content: json['content'] as String? ?? '',
        createdAt: (json['createdAt'] as num?)?.toInt() ?? 0,
        provider: json['provider'] as String?,
        model: json['model'] as String?,
        thinkingSummary: json['thinkingSummary'] as String?,
        citations: (json['citations'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(LumenChatCitation.fromJson)
            .toList(growable: false),
        plan: json['plan'] is Map<String, dynamic>
            ? LumenActionPlan.fromJson(json['plan'] as Map<String, dynamic>)
            : null,
        proposals: (json['proposals'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(LumenLearningProposal.fromJson)
            .toList(growable: false),
        durationMs: (json['durationMs'] as num?)?.toInt(),
        contextCount: (json['contextCount'] as num?)?.toInt(),
      );

  final String id;
  final String role;
  final String content;
  final int createdAt;
  final String? provider;
  final String? model;
  final String? thinkingSummary;
  final List<LumenChatCitation> citations;
  final LumenActionPlan? plan;
  final List<LumenLearningProposal> proposals;
  final int? durationMs;
  final int? contextCount;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'role': role,
    'content': content,
    'createdAt': createdAt,
    if (provider != null) 'provider': provider,
    if (model != null) 'model': model,
    if (thinkingSummary != null) 'thinkingSummary': thinkingSummary,
    if (citations.isNotEmpty)
      'citations': [for (final c in citations) c.toJson()],
    if (plan != null) 'plan': plan!.toJson(),
    if (proposals.isNotEmpty)
      'proposals': [for (final p in proposals) p.toJson()],
    if (durationMs != null) 'durationMs': durationMs,
    if (contextCount != null) 'contextCount': contextCount,
  };

  LumenChatMessage copyWith({
    String? content,
    LumenActionPlan? plan,
    List<LumenLearningProposal>? proposals,
  }) => LumenChatMessage(
    id: id,
    role: role,
    content: content ?? this.content,
    createdAt: createdAt,
    provider: provider,
    model: model,
    thinkingSummary: thinkingSummary,
    citations: citations,
    plan: plan ?? this.plan,
    proposals: proposals ?? this.proposals,
    durationMs: durationMs,
    contextCount: contextCount,
  );

  @override
  List<Object?> get props => [
    id,
    role,
    content,
    createdAt,
    provider,
    model,
    thinkingSummary,
    citations,
    plan,
    proposals,
    durationMs,
    contextCount,
  ];
}

class LumenChatThread extends Equatable {
  const LumenChatThread({
    required this.id,
    required this.title,
    required this.createdAt,
    required this.updatedAt,
    this.messages = const [],
    this.scopedRecordIds = const [],
    this.scopedCollectionId,
    this.selectedStudioEntryIds = const [],
    this.researchMode = false,
    this.thinkingMode = false,
  });

  factory LumenChatThread.fromJson(Map<String, dynamic> json) =>
      LumenChatThread(
        id: json['id'] as String,
        title: json['title'] as String? ?? 'New conversation',
        createdAt: (json['createdAt'] as num?)?.toInt() ?? 0,
        updatedAt: (json['updatedAt'] as num?)?.toInt() ?? 0,
        messages: (json['messages'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(LumenChatMessage.fromJson)
            .toList(growable: false),
        scopedRecordIds: (json['scopedRecordIds'] as List<dynamic>? ?? const [])
            .whereType<String>()
            .toList(growable: false),
        scopedCollectionId: json['scopedCollectionId'] as String?,
        selectedStudioEntryIds:
            (json['selectedStudioEntryIds'] as List<dynamic>? ?? const [])
                .whereType<String>()
                .toList(growable: false),
        researchMode: json['researchMode'] as bool? ?? false,
        thinkingMode: json['thinkingMode'] as bool? ?? false,
      );

  final String id;
  final String title;
  final int createdAt;
  final int updatedAt;
  final List<LumenChatMessage> messages;
  final List<String> scopedRecordIds;
  final String? scopedCollectionId;
  final List<String> selectedStudioEntryIds;
  final bool researchMode;
  final bool thinkingMode;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'title': title,
    'createdAt': createdAt,
    'updatedAt': updatedAt,
    'messages': [for (final m in messages) m.toJson()],
    'scopedRecordIds': scopedRecordIds,
    if (scopedCollectionId != null) 'scopedCollectionId': scopedCollectionId,
    'selectedStudioEntryIds': selectedStudioEntryIds,
    'researchMode': researchMode,
    'thinkingMode': thinkingMode,
  };

  LumenChatThread copyWith({
    String? title,
    int? updatedAt,
    List<LumenChatMessage>? messages,
    List<String>? scopedRecordIds,
    String? scopedCollectionId,
    bool clearScopedCollection = false,
    List<String>? selectedStudioEntryIds,
    bool? researchMode,
    bool? thinkingMode,
  }) => LumenChatThread(
    id: id,
    title: title ?? this.title,
    createdAt: createdAt,
    updatedAt: updatedAt ?? this.updatedAt,
    messages: messages ?? this.messages,
    scopedRecordIds: scopedRecordIds ?? this.scopedRecordIds,
    scopedCollectionId: clearScopedCollection
        ? null
        : (scopedCollectionId ?? this.scopedCollectionId),
    selectedStudioEntryIds:
        selectedStudioEntryIds ?? this.selectedStudioEntryIds,
    researchMode: researchMode ?? this.researchMode,
    thinkingMode: thinkingMode ?? this.thinkingMode,
  );

  @override
  List<Object?> get props => [
    id,
    title,
    createdAt,
    updatedAt,
    messages,
    scopedRecordIds,
    scopedCollectionId,
    selectedStudioEntryIds,
    researchMode,
    thinkingMode,
  ];
}
