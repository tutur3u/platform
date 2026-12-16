/// Route path constants for the app.
abstract final class Routes {
  // Auth
  static const login = '/login';
  static const addAccount = '/add-account';
  static const signUp = '/signup';
  static const forgotPassword = '/forgot-password';
  static const mfaVerify = '/mfa-verify';
  static const qrLogin = '/qr-login';

  // Workspace
  static const workspaceSelect = '/workspace-select';
  static const telemetryConsent = '/telemetry-consent';
  static const onboarding = '/onboarding';

  // Dashboard (shell)
  static const home = '/';
  static const apps = '/apps';
  static const assistant = '/assistant';
  static const assistantConversations = '/assistant/conversations';
  static const chat = '/chat';
  static const mail = '/mail';
  static const notifications = '/notifications';
  static const notificationsArchive = '/notifications/archive';
  static const profileRoot = '/profile';
  static const profileEdit = '/profile/edit';
  static const profileAccounts = '/profile/accounts';
  static const timeline = '/timeline';
  static const tasks = '/tasks';
  static const tasksProgress = '/tasks/progress';
  static const habits = '/habits';
  static const habitsActivity = '/habits/activity';
  static const habitsLibrary = '/habits/library';
  static const taskBoards = '/tasks/boards';
  static const taskAssigned = '/tasks/assigned';
  static const taskBoardDetail = '/tasks/boards/:boardId';
  // Workspace task settings. `/tasks/settings` stays the alias for the
  // central device preferences at `/settings/apps/tasks`.
  static const taskSettings = '/tasks/manage';
  static const taskSettingsProjects = '/tasks/manage/projects';
  static const taskSettingsInitiatives = '/tasks/manage/initiatives';
  static const taskSettingsLabels = '/tasks/manage/labels';
  static const taskPlanning = '/tasks/planning';
  static const taskEstimates = '/tasks/estimates';
  static const taskPortfolio = '/tasks/portfolio';
  static const taskPortfolioProject = '/tasks/portfolio/projects/:projectId';
  static const calendar = '/calendar';
  static const finance = '/finance';
  static const education = '/education';
  static const inventory = '/inventory';
  static const drive = '/drive';
  static const documents = '/documents';
  static const notes = '/documents/notes';
  static const slides = '/slides';
  static const slideDeck = '/slides/:itemId';
  static String slideDeckPath(String itemId) => '/slides/$itemId';
  static const sheets = '/sheets';
  static const sheetWorkbook = '/sheets/:itemId';
  static String sheetWorkbookPath(String itemId) => '/sheets/$itemId';
  static const legacyNotes = '/notes';
  static String notesViewLocation(Uri uri) => Uri(
    path: notes,
    query: uri.hasQuery ? uri.query : null,
    fragment: uri.hasFragment ? uri.fragment : null,
  ).toString();
  static String? documentsViewRedirect(
    String location,
    List<String> hiddenModuleIds,
  ) {
    final hiddenDocuments = hiddenModuleIds.contains('documents');
    final hiddenNotes = hiddenModuleIds.contains('notes');
    if (location == notes || location == legacyNotes) {
      return hiddenNotes ? (hiddenDocuments ? apps : documents) : null;
    }
    if (location == documents || location.startsWith('$documents/')) {
      return hiddenDocuments ? (hiddenNotes ? apps : notes) : null;
    }
    return null;
  }

  static String noteDetailPath(String noteId) =>
      Uri(path: notes, queryParameters: {'noteId': noteId}).toString();
  static const cms = '/cms';
  static const contacts = '/contacts';

  /// Previous Contacts route. Opens the same module as [contacts].
  static const crm = '/crm';
  static const Set<String> contactLocations = {contacts, crm};
  static const meet = '/meet';
  static const lumen = '/lumen';
  static const lumenChat = '/lumen/chat';
  static const lumenStudio = '/lumen/studio';
  static const lumenGraph = '/lumen/graph';
  static const lumenInsights = '/lumen/insights';
  static const lumenLogs = '/lumen/logs';
  static const lumenGuide = '/lumen/guide';
  static const lumenSettings = '/lumen/settings';
  static const Set<String> lumenLocations = {
    lumen,
    lumenChat,
    lumenStudio,
    lumenGraph,
    lumenInsights,
    lumenLogs,
    lumenGuide,
    lumenSettings,
  };
  static const mastermind = '/mastermind';
  static const mastermindInbox = '/mastermind/inbox';
  static const mastermindWork = '/mastermind/work';
  static const mastermindShip = '/mastermind/ship';
  static const mastermindInsights = '/mastermind/insights';
  static const mastermindWorkLane = '/mastermind/work/lane/:laneId';
  static const mastermindInboxItem = '/mastermind/inbox/item/:itemId';
  static const mastermindIrisDevices = '/mastermind/iris/devices';

  /// The Fleet view. Gated by the Fleet access answer, not the owner-only
  /// Mastermind gate; see `fleet_access_routes.dart`.
  static const mastermindFleetAccess = '/mastermind/fleet-access';
  static const mastermindInboxDecision =
      '/mastermind/inbox/decision/:decisionId';

  /// One live fleet decision in full: its description, options and answer.
  static const mastermindFleetDecision = '/mastermind/inbox/ask/:decisionId';

  /// Fleet decision ids are opaque slugs from the snapshot; route parameters
  /// only, never part of an external deep link.
  static String mastermindFleetDecisionPath(String decisionId) =>
      '$mastermindInbox/ask/${Uri.encodeComponent(decisionId)}';

  /// A fleet decision is pushed over the Inbox, so Back pops to it with its
  /// lane intact.
  static bool isMastermindFleetDecisionLocation(String location) =>
      normalizeLocation(location).startsWith('$mastermindInbox/ask/');

  /// An item detail is pushed over the Inbox or Home, so Back pops to whichever
  /// opened it rather than falling back to the Inbox.
  static bool isMastermindInboxItemLocation(String location) =>
      normalizeLocation(location).startsWith('$mastermindInbox/item/');

  /// Decision ids are opaque snapshot ids (`d_<12hex>`). Like item ids they are
  /// route parameters only and never appear in an external deep link.
  static String mastermindInboxDecisionPath(String decisionId) =>
      '$mastermindInbox/decision/${Uri.encodeComponent(decisionId)}';

  /// A decision detail is pushed over the Decisions segment or Home, so Back
  /// pops to whichever opened it, segment and filters intact.
  static bool isMastermindInboxDecisionLocation(String location) =>
      normalizeLocation(location).startsWith('$mastermindInbox/decision/');

  /// Item ids are opaque snapshot ids. They are route parameters only and never
  /// appear in an external deep link.
  static String mastermindInboxItemPath(String itemId) =>
      '$mastermindInbox/item/${Uri.encodeComponent(itemId)}';

  /// Lane ids are opaque snapshot ids. Like item ids they are route parameters
  /// only and never appear in an external deep link.
  static String mastermindWorkLanePath(String laneId) =>
      '$mastermindWork/lane/${Uri.encodeComponent(laneId)}';

  /// A lane detail is pushed over the filtered Work list, so Back pops to it
  /// rather than going to the unfiltered tab root.
  static bool isMastermindProjectThreadLocation(String location) =>
      normalizeLocation(location).startsWith('$mastermindWork/thread/');

  static bool isMastermindLaneLocation(String location) =>
      normalizeLocation(location).startsWith('$mastermindWork/lane/');
  static const timer = '/timer';
  static const settings = '/settings';
  static const settingsProfile = '/settings/profile';
  static const settingsAccounts = '/settings/accounts';
  static const settingsOffline = '/settings/offline';
  static const settingsOfflineModule = '/settings/offline/:moduleId';
  static const settingsInternalAccounts = '/settings/infrastructure/accounts';
  static String settingsOfflineModulePath(String moduleId) =>
      '$settingsOffline/${Uri.encodeComponent(moduleId)}';

  /// Central per-app settings. Each app's gear deep-links here.
  static const settingsApps = '/settings/apps';
  static const settingsAppDetail = '/settings/apps/:appId';
  static String settingsAppPath(String appId, {String? focus}) => Uri(
    path: '$settingsApps/$appId',
    queryParameters: focus == null ? null : {'focus': focus},
  ).toString();

  /// Apps whose settings render as a routed Settings sub-screen.
  static const centralAppSettingsIds = {
    'tasks',
    'calendar',
    'finance',
    'timer',
    'assistant',
  };

  /// Central settings location for [appId], or `null` without a sub-screen.
  static String? appSettingsLocation(String? appId) =>
      centralAppSettingsIds.contains(appId) ? settingsAppPath(appId!) : null;

  static const settingsPreferences = '/settings/preferences';
  static const settingsAppearance = '/settings/appearance';
  static const settingsNotifications = '/settings/notifications';
  static const settingsPrivacy = '/settings/privacy';
  static const settingsExperiments = '/settings/experiments';
  static const settingsInfrastructure = '/settings/infrastructure';
  static const settingsFeedback = '/settings/feedback';
  static const settingsAbout = '/settings/about';
  static const settingsWhatsNew = '/settings/whats-new';
  static const settingsReminders = '/settings/reminders';
  static const settingsSession = '/settings/session';
  static const settingsAccountSecurity = '/settings/session/devices';
  static const settingsMfaApproval = '/settings/session/approval';
  static const settingsQrLoginScan = '/settings/session/qr-login-scan';
  static const settingsWorkspace = '/settings/workspace';
  static const settingsWorkspaceSecrets = '/settings/workspace/secrets';
  static const settingsWorkspaceMembers = '/settings/workspace/members';
  static const settingsWorkspaceRoles = '/settings/workspace/roles';
  static const settingsMobileVersions = '/settings/mobile-versions';

  // Detail pages
  static const taskDetail = '/tasks/:taskId';
  static const taskCreate = '/tasks/create';
  static const calendarEventDetail = '/calendar/:eventId';

  static String calendarEventDetailPath(String eventId) =>
      '/calendar/${Uri.encodeComponent(eventId)}';
  static const wallets = '/finance/wallets';
  static const walletDetail = '/finance/wallets/:walletId';
  static const transactions = '/finance/transactions';
  static const transactionDetail = '/finance/transactions/:transactionId';
  static const financeCheckpoints = '/finance/checkpoints';
  static const categories = '/finance/categories';
  static const financeBudgets = '/finance/budgets';
  static const financeDebts = '/finance/debts';
  static const financeAnalytics = '/finance/analytics';
  static const financePromotions = '/finance/promotions';
  static const financeBillSplits = '/finance/bill-splits';

  static String financeBillSplitLocation(
    String splitId, {
    String? participantId,
    bool settlement = false,
  }) => Uri(
    path: financeBillSplits,
    queryParameters: {
      'split': splitId,
      if (participantId != null)
        'participant': participantId
      else if (settlement)
        'settlement': '1',
    },
  ).toString();

  static const financeMore = '/finance/more';
  static const financeManage = '/finance/manage';
  static const financeReports = '/finance/reports';
  static const financeInvoices = '/finance/invoices';
  static const financeRecurring = '/finance/recurring';
  static const inventoryProducts = '/inventory/products';
  static const inventoryProductCreate = '/inventory/products/create';
  static const inventoryProductDetail = '/inventory/products/:productId';
  static const inventorySales = '/inventory/sales';
  static const inventoryManage = '/inventory/manage';
  static const inventoryCatalog = '/inventory/manage/:catalog';
  static const inventorySalesPeriods = '/inventory/sales-periods';
  static String inventoryCatalogPath(String catalog) =>
      '/inventory/manage/$catalog';
  static const inventoryAuditLogs = '/inventory/audit-logs';
  static const inventoryCheckout = '/inventory/checkout';
  static const storefronts = '/inventory/storefronts';
  static const storefrontDetail = '/inventory/storefronts/:storefrontId';
  static const documentDetail = '/documents/:documentId';
  static const timerHistory = '/timer/history';
  static const timerStats = '/timer/stats';
  static const timerRequests = '/timer/requests';
  static const timerManagement = '/timer/management';

  static String transactionDetailsLocation(String transactionId) => Uri(
    path: transactions,
    queryParameters: {'transactionId': transactionId},
  ).toString();

  static String walletDetailPath(String walletId) =>
      '/finance/wallets/$walletId';

  static String financeCheckpointsPath({String? walletId}) => Uri(
    path: financeCheckpoints,
    queryParameters: walletId == null || walletId.isEmpty
        ? null
        : {'walletId': walletId},
  ).toString();

  static String inventoryProductDetailPath(String productId) =>
      '/inventory/products/$productId';

  static String storefrontDetailPath(String storefrontId) =>
      '/inventory/storefronts/$storefrontId';

  static String taskPortfolioProjectPath(String projectId) =>
      '/tasks/portfolio/projects/$projectId';

  static String taskBoardDetailPath(String boardId) => '/tasks/boards/$boardId';

  static bool isTaskBoardDetailLocation(String location) {
    final path = Uri.tryParse(location)?.path ?? location;
    return normalizeLocation(path).startsWith('$taskBoards/');
  }

  static String taskBoardDetailViewPath(String boardId, String view) => Uri(
    path: taskBoardDetailPath(boardId),
    queryParameters: {'view': view},
  ).toString();

  static String documentDetailPath(String documentId) =>
      '/documents/$documentId';

  static String taskBoardTaskDetailPath(String boardId, String taskId) => Uri(
    path: taskBoardDetailPath(boardId),
    queryParameters: {'taskId': taskId},
  ).toString();

  static String timerRequestsPath({String? requestId, String? status}) {
    final queryParameters = <String, String>{
      if (requestId != null && requestId.isNotEmpty) 'requestId': requestId,
      if (status != null && status.isNotEmpty) 'status': status,
    };

    return Uri(
      path: timerRequests,
      queryParameters: queryParameters.isEmpty ? null : queryParameters,
    ).toString();
  }

  static String chatConversationPath(String conversationId) => Uri(
    path: chat,
    queryParameters: {'conversationId': conversationId},
  ).toString();

  static String normalizeLocation(String value) {
    var normalized = value;
    while (normalized.length > 1 && normalized.endsWith('/')) {
      normalized = normalized.substring(0, normalized.length - 1);
    }
    return normalized;
  }

  static String? miniAppRootForLocation(String location) {
    final normalized = normalizeLocation(location);

    if (normalized == mail || normalized.startsWith('$mail/')) return mail;

    if (normalized == tasks || normalized.startsWith('$tasks/')) {
      return tasks;
    }
    if (normalized == habits || normalized.startsWith('$habits/')) {
      return habits;
    }
    if (normalized == finance || normalized.startsWith('$finance/')) {
      return finance;
    }
    if (normalized == chat || normalized.startsWith('$chat/')) {
      return chat;
    }
    if (normalized == education || normalized.startsWith('$education/')) {
      return education;
    }
    if (normalized == inventory || normalized.startsWith('$inventory/')) {
      return inventory;
    }
    if (normalized == drive || normalized.startsWith('$drive/')) {
      return drive;
    }
    if (normalized == documents || normalized.startsWith('$documents/')) {
      return documents;
    }
    if (normalized == legacyNotes) {
      return documents;
    }
    if (normalized == slides || normalized.startsWith('$slides/')) {
      return slides;
    }
    if (normalized == sheets || normalized.startsWith('$sheets/')) {
      return sheets;
    }
    if (normalized == cms || normalized.startsWith('$cms/')) {
      return cms;
    }
    if (normalized == contacts ||
        normalized.startsWith('$contacts/') ||
        normalized == crm ||
        normalized.startsWith('$crm/')) {
      return contacts;
    }
    if (normalized == meet || normalized.startsWith('$meet/')) {
      return meet;
    }
    if (normalized == lumen || normalized.startsWith('$lumen/')) {
      return lumen;
    }
    if (normalized == mastermind || normalized.startsWith('$mastermind/')) {
      return mastermind;
    }
    if (normalized == timer || normalized.startsWith('$timer/')) {
      return timer;
    }
    if (normalized == calendar || normalized.startsWith('$calendar/')) {
      return calendar;
    }
    if (normalized == notifications ||
        normalized.startsWith('$notifications/')) {
      return notifications;
    }

    if (isSettingsHubLocation(normalized)) {
      if (normalized == profileRoot || normalized.startsWith('$profileRoot/')) {
        return profileRoot;
      }
      return settings;
    }

    return null;
  }

  /// Settings and legacy Profile locations belong to the Settings family.
  static bool isSettingsHubLocation(String location) {
    final normalized = normalizeLocation(location);
    return normalized == settings ||
        normalized.startsWith('$settings/') ||
        normalized == profileRoot ||
        normalized.startsWith('$profileRoot/');
  }

  static bool isMiniAppChildLocation(String location) {
    final normalized = normalizeLocation(location);
    final root = miniAppRootForLocation(normalized);
    return root != null && normalized != root;
  }

  static bool isMiniAppRootLocation(String location) {
    final normalized = normalizeLocation(location);
    return miniAppRootForLocation(normalized) == normalized;
  }
}
