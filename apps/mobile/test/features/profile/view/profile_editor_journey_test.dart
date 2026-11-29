import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/user_profile.dart';
import 'package:mobile/data/repositories/profile_repository.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/profile/cubit/profile_cubit.dart';
import 'package:mobile/features/profile/view/profile_page.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mocktail/mocktail.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

import '../../../helpers/pump_app.dart';

class _Repository extends Mock implements ProfileRepository {}

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _ShellProfile extends MockCubit<ShellProfileState>
    implements ShellProfileCubit {}

typedef _Read = ({UserProfile? profile, String? error});

void main() {
  const actor = 'profile-editor-user';
  const name = 'Linh Tran';
  const profile = UserProfile(id: actor, displayName: name);
  setUpAll(() => registerFallbackValue(profile));
  setUp(ProfileCubit.clearMemoryCache);

  for (final (language, loading, failure, retry, fullName, missing) in [
    (
      'en',
      'Loading profile...',
      'Failed to update profile',
      'Retry',
      'Full name',
      'Not set',
    ),
    (
      'vi',
      'Đang tải hồ sơ...',
      'Không thể cập nhật hồ sơ',
      'Thử lại',
      'Tên đầy đủ',
      'Chưa đặt',
    ),
  ]) {
    testWidgets('$language Profile retries and opens account security', (
      tester,
    ) async {
      tester.platformDispatcher.localesTestValue = [Locale(language)];
      addTearDown(tester.platformDispatcher.clearLocalesTestValue);
      final initial = Completer<_Read>();
      final recovered = Completer<_Read>();
      var reads = 0;
      final repository = _Repository();
      when(repository.getCurrentUserIdSync).thenReturn(actor);
      when(
        repository.getCachedProfile,
      ).thenAnswer((_) async => (profile: null, fetchedAt: null));
      when(
        repository.getProfile,
      ).thenAnswer((_) => ++reads == 1 ? initial.future : recovered.future);
      when(() => repository.saveCachedProfile(any())).thenAnswer((_) async {});
      final auth = _Auth();
      whenListen(
        auth,
        const Stream<AuthState>.empty(),
        initialState: const AuthState.authenticated(
          supa.User(
            id: actor,
            appMetadata: {},
            userMetadata: {},
            aud: '',
            createdAt: '',
          ),
        ),
      );
      final shellProfile = _ShellProfile();
      when(
        () => shellProfile.applyExternalProfile(
          profile,
          lastUpdatedAt: any(named: 'lastUpdatedAt'),
        ),
      ).thenAnswer((_) async {});
      final router = GoRouter(
        initialLocation: Routes.settingsProfile,
        routes: [
          GoRoute(
            path: Routes.settingsProfile,
            builder: (_, _) =>
                Scaffold(body: ProfilePage(profileRepository: repository)),
          ),
          GoRoute(
            path: Routes.settingsAccountSecurity,
            builder: (_, _) => const Scaffold(
              body: Text('Synthetic account security destination'),
            ),
          ),
        ],
      );
      addTearDown(router.dispose);
      await tester.pumpAppRouter(
        router,
        wrap: (app) => MultiBlocProvider(
          providers: [
            BlocProvider<AuthCubit>.value(value: auth),
            BlocProvider<ShellProfileCubit>.value(value: shellProfile),
          ],
          child: app,
        ),
      );
      await tester.pump();
      final loadingLabel = find.bySemanticsLabel(loading);
      expect(loadingLabel, findsOneWidget);
      expect(find.text(name), findsNothing);

      initial.complete((profile: null, error: null));
      await tester.pumpAndSettle();
      expect(find.text(failure), findsOneWidget);
      expect(loadingLabel, findsNothing);

      await tester.tap(find.text(retry));
      await tester.pump();
      expect(reads, 2);
      expect(loadingLabel, findsOneWidget);
      expect(find.text(failure), findsNothing);

      recovered.complete((profile: profile, error: null));
      await tester.pumpAndSettle();
      expect(find.text(name), findsWidgets);
      expect(loadingLabel, findsNothing);

      final fullNameRow = find.byKey(const ValueKey('profile-full-name-row'));
      final list = find.descendant(
        of: find.byType(ProfilePage),
        matching: find.byType(Scrollable),
      );
      await tester.scrollUntilVisible(fullNameRow, 160, scrollable: list.first);
      expect(
        find.descendant(of: fullNameRow, matching: find.text(fullName)),
        findsOneWidget,
      );
      expect(
        find.descendant(of: fullNameRow, matching: find.text(missing)),
        findsOneWidget,
      );
      final sessions = find.byKey(const ValueKey('profile-sessions-row'));
      await tester.scrollUntilVisible(sessions, 160, scrollable: list.first);
      await tester.dragUntilVisible(
        sessions.hitTestable(),
        list.first,
        const Offset(0, -160),
      );
      await tester.pumpAndSettle();
      await tester.tap(sessions.hitTestable());
      await tester.pumpAndSettle();
      expect(
        find.text('Synthetic account security destination'),
        findsOneWidget,
      );
      expect(
        router.routerDelegate.currentConfiguration.last.matchedLocation,
        Routes.settingsAccountSecurity,
      );
      expect(tester.takeException(), isNull);
    });
  }
}
