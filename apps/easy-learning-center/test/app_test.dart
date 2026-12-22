import 'package:easy_learning_center/auth/auth_service.dart';
import 'package:easy_learning_center/auth/security_check.dart';
import 'package:easy_learning_center/data/parent_api.dart';
import 'package:easy_learning_center/l10n/strings.dart';
import 'package:easy_learning_center/ui/app.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';

import 'fakes.dart';

const parent = ParentUser(id: 'parent-1', email: 'parent@example.test');

Future<void> pumpApp(
  WidgetTester tester, {
  required FakeAuth auth,
  required FakeBackend backend,
  Locale locale = const Locale('en'),
  List<String> missing = const [],
  SecurityChallenge? challenge,
}) async {
  await tester.pumpWidget(
    EasyApp(
      auth: auth,
      challenge: challenge ?? FakeChallenge(),
      locale: locale,
      missingConfig: missing,
      apiFactory: (a) => ParentApi(
        apiBase: Uri.parse('https://api.example.test'),
        token: a.accessToken,
        client: backend.client,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

FakeBackend twoChildren() => FakeBackend({
  ParentApi.childrenPath: () => FakeBackend.json(childrenJson()),
  childPath(childA): () => FakeBackend.json(detailJson(childA)),
  childPath(childB): () => FakeBackend.json(detailJson(childB, empty: true)),
});

void main() {
  testWidgets('login validates and signs in with password', (tester) async {
    final auth = FakeAuth();
    await pumpApp(tester, auth: auth, backend: twoChildren());
    expect(find.text('Parent sign in'), findsOneWidget);
    await tester.tap(find.byKey(const Key('submitButton')));
    await tester.pump();
    expect(find.text('Enter a valid email address.'), findsOneWidget);

    await tester.enterText(
      find.byKey(const Key('emailField')),
      'p@example.test',
    );
    await tester.enterText(find.byKey(const Key('passwordField')), 'pw');
    await tester.tap(find.byKey(const Key('submitButton')));
    await tester.pumpAndSettle();
    expect(auth.calls, ['password:p@example.test']);
    expect(find.text('Reading'), findsOneWidget);
  });

  testWidgets('email code flow and Vietnamese copy', (tester) async {
    final auth = FakeAuth();
    await pumpApp(
      tester,
      auth: auth,
      backend: twoChildren(),
      locale: const Locale('vi'),
    );
    expect(find.text('Đăng nhập phụ huynh'), findsOneWidget);
    await tester.tap(find.text('Gửi mã đăng nhập qua email'));
    await tester.pump();
    await tester.enterText(
      find.byKey(const Key('emailField')),
      'p@example.test',
    );
    await tester.tap(find.byKey(const Key('submitButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('codeField')), '123456');
    await tester.tap(find.byKey(const Key('submitButton')));
    await tester.pumpAndSettle();
    expect(auth.calls, ['send:p@example.test', 'verify:p@example.test:123456']);
    expect(find.text('Kết quả'), findsWidgets);
  });

  testWidgets('rate limit shows a localized retry time', (tester) async {
    final auth = FakeAuth()
      ..nextResult = const AuthResult.failed(
        AuthFailure.rateLimited,
        retryAfter: 30,
      );
    await pumpApp(tester, auth: auth, backend: twoChildren());
    await tester.enterText(
      find.byKey(const Key('emailField')),
      'p@example.test',
    );
    await tester.enterText(find.byKey(const Key('passwordField')), 'pw');
    await tester.tap(find.byKey(const Key('submitButton')));
    await tester.pumpAndSettle();
    expect(find.textContaining('30 seconds'), findsOneWidget);
  });

  testWidgets('missing release config blocks sign-in', (tester) async {
    await pumpApp(
      tester,
      auth: FakeAuth(),
      backend: twoChildren(),
      missing: const ['API_BASE_URL'],
    );
    expect(find.textContaining('API_BASE_URL'), findsOneWidget);
    final button = tester.widget<FilledButton>(
      find.byKey(const Key('submitButton')),
    );
    expect(button.onPressed, isNull);
  });

  testWidgets('tabs show results, grades, feedback and invoices', (
    tester,
  ) async {
    await pumpApp(
      tester,
      auth: FakeAuth(user: parent),
      backend: twoChildren(),
    );
    expect(find.text('Completed'), findsOneWidget);
    expect(find.text('Writing'), findsNothing);
    await tester.tap(find.text('Grades'));
    await tester.pumpAndSettle();
    expect(find.text('8/10'), findsOneWidget);
    await tester.tap(find.text('Feedback'));
    await tester.pumpAndSettle();
    expect(find.text('Good progress.'), findsOneWidget);
    await tester.tap(find.text('Invoices'));
    await tester.pumpAndSettle();
    expect(find.text('Partly paid'), findsOneWidget);
  });

  testWidgets('child switcher replaces data and shows empty state', (
    tester,
  ) async {
    final backend = twoChildren();
    await pumpApp(
      tester,
      auth: FakeAuth(user: parent),
      backend: backend,
    );
    expect(find.text('Sam'), findsOneWidget);
    await tester.tap(find.byKey(const Key('childSwitcher')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('child-$childB')));
    await tester.pumpAndSettle();
    expect(find.text('Lee'), findsOneWidget);
    expect(find.text('Reading'), findsNothing);
    expect(find.text('No results yet'), findsOneWidget);
    expect(backend.requests.last.url.path, childPath(childB));
  });

  testWidgets('no linked children shows guidance', (tester) async {
    final backend = FakeBackend({
      ParentApi.childrenPath: () => FakeBackend.json({'children': <Object>[]}),
    });
    await pumpApp(
      tester,
      auth: FakeAuth(user: parent),
      backend: backend,
    );
    expect(find.text('No linked children yet'), findsOneWidget);
  });

  testWidgets('server error offers retry that recovers', (tester) async {
    var fail = true;
    final backend = FakeBackend({
      ParentApi.childrenPath: () => fail
          ? http.Response('', 503)
          : FakeBackend.json(childrenJson([childA])),
      childPath(childA): () => FakeBackend.json(detailJson(childA)),
    });
    await pumpApp(
      tester,
      auth: FakeAuth(user: parent),
      backend: backend,
    );
    expect(find.textContaining('unavailable right now'), findsOneWidget);
    fail = false;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Reading'), findsOneWidget);
  });

  testWidgets('revoked child (404) is dropped with a message', (tester) async {
    final backend = FakeBackend({
      ParentApi.childrenPath: () => FakeBackend.json(childrenJson([childA])),
      childPath(childA): () => http.Response('', 404),
    });
    await pumpApp(
      tester,
      auth: FakeAuth(user: parent),
      backend: backend,
    );
    expect(find.textContaining('no longer linked'), findsOneWidget);
    expect(find.text('Reading'), findsNothing);
  });

  testWidgets('401 signs out and clears data', (tester) async {
    final auth = FakeAuth(user: parent);
    final backend = FakeBackend({
      ParentApi.childrenPath: () => http.Response('', 401),
    });
    await pumpApp(tester, auth: auth, backend: backend);
    expect(auth.signOuts, 1);
    expect(find.text('Parent sign in'), findsOneWidget);
  });

  testWidgets('an unreachable refresh leaves the parent signed in', (
    tester,
  ) async {
    final auth = FakeAuth(user: parent);
    await pumpApp(tester, auth: auth, backend: twoChildren());
    auth.emitUnreachable();
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(auth.signOuts, 0);
    expect(find.text('Reading'), findsOneWidget);
  });

  testWidgets('sign out and a second account never see prior data', (
    tester,
  ) async {
    final auth = FakeAuth(user: parent);
    var second = false;
    final backend = FakeBackend({
      ParentApi.childrenPath: () =>
          FakeBackend.json(childrenJson(second ? [childB] : [childA])),
      childPath(childA): () => FakeBackend.json(detailJson(childA)),
      childPath(childB): () => FakeBackend.json(detailJson(childB)),
    });
    await pumpApp(tester, auth: auth, backend: backend);
    expect(find.text('Reading'), findsOneWidget);

    await tester.tap(find.byKey(const Key('accountMenu')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('signOutItem')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('confirmSignOut')));
    await tester.pumpAndSettle();
    expect(auth.signOuts, 1);
    expect(find.text('Reading'), findsNothing);

    second = true;
    auth.emit(const ParentUser(id: 'parent-2', email: 'b@example.test'));
    await tester.pumpAndSettle();
    expect(find.text('Sam'), findsNothing);
    expect(find.text('Speaking'), findsOneWidget);
  });

  testWidgets('home survives large text without overflow', (tester) async {
    tester.platformDispatcher.textScaleFactorTestValue = 1.6;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await pumpApp(
      tester,
      auth: FakeAuth(user: parent),
      backend: twoChildren(),
    );
    expect(tester.takeException(), isNull);
    expect(find.text('Reading'), findsOneWidget);
  });

  for (final locale in AppStrings.supportedLocales) {
    final s = AppStrings(locale);
    final vi = locale.languageCode == 'vi';

    testWidgets('long ${locale.languageCode} reports scroll at 200% text', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(320, 720);
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      final report = List.filled(
        6,
        vi
            ? 'Em đọc lưu loát và hiểu ý chính.'
            : 'Reads fluently and identifies the main idea.',
      ).join('\n\n');
      final data = detailJson(childA);
      final rows = data['results'] as List<Map<String, dynamic>>;
      rows.first['result'] = report;
      rows.last['result'] = '<b>Next report</b>';
      final backend = twoChildren();
      backend.routes[childPath(childA)] = () => FakeBackend.json(data);
      await pumpApp(
        tester,
        auth: FakeAuth(user: parent),
        backend: backend,
        locale: locale,
      );
      final body = find.text(report);
      final text = tester.widget<Text>(body);
      expect(text.style, Theme.of(tester.element(body)).textTheme.bodyLarge);
      expect(text.semanticsLabel, contains(report));
      expect(text.maxLines, isNull);
      expect(tester.getSize(body).height, greaterThan(500));
      await tester.scrollUntilVisible(
        find.text('<b>Next report</b>'),
        300,
        scrollable: find.descendant(
          of: find.byType(ListView),
          matching: find.byType(Scrollable),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.tap(find.text(s.t('grades')));
      await tester.pumpAndSettle();
      expect(find.text('8/10'), findsOneWidget);
    });

    testWidgets(
      'incomplete invoices in ${locale.languageCode} never imply no invoices',
      (tester) async {
        final backend = twoChildren();
        backend.routes[childPath(childA)] = () => FakeBackend.json({
          ...detailJson(childA),
          'invoicesIncomplete': true,
        });
        backend.routes[childPath(childB)] = () => FakeBackend.json({
          ...detailJson(childB, empty: true),
          'invoicesIncomplete': true,
        });
        await pumpApp(
          tester,
          auth: FakeAuth(user: parent),
          backend: backend,
          locale: locale,
        );
        expect(find.text('Completed'), findsOneWidget);
        expect(find.textContaining(s.t('invoicesIncomplete')), findsNothing);
        await tester.tap(find.text(s.t('invoices')));
        await tester.pumpAndSettle();
        expect(find.textContaining(s.t('invoicesIncomplete')), findsOneWidget);
        expect(find.text(s.t('partial')), findsOneWidget);
        await tester.tap(find.byKey(const Key('childSwitcher')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('child-$childB')));
        await tester.pumpAndSettle();
        expect(find.text(s.t('noInvoices')), findsNothing);
        expect(find.text(s.t('partial')), findsNothing);
        expect(find.text(s.t('invoicesIncomplete')), findsOneWidget);
        expect(find.text(s.t('checkInvoices')), findsOneWidget);
      },
    );

    testWidgets(
      'manual GET recovery in ${locale.languageCode} keeps refusals private',
      (tester) async {
        final backend = twoChildren();
        final auth = FakeAuth(user: parent);
        final challenge = FakeChallenge();
        final path = vi ? ParentApi.childrenPath : childPath(childA);
        final success = backend.routes[path]!;
        backend.routes[path] = () =>
            http.Response('private details', vi ? 400 : 403);
        await pumpApp(
          tester,
          auth: auth,
          backend: backend,
          locale: locale,
          challenge: challenge,
        );
        expect(find.text(s.t('retryAccess')), findsOneWidget);
        expect(find.textContaining('private details'), findsNothing);
        expect(find.text('Reading'), findsNothing);
        expect(backend.requests.where((r) => r.url.path == path), hasLength(1));
        await tester.tap(find.text(s.t('signOut')));
        await tester.pumpAndSettle();
        await tester.tap(find.text(s.t('cancel')));
        await tester.pumpAndSettle();
        expect(auth.signOuts, 0);
        backend.routes[path] = success;
        await tester.tap(find.text(s.t('retry')));
        await tester.pumpAndSettle();
        expect(find.text('Reading'), findsOneWidget);
        expect(backend.requests.where((r) => r.url.path == path), hasLength(2));
        expect(challenge.issued, 0);
      },
    );
  }
}
