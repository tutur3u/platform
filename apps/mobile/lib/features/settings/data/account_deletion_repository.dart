import 'package:mobile/data/sources/api_client.dart';

/// What the server reports before an account deletion. The server enforces
/// the same rules again on delete; this only shapes the dialog.
class AccountDeletionPrecheck {
  const AccountDeletionPrecheck({
    required this.canDelete,
    required this.paidWorkspaceNames,
    required this.lastManagerWorkspaceNames,
  });

  factory AccountDeletionPrecheck.fromJson(Map<String, dynamic> json) {
    List<String> names(Object? value, String key) => value is List
        ? [
            for (final entry in value)
              if (entry is Map && entry[key] is String) entry[key] as String,
          ]
        : const [];
    final lastManager = names(json['lastManagerWorkspaces'], 'name');
    return AccountDeletionPrecheck(
      // Anything but an explicit true blocks deletion.
      canDelete: json['canDelete'] == true && lastManager.isEmpty,
      paidWorkspaceNames: names(json['blockingWorkspaces'], 'wsName'),
      lastManagerWorkspaceNames: lastManager,
    );
  }

  final bool canDelete;
  final List<String> paidWorkspaceNames;
  final List<String> lastManagerWorkspaceNames;
}

/// Account deletion through `/api/v1/users/me/delete`, the route the web
/// deletion page uses. Every request is pinned to the given user, so an
/// account switch mid-flow fails instead of acting on the other account.
class AccountDeletionRepository {
  AccountDeletionRepository({ApiClient? apiClient})
    : _api = apiClient ?? ApiClient();

  static const path = '/api/v1/users/me/delete';
  static const lastManagerCode = 'ACCOUNT_DELETION_LAST_MANAGER';

  final ApiClient _api;

  Future<AccountDeletionPrecheck> precheck(String userId) async {
    final data = await ApiClient.runForUser(userId, () => _api.getJson(path));
    return AccountDeletionPrecheck.fromJson(data);
  }

  /// [email] is the signed-in account's own address, the server's
  /// confirmation contract. The user is checked again right before every
  /// dispatch, so an account switch sends nothing.
  Future<void> delete({required String userId, required String email}) =>
      ApiClient.runForUser(
        userId,
        () => _api.postJsonGuarded(path, {
          'email': email,
        }, beforeDispatch: () async => _api.checkUser(userId)),
      );
}
