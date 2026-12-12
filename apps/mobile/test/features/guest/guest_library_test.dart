import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/guest_library.dart';
import 'package:mobile/l10n/l10n.dart';

void main() {
  for (final product in ['Chat', 'Education', 'Drive', 'CMS', 'Meet']) {
    testWidgets(
      'Guest $product stores and edits local entries without an account',
      (tester) async {
        final store = await GuestStore.inMemory();
        final key = product.toLowerCase();
        Future<void> tap(String label) async {
          final button = find.text(label);
          await tester.ensureVisible(button);
          await tester.pumpAndSettle();
          await tester.tap(button);
          await tester.pumpAndSettle();
        }

        try {
          await tester.pumpWidget(
            MaterialApp(
              localizationsDelegates: AppLocalizations.localizationsDelegates,
              supportedLocales: AppLocalizations.supportedLocales,
              home: Scaffold(
                body: ListView(children: [GuestLibrary(store: store)]),
              ),
            ),
          );
          await tap(product);
          await tap('New');
          await tester.enterText(find.byType(TextField).first, 'Local entry');
          if (key == 'chat') {
            await tap('Save');
            expect(store.entries(key), isEmpty);
          }
          await tester.enterText(find.byType(TextField).last, 'Draft text');
          await tap('Save');
          final entry = store.entries(key).single;
          expect(entry['body'], 'Draft text');
          if (key == 'education') {
            await tester.tap(find.byType(Checkbox));
            await tester.pumpAndSettle();
            expect(store.entries(key).single['done'], isTrue);
          }
          await tap('Local entry');
          await tester.enterText(
            find.byType(TextField).last,
            'Second revision',
          );
          await tap('Save');
          expect(store.entries(key).single['id'], entry['id']);
          expect(store.entries(key).single['body'], 'Second revision');
          if (key == 'education') {
            expect(store.entries(key).single['done'], isTrue);
          }
          await tester.enterText(find.byType(TextField), 'missing');
          await tester.pumpAndSettle();
          expect(find.text('Local entry'), findsNothing);
          await tester.enterText(find.byType(TextField), 'revision');
          await tester.pumpAndSettle();
          await tap('Local entry');
          await tester.enterText(find.byType(TextField).first, 'Discard this');
          await tester.binding.handlePopRoute();
          await tester.pumpAndSettle();
          await tap('Discard');
          expect(store.entries(key).single['title'], 'Local entry');
        } finally {
          await tester.pumpWidget(const SizedBox.shrink());
          await store.close();
        }
      },
    );
  }
}
