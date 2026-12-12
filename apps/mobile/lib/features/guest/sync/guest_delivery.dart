import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/core/config/api_config.dart';
import 'package:mobile/data/models/finance/wallet.dart';
import 'package:mobile/data/models/habit_tracker.dart';
import 'package:mobile/data/repositories/calendar_repository.dart';
import 'package:mobile/data/repositories/cms_repository.dart';
import 'package:mobile/data/repositories/crm_repository.dart';
import 'package:mobile/data/repositories/document_repository.dart';
import 'package:mobile/data/repositories/drive_repository.dart';
import 'package:mobile/data/repositories/finance_repository.dart';
import 'package:mobile/data/repositories/habit_tracker_repository.dart';
import 'package:mobile/data/repositories/task_repository.dart';
import 'package:mobile/data/repositories/time_tracker_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/products/library_kind.dart';
import 'package:mobile/features/guest/sync/guest_sync.dart';
import 'package:mobile/features/mail/data/mail_repository.dart';
import 'package:mobile/features/notes/note_repository.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show SupabaseClient;

/// Every create rechecks the actor and reviewed selection after authentication.
class _ImportClient extends ApiClient {
  _ImportClient(this.attempt, {super.httpClient, super.authClient})
    : super(expectedUserId: attempt.scope.user);
  final GuestAttempt attempt;

  @override
  Future<Map<String, dynamic>> postJson(
    String path,
    Object? body, {
    bool requiresAuth = true,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    var dispatched = false;
    try {
      return await postJsonGuarded(
        path,
        body,
        beforeDispatch: () async {
          checkUser(attempt.scope.user);
          attempt.beforeDispatch();
          dispatched = true;
        },
      );
    } on ApiException catch (error) {
      if (dispatched &&
          error.failureKind == ApiFailureKind.http &&
          error.statusCode == 400 &&
          _isValidationRejection(attempt.record.product, error.message)) {
        throw const GuestCreateRejected();
      }
      rethrow;
    }
  }
}

// Recognize only pre-write schema errors. Calendar can write to a provider
// before a local error, and an empty or malformed 400 proves nothing.
bool _isValidationRejection(Enum product, String message) => switch (product) {
  LibraryKind.cms => message == 'Invalid payload',
  GuestProduct.documents => message == 'Invalid document payload',
  GuestProduct.contacts =>
    message == 'Invalid request body' ||
        message.startsWith('Invalid request body: '),
  _ => false,
};

/// The signed upload itself is separate from Drive's API requests.
class _TransferClient extends http.BaseClient {
  _TransferClient(this.attempt);
  final GuestAttempt attempt;
  final _inner = http.Client();

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) {
    attempt.check();
    return _inner.send(request).timeout(const Duration(seconds: 30));
  }

  @override
  void close() => _inner.close();
}

Future<String> deliverGuestRecord(
  GuestAttempt attempt, {
  http.Client? httpClient,
  SupabaseClient? authClient,
}) async {
  final api = _ImportClient(
    attempt,
    httpClient: httpClient,
    authClient: authClient,
  );
  final transfer = _TransferClient(attempt);
  try {
    await OfflineMutationQueue.instance.init();
    final id = await ApiClient.runForUser(
      attempt.scope.user,
      () => OfflineMutationQueue.requireImmediateResponse(
        () => createGuestCopy(attempt, api, transfer),
      ),
    );
    if (id.isNotEmpty) {
      try {
        await CacheStore.instance.invalidateTags(
          {'module:${attempt.record.module}'},
          workspaceId: attempt.scope.workspace,
          userId: attempt.scope.user,
        );
      } on Object {
        // Cache refresh cannot turn an acknowledged write into another create.
      }
    }
    return id;
  } finally {
    api.dispose();
    transfer.close();
  }
}

Map<String, dynamic> _document(String text) => {
  'type': 'doc',
  'content': [
    for (final line in const LineSplitter().convert('$text\n'))
      {
        'type': 'paragraph',
        'content': [
          if (line.isNotEmpty) {'type': 'text', 'text': line},
        ],
      },
  ],
};

String guestNoteText(GuestRecord row, AppLocalizations l) => [
  if (row.product == GuestProduct.inventory)
    '${l.guestQuantity}: ${row.data['quantity']}',
  if (row.product case final LibraryKind kind) ...[
    kind.contentFor(l),
    if (row.group.isNotEmpty) '${kind.groupFor(l) ?? ''}: ${row.group}',
    if (kind == LibraryKind.education && row.data['done'] == true) l.commonDone,
  ],
  row.body,
].join('\n');

bool guestWalletMatches(Wallet wallet, String workspace, String currency) =>
    !wallet.isArchived &&
    (wallet.wsId == null || wallet.wsId == workspace) &&
    wallet.currency?.toUpperCase() == currency;

Future<String> createGuestCopy(
  GuestAttempt attempt,
  ApiClient api,
  http.Client transfer,
) async {
  attempt.check();
  final l = attempt.l10n;
  final row = attempt.record;
  final ws = attempt.scope.workspace;
  final user = attempt.scope.user;
  final target = attempt.target;
  if (row.asNote) {
    final note = await NoteRepository(apiClient: api).createWithContent(
      ws,
      id: attempt.operation,
      title: row.title,
      content: _document(guestNoteText(row, l)),
    );
    if (note.id != attempt.operation) throw StateError('Unexpected note');
    return note.id;
  }
  switch (row.product) {
    case GuestProduct.tasks:
      final task = await TaskRepository(apiClient: api, httpClient: transfer)
          .createBoardTask(
            wsId: ws,
            listId: target!.id,
            name: row.title,
            description: jsonEncode(_document(row.body)),
            assigneeIds: [user],
          );
      return task.id;
    case GuestProduct.documents:
      return await DocumentRepository(
        apiClient: api,
      ).createDocument(ws, name: row.title, content: _document(row.body));
    case GuestProduct.calendar:
      final event = await CalendarRepository(apiClient: api).createEvent(ws, {
        'title': row.title,
        'description': row.body,
        'start_at': row.date.toUtc().toIso8601String(),
        'end_at': row.date
            .toUtc()
            .add(const Duration(hours: 1))
            .toIso8601String(),
      });
      return event.id;
    case GuestProduct.timer:
      final end = DateTime.parse(row.data['end'] as String);
      if (!end.isAfter(row.date)) throw StateError('Invalid interval');
      final session =
          await TimeTrackerRepository(
            apiClient: api,
            httpClient: transfer,
          ).createMissedEntry(
            ws,
            title: row.title,
            description: row.body,
            startTime: row.date,
            endTime: end,
          );
      return session.id;
    case GuestProduct.contacts:
      await CrmRepository(
        apiClient: api,
        httpClient: transfer,
        expectedUserId: user,
      ).createUser(ws, {
        'full_name': row.title,
        if (row.extra.isNotEmpty)
          (row.extra.contains('@') ? 'email' : 'phone'): row.extra,
        if (row.body.isNotEmpty) 'note': row.body,
      });
      // The CRM repository returns void after a successful response.
      return attempt.operation;
    case GuestProduct.finance:
      final currency = row.groupKey;
      final amount = row.data['amount'] as int;
      final exact = guestAmount(amount, currency);
      if (parseGuestAmount(guestAmount(amount.abs(), currency), currency) !=
          amount.abs()) {
        throw StateError('Invalid transaction amount');
      }
      final wallets = await api.getJsonList(FinanceEndpoints.wallets(ws));
      final wallet = wallets
          .cast<Map<String, dynamic>>()
          .map(Wallet.fromJson)
          .singleWhere((item) => item.id == target!.id);
      if (!guestWalletMatches(wallet, ws, currency) ||
          (wallet.name ?? wallet.id) != target!.label) {
        throw StateError('Review wallet again');
      }
      final id = await FinanceRepository(apiClient: api).createTransaction(
        wsId: ws,
        clientTransactionId: attempt.operation,
        amount: double.parse(exact),
        takenAt: row.date,
        walletId: wallet.id,
        description: [row.title, if (row.body.isNotEmpty) row.body].join('\n'),
      );
      if (id != attempt.operation) throw StateError('Unexpected transaction');
      return attempt.operation;
    case GuestProduct.habits:
      final tracker =
          await HabitTrackerRepository(
            apiClient: api,
            expectedUserId: user,
          ).createTracker(
            ws,
            HabitTrackerInput(
              name: row.title,
              description: row.habitDescription(l),
              color: 'BLUE',
              icon: 'CircleCheck',
              trackingMode: HabitTrackerTrackingMode.eventLog,
              useCase: HabitTrackerUseCase.wellnessCheck,
              composerMode: HabitTrackerComposerMode.quickCheck,
              composerConfig: const HabitTrackerComposerConfig(
                progressVariant: HabitTrackerProgressVariant.check,
              ),
              targetPeriod: HabitTrackerTargetPeriod.daily,
              targetOperator: HabitTrackerTargetOperator.gte,
              targetValue: 1,
              primaryMetricKey: 'done',
              aggregationStrategy: HabitTrackerAggregationStrategy.booleanAny,
              inputSchema: [
                HabitTrackerFieldSchema(
                  key: 'done',
                  label: l.commonDone,
                  type: HabitTrackerFieldType.boolean,
                  required: true,
                ),
              ],
            ),
          );
      return tracker.id;
    case GuestProduct.mail:
      final mail = MailRepository(apiClient: api);
      try {
        final result = await mail.saveDraft(ws, target!.id, {
          'clientMessageId': attempt.operation,
          'subject': row.title,
          'to': row.extra
              .split(RegExp('[,;]'))
              .map((e) => e.trim())
              .where((e) => e.isNotEmpty)
              .toList(),
          'cc': <String>[],
          'bcc': <String>[],
          'bodyText': row.body,
          'bodyHtml': const HtmlEscape()
              .convert(row.body)
              .replaceAll('\n', '<br>'),
        });
        final message = result['message'] as Map<String, dynamic>;
        if (message['id'] != attempt.operation) {
          throw StateError('Unexpected draft');
        }
        return attempt.operation;
      } finally {
        mail.dispose();
      }
    case LibraryKind.drive:
      final file = await DriveRepository(apiClient: api, httpClient: transfer)
          .uploadBytes(
            ws,
            filename: row.driveFilename(attempt.operation),
            bytes: utf8.encode(row.body),
            contentType: 'text/plain',
            directoryPath: row.group,
          );
      return file.path;
    case LibraryKind.cms:
      final entry = await CmsRepository(apiClient: api, expectedUserId: user)
          .createEntry(
            ws,
            collectionId: target!.id,
            title: row.title,
            slug: row.group.isEmpty ? attempt.operation : row.group,
            status: 'draft',
            summary: row.body,
          );
      return entry.id;
    default:
      throw StateError('Unsupported record');
  }
}
