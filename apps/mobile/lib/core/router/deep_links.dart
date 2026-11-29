import 'package:mobile/core/router/routes.dart';

const _rootHosts = {'tuturuuu.com', 'www.tuturuuu.com'};
const _tasksHosts = {'tasks.tuturuuu.com'};
const _localeSegments = {'en', 'vi', 'es'};
const _nativeOptOutQueryKeys = {
  'app',
  'native',
  'nativeApp',
  'openInApp',
  'openInBrowser',
};

final class MobileDeepLink {
  const MobileDeepLink({
    required this.location,
    this.workspaceSlug,
    this.openExternally = false,
  });

  final String location;
  final String? workspaceSlug;
  final bool openExternally;
}

MobileDeepLink? resolveMobileDeepLink(Uri uri) {
  final normalizedUri = _normalizeUri(uri);
  if (normalizedUri == null) return null;

  final host = normalizedUri.host.toLowerCase();
  final path = _cleanPathSegments(normalizedUri);
  final mountedMeet = host == 'tuturuuu.com' && path.firstOrNull == 'meet';
  final segments = _withoutLocale(
    mountedMeet ? path.skip(1).toList(growable: false) : path,
  );
  final openExternally = _shouldOpenExternally(normalizedUri);

  if (host == 'meet.tuturuuu.com' || mountedMeet) {
    if (segments.length == 2 &&
        segments.first == 'r' &&
        RegExp(r'^[a-z0-9-]{6,80}$').hasMatch(segments[1])) {
      return _link(
        '${Routes.meet}?room=${Uri.encodeQueryComponent(segments[1])}',
        openExternally: openExternally,
      );
    }
    // Android App Links claim every `/meet` page on the root host, but the
    // app opens only rooms. Other Meet pages go back to the browser instead
    // of leaving the person on an unrelated screen.
    if (mountedMeet && segments.isNotEmpty && segments.first != 'r') {
      return _link(normalizedUri.toString(), openExternally: true);
    }
    return null;
  }

  if (_tasksHosts.contains(host)) {
    return _resolveTasksHostLink(
      normalizedUri,
      segments,
      openExternally: openExternally,
    );
  }

  if (!_rootHosts.contains(host)) {
    return null;
  }

  return _resolveRootHostLink(
    normalizedUri,
    segments,
    openExternally: openExternally,
  );
}

Uri? _normalizeUri(Uri uri) {
  if (!uri.hasScheme) {
    return Uri(
      scheme: 'https',
      host: 'tuturuuu.com',
      path: uri.path,
      query: uri.query,
      fragment: uri.fragment,
    );
  }

  final scheme = uri.scheme.toLowerCase();
  if (scheme != 'http' && scheme != 'https') {
    return null;
  }

  return uri;
}

List<String> _cleanPathSegments(Uri uri) {
  return uri.pathSegments
      .map((segment) => segment.trim())
      .where((segment) => segment.isNotEmpty)
      .toList(growable: false);
}

List<String> _withoutLocale(List<String> segments) {
  if (segments.isNotEmpty && _localeSegments.contains(segments.first)) {
    return segments.skip(1).toList(growable: false);
  }
  return segments;
}

bool _shouldOpenExternally(Uri uri) {
  for (final key in _nativeOptOutQueryKeys) {
    final value = uri.queryParameters[key]?.trim().toLowerCase();
    if (value == null) continue;
    if (value == '0' ||
        value == 'false' ||
        value == 'no' ||
        value == 'browser' ||
        value == 'external' ||
        value == '1' && key == 'openInBrowser') {
      return true;
    }
  }
  return false;
}

MobileDeepLink? _resolveRootHostLink(
  Uri uri,
  List<String> segments, {
  required bool openExternally,
}) {
  if (segments.isEmpty) {
    return _link(Routes.home, openExternally: openExternally);
  }

  if (segments.first == 'apps') {
    return _link(Routes.apps, openExternally: openExternally);
  }
  if (segments.first == 'assistant') {
    return _link(
      segments.length > 1 && segments[1] == 'conversations'
          ? Routes.assistantConversations
          : Routes.assistant,
      openExternally: openExternally,
    );
  }
  if (segments.first == 'notifications') {
    return _link(
      segments.length > 1 && segments[1] == 'archive'
          ? Routes.notificationsArchive
          : Routes.notifications,
      openExternally: openExternally,
    );
  }

  final workspaceSlug = segments.first;
  final moduleSegments = segments.skip(1).toList(growable: false);
  final location = _moduleLocation(uri, moduleSegments);
  if (location == null) return null;

  return _link(
    location,
    workspaceSlug: workspaceSlug,
    openExternally: openExternally,
  );
}

MobileDeepLink? _resolveTasksHostLink(
  Uri uri,
  List<String> segments, {
  required bool openExternally,
}) {
  if (segments.isEmpty) {
    return _link(Routes.tasks, openExternally: openExternally);
  }

  final workspaceSlug = segments.first;
  final moduleSegments = segments.length > 1
      ? ['tasks', ...segments.skip(1)]
      : const ['tasks'];
  final location = _moduleLocation(uri, moduleSegments);
  if (location == null) return null;

  return _link(
    location,
    workspaceSlug: workspaceSlug,
    openExternally: openExternally,
  );
}

String? _moduleLocation(Uri uri, List<String> segments) {
  if (segments.isEmpty) return Routes.home;
  // `<app>/settings` opens the central app settings sub-screen.
  if (segments.length == 2 && segments[1] == 'settings') {
    final central = Routes.appSettingsLocation(segments.first);
    if (central != null) return central;
  }

  return switch (segments.first) {
    'apps' => Routes.apps,
    'assistant' => Routes.assistant,
    'notifications' =>
      segments.length > 1 && segments[1] == 'archive'
          ? Routes.notificationsArchive
          : Routes.notifications,
    'tasks' => _tasksLocation(uri, segments),
    'habits' => _habitsLocation(segments),
    'calendar' => Routes.calendar,
    'finance' => _financeLocation(segments),
    'education' => Routes.education,
    'inventory' => _inventoryLocation(segments),
    'drive' => Routes.drive,
    'documents' => _documentsLocation(uri, segments),
    'notes' => Routes.notesViewLocation(uri),
    'cms' => Routes.cms,
    'contacts' => Routes.contacts,
    'crm' => Routes.contacts,
    'mastermind' => _mastermindLocation(segments),
    'meet' => _meetLocation(uri),
    'timer' => _timerLocation(uri, segments),
    'settings' => _settingsLocation(segments),
    'profile' =>
      segments.length > 1 && segments[1] == 'edit'
          ? Routes.settingsProfile
          : segments.length > 1 && segments[1] == 'accounts'
          ? Routes.settingsAccounts
          : Routes.profileRoot,
    _ => null,
  };
}

/// Mastermind tabs and the Fleet access segments only. Item and decision ids
/// never travel in a link.
String _mastermindLocation(List<String> segments) {
  if (segments.length < 2) return Routes.mastermind;
  return switch (segments[1]) {
    'inbox' => Routes.mastermindInbox,
    'work' => Routes.mastermindWork,
    'ship' => Routes.mastermindShip,
    'insights' => Routes.mastermindInsights,
    'fleet-access' => _fleetAccessLocation(segments),
    _ => Routes.mastermind,
  };
}

/// `/mastermind/fleet-access/requests` opens Requests; Status is the bare
/// route and any other segment falls back to it.
String _fleetAccessLocation(List<String> segments) {
  final view = segments.length > 2 ? segments[2] : null;
  return const {'requests', 'link', 'approvals'}.contains(view)
      ? '${Routes.mastermindFleetAccess}?view=$view'
      : Routes.mastermindFleetAccess;
}

/// Carry only the meeting code into native calls.
/// Authentication and capture consent stay with the destination app.
String _meetLocation(Uri uri) {
  final code = uri.queryParameters['room'];
  if (code == null || !RegExp(r'^[a-z0-9-]{6,80}$').hasMatch(code)) {
    return Routes.meet;
  }
  return '${Routes.meet}?room=${Uri.encodeQueryComponent(code)}';
}

String? _tasksLocation(Uri uri, List<String> segments) {
  if (segments.length == 1) return Routes.tasks;

  return switch (segments[1]) {
    'boards' => _taskBoardsLocation(uri, segments),
    'planning' || 'estimates' => Routes.taskSettings,
    'portfolio' => _taskPortfolioLocation(segments),
    'projects' =>
      segments.length > 2
          ? Routes.taskPortfolioProjectPath(segments[2])
          : Routes.taskSettingsProjects,
    'habits' => Routes.habits,
    _ => null,
  };
}

String _taskBoardsLocation(Uri uri, List<String> segments) {
  if (segments.length <= 2) return Routes.taskBoards;

  final boardId = segments[2];
  final taskId = _taskIdFromQuery(uri);
  if (taskId == null || taskId.isEmpty) {
    final view = uri.queryParameters['view']?.trim();
    if (view != null && view.isNotEmpty) {
      return Routes.taskBoardDetailViewPath(boardId, view);
    }
    return Routes.taskBoardDetailPath(boardId);
  }

  return Routes.taskBoardTaskDetailPath(boardId, taskId);
}

String _taskPortfolioLocation(List<String> segments) {
  if (segments.length > 2 && segments[2] == 'projects' && segments.length > 3) {
    return Routes.taskPortfolioProjectPath(segments[3]);
  }
  return Routes.taskSettingsProjects;
}

String? _taskIdFromQuery(Uri uri) {
  final taskId = uri.queryParameters['taskId'] ?? uri.queryParameters['task'];
  final normalized = taskId?.trim();
  return normalized == null || normalized.isEmpty ? null : normalized;
}

String _habitsLocation(List<String> segments) {
  if (segments.length > 1 && segments[1] == 'activity') {
    return Routes.habitsActivity;
  }
  if (segments.length > 1 && segments[1] == 'library') {
    return Routes.habitsLibrary;
  }
  return Routes.habits;
}

final _billSplitId = RegExp(
  r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
  caseSensitive: false,
);

String? _financeLocation(List<String> segments) {
  if (segments.length > 1 && segments[1] == 'bill-splits') {
    if (segments.length == 2) return Routes.financeBillSplits;
    final id = segments[2].toLowerCase();
    if (!_billSplitId.hasMatch(id)) return null;
    if (segments.length == 3) return Routes.financeBillSplitLocation(id);
    if (segments.length == 4 && segments[3] == 'settlement') {
      return Routes.financeBillSplitLocation(id, settlement: true);
    }
    if (segments.length == 5 &&
        segments[3] == 'participants' &&
        _billSplitId.hasMatch(segments[4])) {
      return Routes.financeBillSplitLocation(
        id,
        participantId: segments[4].toLowerCase(),
      );
    }
    return null;
  }
  if (segments.length > 2 && segments[1] == 'wallets') {
    return Routes.walletDetailPath(segments[2]);
  }
  if (segments.length > 1 && segments[1] == 'wallets') return Routes.wallets;
  if (segments.length > 2 && segments[1] == 'transactions') {
    return Routes.transactionDetailsLocation(segments[2]);
  }
  if (segments.length > 1 && segments[1] == 'transactions') {
    return Routes.transactions;
  }
  if (segments.length > 1 && segments[1] == 'categories') {
    return Routes.categories;
  }
  if (segments.length > 1 && segments[1] == 'reports') {
    return Routes.financeReports;
  }
  if (segments.length > 1 && segments[1] == 'invoices') {
    return Routes.financeInvoices;
  }
  if (segments.length > 1 && segments[1] == 'recurring') {
    return Routes.financeRecurring;
  }
  if (segments.length > 1 && segments[1] == 'manage') return Routes.wallets;
  if (segments.length > 1 && segments[1] == 'budgets') {
    return Routes.financeBudgets;
  }
  if (segments.length > 1 && segments[1] == 'checkpoints') {
    return Routes.financeCheckpoints;
  }
  return Routes.finance;
}

String _inventoryLocation(List<String> segments) {
  if (segments.length > 2 && segments[1] == 'products') {
    return Routes.inventoryProductDetailPath(segments[2]);
  }
  if (segments.length > 1 && segments[1] == 'products') {
    return Routes.inventoryProducts;
  }
  if (segments.length > 1 && segments[1] == 'sales') {
    return Routes.inventorySales;
  }
  if (segments.length > 1 && segments[1] == 'sales-periods') {
    return Routes.inventorySalesPeriods;
  }
  if (segments.length > 2 &&
      segments[1] == 'manage' &&
      const {
        'owners',
        'categories',
        'manufacturers',
        'units',
        'warehouses',
        'financeCategories',
      }.contains(segments[2])) {
    return Routes.inventoryCatalogPath(segments[2]);
  }
  if (segments.length > 1 && segments[1] == 'manage') {
    return Routes.inventoryManage;
  }
  if (segments.length > 1 && segments[1] == 'audit-logs') {
    return Routes.inventoryAuditLogs;
  }
  if (segments.length > 1 && segments[1] == 'checkout') {
    return Routes.inventoryCheckout;
  }
  if (segments.length > 2 && segments[1] == 'storefronts') {
    return Routes.storefrontDetailPath(segments[2]);
  }
  if (segments.length > 1 && segments[1] == 'storefronts') {
    return Routes.storefronts;
  }
  return Routes.inventory;
}

String _documentsLocation(Uri uri, List<String> segments) {
  if (segments.length > 1 && segments[1] == 'notes') {
    return Routes.notesViewLocation(uri);
  }
  if (segments.length > 1) return Routes.documentDetailPath(segments[1]);
  return Routes.documents;
}

String _timerLocation(Uri uri, List<String> segments) {
  if (segments.length > 1 && segments[1] == 'history') {
    return Routes.timerHistory;
  }
  if (segments.length > 1 && segments[1] == 'stats') {
    return Routes.timerStats;
  }
  if (segments.length > 1 && segments[1] == 'requests') {
    return Routes.timerRequestsPath(
      requestId: uri.queryParameters['requestId'],
      status: uri.queryParameters['status'],
    );
  }
  if (segments.length > 1 && segments[1] == 'management') {
    return Routes.timerManagement;
  }
  return Routes.timer;
}

String _settingsLocation(List<String> segments) {
  if (segments.length > 1) {
    switch (segments[1]) {
      case 'profile':
        return Routes.settingsProfile;
      case 'accounts':
        return Routes.settingsAccounts;
      case 'apps':
        return segments.length > 2
            ? Routes.appSettingsLocation(segments[2]) ?? Routes.settings
            : Routes.settings;
      case 'offline':
        if (segments.length > 2 &&
            const {
              'finance',
              'inventory',
              'tasks',
              'calendar',
            }.contains(segments[2])) {
          return Routes.settingsOfflineModulePath(segments[2]);
        }
        return Routes.settingsOffline;
    }
  }

  if (segments.length > 1 && segments[1] == 'whats-new') {
    return Routes.settingsWhatsNew;
  }
  if (segments.length > 1 && segments[1] == 'preferences') {
    return Routes.settingsPreferences;
  }
  if (segments.length > 1 && segments[1] == 'appearance') {
    return Routes.settingsAppearance;
  }
  if (segments.length > 1 && segments[1] == 'experiments') {
    return Routes.settingsExperiments;
  }
  if (segments.length > 1 && segments[1] == 'infrastructure') {
    return Routes.settingsInfrastructure;
  }
  if (segments.length > 1 && segments[1] == 'about') {
    return Routes.settingsAbout;
  }
  if (segments.length > 1 && segments[1] == 'session') {
    return Routes.settingsSession;
  }
  if (segments.length > 1 && segments[1] == 'workspace') {
    if (segments.length > 2 && segments[2] == 'secrets') {
      return Routes.settingsWorkspaceSecrets;
    }
    if (segments.length > 2 && segments[2] == 'members') {
      return Routes.settingsWorkspaceMembers;
    }
    if (segments.length > 2 && segments[2] == 'roles') {
      return Routes.settingsWorkspaceRoles;
    }
    return Routes.settingsWorkspace;
  }
  if (segments.length > 1 && segments[1] == 'mobile-versions') {
    return Routes.settingsMobileVersions;
  }
  return Routes.settings;
}

MobileDeepLink _link(
  String location, {
  required bool openExternally,
  String? workspaceSlug,
}) {
  return MobileDeepLink(
    location: location,
    workspaceSlug: workspaceSlug,
    openExternally: openExternally,
  );
}
