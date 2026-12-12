import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/startup/launch_mode.dart';
import 'package:mobile/features/guest/guest_app.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_product_page.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/l10n/l10n.dart';

void main() {
  testWidgets('create, complete and delete a local task without an account', (
    tester,
  ) async {
    final store = await GuestStore.inMemory();
    try {
      final modes = <LaunchMode>[];
      await tester.pumpWidget(
        GuestApp(
          mode: LaunchMode.choose,
          open: () async => store,
          save: (mode) async => modes.add(mode),
          onAccount: () => fail('Account services must stay dormant'),
        ),
      );
      await tester.tap(find.text('Use without an account'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Tasks'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Create'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, 'Private task');
      final save = find.text('Save');
      await tester.ensureVisible(save);
      await tester.pumpAndSettle();
      await tester.tap(save);
      await tester.pumpAndSettle();
      expect(find.text('Private task'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'missing');
      await tester.pumpAndSettle();
      expect(find.text('Private task'), findsNothing);
      await tester.enterText(find.byType(TextField), 'priv');
      await tester.pumpAndSettle();
      await tester.tap(find.text('Private task'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, 'Discard this');
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      await tester.tap(find.text('Discard'));
      await tester.pumpAndSettle();
      expect(store.entries('tasks').single['title'], 'Private task');
      await tester.tap(find.byType(Checkbox));
      await tester.pumpAndSettle();
      expect(store.entries('tasks').single['done'], isTrue);
      await tester.tap(find.byTooltip('Delete'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete'));
      await tester.pumpAndSettle();
      expect(store.entries('tasks'), isEmpty);
      expect(modes, [LaunchMode.guest]);
    } finally {
      await tester.pumpWidget(const SizedBox.shrink());
      await store.close();
    }
  });

  for (final product in GuestProduct.values.where(
    (p) => p != GuestProduct.tasks,
  )) {
    testWidgets('create a device-only ${product.name} entry', (tester) async {
      final store = await GuestStore.inMemory();
      try {
        await tester.pumpWidget(
          MaterialApp(
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: GuestProductPage(store: store, product: product),
          ),
        );
        final timer = product == GuestProduct.timer;
        final l = tester.element(find.byType(GuestProductPage)).l10n;
        await tester.tap(find.text(timer ? l.timerStart : l.commonCreate));
        await tester.pumpAndSettle();
        final inputs = find.byType(TextField);
        await tester.enterText(inputs.first, 'Local example');
        if (product == GuestProduct.finance ||
            product == GuestProduct.inventory) {
          await tester.enterText(inputs.at(1), '125');
        }
        final save = find.text(timer ? l.timerStart : l.commonSave);
        await tester.scrollUntilVisible(
          save,
          180,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        await tester.tap(save);
        await tester.pumpAndSettle();
        expect(store.entries(product.name).single['title'], 'Local example');
        expect(find.text('Local example'), findsOneWidget);
        if (timer) {
          await tester.tap(find.byTooltip(l.timerStop));
          await tester.pumpAndSettle();
          expect(store.entries(product.name).single['end'], isNotNull);
        }
        if (product == GuestProduct.habits) {
          await tester.tap(find.byType(Checkbox));
          await tester.pumpAndSettle();
          expect(store.entries(product.name).single['days'], hasLength(1));
        }
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        await store.close();
      }
    });
  }
}
