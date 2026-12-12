import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:mobile/core/cache/cache_context.dart';
import 'package:mobile/core/cache/cache_key.dart';
import 'package:mobile/core/cache/cache_policy.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/cache/cached_resource_record.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/core/cache/offline_read_through.dart';
import 'package:mobile/core/cache/offline_repository_write.dart';
import 'package:mobile/core/cache/workspace_avatar_delivery.dart';
import 'package:mobile/core/config/api_config.dart';
import 'package:mobile/core/media/profile_media_optimizer.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/models/workspace_limits.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/data/sources/supabase_client.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Repository for workspace operations.
///
/// Ported from apps/native/lib/stores/workspace-store.ts.
class WorkspaceRepository {
  WorkspaceRepository({
    ApiClient? apiClient,
    http.Client? httpClient,
    CacheStore? cacheStore,
    OfflineMutationQueue? mutationQueue,
    String? Function()? cacheUserId,
  }) : _api = apiClient ?? ApiClient(),
       _httpClient = httpClient ?? http.Client(),
       _cacheStore = cacheStore ?? CacheStore.instance,
       _mutationQueue = mutationQueue ?? OfflineMutationQueue.instance,
       _cacheUserId = cacheUserId ?? currentCacheUserId;

  static const CachePolicy _workspacesCachePolicy = CachePolicies.metadata;
  static const _workspacesCacheTag = 'workspace:list';

  String? get authenticatedUserId => _cacheUserId();

  final CacheStore _cacheStore;
  final OfflineMutationQueue _mutationQueue;
  final String? Function() _cacheUserId;
  final ApiClient _api;
  final http.Client _httpClient;
  static const _selectedKey = 'selected-workspace';

  CacheKey? _selectedReplicaKey() {
    final userId = _cacheUserId();
    if (userId == null) return null;
    return CacheKey(
      namespace: 'workspace.selected',
      userId: userId,
      workspaceId: 'personal',
    );
  }

  CacheKey? _defaultReplicaKey() {
    final userId = _cacheUserId();
    if (userId == null) return null;
    return CacheKey(
      namespace: 'workspace.default',
      userId: userId,
      workspaceId: 'personal',
    );
  }

  Future<String> _resolvedWorkspaceId(String id) async {
    final userId = _cacheUserId();
    if (userId == null) return id;
    final mappings = await CacheStore.instance.localIdMappings(
      userId: userId,
      workspaceId: id,
      feature: 'workspace',
    );
    return mappings[id] ?? id;
  }

  String? _resolveWorkspaceAvatarUrl(String? value) {
    final trimmed = value?.trim();
    if (trimmed == null || trimmed.isEmpty) return null;
    // Storage hosts are server-owned: show only absolute URLs the API
    // returns, and never build a storage host or path in the app.
    final uri = Uri.tryParse(trimmed);
    if (uri != null &&
        {'http', 'https'}.contains(uri.scheme) &&
        uri.host.isNotEmpty) {
      return trimmed;
    }
    return null;
  }

  Workspace _workspaceFromJson(Map<String, dynamic> json) {
    final normalized = Map<String, dynamic>.from(json);
    normalized['avatar_url'] = _resolveWorkspaceAvatarUrl(
      normalized['avatar_url'] as String?,
    );
    return Workspace.fromJson(normalized);
  }

  static const _defaultWorkspaceIdKey = 'default-workspace-id';

  CacheKey _workspacesCacheKey() {
    return CacheKey(
      namespace: 'workspace.list',
      userId: _cacheUserId(),
      locale: currentCacheLocaleTag(),
    );
  }

  List<Workspace> _decodeWorkspaces(Object? json) {
    if (json is! List) {
      throw const FormatException('Invalid workspace cache payload.');
    }

    return json
        .whereType<Map<String, dynamic>>()
        .map(_workspaceFromJson)
        .toList(growable: false);
  }

  Future<List<Workspace>> _fetchWorkspacesRemote() async {
    final actor = _cacheUserId();
    // Keep cache invalidation as a membership fence, while verifying the actor
    // before the read-through helper can persist a delayed response.
    final result = await _cacheStore.prefetch<List<dynamic>>(
      key: CacheKey(
        namespace: 'workspace.list',
        userId: actor,
        workspaceId: 'personal',
        params: const {'path': '/api/v1/workspaces'},
      ),
      policy: CachePolicies.moduleData,
      decode: (payload) => List<dynamic>.from(payload! as List),
      fetch: () async {
        final response = await _api.getJsonList('/api/v1/workspaces');
        if (_cacheUserId() != actor) {
          throw StateError('Workspace account changed');
        }
        return response;
      },
      forceRefresh: true,
      tags: const ['module:workspace', 'workspace:personal'],
    );
    if (!result.hasValue) {
      throw StateError('Workspace response invalidated during refresh');
    }
    final list = result.data!;
    return list
        .whereType<Map<String, dynamic>>()
        .map(_workspaceFromJson)
        .whereType<Workspace>()
        .toList(growable: false);
  }

  /// Fetches workspaces the current user belongs to.
  Future<List<Workspace>> getWorkspaces() async {
    final actor = _cacheUserId();
    final workspaces = (await _fetchWorkspacesRemote()).toList();
    if (_cacheUserId() != actor) throw StateError('Workspace account changed');
    for (final item in await _mutationQueue.listPending()) {
      if (item.feature == 'workspace' &&
          item.method == 'WORKSPACE_CREATE' &&
          item.entityId != null &&
          !workspaces.any((workspace) => workspace.id == item.entityId)) {
        workspaces.add(
          Workspace(id: item.entityId!, name: item.payload?['name'] as String?),
        );
      }
    }
    if (_cacheUserId() != actor) throw StateError('Workspace account changed');
    await saveCachedWorkspaces(workspaces);
    return workspaces;
  }

  Future<CacheReadResult<List<Workspace>>> readCachedWorkspaces() {
    return _cacheStore.read<List<Workspace>>(
      key: _workspacesCacheKey(),
      decode: _decodeWorkspaces,
    );
  }

  Future<void> saveCachedWorkspaces(List<Workspace> workspaces) {
    return _cacheStore.write(
      key: _workspacesCacheKey(),
      policy: _workspacesCachePolicy,
      payload: workspaces.map((workspace) => workspace.toJson()).toList(),
      tags: const [_workspacesCacheTag],
    );
  }

  /// Fetches the server-side default workspace for the current user.
  ///
  /// Mirrors `getUserDefaultWorkspace()` from the web app:
  /// 1. Read `default_workspace_id` from `user_private_details`
  /// 2. Validate the user has access to that workspace
  /// 3. Fall back to personal workspace if invalid/unset
  Future<Workspace?> getDefaultWorkspace() async {
    final userId = supabase.auth.currentUser?.id;
    if (userId == null) return null;

    try {
      final row = await supabase
          .from('user_private_details')
          .select('default_workspace_id')
          .eq('user_id', userId)
          .maybeSingle();

      final defaultId = row?['default_workspace_id'] as String?;

      if (defaultId != null) {
        // Validate user still has access to this workspace
        final member = await supabase
            .from('workspace_members')
            .select('ws_id')
            .eq('user_id', userId)
            .eq('ws_id', defaultId)
            .maybeSingle();

        if (member != null) {
          return await getWorkspaceById(defaultId);
        }
      }

      // Fallback: find personal workspace
      final personalRow = await supabase
          .from('workspace_members')
          .select('ws_id, workspaces!inner(id)')
          .eq('user_id', userId)
          .eq('workspaces.personal', true)
          .maybeSingle();

      final personalId = personalRow?['ws_id'] as String?;
      if (personalId != null) {
        return await getWorkspaceById(personalId);
      }
    } on Object catch (_) {
      // Non-critical — caller falls back to SharedPreferences
    }

    return null;
  }

  /// Persists the default workspace on the server.
  Future<void> updateDefaultWorkspace(String workspaceId) async {
    final userId = supabase.auth.currentUser?.id;
    if (userId == null) return;
    await queueOrSendVoid(
      feature: 'workspace',
      method: 'WORKSPACE_DEFAULT',
      path: '/local/workspace-default',
      workspaceId: workspaceId,
      entityId: workspaceId,
      payload: {'workspaceId': workspaceId},
      send: () async {
        await supabase
            .from('user_private_details')
            .update({'default_workspace_id': workspaceId})
            .eq('user_id', userId);
      },
    );

    final prefs = await SharedPreferences.getInstance();
    final key = _defaultReplicaKey();
    if (key == null) {
      await prefs.setString(_defaultWorkspaceIdKey, workspaceId);
    } else {
      await CacheStore.instance.write(
        key: key,
        policy: CachePolicies.offlineCatalog,
        payload: {'workspaceId': workspaceId},
        tags: const ['module:workspace', 'workspace:personal'],
      );
      await prefs.remove(_defaultWorkspaceIdKey);
    }
  }

  Future<String?> loadDefaultWorkspaceId() async {
    final key = _defaultReplicaKey();
    if (key != null) {
      final cached = await CacheStore.instance.read<String>(
        key: key,
        decode: (data) => (data! as Map)['workspaceId'] as String,
      );
      if (cached.data != null) {
        return await _resolvedWorkspaceId(cached.data!);
      }
    }
    final prefs = await SharedPreferences.getInstance();
    final legacyId = prefs.getString(_defaultWorkspaceIdKey);
    if (legacyId != null && key != null) {
      await CacheStore.instance.write(
        key: key,
        policy: CachePolicies.offlineCatalog,
        payload: {'workspaceId': legacyId},
        tags: const ['module:workspace', 'workspace:personal'],
      );
      await prefs.remove(_defaultWorkspaceIdKey);
    }
    return legacyId == null ? null : await _resolvedWorkspaceId(legacyId);
  }

  /// Fetches a single workspace by ID.
  Future<Workspace?> getWorkspaceById(String wsId) async {
    final pending = (await _mutationQueue.listPending())
        .where(
          (item) =>
              item.feature == 'workspace' &&
              item.method == 'WORKSPACE_CREATE' &&
              item.entityId == wsId,
        )
        .firstOrNull;
    if (pending != null) {
      return Workspace(id: wsId, name: pending.payload?['name'] as String?);
    }
    try {
      final query = Uri(queryParameters: {'q': wsId, 'limit': '1'}).query;
      final response = await _api.getJsonList('/api/v1/workspaces?$query');
      for (final workspace in response.whereType<Map<String, dynamic>>()) {
        if (workspace['id'] == wsId.toLowerCase()) {
          return _workspaceFromJson(workspace);
        }
      }
      return null;
    } on Object catch (error) {
      if (error is! SocketException &&
          error is! TimeoutException &&
          error is! http.ClientException) {
        rethrow;
      }
      final cached = await readCachedWorkspaces();
      for (final workspace in cached.data ?? const <Workspace>[]) {
        if (workspace.id == wsId) return workspace;
      }
      rethrow;
    }
  }

  /// Persists selection in the encrypted account-scoped replica.
  Future<void> saveSelectedWorkspace(Workspace workspace) async {
    final key = _selectedReplicaKey();
    if (key != null) {
      await CacheStore.instance.write(
        key: key,
        policy: CachePolicies.offlineCatalog,
        payload: workspace.toJson(),
        tags: const ['module:workspace', 'workspace:personal'],
      );
    }
    final prefs = await SharedPreferences.getInstance();
    if (key == null) {
      await prefs.setString(_selectedKey, jsonEncode(workspace.toJson()));
    } else {
      await prefs.remove(_selectedKey);
    }
  }

  /// Loads selection and migrates the previous preferences snapshot.
  Future<Workspace?> loadSelectedWorkspace() async {
    final key = _selectedReplicaKey();
    if (key != null) {
      final cached = await CacheStore.instance.read<Workspace>(
        key: key,
        decode: (data) =>
            _workspaceFromJson(Map<String, dynamic>.from(data! as Map)),
      );
      if (cached.data != null) {
        final selected = cached.data!;
        final serverId = await _resolvedWorkspaceId(selected.id);
        return serverId == selected.id
            ? selected
            : Workspace(
                id: serverId,
                name: selected.name,
                avatarUrl: selected.avatarUrl,
                personal: selected.personal,
                tier: selected.tier,
                createdAt: selected.createdAt,
              );
      }
    }
    final prefs = await SharedPreferences.getInstance();
    final json = prefs.getString(_selectedKey);
    if (json == null) return null;

    try {
      final workspace = _workspaceFromJson(
        jsonDecode(json) as Map<String, dynamic>,
      );
      await saveSelectedWorkspace(workspace);
      return workspace;
    } on Object catch (_) {
      return null;
    }
  }

  /// Clears the selected workspace.
  Future<void> clearSelectedWorkspace() async {
    final key = _selectedReplicaKey();
    if (key != null) await CacheStore.instance.remove(key);
    final defaultKey = _defaultReplicaKey();
    if (defaultKey != null) await CacheStore.instance.remove(defaultKey);
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_selectedKey);
    await prefs.remove(_defaultWorkspaceIdKey);
  }

  /// Fetches workspace creation limits for the current user.
  Future<WorkspaceLimits> getWorkspaceLimits() async {
    final json = await readThroughJson(
      api: _api,
      namespace: 'workspace.limits',
      workspaceId: 'personal',
      path: '/api/v1/workspaces/limits',
      policy: CachePolicies.metadata,
    );
    return WorkspaceLimits.fromJson(json);
  }

  /// Creates a new team workspace with the given [name].
  ///
  /// Returns the created [WorkspaceCreationResult] or throws [ApiException].
  Future<WorkspaceCreationResult> createWorkspace(
    String name, {
    required String expectedUserId,
    required void Function() checkScope,
    File? avatarFile,
  }) async {
    checkScope();
    final localId = newLocalMutationId();
    final payload = <String, dynamic>{'name': name};
    final optimized = avatarFile == null
        ? null
        : await optimizeProfileMediaFile(avatarFile);
    checkScope();
    if (optimized != null) {
      payload.addAll({
        'avatarFilename': optimized.filename,
        'avatarContentType': optimized.contentType,
        'avatarBytes': base64Encode(optimized.bytes),
      });
    }
    return await queueOrSendValue<WorkspaceCreationResult>(
      queue: _mutationQueue,
      expectedUserId: expectedUserId,
      checkScope: checkScope,
      feature: 'workspace',
      method: 'WORKSPACE_CREATE',
      path: WorkspaceEndpoints.team,
      workspaceId: localId,
      entityId: localId,
      payload: payload,
      pendingValue: (id) => WorkspaceCreationResult(
        workspace: Workspace(id: id, name: name),
        avatarUploadFailed: false,
      ),
      send: () => ApiClient.runForUser(
        expectedUserId,
        () => _createRemoteWorkspace(
          name,
          avatar: optimized,
          expectedUserId: expectedUserId,
          checkScope: checkScope,
        ),
      ),
    );
  }

  Future<WorkspaceCreationResult> _createRemoteWorkspace(
    String name, {
    required OptimizedProfileMedia? avatar,
    required String expectedUserId,
    required void Function() checkScope,
  }) async {
    checkScope();
    final json = await _api.postJsonGuarded(WorkspaceEndpoints.team, {
      'name': name,
    }, beforeDispatch: () async => checkScope());
    checkScope();

    final wsId = json['id'] as String;
    var avatarUploadFailed = false;

    if (avatar != null) {
      try {
        await _uploadAvatar(
          wsId,
          avatar,
          expectedUserId: expectedUserId,
          checkScope: checkScope,
        );
      } on Exception catch (_) {
        // Workspace creation already succeeded; avatar upload is best-effort.
        avatarUploadFailed = true;
      }
    }

    checkScope();
    // Creation is already committed. A detail-read outage must never turn it
    // into another queued create and duplicate the workspace on replay.
    Workspace? ws;
    try {
      ws = await getWorkspaceById(wsId);
    } on Object {
      ws = null;
    }
    return WorkspaceCreationResult(
      workspace: ws ?? Workspace(id: wsId, name: name),
      avatarUploadFailed: avatarUploadFailed,
    );
  }

  Future<void> updateWorkspaceName(String wsId, String name) async {
    final path = WorkspaceEndpoints.workspace(wsId);
    final payload = {'name': name};
    await queueOrSendVoid(
      feature: 'workspace',
      method: 'PUT',
      path: path,
      workspaceId: wsId,
      entityId: wsId,
      payload: payload,
      send: () async {
        await _api.putJson(path, payload);
      },
    );
  }

  Future<void> updateWorkspaceAvatar(String wsId, File avatarFile) async {
    await _uploadAvatar(wsId, await optimizeProfileMediaFile(avatarFile));
  }

  Future<void> _uploadAvatar(
    String wsId,
    OptimizedProfileMedia optimized, {
    String? expectedUserId,
    void Function()? checkScope,
  }) async {
    final encodedBytes = base64Encode(optimized.bytes);
    final filename = optimized.filename;
    final contentType = optimized.contentType;
    await queueOrSendVoid(
      feature: 'workspace',
      method: 'WORKSPACE_AVATAR_UPLOAD',
      queue: _mutationQueue,
      expectedUserId: expectedUserId,
      checkScope: checkScope,
      path: WorkspaceEndpoints.avatar(wsId),
      workspaceId: wsId,
      entityId: wsId,
      payload: {
        'filename': filename,
        'contentType': contentType,
        'bytes': encodedBytes,
      },
      send: () => deliverWorkspaceAvatar(
        checkScope: checkScope,
        api: _api,
        httpClient: _httpClient,
        workspaceId: wsId,
        filename: filename,
        contentType: contentType,
        encodedBytes: encodedBytes,
      ),
    );
  }

  Future<void> removeWorkspaceAvatar(String wsId) async {
    final path = WorkspaceEndpoints.avatar(wsId);
    await queueOrSendVoid(
      feature: 'workspace',
      method: 'DELETE',
      path: path,
      workspaceId: wsId,
      entityId: wsId,
      send: () async {
        await _api.deleteJson(path);
      },
    );
  }

  Future<List<String>> getMobileHiddenModuleIds(String wsId) async {
    // Each selection needs its own request. Even a forced cache refresh can
    // join a request that began before the user switched away and back.
    final actor = authenticatedUserId;
    if (actor == null) {
      throw const ApiException(message: 'No active account', statusCode: 401);
    }
    _api.checkUser(actor);
    final json = await ApiClient.runForUser(
      actor,
      () => _api.getJson(WorkspaceEndpoints.mobileModuleFlags(wsId)),
    );
    _api.checkUser(actor);
    if (authenticatedUserId != actor) {
      throw const ApiException(message: 'Account changed', statusCode: 401);
    }
    final rawIds = json['hiddenModuleIds'];
    if (rawIds is! List || rawIds.any((id) => id is! String)) {
      throw const FormatException('Invalid workspace module visibility');
    }

    return rawIds
        .whereType<String>()
        .map((id) => id.trim())
        .where((id) => id.isNotEmpty)
        .toSet()
        .toList(growable: false)
      ..sort();
  }
}

class WorkspaceCreationResult {
  const WorkspaceCreationResult({
    required this.workspace,
    required this.avatarUploadFailed,
  });

  final Workspace workspace;
  final bool avatarUploadFailed;
}
