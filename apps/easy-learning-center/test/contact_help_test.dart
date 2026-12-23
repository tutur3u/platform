// Synthetic fixtures only. No real people or accounts.

import 'package:easy_learning_center/auth/auth_service.dart';
import 'package:easy_learning_center/l10n/strings.dart';
import 'package:easy_learning_center/ui/contact_help.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp, twoChildren;
import 'fakes.dart';

Future<void> submit(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('submitButton')));
  await tester.pumpAndSettle();
}

Future<void> pumpHelp(
  WidgetTester tester,
  Future<bool> Function(Uri uri) launch,
) => tester.pumpWidget(
  MaterialApp(
    localizationsDelegates: const [AppStrings.delegate],
    home: Scaffold(body: ContactHelp(launch: launch)),
  ),
);

void main() {
  testWidgets('code sign-in shows center contacts on the email step only', (
    tester,
  ) async {
    await pumpApp(tester, auth: FakeAuth(), backend: twoChildren());
    expect(find.byType(ContactHelp), findsNothing);
    await tester.tap(find.text('Email me a sign-in code instead'));
    await tester.pump();
    expect(find.byType(ContactHelp), findsOneWidget);
    await tester.enterText(
      find.byKey(const Key('emailField')),
      'known@example.test',
    );
    await submit(tester);
    expect(find.byKey(const Key('codeField')), findsOneWidget);
    expect(find.byType(ContactHelp), findsNothing);
  });

  testWidgets('an unknown email stays on the email step with contacts', (
    tester,
  ) async {
    await pumpApp(
      tester,
      auth: FakeAuth()
        ..nextResult = const AuthResult.failed(AuthFailure.accountNotFound),
      backend: twoChildren(),
    );
    await tester.tap(find.text('Email me a sign-in code instead'));
    await tester.pump();
    await tester.enterText(
      find.byKey(const Key('emailField')),
      'unknown@example.test',
    );
    await submit(tester);
    expect(find.byKey(const Key('codeField')), findsNothing);
    expect(find.textContaining('This email is not registered'), findsOneWidget);
    expect(find.textContaining('Email not registered with'), findsNothing);
    expect(find.text(CenterContact.email), findsOneWidget);
    expect(find.text(CenterContact.phone), findsOneWidget);
  });

  for (final (failure, shown) in [
    (AuthFailure.invalidCredentials, true),
    (AuthFailure.offline, false),
    (AuthFailure.rateLimited, false),
  ]) {
    testWidgets('password failure ${failure.name}: contacts shown is $shown', (
      tester,
    ) async {
      await pumpApp(
        tester,
        auth: FakeAuth()..nextResult = AuthResult.failed(failure),
        backend: twoChildren(),
        locale: const Locale('vi'),
      );
      await tester.enterText(
        find.byKey(const Key('emailField')),
        'unknown@example.test',
      );
      await tester.enterText(find.byKey(const Key('passwordField')), 'pw');
      await submit(tester);
      expect(
        find.textContaining('Email chưa được đăng ký'),
        shown ? findsOneWidget : findsNothing,
      );
    });
  }

  testWidgets('contacts open the mail and phone apps', (tester) async {
    final opened = <String>[];
    await pumpHelp(tester, (uri) async {
      opened.add('$uri');
      return true;
    });
    await tester.pump();
    await tester.tap(find.byKey(const Key('contactEmail')));
    await tester.tap(find.byKey(const Key('contactPhone')));
    await tester.pumpAndSettle();
    expect(opened, ['mailto:easycenter24ts@gmail.com', 'tel:+84977183161']);
    expect(find.byType(SnackBar), findsNothing);
  });

  testWidgets('a contact no app can open is copied', (tester) async {
    final copied = <Object?>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied.add((call.arguments as Map)['text']);
        }
        return null;
      },
    );
    await pumpHelp(tester, (_) async => false);
    await tester.pump();
    await tester.tap(find.byKey(const Key('contactPhone')));
    await tester.pumpAndSettle();
    expect(copied, [CenterContact.phone]);
    expect(find.text('Copied ${CenterContact.phone}'), findsOneWidget);
  });

  testWidgets('contacts fit a narrow phone at 200% text', (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearAllTestValues);
    await pumpApp(
      tester,
      auth: FakeAuth(),
      backend: twoChildren(),
      locale: const Locale('vi'),
    );
    final useCode = find.text('Gửi mã đăng nhập qua email');
    await tester.ensureVisible(useCode);
    await tester.tap(useCode);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const Key('contactPhone')));
    expect(tester.takeException(), isNull);
  });
}
