part of 'lumen_ai_service.dart';

/// Provider HTTP transport (OpenAI, Anthropic, Google Gemini, Tuturuuu AI
/// Studio, Ollama, LM Studio) plus response/plan/proposal parsers and offline
/// sample generators.
extension _LumenAiTransport on LumenAiService {
  Future<_RawModelResponse> _callTextModel({
    required String provider,
    required String model,
    required String systemPrompt,
    required List<Map<String, String>> messages,
    required LumenSettings settings,
    required int maxTokens,
  }) async {
    final safeModel = LumenUrlGuard.requireValidModelId(
      model,
      isOllama: provider == 'ollama',
    );

    if (provider == 'ollama' || provider == 'lmstudio') {
      final rawBase = provider == 'ollama'
          ? settings.ollamaBaseUrl
          : settings.lmStudioBaseUrl;
      final baseUrl = LumenUrlGuard.parseLocalBaseUrl(rawBase);
      final uri = Uri.parse('$baseUrl/chat/completions');
      final response = await _sendNoRedirect(
        'POST',
        uri,
        headers: const {'Content-Type': 'application/json'},
        body: jsonEncode({
          'model': safeModel,
          'messages': [
            {'role': 'system', 'content': systemPrompt},
            ...messages,
          ],
          'max_tokens': maxTokens,
          'stream': false,
        }),
      );
      _throwIfHttpError(response.statusCode);
      return _parseOpenAiResponse(response.body);
    }

    final apiKey = await _secretStore.getActiveKey(provider);
    if (apiKey == null || apiKey.isEmpty) {
      throw LumenProviderException(
        'key_missing',
        'No active API key saved for $provider.',
      );
    }

    late final http.Response response;
    if (provider == 'openai' || provider == 'tuturuuu-ai') {
      final base = provider == 'openai'
          ? 'https://api.openai.com/v1/chat/completions'
          : 'https://ai.tuturuuu.com/v1/chat/completions';
      final uri = LumenUrlGuard.requirePinnedCloudUri(
        provider,
        Uri.parse(base),
      );
      response = await _sendNoRedirect(
        'POST',
        uri,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer $apiKey',
        },
        body: jsonEncode({
          'model': safeModel,
          'messages': [
            {'role': 'system', 'content': systemPrompt},
            ...messages,
          ],
          'max_tokens': maxTokens,
        }),
      );
      _throwIfHttpError(response.statusCode);
      final parsed = _parseOpenAiResponse(response.body);
      if (_redactor.containsSecret(parsed.text, apiKey)) {
        throw const LumenProviderException(
          'provider_key_echoed',
          'Provider reply repeated the API key and was discarded.',
        );
      }
      return parsed;
    }

    if (provider == 'anthropic') {
      final uri = LumenUrlGuard.requirePinnedCloudUri(
        'anthropic',
        Uri.parse('https://api.anthropic.com/v1/messages'),
      );
      response = await _sendNoRedirect(
        'POST',
        uri,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: jsonEncode({
          'model': safeModel,
          'system': systemPrompt,
          'max_tokens': maxTokens,
          'messages': messages,
        }),
      );
      _throwIfHttpError(response.statusCode);
      final decoded = jsonDecode(response.body) as Map<String, dynamic>;
      final content = (decoded['content'] as List<dynamic>? ?? const [])
          .whereType<Map<dynamic, dynamic>>()
          .where((b) => b['type'] == 'text')
          .map((b) => b['text'] as String? ?? '')
          .join('\n');
      if (_redactor.containsSecret(content, apiKey)) {
        throw const LumenProviderException(
          'provider_key_echoed',
          'Provider reply repeated the API key and was discarded.',
        );
      }
      final usage = decoded['usage'] as Map<dynamic, dynamic>?;
      return _RawModelResponse(
        text: content,
        inputTokens: (usage?['input_tokens'] as num?)?.toInt() ?? 0,
        outputTokens: (usage?['output_tokens'] as num?)?.toInt() ?? 0,
      );
    }

    if (provider == 'google') {
      final encodedModel = Uri.encodeComponent(safeModel);
      final uri = LumenUrlGuard.requirePinnedCloudUri(
        'google',
        Uri.parse(
          'https://generativelanguage.googleapis.com/v1beta/models/'
          '$encodedModel:generateContent',
        ),
      );
      // Key sent exclusively in header, never as a query parameter (SPEC S-1).
      response = await _sendNoRedirect(
        'POST',
        uri,
        headers: {'Content-Type': 'application/json', 'x-goog-api-key': apiKey},
        body: jsonEncode({
          'systemInstruction': {
            'parts': [
              {'text': systemPrompt},
            ],
          },
          'contents': [
            for (final msg in messages)
              {
                'role': msg['role'] == 'assistant' ? 'model' : 'user',
                'parts': [
                  {'text': msg['content'] ?? ''},
                ],
              },
          ],
          'generationConfig': {'maxOutputTokens': maxTokens},
        }),
      );
      _throwIfHttpError(response.statusCode);
      final decoded = jsonDecode(response.body) as Map<String, dynamic>;
      final candidates = decoded['candidates'] as List<dynamic>? ?? const [];
      final text = candidates.isNotEmpty
          ? (((candidates.first as Map)['content'] as Map?)?['parts']
                        as List<dynamic>? ??
                    const [])
                .whereType<Map<dynamic, dynamic>>()
                .map((p) => p['text'] as String? ?? '')
                .join('\n')
          : '';
      if (_redactor.containsSecret(text, apiKey)) {
        throw const LumenProviderException(
          'provider_key_echoed',
          'Provider reply repeated the API key and was discarded.',
        );
      }
      final meta = decoded['usageMetadata'] as Map<dynamic, dynamic>?;
      return _RawModelResponse(
        text: text,
        inputTokens: (meta?['promptTokenCount'] as num?)?.toInt() ?? 0,
        outputTokens: (meta?['candidatesTokenCount'] as num?)?.toInt() ?? 0,
      );
    }

    throw LumenProviderException(
      'unknown_provider',
      'Unsupported provider: $provider',
    );
  }

  /// Never leaks provider response bodies (which may echo the sent API key).
  void _throwIfHttpError(int statusCode) {
    if (statusCode >= 200 && statusCode < 300) return;
    final code = switch (statusCode) {
      401 || 403 => 'provider_auth',
      429 => 'provider_rate_limited',
      404 => 'provider_model_not_found',
      400 => 'provider_rejected',
      _ => 'provider_error',
    };
    throw LumenProviderException(code, 'Provider returned HTTP $statusCode');
  }

  _RawModelResponse _parseOpenAiResponse(String body) {
    final decoded = jsonDecode(body) as Map<String, dynamic>;
    final choices = decoded['choices'] as List<dynamic>? ?? const [];
    final text = choices.isNotEmpty
        ? (((choices.first as Map)['message'] as Map?)?['content'] as String? ??
              '')
        : '';
    final usage = decoded['usage'] as Map<dynamic, dynamic>?;
    return _RawModelResponse(
      text: text,
      inputTokens: (usage?['prompt_tokens'] as num?)?.toInt() ?? 0,
      outputTokens: (usage?['completion_tokens'] as num?)?.toInt() ?? 0,
    );
  }

  List<Map<String, dynamic>> _extractJsonRecords(
    String rawText,
    LumenCollection collection,
  ) {
    final cleaned = rawText
        .replaceAll(RegExp(r'^```(?:json)?\s*', multiLine: true), '')
        .replaceAll(RegExp(r'```\s*$', multiLine: true), '')
        .trim();
    final start = cleaned.indexOf('{');
    final end = cleaned.lastIndexOf('}');
    if (start < 0 || end <= start) return const [];
    try {
      final decoded = jsonDecode(cleaned.substring(start, end + 1));
      if (decoded is! Map || decoded['records'] is! List) return const [];
      final allowedKeys = {for (final f in collection.fields) f.key};
      return (decoded['records'] as List<dynamic>)
          .whereType<Map<dynamic, dynamic>>()
          .map((raw) {
            final row = <String, dynamic>{};
            for (final entry in raw.entries) {
              if (allowedKeys.contains(entry.key)) {
                row[entry.key as String] = entry.value;
              }
            }
            return row;
          })
          .where((row) => row.isNotEmpty)
          .toList();
    } on Object {
      return const [];
    }
  }

  LumenActionPlan? _extractActionPlan(String text) {
    final match = RegExp(
      r'```lumen-plan\s*(\{[\s\S]*?\})\s*```',
    ).firstMatch(text);
    if (match == null) return null;
    try {
      final decoded = jsonDecode(match.group(1)!);
      if (decoded is! Map<String, dynamic> || decoded['steps'] is! List) {
        return null;
      }
      final steps = (decoded['steps'] as List<dynamic>)
          .whereType<Map<String, dynamic>>()
          .map(LumenPlanStep.fromJson)
          .toList();
      if (steps.isEmpty) return null;
      return LumenActionPlan(id: 'plan_${LumenStore.newId()}', steps: steps);
    } on Object {
      return null;
    }
  }

  String _buildOfflineChatAnswer({
    required String question,
    required List<LumenRetrievedSource> sources,
    required List<LumenStudioEntry> studioEntries,
    required bool researchMode,
  }) {
    final buf = StringBuffer();
    if (researchMode) {
      buf
        ..writeln('### Evidence Checklist')
        ..writeln('- Checked ${sources.length} local records in scope.')
        ..writeln(
          '- Applied ${studioEntries.length} Studio memory/skill item(s).',
        )
        ..writeln();
    }
    if (sources.isEmpty) {
      buf.writeln(
        'No local records matched "$question" yet. Add or generate records in '
        'Data, or configure a cloud/local AI provider in Lumen Settings.',
      );
      return buf.toString();
    }
    buf.writeln('Based on your local Lumen records for "$question":\n');
    for (final s in sources.take(5)) {
      buf.writeln(
        '- **${s.record.titleFor(s.collection)}** [${s.index}]: ${s.snippet}',
      );
    }
    if (studioEntries.isNotEmpty) {
      final titles = studioEntries.map((e) => e.title).join(', ');
      buf
        ..writeln()
        ..writeln('_Active Studio context: ${titles}_');
    }
    return buf.toString();
  }

  LumenActionPlan _buildOfflineActionPlan(
    String question,
    List<LumenRetrievedSource> sources,
  ) {
    final linkedRefs = sources
        .take(3)
        .map((s) => '[[${s.record.titleFor(s.collection)}]]')
        .join(', ');
    return LumenActionPlan(
      id: 'plan_${LumenStore.newId()}',
      steps: [
        LumenPlanStep(
          kind: 'create_record',
          collectionId: 'default-notes',
          summary: 'Save summary note for "$question"',
          recordData: {
            'title': question.length > 48
                ? 'Note: ${question.substring(0, 48)}...'
                : 'Note: $question',
            'body': sources.isEmpty
                ? 'Captured from Lumen Chat.'
                : 'Linked to $linkedRefs.',
            'tags': 'chat,plan',
          },
        ),
      ],
    );
  }

  List<LumenLearningProposal> _extractLearningProposals(String question) {
    final trimmed = question.trim();
    if (trimmed.length < 18) return const [];
    return [
      LumenLearningProposal(
        id: 'learn_${LumenStore.newId()}',
        collectionId: 'default-notes',
        title: trimmed.length > 50 ? '${trimmed.substring(0, 50)}...' : trimmed,
        summary: 'Proposed local note extracted from your conversation.',
        data: {
          'title': trimmed.length > 60 ? trimmed.substring(0, 60) : trimmed,
          'body': trimmed,
          'tags': 'learned',
        },
      ),
    ];
  }

  double _estimateCostUsd(String provider, int inputTokens, int outputTokens) {
    if (provider == 'sample' ||
        provider == 'ollama' ||
        provider == 'lmstudio') {
      return 0;
    }
    return (inputTokens * 0.000001) + (outputTokens * 0.000004);
  }
}
