import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/router/mobile_link_launcher.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/settings/data/account_deletion_repository.dart';
import 'package:mobile/features/settings/view/settings_delete_account_row.dart';
import 'package:mobile/features/settings/view/settings_tile.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mocktail/mocktail.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show User;
import 'package:url_launcher/url_launcher.dart';

import '../../../helpers/helpers.dart';

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _Repo extends Mock implements AccountDeletionRepository {}

const _blocked = AccountDeletionPrecheck(
  canDelete: false,
  paidWorkspaceNames: ['Studio'],
  lastManagerWorkspaceNames: [],
);

void main() {
  late _Auth auth;
  late _Repo repo;

  setUp(() {
    auth = _Auth();
    repo = _Repo();
    whenListen(
      auth,
      const Stream<AuthState>.empty(),
      initialState: const AuthState.authenticated(
        User(
          id: 'a',
          email: 'alex@example.test',
          aud: 'authenticated',
          appMetadata: {},
          userMetadata: {},
          createdAt: '',
        ),
      ),
    );
    when(() => repo.precheck('a')).thenAnswer((_) async => _blocked);
  });
  tearDown(() => auth.close());

  Future<void> pump(WidgetTester tester, MobileLinkLaunch launch) async {
    await tester.pumpApp(
      BlocProvider<AuthCubit>.value(
        value: auth,
        child: Scaffold(
          body: SettingsDeleteAccountRow(repository: repo, launch: launch),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  test('deletion page is the public tuturuuu.com route', () {
    expect(
      accountDeletionUri.toString(),
      'https://tuturuuu.com/account/delete',
    );
  });

  test('label is translated in English and Vietnamese', () {
    expect(
      lookupAppLocalizations(const Locale('en')).settingsDeleteAccount,
      'Delete account',
    );
    expect(
      lookupAppLocalizations(const Locale('vi')).settingsDeleteAccount,
      'Xóa tài khoản',
    );
  });

  testWidgets(
    'a blocked deletion opens the website with the platform browser policy',
    (tester) async {
      final calls = <(Uri, LaunchMode)>[];
      await pump(tester, (uri, mode) async {
        calls.add((uri, mode));
        return true;
      });

      final tile = tester.widget<SettingsTile>(find.byType(SettingsTile));
      expect(tile.isDestructive, isTrue);

      await tester.tap(find.text('Delete account'));
      await tester.pumpAndSettle();
      expect(
        find.text(
          lookupAppLocalizations(
            const Locale('en'),
          ).accountDeletionBlockedPaidPlans,
        ),
        findsOneWidget,
      );
      await tester.tap(find.text('Open website'));
      await tester.pumpAndSettle();

      final mode = defaultTargetPlatform == TargetPlatform.android
          ? LaunchMode.inAppBrowserView
          : LaunchMode.externalApplication;
      expect(calls, [(accountDeletionUri, mode)]);
    },
    variant: const TargetPlatformVariant({
      TargetPlatform.android,
      TargetPlatform.iOS,
      TargetPlatform.macOS,
    }),
  );

  testWidgets('reports a launch failure without leaving Settings', (
    tester,
  ) async {
    await pump(tester, (_, _) async => false);

    await tester.tap(find.text('Delete account'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open website'));
    await tester.pump();

    expect(
      find.text('Could not open this link. Please try again.'),
      findsOneWidget,
    );
    expect(find.text('Delete account'), findsOneWidget);
    await tester.pumpAndSettle(const Duration(seconds: 6));
  });
}
