/// Office (Slides, Sheets) endpoint paths served by apps/web.
abstract final class OfficeEndpoints {
  static String _base(String wsId) =>
      '/api/v1/workspaces/${Uri.encodeComponent(wsId)}/office';

  static String context(String wsId, String kind) =>
      '${_base(wsId)}/context?${Uri(queryParameters: {'kind': kind}).query}';

  static String items(
    String wsId, {
    String? kind,
    String? query,
    String? cursor,
  }) {
    final params = <String, String>{
      if (kind != null) 'kind': kind,
      if (query != null && query.trim().isNotEmpty) 'q': query.trim(),
      if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
    };
    final suffix = params.isEmpty
        ? ''
        : '?${Uri(queryParameters: params).query}';
    return '${_base(wsId)}/items$suffix';
  }

  static String item(String wsId, String itemId) =>
      '${_base(wsId)}/items/${Uri.encodeComponent(itemId)}';

  static String content(String wsId, String itemId) =>
      '${item(wsId, itemId)}/content';
}
