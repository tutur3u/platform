import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/data/repositories/workspace_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mocktail/mocktail.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

class _Api extends Mock implements ApiClient {}

class _Client extends Mock implements SupabaseClient {}

class _Auth extends Mock implements GoTrueClient {}

class _Avatar extends Mock implements File {}

class _Queue extends Fake implements OfflineMutationQueue {
  final entered = Completer<void>();
  final offline = Completer<bool>();
  String? owner;
  bool stored = false;

  @override
  Future<bool> enqueueIfOffline({
    required String feature,
    required String method,
    required String path,
    required String workspaceId,
    Map<String, dynamic>? payload,
    String? entityId,
    bool replaySafe = false,
    String? expectedUserId,
    void Function()? checkScope,
    void Function()? beforeEnqueue,
  }) async {
    owner = expectedUserId;
    entered.complete();
    if (!await offline.future) return false;
    checkScope?.call();
    stored = true;
    return true;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late _Api api;
  late _Queue queue;
  late WorkspaceCubit cubit;
  String? actor;

  setUpAll(() => registerFallbackValue(() async {}));
  setUp(() {
    actor = 'owner';
    api = _Api();
    queue = _Queue();
    cubit = WorkspaceCubit(
      workspaceRepository: WorkspaceRepository(
        apiClient: api,
        cacheUserId: () => actor,
        mutationQueue: queue,
      ),
    );
  });
  tearDown(() => cubit.close());

  final cancelled = throwsA(isA<WorkspaceCreationCancelled>());
  test('no account cannot initiate a create', () async {
    actor = null;
    await expectLater(cubit.createWorkspace('Team'), cancelled);
    expect(queue.entered.isCompleted, isFalse);
    verifyZeroInteractions(api);
  });

  test(
    'account switch during avatar preparation stops before queue access',
    () async {
      final avatar = _Avatar();
      final length = Completer<int>();
      final bytes = img.encodePng(img.Image(width: 2, height: 2));
      when(avatar.length).thenAnswer((_) => length.future);
      when(avatar.readAsBytes).thenAnswer((_) async => bytes);
      final result = cubit.createWorkspace('Team', avatarFile: avatar);
      actor = 'other';
      length.complete(bytes.length);
      await expectLater(result, cancelled);
      expect(queue.entered.isCompleted, isFalse);
      verifyZeroInteractions(api);
    },
  );

  test(
    'HTTP dispatch keeps the initiating actor across an async gap',
    () async {
      final client = _Client();
      final auth = _Auth();
      when(() => client.auth).thenReturn(auth);
      when(() => auth.currentUser).thenReturn(
        const User(
          id: 'other',
          appMetadata: {},
          userMetadata: {},
          aud: 'authenticated',
          createdAt: '',
        ),
      );
      final probe = ApiClient(authClient: client);
      addTearDown(probe.dispose);
      probe.checkUser('other');
      when(
        () => api.postJsonGuarded(
          '/api/v1/workspaces/team',
          any(),
          beforeDispatch: any(named: 'beforeDispatch'),
        ),
      ).thenAnswer((invocation) async {
        await Future<void>.delayed(Duration.zero);
        expect(() => probe.checkUser('other'), throwsA(isA<ApiException>()));
        actor = 'other';
        final guard =
            invocation.namedArguments[#beforeDispatch]
                as Future<void> Function();
        await guard();
        fail('create dispatched as the replacement account');
      });
      queue.offline.complete(false);
      await expectLater(cubit.createWorkspace('Team'), cancelled);
      verify(
        () => api.postJsonGuarded(
          '/api/v1/workspaces/team',
          any(),
          beforeDispatch: any(named: 'beforeDispatch'),
        ),
      ).called(1);
    },
  );

  for (final offline in [true, false]) {
    test(
      'account switch during connectivity cancels create offline=$offline',
      () async {
        final result = cubit.createWorkspace('Team');
        await queue.entered.future;
        expect(queue.owner, 'owner');
        actor = 'other';
        queue.offline.complete(offline);
        await expectLater(result, cancelled);
        expect(queue.stored, isFalse);
        expect(cubit.state.isCreating, isFalse);
        expect(cubit.state.workspaces, isEmpty);
        verifyZeroInteractions(api);
      },
    );
  }
}
