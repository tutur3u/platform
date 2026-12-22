import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:easy_learning_center/auth/session_backend.dart';
import 'package:easy_learning_center/data/models.dart';
import 'package:http/http.dart' as http;

/// Failure classes the contract asks clients to handle separately.
enum ApiFailure {
  /// 401: missing or expired auth.
  unauthenticated,

  /// 403: platform refusal.
  forbidden,

  /// 404 on detail: missing, unlinked, revoked or foreign child.
  notFound,

  /// 429.
  rateLimited,

  /// 400.
  invalidRequest,

  /// 5xx, including pending schema.
  unavailable,

  /// No connection or timeout.
  offline,

  /// A 2xx body that does not match the contract.
  malformed,
}

class ApiException implements Exception {
  const ApiException(this.failure);
  final ApiFailure failure;
  @override
  String toString() => 'ApiException($failure)';
}

/// Null means signed out. Throws [SessionUnreachable] when an expired session
/// could not be refreshed for network reasons.
typedef TokenProvider = Future<String?> Function();

/// Read-only client for EASY parent API v1.
///
/// Sends only the Bearer token: no cookies, workspace, query or body.
class ParentApi {
  ParentApi({
    required Uri apiBase,
    required TokenProvider token,
    http.Client? client,
  }) : _apiBase = apiBase,
       _token = token,
       _http = client ?? http.Client();

  final Uri _apiBase;
  final TokenProvider _token;
  final http.Client _http;

  static const childrenPath = '/api/v1/partners/easy/parent/children';
  static const _timeout = Duration(seconds: 20);

  static final _uuid = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
    caseSensitive: false,
  );

  static List<String> get _childrenSegments =>
      Uri.parse(childrenPath).pathSegments;

  Future<List<Child>> children() async =>
      parseChildren(await _get(_childrenSegments));

  /// [childId] must be an ID the list returned.
  Future<ChildDetail> child(String childId) async {
    if (!_uuid.hasMatch(childId)) {
      throw const ApiException(ApiFailure.invalidRequest);
    }
    final detail = ChildDetail.fromJson(
      await _get([..._childrenSegments, childId]),
    );
    if (detail.child.id.toLowerCase() != childId.toLowerCase()) {
      throw const ApiException(ApiFailure.malformed);
    }
    return detail;
  }

  Future<Map<String, dynamic>> _get(List<String> segments) async {
    final String? token;
    try {
      token = await _token();
    } on SessionUnreachable {
      throw const ApiException(ApiFailure.offline);
    }
    if (token == null) throw const ApiException(ApiFailure.unauthenticated);
    final http.Response response;
    try {
      response = await _http
          .get(
            _apiBase.replace(
              pathSegments: [
                ..._apiBase.pathSegments.where((part) => part.isNotEmpty),
                ...segments,
              ],
            ),
            headers: {
              'Authorization': 'Bearer $token',
              'Accept': 'application/json',
            },
          )
          .timeout(_timeout);
    } on SocketException {
      throw const ApiException(ApiFailure.offline);
    } on TimeoutException {
      throw const ApiException(ApiFailure.offline);
    } on http.ClientException {
      throw const ApiException(ApiFailure.offline);
    }
    final failure = failureForStatus(response.statusCode);
    if (failure != null) throw ApiException(failure);
    try {
      final body = jsonDecode(response.body);
      if (body is Map<String, dynamic>) return body;
    } on FormatException {
      // Fall through.
    }
    throw const ApiException(ApiFailure.malformed);
  }

  /// Wraps contract violations in a 2xx body as [ApiFailure.malformed].
  static Future<T> guard<T>(Future<T> Function() call) async {
    try {
      return await call();
    } on FormatError {
      throw const ApiException(ApiFailure.malformed);
    }
  }
}

/// Status mapping that never reads error body text.
ApiFailure? failureForStatus(int status) {
  if (status >= 200 && status < 300) return null;
  return switch (status) {
    401 => ApiFailure.unauthenticated,
    403 => ApiFailure.forbidden,
    404 => ApiFailure.notFound,
    429 => ApiFailure.rateLimited,
    400 => ApiFailure.invalidRequest,
    >= 500 => ApiFailure.unavailable,
    _ => ApiFailure.invalidRequest,
  };
}
