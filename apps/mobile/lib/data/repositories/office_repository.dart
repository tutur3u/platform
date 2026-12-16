import 'package:mobile/core/config/office_endpoints.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/data/sources/api_client.dart';

/// Client for the Office API that backs the Slides and Sheets web apps.
///
/// The API keeps optimistic-lock revisions: [saveContent] sends the loaded
/// revision and throws [OfficeRevisionConflict] when a newer one exists, so a
/// stale editor never overwrites someone else's save.
class OfficeRepository {
  OfficeRepository({ApiClient? apiClient}) : _api = apiClient ?? ApiClient();

  final ApiClient _api;

  /// Whether [kind] is enabled for the member in [wsId]. The API answers 404
  /// for non-members and when the workspace has the feature switched off.
  Future<OfficeContext> context(String wsId, OfficeKind kind) async {
    try {
      final json = await _api.getJson(OfficeEndpoints.context(wsId, kind.wire));
      return OfficeContext(
        available: true,
        canCreate: json['can_create'] == true,
      );
    } on ApiException catch (error) {
      if (error.statusCode == 403 || error.statusCode == 404) {
        return const OfficeContext.unavailable();
      }
      rethrow;
    }
  }

  Future<OfficeItemsResult> listItems(
    String wsId,
    OfficeKind kind, {
    String? query,
    String? cursor,
  }) async {
    final json = await _api.getJson(
      OfficeEndpoints.items(
        wsId,
        kind: kind.wire,
        query: query,
        cursor: cursor,
      ),
    );
    final rows = (json['items'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(OfficeItem.fromJson)
        .where((item) => item.id.isNotEmpty)
        .toList(growable: false);
    final next = json['next_cursor'];
    return OfficeItemsResult(
      items: rows,
      nextCursor: next is String && next.isNotEmpty ? next : null,
    );
  }

  Future<OfficeItem> createItem(
    String wsId,
    OfficeKind kind, {
    required String title,
  }) async {
    final json = await _api.postJson(OfficeEndpoints.items(wsId), {
      'kind': kind.wire,
      'title': title.trim(),
    });
    return OfficeItem.fromJson(_object(json['item']));
  }

  Future<OfficeItemDetail> getItem(String wsId, String itemId) async {
    final json = await _api.getJson(OfficeEndpoints.item(wsId, itemId));
    return OfficeItemDetail(
      item: OfficeItem.fromJson(_object(json['item'])),
      access: OfficeAccess.fromJson(json['access']),
    );
  }

  Future<OfficeItem> renameItem(
    String wsId,
    String itemId, {
    required String title,
  }) async {
    final json = await _api.patchJson(OfficeEndpoints.item(wsId, itemId), {
      'title': title.trim(),
    });
    return OfficeItem.fromJson(_object(json['item']));
  }

  /// Archives the item; the API keeps it out of every list afterwards.
  Future<void> archiveItem(String wsId, String itemId) async {
    await _api.deleteJson(OfficeEndpoints.item(wsId, itemId));
  }

  /// Saves a content snapshot on top of [baseRevision] and returns the new
  /// revision. Each save is a checkpoint, matching the web editors' manual
  /// save.
  Future<int> saveContent(
    String wsId,
    String itemId, {
    required Object content,
    required int baseRevision,
  }) async {
    try {
      final json = await _api.putJson(OfficeEndpoints.content(wsId, itemId), {
        'content': content,
        'content_schema_version': officeContentSchemaVersion,
        'base_revision': baseRevision,
        'checkpoint': true,
      });
      final revision = json['revision'];
      // Only a strictly newer revision proves the save landed; anything else
      // keeps the draft dirty, as the web editors do.
      if (revision is! int || revision <= baseRevision) {
        throw const ApiException(
          message: 'Office save returned no newer revision',
          statusCode: 200,
          failureKind: ApiFailureKind.response,
        );
      }
      return revision;
    } on ApiException catch (error) {
      if (error.statusCode == 409) throw const OfficeRevisionConflict();
      rethrow;
    }
  }

  void dispose() => _api.dispose();
}

Map<String, dynamic> _object(Object? value) =>
    value is Map<String, dynamic> ? value : const <String, dynamic>{};
