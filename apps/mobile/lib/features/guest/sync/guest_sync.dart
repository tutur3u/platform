import 'dart:collection';
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/library_kind.dart';
import 'package:mobile/l10n/l10n.dart';

part 'guest_copy_validation.dart';

typedef GuestScope = ({String user, String workspace});
typedef GuestTarget = ({String id, String label});
typedef GuestDelivery = Future<String> Function(GuestAttempt attempt);

enum GuestSyncState { ready, copied, changed, retry, review, running, blocked }

/// Only a rejected create POST can clear a pending non-idempotent write.
final class GuestCreateRejected implements Exception {
  const GuestCreateRejected();
}

String _digest(Object value) =>
    sha256.convert(utf8.encode(jsonEncode(value))).toString();

// A library save updates its sort timestamp even when the content is identical.
String _revision(GuestEntry entry) =>
    _digest(SplayTreeMap<String, dynamic>.of(entry)..remove('updated'));

/// The selection pins the content, product and ID shown at review.
/// Titles and bodies never become Hive keys or queue metadata.
class GuestRecord {
  GuestRecord(this.product, GuestEntry value)
    : data = Map.unmodifiable(value),
      revision = _revision(value);

  final Enum product;
  final GuestEntry data;
  final String revision;
  String get id => data['id'] as String;
  String get title => data['title'] as String;
  String get body => (data['details'] ?? data['body'] ?? '') as String;
  String get group => (data['group'] ?? '') as String;
  String get extra => (data['extra'] ?? '') as String;
  DateTime get date => DateTime.parse(data['date'] as String);
  bool get asNote => switch (product) {
    GuestProduct.notes ||
    GuestProduct.inventory ||
    LibraryKind.chat ||
    LibraryKind.meet ||
    LibraryKind.education => true,
    _ => false,
  };

  bool get replayable =>
      asNote || product == GuestProduct.finance || product == GuestProduct.mail;

  String get module => switch (product) {
    GuestProduct.contacts => 'crm',
    _ when asNote => 'notes',
    _ => product.name,
  };

  String get groupKey => switch (product) {
    GuestProduct.tasks => (data['done'] == true).toString(),
    GuestProduct.finance => data['currency'] as String,
    _ => '',
  };
}

class GuestAttempt {
  GuestAttempt._(
    this.scope,
    this.l10n,
    this.record,
    this.operation,
    this.target,
    this._active,
  );

  final GuestScope scope;
  final AppLocalizations l10n;
  final GuestRecord record;
  final String operation;
  final GuestTarget? target;
  final bool Function() _active;
  int _dispatches = 0;

  void check() {
    if (!_active()) throw StateError('Import scope changed');
  }

  /// Called after credential preparation, including on verification retries.
  void beforeDispatch() {
    check();
    _dispatches++;
  }
}

/// One device journal per account, workspace, product and original. Retain
/// earlier revisions too, so reverting a guest edit does not duplicate a copy.
class GuestSync {
  GuestSync(
    this.store,
    this.scope, {
    required this.l10n,
    required this.active,
    required this.deliver,
    this.available,
  });

  final bool Function(GuestRecord row)? available;
  Future<void> _settled = Future.value();
  Future<void> get settled => _settled;

  final GuestStore store;
  final AppLocalizations l10n;
  final GuestScope scope;
  final bool Function() active;
  final GuestDelivery deliver;
  static const _journal = 'import-receipts-v1';
  static final _writing = <String>{};

  String _key(GuestRecord row) =>
      _digest([scope.user, scope.workspace, row.product.name, row.id]);

  GuestEntry _receipt(GuestRecord row) =>
      store.entry(_journal, _key(row)) ?? {};

  String pendingSummary(GuestRecord row) =>
      _receipt(row)['summary'] as String? ?? row.title;

  bool wasRejected(GuestRecord row) =>
      _receipt(row)['rejected'] == row.revision;

  GuestTarget? retryTarget(GuestRecord row) {
    final replays = _receipt(row)['replays'] as Map<String, dynamic>?;
    final prior = replays?[row.revision] as Map<String, dynamic>?;
    final id = prior?['target'] as String?;
    return id == null ? null : (id: id, label: prior!['label'] as String);
  }

  GuestSyncState status(GuestRecord row) {
    if (row.product == GuestProduct.timer && row.data['end'] == null) {
      return GuestSyncState.running;
    }
    final receipt = _receipt(row);
    final copies = receipt['copies'] as Map<String, dynamic>? ?? {};
    if (receipt['review'] == true) return GuestSyncState.review;
    if (copies.containsKey(row.revision)) return GuestSyncState.copied;
    if (row.blockReason(l10n) != null) return GuestSyncState.blocked;
    final replays = receipt['replays'] as Map<String, dynamic>? ?? {};
    if (replays.containsKey(row.revision)) return GuestSyncState.retry;
    if (copies.isEmpty &&
        replays.isEmpty &&
        receipt['revision'] == row.revision) {
      return GuestSyncState.retry;
    }
    return copies.isEmpty && replays.isEmpty
        ? GuestSyncState.ready
        : GuestSyncState.changed;
  }

  bool _current(GuestRecord row) {
    if (!active() || available?.call(row) == false) return false;
    final value = store.entry(row.product.name, row.id);
    return value != null && _revision(value) == row.revision;
  }

  /// Resolve only the attempted revision, even if the local record has since
  /// changed. Neither choice sends another request.
  Future<void> resolve(GuestRecord row, {required bool found}) async {
    final key = _key(row);
    if (!_writing.add(key)) throw StateError('Import already active');
    try {
      if (!_current(row) || status(row) != GuestSyncState.review) {
        throw StateError('Review no longer current');
      }
      final receipt = _receipt(row);
      final copies = receipt['copies'] as Map<String, dynamic>;
      await store.put(_journal, key, {
        'copies': {
          ...copies,
          if (found) (receipt['revision'] as String): receipt['operation'],
        },
      });
    } finally {
      _writing.remove(key);
    }
  }

  Future<GuestSyncState> copy(
    GuestRecord row, {
    GuestTarget? target,
    bool allowNewCopy = false,
  }) {
    final result = _copy(row, target, allowNewCopy);
    _settled = Future.wait<void>([
      _settled,
      result.then<void>((_) {}, onError: (Object _, StackTrace _) {}),
    ]).then((_) {});
    return result;
  }

  Future<GuestSyncState> _copy(
    GuestRecord row,
    GuestTarget? target,
    bool allowNewCopy,
  ) async {
    final key = _key(row);
    if (!_writing.add(key)) throw StateError('Import already active');
    try {
      if (!_current(row)) throw StateError('Review the selection again');
      final prior = status(row);
      if (prior != GuestSyncState.ready &&
          prior != GuestSyncState.retry &&
          !(prior == GuestSyncState.changed && allowNewCopy)) {
        return prior;
      }
      final receipt = _receipt(row);
      final copies = receipt['copies'] as Map<String, dynamic>? ?? {};
      final replays = receipt['replays'] as Map<String, dynamic>? ?? {};
      final replay = replays[row.revision] as Map<String, dynamic>?;
      if (replay != null && replay['target'] != target?.id) {
        throw StateError('A retry must use its original destination');
      }
      final operation = replay?['operation'] as String? ?? newLocalMutationId();
      final attempt = GuestAttempt._(
        scope,
        l10n,
        row,
        operation,
        target,
        () => _current(row),
      );
      final pending = {
        'copies': copies,
        'revision': row.revision,
        'operation': operation,
        if (row.replayable)
          'replays': {
            ...replays,
            row.revision: {
              'operation': operation,
              'target': target?.id,
              'label': target?.label,
            },
          }
        else ...{
          'review': true,
          'summary': [row.title, ?target?.label].join(' · '),
        },
      };
      // Flush before dispatch. Only replay a client ID if the destination
      // checks ownership and returns the original without overwriting it.
      await store.put(_journal, key, pending);
      late final String server;
      try {
        attempt.check();
        server = await deliver(attempt);
        if (server.isEmpty || attempt._dispatches == 0) {
          throw StateError('Missing server acknowledgment');
        }
      } on Object catch (error) {
        // A rejection cannot disprove an earlier ambiguous attempt.
        final rejected =
            error is GuestCreateRejected &&
            attempt._dispatches == 1 &&
            row.product != LibraryKind.drive &&
            row.product != GuestProduct.calendar &&
            replay == null;
        if (attempt._dispatches == 0 || rejected) {
          await store.put(_journal, key, {
            'copies': copies,
            'replays': replays,
            'revision': row.revision,
            if (rejected) 'rejected': row.revision,
          });
        }
        return status(row);
      }
      await store.put(_journal, key, {
        'copies': {...copies, row.revision: server},
        'replays': {...replays}..remove(row.revision),
      });
      return GuestSyncState.copied;
    } finally {
      _writing.remove(key);
    }
  }
}
