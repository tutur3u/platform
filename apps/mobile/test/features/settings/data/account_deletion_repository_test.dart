import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/settings/data/account_deletion_repository.dart';
import 'package:mocktail/mocktail.dart';

class _Api extends Mock implements ApiClient {}

void main() {
  group('AccountDeletionPrecheck', () {
    test('only an explicit canDelete with no managed workspaces passes', () {
      expect(
        AccountDeletionPrecheck.fromJson(const {'canDelete': true}).canDelete,
        isTrue,
      );
      for (final json in <Map<String, dynamic>>[
        const {},
        const {'canDelete': 'true'},
        const {'canDelete': false},
        const {
          'canDelete': true,
          'lastManagerWorkspaces': [
            {'id': 'w', 'name': 'Team'},
          ],
        },
      ]) {
        expect(
          AccountDeletionPrecheck.fromJson(json).canDelete,
          isFalse,
          reason: '$json',
        );
      }
    });

    test('reads the blocking workspace names', () {
      final check = AccountDeletionPrecheck.fromJson(const {
        'canDelete': false,
        'blockingWorkspaces': [
          {'wsId': 'p', 'wsName': 'Studio', 'tier': 'PRO', 'memberCount': 1},
          'junk',
        ],
        'lastManagerWorkspaces': [
          {'id': 'w', 'name': 'Team'},
        ],
      });
      expect(check.paidWorkspaceNames, ['Studio']);
      expect(check.lastManagerWorkspaceNames, ['Team']);
    });
  });

  test('precheck and delete use the deletion route', () async {
    final api = _Api();
    when(
      () => api.getJson(AccountDeletionRepository.path),
    ).thenAnswer((_) async => {'canDelete': true});
    Future<void> Function()? guard;
    when(
      () => api.postJsonGuarded(AccountDeletionRepository.path, {
        'email': 'alex@example.test',
      }, beforeDispatch: any(named: 'beforeDispatch')),
    ).thenAnswer((invocation) async {
      guard =
          invocation.namedArguments[#beforeDispatch] as Future<void> Function();
      return {'message': 'ok'};
    });
    final repo = AccountDeletionRepository(apiClient: api);

    expect((await repo.precheck('a')).canDelete, isTrue);
    await repo.delete(userId: 'a', email: 'alex@example.test');

    expect(AccountDeletionRepository.path, '/api/v1/users/me/delete');
    verifyNever(() => api.postJson(any(), any()));

    // The guard runs before every dispatch and rejects another account.
    verifyNever(() => api.checkUser(any()));
    await guard!();
    verify(() => api.checkUser('a')).called(1);
    when(() => api.checkUser('a')).thenThrow(
      const ApiException(message: 'Account changed', statusCode: 401),
    );
    await expectLater(guard!(), throwsA(isA<ApiException>()));
  });
}
