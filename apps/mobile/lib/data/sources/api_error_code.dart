import 'dart:convert';

import 'package:mobile/data/sources/api_error_payload.dart';

/// The machine-readable `code` of an API error body, or null when the body is
/// empty, not JSON, or carries no code. Callers key on it rather than on the
/// human-readable message.
String? apiErrorCodeFromBody(String body) {
  if (body.isEmpty) return null;
  try {
    final decoded = jsonDecode(body);
    return decoded is Map<String, dynamic>
        ? ApiErrorPayload(decoded).code
        : null;
  } on FormatException {
    return null;
  }
}
