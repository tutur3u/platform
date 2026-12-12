import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/library_kind.dart';
import 'package:mobile/features/guest/sync/guest_sync.dart';
import 'package:mobile/l10n/gen/app_localizations_en.dart';
import 'package:mobile/l10n/gen/app_localizations_vi.dart';
import 'package:mobile/l10n/l10n.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final en = AppLocalizationsEn();
  final vi = AppLocalizationsVi();
  late GuestStore store;
  late List<GuestAttempt> deliveries;

  setUp(() async {
    store = await GuestStore.inMemory();
    deliveries = [];
  });
  tearDown(() => store.close());

  Future<void> check(
    Enum product,
    GuestEntry fields, {
    String? reason,
    AppLocalizations? locale,
  }) async {
    final sync = GuestSync(
      store,
      (user: 'actor', workspace: 'ws'),
      l10n: locale ?? en,
      active: () => true,
      deliver: (attempt) async {
        attempt.beforeDispatch();
        deliveries.add(attempt);
        return attempt.operation;
      },
    );
    final id = GuestStore.newId();
    final original = {'title': 'Title', ...fields};
    await store.put(product.name, id, original);
    final row = GuestRecord(product, store.entry(product.name, id)!);
    final count = deliveries.length;
    var writes = 0;
    void recordWrite() => writes++;
    store.addListener(recordWrite);
    expect(row.blockReason(sync.l10n), reason);
    expect(
      sync.status(row),
      reason == null ? GuestSyncState.ready : GuestSyncState.blocked,
    );
    expect(
      await sync.copy(row, allowNewCopy: true),
      reason == null ? GuestSyncState.copied : GuestSyncState.blocked,
    );
    store.removeListener(recordWrite);
    expect(store.entry(product.name, id), {...original, 'id': id});
    if (reason != null) {
      expect(writes, 0, reason: 'A blocked record must not write a receipt');
      expect(deliveries, hasLength(count));
    } else {
      expect(deliveries, hasLength(count + 1));
      expect(deliveries.last.record.data, row.data);
    }
  }

  test(
    'CMS accepts 1000 UTF-16 units and blocks 1001 without a receipt',
    () async {
      const pair = '\u{1D11E}';
      final summary = pair * 500;
      expect(summary, hasLength(1000));
      await check(LibraryKind.cms, {
        'title': 't' * 160,
        'group': 's' * 120,
        'body': summary,
      });
      await check(LibraryKind.cms, {
        'body': '${summary}x',
      }, reason: en.guestSyncCmsSummary);
      await check(LibraryKind.cms, {
        'title': 't' * 161,
      }, reason: en.guestSyncCmsTitle);
      await check(LibraryKind.cms, {
        'group': 's' * 121,
      }, reason: en.guestSyncCmsSlug);
    },
  );

  test(
    'habit limit includes localized dates, separators and details',
    () async {
      List<String> days(int count) => List.generate(
        count,
        (index) => guestDay(DateTime.utc(2026, 1, index + 1)),
      );
      await check(GuestProduct.habits, {'days': days(32)});
      final row = deliveries.single.record;
      expect(row.habitDescription(en), hasLength(398));
      expect(row.habitDescription(en), endsWith('2026-02-01'));
      await check(GuestProduct.habits, {
        'days': days(33),
      }, reason: en.guestSyncHabitLimit);
      await check(
        GuestProduct.habits,
        {'days': days(32)},
        locale: vi,
        reason: vi.guestSyncHabitLimit,
      );
      await check(GuestProduct.habits, {'details': 'a', 'days': days(32)});
      expect(deliveries.last.record.habitDescription(en), hasLength(400));
      await check(GuestProduct.habits, {
        'details': 'ab',
        'days': days(32),
      }, reason: en.guestSyncHabitLimit);
    },
  );

  test(
    'contacts validate notes and email without rejecting phone numbers',
    () async {
      await check(GuestProduct.contacts, {
        'details': 'a' * 1000,
        'extra': 'first.last+tag@example.invalid',
      });
      await check(GuestProduct.contacts, {'extra': '+84 123 456'});
      await check(GuestProduct.contacts, {
        'details': 'a' * 1001,
      }, reason: en.guestSyncContactNote);
      for (final invalid in [
        '@',
        'a@b',
        'x..y@example.org',
        'x@y.z',
        'a@b@c.dz',
      ]) {
        await check(GuestProduct.contacts, {
          'extra': invalid,
        }, reason: en.guestSyncContactEmail);
      }
      await check(GuestProduct.contacts, {
        'extra': '1' * 10001,
      }, reason: en.guestSyncContactPhone);
    },
  );

  test(
    'Drive fits the generated UUID and extension inside 255 units',
    () async {
      await check(LibraryKind.drive, {'title': 'a' * 214});
      final sent = deliveries.single;
      expect(sent.record.driveFilename(sent.operation), hasLength(255));
      await check(LibraryKind.drive, {
        'title': 'a' * 215,
      }, reason: en.guestSyncDriveName);
      await check(LibraryKind.drive, {
        'group': 'folder/../other',
      }, reason: en.guestSyncDriveFolder);
    },
  );

  test('stopped timers require a full minute', () async {
    const start = '2026-03-11T11:00:00.000Z';
    await check(GuestProduct.timer, {
      'date': start,
      'end': '2026-03-11T11:01:00.000Z',
    });
    await check(GuestProduct.timer, {
      'date': start,
      'end': '2026-03-11T11:00:59.999Z',
    }, reason: en.guestSyncTimerLimit);
  });
}
