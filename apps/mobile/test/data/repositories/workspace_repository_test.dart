import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/workspace_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mocktail/mocktail.dart';

class _MockApiClient extends Mock implements ApiClient {}

void main() {
  group('WorkspaceRepository.getWorkspaces', () {
    late _MockApiClient apiClient;
    late WorkspaceRepository repository;

    setUp(() {
      apiClient = _MockApiClient();
      repository = WorkspaceRepository(apiClient: apiClient);
    });

    test('preserves API tiers and personal metadata', () async {
      when(() => apiClient.getJsonList('/api/v1/workspaces')).thenAnswer(
        (_) async => [
          {
            'id': 'personal-ws',
            'name': 'Alex Nguyen',
            'personal': true,
            'avatar_url': 'avatars/alex.png',
            'tier': 'PLUS',
          },
          {
            'id': 'team-ws',
            'name': 'Product',
            'personal': false,
            'avatar_url': 'https://cdn.tuturuuu.com/avatars/team-ws/logo.webp',
            'tier': 'ENTERPRISE',
          },
          {
            'id': 'design-ws',
            'name': 'Design',
            'personal': false,
            'tier': 'PRO',
          },
        ],
      );

      final workspaces = await repository.getWorkspaces();

      expect(workspaces, hasLength(3));
      expect(workspaces[0].name, 'Alex Nguyen');
      expect(workspaces[0].personal, isTrue);
      expect(workspaces[0].tier, workspaceTierPlus);
      expect(workspaces[1].tier, workspaceTierEnterprise);
      expect(workspaces[2].tier, workspaceTierPro);
      // The app never builds a storage host: a legacy bare path shows the
      // placeholder, and server URLs are used as-is.
      expect(workspaces[0].avatarUrl, isNull);
      expect(
        workspaces[1].avatarUrl,
        'https://cdn.tuturuuu.com/avatars/team-ws/logo.webp',
      );
    });

    test(
      'uses the Free fallback for legacy subscription-only payloads',
      () async {
        when(() => apiClient.getJsonList('/api/v1/workspaces')).thenAnswer(
          (_) async => [
            {
              'id': 'ws-free',
              'name': 'Operations',
              'personal': false,
              'workspace_subscriptions': [
                {
                  'status': 'active',
                  'workspace_subscription_products': {'tier': 'PRO'},
                },
              ],
            },
          ],
        );

        final workspaces = await repository.getWorkspaces();

        expect(workspaces.single.tier, workspaceTierFree);
      },
    );
    test('reads the effective tier for a single workspace', () async {
      when(
        () => apiClient.getJsonList('/api/v1/workspaces?q=team-ws&limit=1'),
      ).thenAnswer(
        (_) async => [
          {'id': 'team-ws', 'name': 'Product', 'tier': 'PRO'},
        ],
      );

      final workspace = await repository.getWorkspaceById('team-ws');

      expect(workspace?.tier, workspaceTierPro);
    });
  });
}
