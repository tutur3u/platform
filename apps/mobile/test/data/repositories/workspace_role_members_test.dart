import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/data/repositories/workspace_management_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mocktail/mocktail.dart';

class _MockApiClient extends Mock implements ApiClient {}

class _Queue extends Mock implements OfflineMutationQueue {}

void main() {
  const path = '/api/v1/workspaces/ws/roles/role/members';
  const failure = ApiException(message: 'Server error', statusCode: 500);
  final people = {for (var i = 0; i < 250; i++) 'member-$i'};

  late _MockApiClient api;
  late WorkspaceManagementRepository repository;
  late List<List<String>> batches;
  late int failingRequest;

  setUpAll(() => registerFallbackValue(failure));

  setUp(() {
    api = _MockApiClient();
    batches = [];
    failingRequest = 0;
    final queue = _Queue();
    when(
      () => queue.enqueueIfOffline(
        feature: any(named: 'feature'),
        method: any(named: 'method'),
        path: any(named: 'path'),
        workspaceId: any(named: 'workspaceId'),
        payload: any(named: 'payload'),
        entityId: any(named: 'entityId'),
      ),
    ).thenAnswer((_) async => false);
    when(
      () => queue.enqueueAfterNetworkFailure(
        error: any(named: 'error'),
        feature: any(named: 'feature'),
        method: any(named: 'method'),
        path: any(named: 'path'),
        workspaceId: any(named: 'workspaceId'),
        payload: any(named: 'payload'),
        entityId: any(named: 'entityId'),
        replaySafe: any(named: 'replaySafe'),
      ),
    ).thenAnswer((_) async => false);
    when(() => api.postJson(path, any())).thenAnswer((invocation) async {
      final body = invocation.positionalArguments[1] as Map<String, Object?>;
      batches.add((body['memberIds']! as List<Object?>).cast<String>());
      if (batches.length == failingRequest) throw failure;
      return {'message': 'success'};
    });
    repository = WorkspaceManagementRepository(
      apiClient: api,
      mutationQueue: queue,
    );
  });

  Future<void> replace(
    Set<String> selected, {
    Set<String> current = const {},
  }) => repository.replaceRoleMembers(
    wsId: 'ws',
    roleId: 'role',
    currentMemberIds: current,
    selectedMemberIds: selected,
  );

  test('adds 250 members in batches of at most 100', () async {
    await replace(people);

    expect(batches.map((batch) => batch.length), [100, 100, 50]);
    expect(batches.expand((batch) => batch).toSet(), people);
  });

  test('sends one more request for the 101st member', () async {
    await replace(people.take(101).toSet());

    expect(batches.map((batch) => batch.length), [100, 1]);
  });

  test('a later failure reports what was saved and removes nobody', () async {
    failingRequest = 2;

    await expectLater(
      replace(people, current: {'leaving'}),
      throwsA(
        isA<RoleMembersIncompleteException>()
            .having((error) => error.addedCount, 'addedCount', 100)
            .having((error) => error.totalToAdd, 'totalToAdd', 250)
            .having((error) => error.cause, 'cause', failure)
            .having((error) => error.memberIds, 'memberIds', {
              'leaving',
              ...people.take(100),
            }),
      ),
    );
    expect(batches, hasLength(2));
    verifyNever(() => api.deleteJson(any()));
  });

  test('a first failure keeps the original error', () async {
    failingRequest = 1;

    await expectLater(replace(people), throwsA(same(failure)));
  });
}
