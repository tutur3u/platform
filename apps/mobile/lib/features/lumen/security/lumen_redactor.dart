import 'dart:convert';

/// Centralized secret redactor matching Lumen SPEC S-3.
///
/// Tracks secrets loaded during the process lifetime and redacts raw,
/// JSON-escaped, URL-encoded, double-encoded, and base64 forms plus standard
/// provider key patterns and auth headers before text enters logs, exports,
/// errors, or UI surfaces.
class LumenRedactor {
  LumenRedactor();

  static final LumenRedactor instance = LumenRedactor();

  final Set<String> _registeredSecrets = <String>{};

  static final List<RegExp> _keyPatterns = [
    RegExp(r'\bsk-ant-[A-Za-z0-9_-]{10,}'),
    RegExp(r'\bsk-proj-[A-Za-z0-9_-]{10,}'),
    RegExp(r'\bsk-[A-Za-z0-9_-]{16,}'),
    RegExp(r'\bttr_ai_[A-Za-z0-9_-]{8,}'),
    RegExp(r'\bttr_[A-Za-z0-9_-]{16,}'),
    RegExp(r'\bAIza[0-9A-Za-z_-]{20,}'),
    RegExp(
      r'(?:authorization|x-api-key|x-goog-api-key)\s*[:=]\s*(?:Bearer\s+)?[^\s,;"]+',
      caseSensitive: false,
    ),
    RegExp(r'([?&](?:api_)?key=)[^&\s]+', caseSensitive: false),
  ];

  void registerSecret(String secret) {
    final trimmed = secret.trim();
    if (trimmed.length >= 6) {
      _registeredSecrets.add(trimmed);
    }
  }

  void clearRegisteredSecrets() {
    _registeredSecrets.clear();
  }

  /// Returns encoded variants of [secret] to catch accidental provider echoes
  /// or serialization leaks (raw, JSON-escaped, URL-encoded, double-encoded,
  /// and base64).
  static Set<String> variantsOf(String secret) {
    final trimmed = secret.trim();
    if (trimmed.length < 6) return const {};
    final encoded = jsonEncode(trimmed);
    final jsonInner = encoded.length >= 2
        ? encoded.substring(1, encoded.length - 1)
        : trimmed;
    final urlEncoded = Uri.encodeComponent(trimmed);
    final doubleEncoded = Uri.encodeComponent(urlEncoded);
    final b64 = base64Encode(utf8.encode(trimmed));
    return <String>{
      trimmed,
      jsonInner,
      urlEncoded,
      doubleEncoded,
      Uri.encodeComponent(jsonInner),
      b64,
    };
  }

  /// True if [text] contains [secret] in raw or encoded form.
  bool containsSecret(String text, String secret) {
    if (text.isEmpty || secret.trim().length < 6) return false;
    for (final variant in variantsOf(secret)) {
      if (variant.isNotEmpty && text.contains(variant)) {
        return true;
      }
    }
    return false;
  }

  /// Recursively checks whether any string value or key in [parsed] repeats
  /// [secret].
  bool outputHoldsSecret(String rawText, Object? parsed, String secret) {
    if (containsSecret(rawText, secret)) return true;
    return _walkContains(parsed, secret);
  }

  bool _walkContains(Object? value, String secret) {
    if (value is String) return containsSecret(value, secret);
    if (value is List) {
      for (final item in value) {
        if (_walkContains(item, secret)) return true;
      }
      return false;
    }
    if (value is Map) {
      for (final entry in value.entries) {
        if (entry.key is String &&
            containsSecret(entry.key as String, secret)) {
          return true;
        }
        if (_walkContains(entry.value, secret)) return true;
      }
    }
    return false;
  }

  /// Redacts all registered secrets and key-shaped tokens from [input].
  String redact(String input) {
    if (input.isEmpty) return input;
    var output = input;
    for (final secret in _registeredSecrets) {
      for (final variant in variantsOf(secret)) {
        if (variant.isNotEmpty && output.contains(variant)) {
          output = output.replaceAll(variant, '[REDACTED]');
        }
      }
    }
    for (final pattern in _keyPatterns) {
      output = output.replaceAllMapped(pattern, (match) {
        if (match.groupCount >= 1 && match.group(1) != null) {
          return '${match.group(1)}[REDACTED]';
        }
        return '[REDACTED]';
      });
    }
    return output;
  }
}
