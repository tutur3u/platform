import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/sources/api_exception.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/settings/data/account_deletion_repository.dart';
import 'package:mobile/features/settings/view/settings_delete_account_row.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mocktail/mocktail.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show User;
import 'package:url_launcher/url_launcher.dart';

import '../../../helpers/helpers.dart';

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _Repo extends Mock implements AccountDeletionRepository {}

User _user(String id, String email) => User(
  id: id,
  email: email,
  aud: 'authenticated',
  appMetadata: const {},
  userMetadata: const {},
  createdAt: '',
);

const _canDelete = AccountDeletionPrecheck(
  canDelete: true,
  paidWorkspaceNames: [],
  lastManagerWorkspaceNames: [],
);

void main() {
  late _Auth auth;
  late _Repo repo;
  late StreamController<AuthState> states;
  late List<(Uri, LaunchMode)> launches;
  final en = lookupAppLocalizations(const Locale('en'));

  setUp(() {
    auth = _Auth();
    repo = _Repo();
    states = StreamController<AuthState>.broadcast();
    launches = [];
    whenListen(
      auth,
      states.stream,
      initialState: AuthState.authenticated(_user('a', 'alex@example.test')),
    );
    when(() => auth.signOutCurrentAccount()).thenAnswer((_) async => true);
    when(() => auth.removeAccount(any())).thenAnswer((_) async => true);
    when(
      () => repo.delete(
        userId: any(named: 'userId'),
        email: any(named: 'email'),
      ),
    ).thenAnswer((_) async {});
  });
  tearDown(() async {
    await states.close();
    await auth.close();
  });

  Future<void> openDeletion(WidgetTester tester) async {
    await tester.pumpApp(
      BlocProvider<AuthCubit>.value(
        value: auth,
        child: Scaffold(
          body: SettingsDeleteAccountRow(
            repository: repo,
            launch: (uri, mode) async {
              launches.add((uri, mode));
              return true;
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete account'));
    await tester.pumpAndSettle();
  }

  Finder dialogButton(String label) =>
      find.descendant(of: find.byType(AppDialog), matching: find.text(label));

  Future<void> settleToasts(WidgetTester tester) =>
      tester.pumpAndSettle(const Duration(seconds: 6));

  testWidgets(
    'confirming deletes the signed-in account and signs only it out',
    (tester) async {
      when(() => repo.precheck('a')).thenAnswer((_) async => _canDelete);
      await openDeletion(tester);

      expect(find.text(en.accountDeletionConfirmTitle), findsOneWidget);
      expect(
        find.text(en.accountDeletionConfirmBody('alex@example.test')),
        findsOneWidget,
      );
      verifyNever(
        () => repo.delete(
          userId: any(named: 'userId'),
          email: any(named: 'email'),
        ),
      );

      await tester.tap(dialogButton('Delete account'));
      await tester.pumpAndSettle();

      verify(
        () => repo.delete(userId: 'a', email: 'alex@example.test'),
      ).called(1);
      verify(() => auth.signOutCurrentAccount()).called(1);
      expect(find.text(en.accountDeletionDone), findsOneWidget);
      expect(launches, isEmpty);
      await settleToasts(tester);
    },
  );

  testWidgets('cancelling keeps the account', (tester) async {
    when(() => repo.precheck('a')).thenAnswer((_) async => _canDelete);
    await openDeletion(tester);

    await tester.tap(dialogButton('Cancel'));
    await tester.pumpAndSettle();

    verifyNever(
      () => repo.delete(
        userId: any(named: 'userId'),
        email: any(named: 'email'),
      ),
    );
    verifyNever(() => auth.signOutCurrentAccount());
  });

  testWidgets('an account switch while confirming stops the request', (
    tester,
  ) async {
    when(() => repo.precheck('a')).thenAnswer((_) async => _canDelete);
    await openDeletion(tester);

    states.add(AuthState.authenticated(_user('b', 'other@example.test')));
    await tester.pump();
    await tester.tap(dialogButton('Delete account'));
    await tester.pumpAndSettle();

    verifyNever(
      () => repo.delete(
        userId: any(named: 'userId'),
        email: any(named: 'email'),
      ),
    );
    verifyNever(() => auth.signOutCurrentAccount());
  });

  testWidgets('a last-manager account is sent to the website instead', (
    tester,
  ) async {
    when(() => repo.precheck('a')).thenAnswer(
      (_) async => const AccountDeletionPrecheck(
        canDelete: false,
        paidWorkspaceNames: [],
        lastManagerWorkspaceNames: ['Team'],
      ),
    );
    await openDeletion(tester);

    expect(find.text(en.accountDeletionBlockedLastManager), findsOneWidget);
    await tester.tap(dialogButton(en.accountDeletionOpenWeb));
    await tester.pumpAndSettle();

    expect(launches.single.$1, accountDeletionUri);
    verifyNever(
      () => repo.delete(
        userId: any(named: 'userId'),
        email: any(named: 'email'),
      ),
    );
  });

  testWidgets('a server refusal keeps the session and shows the reason', (
    tester,
  ) async {
    when(() => repo.precheck('a')).thenAnswer((_) async => _canDelete);
    when(() => repo.delete(userId: 'a', email: 'alex@example.test')).thenThrow(
      const ApiException(
        message: 'raw server text',
        statusCode: 409,
        code: AccountDeletionRepository.lastManagerCode,
      ),
    );
    await openDeletion(tester);
    await tester.tap(dialogButton('Delete account'));
    await tester.pumpAndSettle();

    expect(find.text(en.accountDeletionBlockedLastManager), findsOneWidget);
    expect(find.textContaining('raw server text'), findsNothing);
    verifyNever(() => auth.signOutCurrentAccount());
    await settleToasts(tester);
  });

  testWidgets('a failed precheck reports an error and deletes nothing', (
    tester,
  ) async {
    when(
      () => repo.precheck('a'),
    ).thenThrow(const ApiException.transport(message: 'offline'));
    await openDeletion(tester);

    expect(find.text(en.accountDeletionFailed), findsOneWidget);
    expect(find.byType(AppDialog), findsNothing);
    verifyNever(
      () => repo.delete(
        userId: any(named: 'userId'),
        email: any(named: 'email'),
      ),
    );
    await settleToasts(tester);
  });

  test('deletion copy is translated in English and Vietnamese', () {
    final vi = lookupAppLocalizations(const Locale('vi'));
    expect(en.accountDeletionConfirmTitle, 'Delete your account?');
    expect(vi.accountDeletionConfirmTitle, 'Xóa tài khoản của bạn?');
    expect(vi.accountDeletionConfirmBody('x@y.z'), contains('x@y.z'));
    expect(vi.accountDeletionFailed, isNot(en.accountDeletionFailed));
  });

  testWidgets('a paid-plan refusal without a code shows the paid-plan reason', (
    tester,
  ) async {
    when(() => repo.precheck('a')).thenAnswer((_) async => _canDelete);
    when(
      () => repo.delete(userId: 'a', email: 'alex@example.test'),
    ).thenThrow(const ApiException(message: 'raw', statusCode: 409));
    await openDeletion(tester);
    await tester.tap(dialogButton('Delete account'));
    await tester.pumpAndSettle();

    expect(find.text(en.accountDeletionBlockedPaidPlans), findsOneWidget);
    verifyNever(() => auth.signOutCurrentAccount());
    await settleToasts(tester);
  });

  testWidgets('an email mismatch offers the website', (tester) async {
    when(() => repo.precheck('a')).thenAnswer((_) async => _canDelete);
    when(
      () => repo.delete(userId: 'a', email: 'alex@example.test'),
    ).thenThrow(const ApiException(message: 'raw', statusCode: 400));
    await openDeletion(tester);
    await tester.tap(dialogButton('Delete account'));
    await tester.pumpAndSettle();

    expect(find.text(en.accountDeletionBlockedWeb), findsOneWidget);
    await tester.tap(dialogButton(en.accountDeletionOpenWeb));
    await tester.pumpAndSettle();
    expect(launches.single.$1, accountDeletionUri);
    verifyNever(() => auth.signOutCurrentAccount());
    verifyNever(() => auth.removeAccount(any()));
  });

  testWidgets('a switch after deletion still removes the deleted account', (
    tester,
  ) async {
    when(() => repo.precheck('a')).thenAnswer((_) async => _canDelete);
    when(() => repo.delete(userId: 'a', email: 'alex@example.test')).thenAnswer(
      (_) async {
        states.add(AuthState.authenticated(_user('b', 'other@example.test')));
      },
    );
    await openDeletion(tester);
    await tester.tap(dialogButton('Delete account'));
    await tester.pumpAndSettle();

    verify(() => auth.removeAccount('a')).called(1);
    verifyNever(() => auth.signOutCurrentAccount());
    await settleToasts(tester);
  });
}
