import 'package:equatable/equatable.dart';

export 'lumen_chat_models.dart';

enum LumenRetrievalMode {
  classic,
  keywords,
  outline,
  hybrid;

  static LumenRetrievalMode parse(String? raw) => values.firstWhere(
    (v) => v.name == raw,
    orElse: () => LumenRetrievalMode.hybrid,
  );
}

enum LumenLearningMode {
  off,
  review,
  auto;

  static LumenLearningMode parse(String? raw) => values.firstWhere(
    (v) => v.name == raw,
    orElse: () => LumenLearningMode.off,
  );
}

enum LumenStudioKind {
  memory,
  skill;

  static LumenStudioKind parse(String? raw) => values.firstWhere(
    (v) => v.name == raw,
    orElse: () => LumenStudioKind.memory,
  );
}

class LumenProject extends Equatable {
  const LumenProject({
    required this.id,
    required this.workspaceName,
    required this.name,
    required this.createdAt,
    required this.updatedAt,
  });

  factory LumenProject.fromJson(Map<String, dynamic> json) => LumenProject(
    id: json['id'] as String,
    workspaceName: json['workspaceName'] as String? ?? 'Personal',
    name: json['name'] as String? ?? 'General',
    createdAt: (json['createdAt'] as num?)?.toInt() ?? 0,
    updatedAt: (json['updatedAt'] as num?)?.toInt() ?? 0,
  );

  static const String defaultId = 'personal-general';

  final String id;
  final String workspaceName;
  final String name;
  final int createdAt;
  final int updatedAt;

  String get displayName => '$workspaceName / $name';

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'workspaceName': workspaceName,
    'name': name,
    'createdAt': createdAt,
    'updatedAt': updatedAt,
  };

  LumenProject copyWith({
    String? workspaceName,
    String? name,
    int? updatedAt,
  }) => LumenProject(
    id: id,
    workspaceName: workspaceName ?? this.workspaceName,
    name: name ?? this.name,
    createdAt: createdAt,
    updatedAt: updatedAt ?? this.updatedAt,
  );

  @override
  List<Object?> get props => [id, workspaceName, name, createdAt, updatedAt];
}

class LumenStudioEntry extends Equatable {
  const LumenStudioEntry({
    required this.id,
    required this.kind,
    required this.title,
    required this.body,
    required this.createdAt,
    required this.updatedAt,
    this.origin = 'user',
  });

  factory LumenStudioEntry.fromJson(Map<String, dynamic> json) =>
      LumenStudioEntry(
        id: json['id'] as String,
        kind: LumenStudioKind.parse(json['kind'] as String?),
        title: json['title'] as String? ?? '',
        body: json['body'] as String? ?? '',
        createdAt: (json['createdAt'] as num?)?.toInt() ?? 0,
        updatedAt: (json['updatedAt'] as num?)?.toInt() ?? 0,
        origin: json['origin'] as String? ?? 'user',
      );

  final String id;
  final LumenStudioKind kind;
  final String title;
  final String body;
  final int createdAt;
  final int updatedAt;
  final String origin;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'kind': kind.name,
    'title': title,
    'body': body,
    'createdAt': createdAt,
    'updatedAt': updatedAt,
    'origin': origin,
  };

  LumenStudioEntry copyWith({String? title, String? body, int? updatedAt}) =>
      LumenStudioEntry(
        id: id,
        kind: kind,
        title: title ?? this.title,
        body: body ?? this.body,
        createdAt: createdAt,
        updatedAt: updatedAt ?? this.updatedAt,
        origin: origin,
      );

  @override
  List<Object?> get props => [id, kind, title, body, createdAt, updatedAt];
}

class LumenUsageEntry extends Equatable {
  const LumenUsageEntry({
    required this.id,
    required this.timestamp,
    required this.operation,
    required this.provider,
    required this.model,
    this.inputTokens = 0,
    this.outputTokens = 0,
    this.costUsd = 0,
    this.threadId,
    this.collectionId,
  });

  factory LumenUsageEntry.fromJson(Map<String, dynamic> json) =>
      LumenUsageEntry(
        id: json['id'] as String? ?? '',
        timestamp: (json['timestamp'] as num?)?.toInt() ?? 0,
        operation: json['operation'] as String? ?? 'generate',
        provider: json['provider'] as String? ?? 'sample',
        model: json['model'] as String? ?? 'offline-sample',
        inputTokens: (json['inputTokens'] as num?)?.toInt() ?? 0,
        outputTokens: (json['outputTokens'] as num?)?.toInt() ?? 0,
        costUsd: (json['costUsd'] as num?)?.toDouble() ?? 0,
        threadId: json['threadId'] as String?,
        collectionId: json['collectionId'] as String?,
      );

  final String id;
  final int timestamp;
  final String operation;
  final String provider;
  final String model;
  final int inputTokens;
  final int outputTokens;
  final double costUsd;
  final String? threadId;
  final String? collectionId;

  int get totalTokens => inputTokens + outputTokens;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'timestamp': timestamp,
    'operation': operation,
    'provider': provider,
    'model': model,
    'inputTokens': inputTokens,
    'outputTokens': outputTokens,
    'costUsd': costUsd,
    if (threadId != null) 'threadId': threadId,
    if (collectionId != null) 'collectionId': collectionId,
  };

  @override
  List<Object?> get props => [
    id,
    timestamp,
    operation,
    provider,
    model,
    inputTokens,
    outputTokens,
    costUsd,
    threadId,
    collectionId,
  ];
}

class LumenAuditEntry extends Equatable {
  const LumenAuditEntry({
    required this.id,
    required this.timestamp,
    required this.actor,
    required this.action,
    required this.outcome,
    this.entity,
  });

  factory LumenAuditEntry.fromJson(Map<String, dynamic> json) =>
      LumenAuditEntry(
        id: json['id'] as String? ?? '',
        timestamp: (json['timestamp'] as num?)?.toInt() ?? 0,
        actor: json['actor'] as String? ?? 'user',
        action: json['action'] as String? ?? '',
        outcome: json['outcome'] as String? ?? 'ok',
        entity: json['entity'] as String?,
      );

  final String id;
  final int timestamp;
  final String actor;
  final String action;
  final String outcome;
  final String? entity;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'timestamp': timestamp,
    'actor': actor,
    'action': action,
    'outcome': outcome,
    if (entity != null) 'entity': entity,
  };

  @override
  List<Object?> get props => [id, timestamp, actor, action, outcome, entity];
}

class LumenLogEntry extends Equatable {
  const LumenLogEntry({
    required this.id,
    required this.timestamp,
    required this.level,
    required this.source,
    required this.event,
    required this.message,
  });

  factory LumenLogEntry.fromJson(Map<String, dynamic> json) => LumenLogEntry(
    id: json['id'] as String? ?? '',
    timestamp: (json['timestamp'] as num?)?.toInt() ?? 0,
    level: json['level'] as String? ?? 'info',
    source: json['source'] as String? ?? 'app',
    event: json['event'] as String? ?? '',
    message: json['message'] as String? ?? '',
  );

  final String id;
  final int timestamp;

  /// `info`, `warn`, `error`.
  final String level;
  final String source;
  final String event;
  final String message;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'timestamp': timestamp,
    'level': level,
    'source': source,
    'event': event,
    'message': message,
  };

  @override
  List<Object?> get props => [id, timestamp, level, source, event, message];
}

class LumenBudgetConfig extends Equatable {
  const LumenBudgetConfig({this.monthlyAlertAmount, this.currency = 'USD'});

  factory LumenBudgetConfig.fromJson(Map<String, dynamic> json) =>
      LumenBudgetConfig(
        monthlyAlertAmount: (json['monthlyAlertAmount'] as num?)?.toDouble(),
        currency: json['currency'] as String? ?? 'USD',
      );

  static const List<String> supportedCurrencies = [
    'USD',
    'VND',
    'EUR',
    'GBP',
    'JPY',
    'KRW',
    'SGD',
    'AUD',
    'CAD',
    'CHF',
    'INR',
    'THB',
  ];

  final double? monthlyAlertAmount;
  final String currency;

  Map<String, dynamic> toJson() => <String, dynamic>{
    if (monthlyAlertAmount != null) 'monthlyAlertAmount': monthlyAlertAmount,
    'currency': currency,
  };

  @override
  List<Object?> get props => [monthlyAlertAmount, currency];
}

class LumenSettings extends Equatable {
  const LumenSettings({
    this.retrievalMode = LumenRetrievalMode.hybrid,
    this.learningMode = LumenLearningMode.off,
    this.resumeLastChat = false,
    this.verboseLogs = false,
    this.logRetentionDays = 14,
    this.ollamaBaseUrl = 'http://localhost:11434/v1',
    this.lmStudioBaseUrl = 'http://localhost:1234/v1',
    this.selectedProvider = 'sample',
    this.selectedModel = 'offline-sample',
    this.budget = const LumenBudgetConfig(),
    this.dismissedReviewKeys = const [],
  });

  factory LumenSettings.fromJson(Map<String, dynamic> json) => LumenSettings(
    retrievalMode: LumenRetrievalMode.parse(json['retrievalMode'] as String?),
    learningMode: LumenLearningMode.parse(json['learningMode'] as String?),
    resumeLastChat: json['resumeLastChat'] as bool? ?? false,
    verboseLogs: json['verboseLogs'] as bool? ?? false,
    logRetentionDays: (json['logRetentionDays'] as num?)?.toInt() ?? 14,
    ollamaBaseUrl:
        json['ollamaBaseUrl'] as String? ?? 'http://localhost:11434/v1',
    lmStudioBaseUrl:
        json['lmStudioBaseUrl'] as String? ?? 'http://localhost:1234/v1',
    selectedProvider: json['selectedProvider'] as String? ?? 'sample',
    selectedModel: json['selectedModel'] as String? ?? 'offline-sample',
    budget: json['budget'] is Map<String, dynamic>
        ? LumenBudgetConfig.fromJson(json['budget'] as Map<String, dynamic>)
        : const LumenBudgetConfig(),
    dismissedReviewKeys:
        (json['dismissedReviewKeys'] as List<dynamic>? ?? const [])
            .whereType<String>()
            .toList(growable: false),
  );

  final LumenRetrievalMode retrievalMode;
  final LumenLearningMode learningMode;
  final bool resumeLastChat;
  final bool verboseLogs;
  final int logRetentionDays;
  final String ollamaBaseUrl;
  final String lmStudioBaseUrl;
  final String selectedProvider;
  final String selectedModel;
  final LumenBudgetConfig budget;
  final List<String> dismissedReviewKeys;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'retrievalMode': retrievalMode.name,
    'learningMode': learningMode.name,
    'resumeLastChat': resumeLastChat,
    'verboseLogs': verboseLogs,
    'logRetentionDays': logRetentionDays,
    'ollamaBaseUrl': ollamaBaseUrl,
    'lmStudioBaseUrl': lmStudioBaseUrl,
    'selectedProvider': selectedProvider,
    'selectedModel': selectedModel,
    'budget': budget.toJson(),
    'dismissedReviewKeys': dismissedReviewKeys,
  };

  LumenSettings copyWith({
    LumenRetrievalMode? retrievalMode,
    LumenLearningMode? learningMode,
    bool? resumeLastChat,
    bool? verboseLogs,
    int? logRetentionDays,
    String? ollamaBaseUrl,
    String? lmStudioBaseUrl,
    String? selectedProvider,
    String? selectedModel,
    LumenBudgetConfig? budget,
    List<String>? dismissedReviewKeys,
  }) => LumenSettings(
    retrievalMode: retrievalMode ?? this.retrievalMode,
    learningMode: learningMode ?? this.learningMode,
    resumeLastChat: resumeLastChat ?? this.resumeLastChat,
    verboseLogs: verboseLogs ?? this.verboseLogs,
    logRetentionDays: logRetentionDays ?? this.logRetentionDays,
    ollamaBaseUrl: ollamaBaseUrl ?? this.ollamaBaseUrl,
    lmStudioBaseUrl: lmStudioBaseUrl ?? this.lmStudioBaseUrl,
    selectedProvider: selectedProvider ?? this.selectedProvider,
    selectedModel: selectedModel ?? this.selectedModel,
    budget: budget ?? this.budget,
    dismissedReviewKeys: dismissedReviewKeys ?? this.dismissedReviewKeys,
  );

  @override
  List<Object?> get props => [
    retrievalMode,
    learningMode,
    resumeLastChat,
    verboseLogs,
    logRetentionDays,
    ollamaBaseUrl,
    lmStudioBaseUrl,
    selectedProvider,
    selectedModel,
    budget,
    dismissedReviewKeys,
  ];
}
