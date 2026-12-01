import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/assistant/data/assistant_repository.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/profile/view/profile_plan_and_credits.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mocktail/mocktail.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supa;

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';

class _FakeCreditsRepository extends Mock implements AssistantRepository {}

void main() {
  testWidgets(
    'ProfilePlanAndCreditsState.refresh and replay updates reload credits '
    'without throwing Future-returning setState assertions',
    (tester) async {
      const actorId = 'credits-refresh-actor';
      const personalWorkspace = Workspace(
        id: 'ws-credits-refresh',
        name: 'Personal',
        personal: true,
      );
      final auth = ScreenMockAuthCubit();
      final workspace = ScreenMockWorkspaceCubit();
      final repo = _FakeCreditsRepository();
      addTearDown(() async {
        await auth.close();
        await workspace.close();
      });

      var fetches = 0;
      when(
        () => repo.fetchCredits(
          personalWorkspace.id,
          forceRefresh: any(named: 'forceRefresh'),
        ),
      ).thenAnswer((_) async {
        fetches++;
        return AssistantCredits(
          remaining: 100.0 * fetches,
          totalAllocated: 500,
          totalUsed: 50,
          tier: 'PLUS',
        );
      });

      const authState = AuthState.authenticated(
        supa.User(
          id: actorId,
          appMetadata: {},
          userMetadata: {},
          aud: 'authenticated',
          createdAt: '2026-01-01T00:00:00Z',
        ),
      );
      const workspaceState = WorkspaceState(
        status: WorkspaceStatus.loaded,
        currentWorkspace: personalWorkspace,
        workspaces: [personalWorkspace],
      );
      when(() => auth.state).thenReturn(authState);
      when(
        () => auth.stream,
      ).thenAnswer((_) => const Stream<AuthState>.empty());
      when(() => workspace.state).thenReturn(workspaceState);
      when(() => workspace.hasAuthenticatedActor).thenReturn(true);
      when(
        () => workspace.stream,
      ).thenAnswer((_) => const Stream<WorkspaceState>.empty());

      final cardKey = GlobalKey<ProfilePlanAndCreditsState>();
      final replayToken = ValueNotifier<int>(0);
      addTearDown(replayToken.dispose);

      await tester.pumpApp(
        MultiBlocProvider(
          providers: [
            BlocProvider<AuthCubit>.value(value: auth),
            BlocProvider<WorkspaceCubit>.value(value: workspace),
          ],
          child: Scaffold(
            body: SingleChildScrollView(
              child: ValueListenableBuilder<int>(
                valueListenable: replayToken,
                builder: (_, token, _) => ProfilePlanAndCredits(
                  key: cardKey,
                  replayToken: token,
                  cacheUserId: () => actorId,
                  repository: repo,
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final l10n = AppLocalizations.of(
        tester.element(find.byType(ProfilePlanAndCredits)),
      );
      final initialState = cardKey.currentState!;
      expect(fetches, 1);
      expect(
        find.text(l10n.assistantCreditsSummary(100, 'PLUS')),
        findsOneWidget,
      );

      replayToken.value = 1;
      await tester.pumpAndSettle();
      expect(cardKey.currentState, same(initialState));
      expect(fetches, 2);
      expect(
        find.text(l10n.assistantCreditsSummary(100, 'PLUS')),
        findsNothing,
      );
      expect(
        find.text(l10n.assistantCreditsSummary(200, 'PLUS')),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);

      await cardKey.currentState!.refresh();
      await tester.pumpAndSettle();
      expect(cardKey.currentState, same(initialState));
      expect(fetches, 3);
      expect(
        find.text(l10n.assistantCreditsSummary(200, 'PLUS')),
        findsNothing,
      );
      expect(
        find.text(l10n.assistantCreditsSummary(300, 'PLUS')),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    },
  );
}
