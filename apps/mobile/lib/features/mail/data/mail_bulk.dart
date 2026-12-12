part of 'mail_repository.dart';

extension _MailBulk on MailRepository {
  Future<void> _submitBulk(
    String wsId,
    String mailboxId,
    List<String> ids,
    String action, {
    required bool threads,
    DateTime? snoozedUntil,
    String? labelId,
    String? folderId,
  }) async {
    for (var start = 0; start < ids.length; start += 100) {
      final end = start + 100 < ids.length ? start + 100 : ids.length;
      final body = <String, dynamic>{
        'action': action,
        if (snoozedUntil != null)
          'snoozedUntil': snoozedUntil.toUtc().toIso8601String(),
        threads ? 'threadIds' : 'messageIds': ids.sublist(start, end),
        if (labelId != null) 'labelId': labelId,
        if (folderId != null) 'folderId': folderId,
      };
      final path =
          '${MailRepository.mailboxPath(wsId, mailboxId)}/'
          '${threads ? 'threads' : 'messages'}/bulk';
      if (await OfflineMutationQueue.instance.enqueueIfOffline(
        feature: 'mail',
        method: threads ? 'POST' : 'PATCH',
        path: path,
        workspaceId: wsId,
        payload: body,
        entityId: newLocalMutationId(),
        expectedUserId: _settingsUserId,
        checkScope: _checkSettingsScope,
      )) {
        continue;
      }
      await _forSettingsActor(
        () => _cache.mutate(
          wsId,
          () =>
              threads ? _api.postJson(path, body) : _api.patchJson(path, body),
        ),
      );
      if (threads && (action == 'archive' || action == 'trash')) {
        await Future.wait(
          ids
              .sublist(start, end)
              .map((id) => _mediaCache.clearThread(wsId, mailboxId, id)),
        );
      }
    }
  }
}
