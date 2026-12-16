import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;
import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/models/lumen_workspace_models.dart';
import 'package:mobile/features/lumen/security/lumen_redactor.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';
import 'package:mobile/features/lumen/security/lumen_url_guard.dart';
import 'package:mobile/features/lumen/services/lumen_retrieval_service.dart';

part 'lumen_ai_transport.dart';

class LumenLocalProbeResult {
  const LumenLocalProbeResult({
    required this.providerId,
    required this.baseUrl,
    required this.running,
    required this.models,
    this.error,
  });

  final String providerId;
  final String baseUrl;
  final bool running;
  final List<String> models;
  final String? error;
}

class LumenGenerationResult {
  const LumenGenerationResult({
    required this.records,
    required this.provider,
    required this.model,
    this.inputTokens = 0,
    this.outputTokens = 0,
    this.costUsd = 0,
  });

  final List<Map<String, dynamic>> records;
  final String provider;
  final String model;
  final int inputTokens;
  final int outputTokens;
  final double costUsd;
}

class LumenChatCompletionResult {
  const LumenChatCompletionResult({
    required this.answer,
    required this.citations,
    required this.provider,
    required this.model,
    required this.durationMs,
    required this.contextCount,
    this.thinkingSummary,
    this.plan,
    this.proposals = const [],
    this.inputTokens = 0,
    this.outputTokens = 0,
    this.costUsd = 0,
  });

  final String answer;
  final List<LumenChatCitation> citations;
  final String provider;
  final String model;
  final int durationMs;
  final int contextCount;
  final String? thinkingSummary;
  final LumenActionPlan? plan;
  final List<LumenLearningProposal> proposals;
  final int inputTokens;
  final int outputTokens;
  final double costUsd;
}

class LumenProviderException implements Exception {
  const LumenProviderException(this.code, this.message);

  final String code;
  final String message;

  @override
  String toString() => 'LumenProviderException($code): $message';
}

/// Handles offline sample generation, direct cloud BYOK LLM calls, and local
/// Ollama/LM Studio calls with pinned-host guards, no redirects, and strict
/// secret echo fences (matching Lumen SPEC S-3 & S-5).
class LumenAiService {
  LumenAiService({
    required LumenSecretStore secretStore,
    http.Client? httpClient,
    LumenRedactor? redactor,
    LumenRetrievalService? retrieval,
  }) : _secretStore = secretStore,
       _client = httpClient ?? http.Client(),
       _ownsClient = httpClient == null,
       _redactor = redactor ?? LumenRedactor.instance,
       _retrieval = retrieval ?? const LumenRetrievalService();

  static const Duration _requestTimeout = Duration(seconds: 90);
  static const Duration _probeTimeout = Duration(milliseconds: 1800);

  final LumenSecretStore _secretStore;
  final http.Client _client;
  final bool _ownsClient;
  final LumenRedactor _redactor;
  final LumenRetrievalService _retrieval;

  void dispose() {
    if (_ownsClient) {
      _client.close();
    }
  }

  static const int _maxResponseBytes = 2 * 1024 * 1024;

  /// Sends a single HTTP request with `followRedirects = false` so no redirect
  /// can ever escape pinned-host or local-network bounds, and enforces a strict
  /// response size cap so a misbehaving server cannot exhaust memory.
  Future<http.Response> _sendNoRedirect(
    String method,
    Uri uri, {
    required Map<String, String> headers,
    String? body,
    Duration timeout = _requestTimeout,
  }) async {
    final request = http.Request(method, uri)
      ..followRedirects = false
      ..headers.addAll(headers);
    if (body != null) {
      request.body = body;
    }
    final streamed = await _client.send(request).timeout(timeout);
    if (streamed.statusCode >= 300 && streamed.statusCode < 400) {
      unawaited(streamed.stream.drain<void>().catchError((Object _) {}));
      throw const LumenProviderException(
        'redirect_refused',
        'Provider attempted an HTTP redirect, which Lumen refuses.',
      );
    }
    final chunks = <int>[];
    await for (final chunk in streamed.stream.timeout(timeout)) {
      if (chunks.length + chunk.length > _maxResponseBytes) {
        throw const LumenProviderException(
          'response_too_large',
          'Provider response exceeded the 2 MiB safety limit.',
        );
      }
      chunks.addAll(chunk);
    }
    return http.Response.bytes(
      chunks,
      streamed.statusCode,
      headers: streamed.headers,
      request: streamed.request,
      isRedirect: streamed.isRedirect,
      persistentConnection: streamed.persistentConnection,
      reasonPhrase: streamed.reasonPhrase,
    );
  }

  /// Probes a local Ollama or LM Studio server (only loopback / private LAN).
  Future<LumenLocalProbeResult> probeLocalServer({
    required String providerId,
    required String baseUrl,
  }) async {
    final String normalized;
    try {
      normalized = LumenUrlGuard.parseLocalBaseUrl(baseUrl);
    } on FormatException catch (error) {
      return LumenLocalProbeResult(
        providerId: providerId,
        baseUrl: baseUrl,
        running: false,
        models: const [],
        error: error.message,
      );
    }

    try {
      final baseUri = Uri.parse(normalized);
      if (providerId == 'ollama') {
        final tagsUri = baseUri.replace(path: '/api/tags');
        final res = await _sendNoRedirect(
          'GET',
          tagsUri,
          headers: const {'Accept': 'application/json'},
          timeout: _probeTimeout,
        );
        if (res.statusCode == 200) {
          final decoded = jsonDecode(res.body);
          if (decoded is Map && decoded['models'] is List) {
            final models = (decoded['models'] as List<dynamic>)
                .whereType<Map<dynamic, dynamic>>()
                .map((m) => m['name'] as String?)
                .whereType<String>()
                .where(
                  (id) =>
                      !RegExp(r'[:-]cloud$', caseSensitive: false).hasMatch(id),
                )
                .toList();
            return LumenLocalProbeResult(
              providerId: providerId,
              baseUrl: normalized,
              running: true,
              models: models,
            );
          }
        }
      }
      final modelsUri = Uri.parse('$normalized/models');
      final res = await _sendNoRedirect(
        'GET',
        modelsUri,
        headers: const {'Accept': 'application/json'},
        timeout: _probeTimeout,
      );
      if (res.statusCode == 200) {
        final decoded = jsonDecode(res.body);
        if (decoded is Map && decoded['data'] is List) {
          final models = (decoded['data'] as List<dynamic>)
              .whereType<Map<dynamic, dynamic>>()
              .map((m) => m['id'] as String?)
              .whereType<String>()
              .toList();
          return LumenLocalProbeResult(
            providerId: providerId,
            baseUrl: normalized,
            running: true,
            models: models,
          );
        }
      }
      return LumenLocalProbeResult(
        providerId: providerId,
        baseUrl: normalized,
        running: false,
        models: const [],
        error: 'HTTP ${res.statusCode}',
      );
    } on Object {
      return LumenLocalProbeResult(
        providerId: providerId,
        baseUrl: normalized,
        running: false,
        models: const [],
      );
    }
  }

  /// Generates typed structured records via offline Sample generator, local
  /// Ollama/LM Studio, or direct BYOK cloud provider.
  Future<LumenGenerationResult> generateRecords({
    required LumenCollection collection,
    required String prompt,
    required int count,
    required String provider,
    required String model,
    required LumenSettings settings,
    String locale = 'en',
  }) async {
    final safeCount = count.clamp(1, LumenLimits.maxGenerateCount);
    if (provider == 'sample') {
      return LumenGenerationResult(
        records: generateOfflineSamples(
          collection: collection,
          prompt: prompt,
          count: safeCount,
          locale: locale,
        ),
        provider: 'sample',
        model: 'offline-sample',
      );
    }

    final schemaDesc = collection.fields
        .map((f) {
          final opts = f.options.isNotEmpty
              ? ', options: ${f.options.join('|')}'
              : '';
          return '- ${f.key} (${f.type.name}$opts): ${f.label}';
        })
        .join('\n');
    final systemPrompt =
        'You generate structured JSON records for a local-first dataset named '
        '"${collection.name}". Return ONLY a valid JSON object of the form '
        '{"records":[{...}]} with up to $safeCount items. No markdown fences. '
        'Language: $locale.';
    final userPrompt =
        'Instruction: $prompt\n\nFields:\n$schemaDesc\n\n'
        'Return exactly {"records": [...]} matching the field keys.';

    final completion = await _callTextModel(
      provider: provider,
      model: model,
      systemPrompt: systemPrompt,
      messages: [
        {'role': 'user', 'content': userPrompt},
      ],
      settings: settings,
      maxTokens: min(1500 + safeCount * 400, 12000),
    );

    final parsed = _extractJsonRecords(completion.text, collection);
    if (parsed.isEmpty) {
      throw const LumenProviderException(
        'generation_empty',
        'Model returned no valid structured records.',
      );
    }
    return LumenGenerationResult(
      records: parsed.take(safeCount).toList(growable: false),
      provider: provider,
      model: model,
      inputTokens: completion.inputTokens,
      outputTokens: completion.outputTokens,
      costUsd: _estimateCostUsd(
        provider,
        completion.inputTokens,
        completion.outputTokens,
      ),
    );
  }

  /// Answers a record-scoped Chat question with citations, optional Research
  /// checklist step, optional AI Action Plan, and optional Learning proposals.
  Future<LumenChatCompletionResult> answerChat({
    required LumenProjectSnapshot snapshot,
    required LumenChatThread thread,
    required String question,
    required String provider,
    required String model,
    bool researchMode = false,
    bool thinkingMode = false,
    bool requestActionPlan = false,
  }) async {
    final stopwatch = Stopwatch()..start();
    final sources = _retrieval.retrieve(
      snapshot: snapshot,
      query: question,
      mode: snapshot.settings.retrievalMode,
      explicitRecordIds: thread.scopedRecordIds,
      scopedCollectionId: thread.scopedCollectionId,
    );
    final studioContext = snapshot.studioEntries
        .where((e) => thread.selectedStudioEntryIds.contains(e.id))
        .toList();

    if (provider == 'sample') {
      stopwatch.stop();
      final answer = _buildOfflineChatAnswer(
        question: question,
        sources: sources,
        studioEntries: studioContext,
        researchMode: researchMode,
      );
      final plan = requestActionPlan
          ? _buildOfflineActionPlan(question, sources)
          : null;
      final proposals = snapshot.settings.learningMode != LumenLearningMode.off
          ? _extractLearningProposals(question)
          : const <LumenLearningProposal>[];
      return LumenChatCompletionResult(
        answer: answer,
        citations: [for (final s in sources) s.toCitation()],
        provider: 'sample',
        model: 'offline-sample',
        durationMs: stopwatch.elapsedMilliseconds,
        contextCount: sources.length,
        thinkingSummary: thinkingMode
            ? 'Reviewed ${sources.length} local records using '
                  '${snapshot.settings.retrievalMode.name} retrieval.'
            : null,
        plan: plan,
        proposals: proposals,
      );
    }

    final contextBlock = StringBuffer();
    if (studioContext.isNotEmpty) {
      contextBlock.writeln('Studio memories & skills:');
      for (final entry in studioContext) {
        contextBlock.writeln(
          '- [${entry.kind.name}] ${entry.title}: ${entry.body}',
        );
      }
      contextBlock.writeln();
    }
    if (sources.isNotEmpty) {
      contextBlock.writeln('Scoped local records (cite with [1], [2], ...):');
      for (final s in sources) {
        contextBlock.writeln('[${s.index}] ${s.snippet}');
      }
    } else {
      contextBlock.writeln('No local records matched the scope.');
    }

    final systemPrompt = StringBuffer()
      ..writeln(
        'You are Lumen, a local-first structured data assistant. Answer using '
        'only the provided records and Studio context when available, citing '
        'records inline like [1], [2]. Do not fabricate citations.',
      );
    if (researchMode) {
      systemPrompt.writeln(
        'Start with a concise Evidence Checklist section before the answer.',
      );
    }
    if (requestActionPlan) {
      systemPrompt.writeln(
        'At the end of your reply, include a ```lumen-plan JSON block with '
        '{"steps":[{"kind":"create_record","collectionId":"default-notes",'
        '"summary":"...","recordData":{"title":"...","body":"..."}}]} if the '
        'user asked to create records or links.',
      );
    }

    final historyMessages = <Map<String, String>>[
      for (final msg in thread.messages.take(10))
        {
          'role': msg.role == 'assistant' ? 'assistant' : 'user',
          'content': msg.content,
        },
      {'role': 'user', 'content': '$contextBlock\nQuestion: $question'},
    ];

    final completion = await _callTextModel(
      provider: provider,
      model: model,
      systemPrompt: systemPrompt.toString(),
      messages: historyMessages,
      settings: snapshot.settings,
      maxTokens: 4000,
    );
    stopwatch.stop();

    final usedCitations = <LumenChatCitation>[];
    for (final s in sources) {
      if (completion.text.contains('[${s.index}]')) {
        usedCitations.add(s.toCitation());
      }
    }
    final finalCitations = usedCitations.isNotEmpty
        ? usedCitations
        : [for (final s in sources.take(5)) s.toCitation()];

    final plan = requestActionPlan ? _extractActionPlan(completion.text) : null;
    final proposals = snapshot.settings.learningMode != LumenLearningMode.off
        ? _extractLearningProposals(question)
        : const <LumenLearningProposal>[];

    return LumenChatCompletionResult(
      answer: completion.text,
      citations: finalCitations,
      provider: provider,
      model: model,
      durationMs: stopwatch.elapsedMilliseconds,
      contextCount: sources.length,
      thinkingSummary: thinkingMode
          ? 'Evaluated ${sources.length} scoped records via '
                '${snapshot.settings.retrievalMode.name} retrieval ($provider/$model).'
          : null,
      plan: plan,
      proposals: proposals,
      inputTokens: completion.inputTokens,
      outputTokens: completion.outputTokens,
      costUsd: _estimateCostUsd(
        provider,
        completion.inputTokens,
        completion.outputTokens,
      ),
    );
  }

  /// Generates realistic offline placeholder records (zero network, zero keys).
  List<Map<String, dynamic>> generateOfflineSamples({
    required LumenCollection collection,
    required String prompt,
    required int count,
    String locale = 'en',
  }) {
    final topic = prompt.trim().isEmpty
        ? (locale == 'vi' ? 'Nghiên cứu cục bộ' : 'Local Research')
        : prompt.trim();
    final today = DateTime.now();
    return List<Map<String, dynamic>>.generate(count, (i) {
      final n = i + 1;
      final row = <String, dynamic>{};
      for (final field in collection.fields) {
        switch (field.type) {
          case LumenFieldType.text:
            if (field.key == 'tags') {
              row[field.key] = 'sample, ${collection.kind.name}';
            } else if (field.key == 'email') {
              row[field.key] = 'contact$n@example.invalid';
            } else if (field.key == 'phone') {
              row[field.key] = '+84 900 000 0${n.toString().padLeft(2, '0')}';
            } else if (field.key == 'organisation') {
              row[field.key] = 'Sample Lab $n';
            } else {
              row[field.key] = '$topic #$n';
            }
          case LumenFieldType.longtext:
            row[field.key] = locale == 'vi'
                ? 'Bản ghi mẫu #$n cho "$topic". Dùng [[$topic #1]] để liên '
                      'kết nhanh.'
                : 'Sample record #$n for "$topic". Reference [[$topic #1]] to '
                      'build your graph.';
          case LumenFieldType.number:
            row[field.key] = n * 10;
          case LumenFieldType.boolean:
            row[field.key] = i.isEven;
          case LumenFieldType.date:
            final dt = today.add(Duration(days: n * 2));
            final month = dt.month.toString().padLeft(2, '0');
            final day = dt.day.toString().padLeft(2, '0');
            row[field.key] = '${dt.year}-$month-$day';
          case LumenFieldType.choice:
            row[field.key] = field.options.isNotEmpty
                ? field.options[i % field.options.length]
                : 'medium';
          case LumenFieldType.relation:
            break;
        }
      }
      return row;
    });
  }
}

class _RawModelResponse {
  const _RawModelResponse({
    required this.text,
    this.inputTokens = 0,
    this.outputTokens = 0,
  });

  final String text;
  final int inputTokens;
  final int outputTokens;
}
