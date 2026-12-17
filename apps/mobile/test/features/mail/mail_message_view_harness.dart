import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_chrome_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/mail/view/mail_page.dart';
import 'package:mobile/features/mail/view/mail_reader.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_mini_nav_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:mobile/features/shell/view/shell_page.dart';
import 'package:mobile/features/shell/view/shell_route_transition.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mocktail/mocktail.dart';

import '../../helpers/design_render_harness.dart';
import '../../helpers/pump_app.dart';
import 'mail_preview_harness.dart';

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _Workspaces extends MockCubit<WorkspaceState> implements WorkspaceCubit {}

class _Profile extends MockCubit<ShellProfileState>
    implements ShellProfileCubit {}

const messageViewSubject =
    'Synthetic quarterly review: agenda, reading list and the questions to '
    'answer before the session';
const messageViewLastLine = 'Synthetic last line of the message.';

Map<String, dynamic> _detail(String id, {required bool attachment}) => {
  'thread': {
    'id': id,
    'subject': id == 'thread-0' ? messageViewSubject : 'Next subject $id',
    'labels': [
      {'id': 'inbox', 'name': 'Inbox', 'kind': 'system', 'slug': 'inbox'},
    ],
  },
  'messages': [
    {
      'id': 'message-$id',
      'fromName': 'Minh Synthetic',
      'fromAddress': 'minh@example.invalid',
      'bodyText': [
        for (var i = 1; i <= 24; i++)
          'Synthetic paragraph $i keeps the message long enough to scroll.',
        messageViewLastLine,
      ].join('\n\n'),
      'direction': 'inbound',
      'unread': false,
      'labels': [
        {'id': 'inbox', 'name': 'Inbox', 'kind': 'system', 'slug': 'inbox'},
      ],
      'sentAt': '2026-11-17T13:30:00Z',
      'attachments': [
        if (attachment)
          {
            'id': 'file',
            'filename': 'agenda.txt',
            'contentType': 'text/plain',
            'sizeBytes': 2048,
          },
      ],
      'recipients': [
        {'kind': 'to', 'address': 'synthetic@example.invalid'},
        {'kind': 'cc', 'address': 'team@example.invalid'},
      ],
    },
  ],
};

/// Call from `setUpAll`.
Future<void> loadMessageViewFonts() async {
  await DesignRender.loadFonts();
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(
        const MethodChannel('mobile/shell_back'),
        (_) async => null,
      );
}

/// Opens a synthetic conversation in the real shell (navbar, dock or
/// sidebar) at [size], on a device with a home indicator.
Future<MailPreviewRepository> pumpMessageView(
  WidgetTester tester, {
  required Size size,
  Locale locale = const Locale('en'),
  Brightness brightness = Brightness.dark,
  double textScale = 1,
  bool attachment = false,
}) async {
  setMailSurface(tester, size);
  final phone = size.shortestSide < 600;
  if (phone) {
    // The notch is at the top, or at either side when the phone lies down.
    final insets = size.width > size.height
        ? const FakeViewPadding(left: 47, right: 47, bottom: 21)
        : const FakeViewPadding(top: 47, bottom: 34);
    tester.view
      ..padding = insets
      ..viewPadding = insets;
  }
  tester.platformDispatcher.textScaleFactorTestValue = textScale;
  addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  final repository = MailPreviewRepository();
  stubMailPreview(repository, latency: Duration.zero);
  Future<Map<String, dynamic>> detail(Invocation call) async =>
      _detail(call.positionalArguments[2] as String, attachment: attachment);
  when(
    () => repository.detail('ws', 'box', any(), thread: true),
  ).thenAnswer(detail);
  when(() => repository.cachedThread(any(), any(), any())).thenAnswer(detail);
  when(() => repository.refreshThread('ws', 'box', any())).thenAnswer(detail);
  when(
    () => repository.invitation(any(), any(), any()),
  ).thenAnswer((_) async => null);

  final auth = _Auth();
  final workspaces = _Workspaces();
  final profile = _Profile();
  final tabs = AppTabCubit(settingsRepository: SettingsRepository());
  final titles = ShellTitleOverrideCubit();
  whenListen(
    auth,
    const Stream<AuthState>.empty(),
    initialState: const AuthState.unauthenticated(),
  );
  whenListen(
    workspaces,
    const Stream<WorkspaceState>.empty(),
    initialState: const WorkspaceState(),
  );
  whenListen(
    profile,
    const Stream<ShellProfileState>.empty(),
    initialState: const ShellProfileState(),
  );
  final router = GoRouter(
    initialLocation: Routes.mail,
    routes: [
      ShellRoute(
        builder: (context, state, child) => BlocProvider(
          create: (_) => AssistantChromeCubit(),
          child: ShellPage(
            matchedLocation: state.uri.path,
            routePattern: state.fullPath,
            enableDebugLogs: false,
            homePageBuilder: (_) => const SizedBox.shrink(),
            child: child,
          ),
        ),
        routes: shellTransitionRoutes([
          GoRoute(
            path: Routes.home,
            builder: (_, _) => const SizedBox.shrink(),
          ),
          GoRoute(
            path: Routes.mail,
            builder: (_, _) => Navigator(
              onGenerateRoute: (_) => MaterialPageRoute<void>(
                builder: (_) =>
                    MailWorkspace(workspaceId: 'ws', repository: repository),
              ),
            ),
          ),
        ]),
      ),
    ],
  );
  addTearDown(router.dispose);
  addTearDown(tabs.close);
  addTearDown(titles.close);
  await tester.pumpAppRouter(
    router,
    locale: locale,
    brightness: brightness,
    wrap: (app) => MultiBlocProvider(
      providers: [
        BlocProvider.value(value: tabs),
        BlocProvider<AuthCubit>.value(value: auth),
        BlocProvider<WorkspaceCubit>.value(value: workspaces),
        BlocProvider<ShellProfileCubit>.value(value: profile),
        BlocProvider(create: (_) => ShellMiniNavCubit()),
        BlocProvider.value(value: titles),
        BlocProvider(create: (_) => ShellChromeActionsCubit()),
      ],
      child: RepaintBoundary(key: DesignRenderApp.boundaryKey, child: app),
    ),
  );
  await settleMail(tester);
  final row = find.text('Synthetic subject 0');
  // Large text on a small phone starts the list below the fold.
  if (row.hitTestable().evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      row,
      80,
      scrollable: find
          .descendant(
            of: find.byKey(const ValueKey('mail-conversations')),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await Scrollable.ensureVisible(tester.element(row.first), alignment: 0.3);
    await settleMail(tester);
  }
  await tester.tap(row.first);
  await settleMail(tester);
  expect(find.byType(MailReader), findsOneWidget);
  return repository;
}
