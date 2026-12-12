import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/sync/guest_sync.dart';
import 'package:mobile/features/guest/sync/guest_sync_view.dart';

import '../../helpers/helpers.dart';

void main() {
  testWidgets(
    'only confirmed selections reach the reviewed account and workspace',
    (tester) async {
      final store = await GuestStore.inMemory();
      try {
        await store.put('notes', 'one', {'title': 'First private note'});
        await store.put('notes', 'two', {'title': 'Unselected note'});
        const scope = (user: 'actor', workspace: 'ws');
        final deliveries = <GuestAttempt>[];
        final valid = ValueNotifier(true);
        addTearDown(valid.dispose);
        final sync = GuestSync(
          store,
          scope,
          active: () => valid.value,
          deliver: (attempt) async {
            attempt.beforeDispatch();
            deliveries.add(attempt);
            return attempt.operation;
          },
        );
        await tester.pumpApp(
          Scaffold(
            body: Builder(
              builder: (context) => AppButton.primary(
                onPressed: () => showAppSheet<void>(
                  context: context,
                  size: AppSheetSize.large,
                  builder: (_) => GuestSyncView(
                    sync: sync,
                    valid: valid,
                    account: 'actor@example.invalid',
                    workspace: 'QA destination',
                    shared: true,
                    rows: [
                      for (final entry in store.entries('notes'))
                        GuestRecord(GuestProduct.notes, entry),
                    ],
                  ),
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        );
        Future<void> tap(String label) async {
          await tester.ensureVisible(find.text(label));
          await tester.pumpAndSettle();
          await tester.tap(find.text(label));
          await tester.pumpAndSettle();
        }

        await tap('Open');
        expect(deliveries, isEmpty);
        await tap('First private note');
        await tap('Review selection (1)');
        final message = tester
            .widget<Text>(
              find.descendant(
                of: find.byType(AppDialog),
                matching: find.textContaining('QA destination'),
              ),
            )
            .data!;
        expect(message, contains('actor@example.invalid'));
        expect(message, contains('First private note'));
        expect(message, isNot(contains('Unselected note')));
        expect(deliveries, isEmpty);
        await tap('Cancel');
        expect(deliveries, isEmpty);
        await tap('Review selection (1)');
        await tap('Copy selected');
        expect(deliveries.single.scope, scope);
        expect(deliveries.single.record.id, 'one');
        expect(find.text('Copied'), findsOneWidget);
        await tap('First private note');
        expect(find.text('Review selection (0)'), findsOneWidget);
        expect(store.entries('notes'), hasLength(2));
        await tap('Unselected note');
        await tap('Review selection (1)');
        valid.value = false;
        await tester.pumpAndSettle();
        expect(find.text('Copy selected'), findsNothing);
        expect(find.textContaining('Open sync again'), findsOneWidget);
        expect(deliveries, hasLength(1));
        expect(tester.takeException(), isNull);
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        await store.close();
      }
    },
  );
}
