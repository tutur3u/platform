import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/repositories/cms_repository.dart';
import 'package:mobile/data/repositories/finance_repository.dart';
import 'package:mobile/data/repositories/task_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/products/library_kind.dart';
import 'package:mobile/features/guest/sync/guest_delivery.dart';
import 'package:mobile/features/guest/sync/guest_sync.dart';
import 'package:mobile/features/mail/data/mail_repository.dart';
import 'package:mobile/features/tasks/widgets/task_board_picker_sheet.dart';
import 'package:mobile/l10n/l10n.dart';

bool needsGuestTarget(Enum product) => switch (product) {
  GuestProduct.tasks ||
  GuestProduct.finance ||
  GuestProduct.mail ||
  LibraryKind.cms => true,
  _ => false,
};

Future<GuestTarget?> pickGuestTarget(
  BuildContext context,
  GuestSync sync,
  List<GuestRecord> rows,
) async {
  final record = rows.first;
  final l = context.l10n;
  final ws = sync.scope.workspace;
  final api = ApiClient(expectedUserId: sync.scope.user);
  final client = http.Client();
  final choices = <GuestTarget>[];
  try {
    if (!sync.active()) return null;
    switch (record.product) {
      case GuestProduct.tasks:
        final tasks = TaskRepository(apiClient: api, httpClient: client);
        final board = await pickTaskBoard(
          context,
          repository: tasks,
          workspaceId: ws,
        );
        if (board == null ||
            board.wsId != ws ||
            board.archivedAt != null ||
            board.deletedAt != null ||
            !sync.active()) {
          return null;
        }
        final lists = await tasks.getBoardLists(ws, board.id);
        final done = record.data['done'] == true;
        for (final list in lists) {
          final matches = done
              ? list.status == 'done'
              : list.status == 'active' || list.status == 'not_started';
          if (list.boardId == board.id && !list.archived && matches) {
            choices.add((
              id: list.id,
              label: '${board.name ?? board.id} / ${list.name ?? list.id}',
            ));
          }
        }
      case GuestProduct.finance:
        final wallets = await FinanceRepository(apiClient: api).getWallets(ws);
        for (final wallet in wallets) {
          if (guestWalletMatches(wallet, ws, record.groupKey)) {
            choices.add((id: wallet.id, label: wallet.name ?? wallet.id));
          }
        }
      case GuestProduct.mail:
        final mail = MailRepository(apiClient: api);
        try {
          final data = await mail.bootstrap(ws);
          final boxes = data['mailboxes'] as List<dynamic>? ?? [];
          for (final box in boxes.whereType<Map<String, dynamic>>()) {
            if (box['status'] == 'active' &&
                box['address'] is String &&
                box['id'] is String) {
              choices.add((
                id: box['id'] as String,
                label: box['address'] as String,
              ));
            }
          }
        } finally {
          mail.dispose();
        }
      case LibraryKind.cms:
        final collections = await CmsRepository(
          apiClient: api,
          expectedUserId: sync.scope.user,
        ).listCollections(ws, forceRefresh: true);
        for (final item in collections.where((item) => item.isEnabled)) {
          choices.add((id: item.id, label: item.title));
        }
      default:
        return null;
    }
    if (!context.mounted || !sync.active()) return null;
    final pinned = {for (final row in rows) ?sync.retryTarget(row)?.id};
    choices.removeWhere((choice) => pinned.any((id) => id != choice.id));
    return await showAppChoiceSheet<GuestTarget>(
      context: context,
      title: l.guestSyncDestination,
      description: choices.isEmpty ? l.guestSyncNone : null,
      choices: [
        for (final choice in choices)
          AppSheetChoice(
            value: choice,
            label: choice.label,
            subtitle:
                choices.where((item) => item.label == choice.label).length > 1
                ? choice.id
                : null,
          ),
      ],
      selected: null,
    );
  } finally {
    api.dispose();
    client.close();
  }
}
