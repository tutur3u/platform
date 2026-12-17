import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/office_routes.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/features/apps/app_launch_guard.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/features/calendar/view/calendar_page.dart';
import 'package:mobile/features/chat/view/chat_page.dart';
import 'package:mobile/features/cms/cubit/cms_access_cubit.dart';
import 'package:mobile/features/cms/view/cms_page.dart';
import 'package:mobile/features/crm/view/crm_page.dart';
import 'package:mobile/features/documents/view/documents_page.dart';
import 'package:mobile/features/drive/view/drive_page.dart';
import 'package:mobile/features/education/cubit/education_access_cubit.dart';
import 'package:mobile/features/education/view/education_page.dart';
import 'package:mobile/features/finance/finance_module.dart';
import 'package:mobile/features/habits/cubit/habits_access_cubit.dart';
import 'package:mobile/features/habits/view/habits_page.dart';
import 'package:mobile/features/inventory/cubit/inventory_access_cubit.dart';
import 'package:mobile/features/inventory/view/inventory_page.dart';
import 'package:mobile/features/lumen/lumen_module.dart';
import 'package:mobile/features/mail/mail_module.dart';
import 'package:mobile/features/mastermind/fleet_access/fleet_access_module.dart';
import 'package:mobile/features/mastermind/mastermind_module.dart';
import 'package:mobile/features/meet/view/meet_portal_page.dart';
import 'package:mobile/features/notes/notes_page.dart';
import 'package:mobile/features/office/office_module.dart';
import 'package:mobile/features/settings/view/settings_page.dart';
import 'package:mobile/features/tasks/view/task_list_page.dart';
import 'package:mobile/features/tasks_boards/view/task_boards_page.dart';
import 'package:mobile/features/time_tracker/view/time_tracker_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/l10n/l10n.dart';

class AppRegistry {
  const AppRegistry._();

  static List<GoRoute> get routes => [
    for (final module in allModules)
      GoRoute(
        path: module.route,
        builder: (context, _) => module.pageBuilder(context),
      ),
    GoRoute(
      path: Routes.taskAssigned,
      builder: (context, state) => const TaskListPage(),
    ),
    GoRoute(
      path: Routes.calendarEventDetail,
      builder: (context, state) =>
          CalendarPage(initialEventId: state.pathParameters['eventId']),
    ),
    GoRoute(path: Routes.crm, redirect: (_, _) => Routes.contacts),
    GoRoute(
      path: Routes.legacyNotes,
      redirect: (_, state) => Routes.notesViewLocation(state.uri),
    ),
    GoRoute(
      path: Routes.notes,
      builder: (_, _) => NotesPage(key: notesPageKey),
      onExit: (_, _) async =>
          await notesPageKey.currentState?.savePending() ?? true,
    ),
    ...officeRoutes(),
  ];

  static const Set<String> coreModuleIds = {'tasks', 'calendar', 'finance'};

  static const List<AppModule> allModules = [
    mailModule,
    AppModule(
      id: 'habits',
      route: Routes.habits,
      icon: Icons.repeat_rounded,
      labelBuilder: _labelHabits,
      pageBuilder: _pageHabits,
      miniAppNavItems: _habitsMiniNav,
      isVisible: _showHabitsModule,
    ),
    AppModule(
      id: 'tasks',
      route: Routes.tasks,
      icon: LucideIcons.userCheck,
      labelBuilder: _labelTasks,
      pageBuilder: _pageTasks,
      miniAppNavItems: _tasksMiniNav,
    ),
    AppModule(
      id: 'chat',
      route: Routes.chat,
      icon: LucideIcons.messagesSquare,
      labelBuilder: _labelChat,
      pageBuilder: _pageChat,
      miniAppNavItems: _chatMiniNav,
      isVisible: _showChatModule,
    ),
    AppModule(
      id: 'calendar',
      route: Routes.calendar,
      icon: Icons.calendar_today_outlined,
      labelBuilder: _labelCalendar,
      pageBuilder: _pageCalendar,
      miniAppNavItems: _calendarMiniNav,
    ),
    financeModule,
    AppModule(
      id: 'drive',
      route: Routes.drive,
      icon: Icons.folder_copy_outlined,
      labelBuilder: _labelDrive,
      pageBuilder: _pageDrive,
      miniAppNavItems: _driveMiniNav,
      isVisible: _showDriveModule,
    ),
    AppModule(
      id: 'documents',
      route: Routes.documents,
      icon: Icons.description_outlined,
      labelBuilder: _labelDocuments,
      pageBuilder: _pageDocuments,
      miniAppNavItems: _documentsMiniNav,
      isVisible: _showDocumentsModule,
    ),
    slidesModule,
    sheetsModule,
    AppModule(
      id: 'cms',
      route: Routes.cms,
      icon: Icons.web_stories_outlined,
      labelBuilder: _labelCms,
      pageBuilder: _pageCms,
      miniAppNavItems: _cmsMiniNav,
      isVisible: _showCmsModule,
    ),
    AppModule(
      id: 'education',
      route: Routes.education,
      icon: Icons.school_outlined,
      labelBuilder: _labelEducation,
      pageBuilder: _pageEducation,
      miniAppNavItems: _educationMiniNav,
      isVisible: _showEducationModule,
    ),
    AppModule(
      id: 'crm',
      route: Routes.contacts,
      icon: Icons.badge_outlined,
      labelBuilder: _labelCrm,
      pageBuilder: _pageCrm,
      miniAppNavItems: _crmMiniNav,
      isVisible: _showCrmModule,
    ),
    AppModule(
      id: 'meet',
      route: Routes.meet,
      icon: Icons.video_call_outlined,
      labelBuilder: _labelMeet,
      pageBuilder: _pageMeet,
      miniAppNavItems: _meetMiniNav,
      isVisible: _showMeetModule,
    ),
    AppModule(
      id: 'inventory',
      route: Routes.inventory,
      icon: Icons.inventory_2_outlined,
      labelBuilder: _labelInventory,
      pageBuilder: _pageInventory,
      miniAppNavItems: _inventoryMiniNav,
      isVisible: _showInventoryModule,
    ),
    fleetAccessModule,
    mastermindModule,
    lumenModule,
    AppModule(
      id: 'timer',
      route: Routes.timer,
      icon: Icons.timer_outlined,
      labelBuilder: _labelTimer,
      pageBuilder: _pageTimer,
      miniAppNavItems: _timerMiniNav,
      isVisible: _showTimerModule,
    ),
    AppModule(
      id: 'settings',
      route: Routes.settings,
      icon: Icons.tune_rounded,
      labelBuilder: _labelSettingsHub,
      pageBuilder: _pageSettings,
      miniAppNavItems: _settingsMiniNav,
      isVisible: _hideSettingsModuleFromAppsHub,
    ),
  ];

  // Workspace and You are drill-down rows on the single Settings screen.
  static const List<MiniAppNavItem> _settingsMiniNav = [
    MiniAppNavItem(
      id: 'settings_app',
      route: Routes.settings,
      icon: Icons.tune_rounded,
      labelBuilder: _labelSettingsHub,
    ),
  ];

  static const List<MiniAppNavItem> _tasksMiniNav = [
    MiniAppNavItem(
      id: 'tasks_home',
      route: Routes.tasks,
      icon: LucideIcons.squareKanban,
      labelBuilder: _labelTasks,
    ),
    MiniAppNavItem(
      id: 'tasks_assigned',
      route: Routes.taskAssigned,
      icon: LucideIcons.userCheck,
      labelBuilder: _labelAssignedTasks,
    ),
    MiniAppNavItem(
      id: 'tasks_settings',
      route: Routes.taskSettings,
      icon: LucideIcons.settings,
      labelBuilder: _labelTaskSettings,
    ),
  ];

  static const List<MiniAppNavItem> _chatMiniNav = [
    MiniAppNavItem(
      id: 'chat_home',
      route: Routes.chat,
      icon: LucideIcons.messagesSquare,
      labelBuilder: _labelChat,
    ),
  ];

  static const List<MiniAppNavItem> _habitsMiniNav = [
    MiniAppNavItem(
      id: 'habits_today',
      route: Routes.habits,
      icon: Icons.repeat_rounded,
      labelBuilder: _labelHabitsToday,
    ),
    MiniAppNavItem(
      id: 'habits_activity',
      route: Routes.habitsActivity,
      icon: Icons.history_rounded,
      labelBuilder: _labelHabitsActivity,
    ),
    MiniAppNavItem(
      id: 'habits_library',
      route: Routes.habitsLibrary,
      icon: Icons.auto_awesome_outlined,
      labelBuilder: _labelHabitsLibrary,
    ),
  ];

  static const List<MiniAppNavItem> _calendarMiniNav = [
    MiniAppNavItem(
      id: 'calendar_agenda',
      route: Routes.calendar,
      icon: Icons.view_agenda_outlined,
      labelBuilder: _labelCalendarAgenda,
    ),
  ];

  static const List<MiniAppNavItem> _inventoryMiniNav = [
    MiniAppNavItem(
      id: 'inventory_home',
      route: Routes.inventory,
      icon: Icons.home_outlined,
      labelBuilder: _labelInventoryOverview,
    ),
    MiniAppNavItem(
      id: 'inventory_products',
      route: Routes.inventoryProducts,
      icon: Icons.inventory_2_outlined,
      labelBuilder: _labelInventoryProducts,
    ),
    MiniAppNavItem(
      id: 'inventory_sales',
      route: Routes.inventorySales,
      icon: Icons.point_of_sale_outlined,
      labelBuilder: _labelInventorySales,
    ),
    MiniAppNavItem(
      id: 'inventory_manage',
      route: Routes.inventoryManage,
      icon: Icons.tune_rounded,
      labelBuilder: _labelInventoryManage,
    ),
    MiniAppNavItem(
      id: 'inventory_audit',
      route: Routes.inventoryAuditLogs,
      icon: Icons.history_outlined,
      labelBuilder: _labelInventoryAudit,
    ),
    MiniAppNavItem(
      id: 'inventory_storefront',
      route: Routes.storefronts,
      icon: Icons.storefront_outlined,
      labelBuilder: _labelStorefront,
    ),
  ];

  static const List<MiniAppNavItem> _driveMiniNav = [
    MiniAppNavItem(
      id: 'drive_home',
      route: Routes.drive,
      icon: Icons.folder_copy_outlined,
      labelBuilder: _labelDrive,
    ),
  ];

  static const List<MiniAppNavItem> _documentsMiniNav = [
    MiniAppNavItem(
      id: 'documents_home',
      route: Routes.documents,
      icon: Icons.description_outlined,
      labelBuilder: _labelDocuments,
      isVisible: _showDocumentsView,
    ),
    MiniAppNavItem(
      id: 'notes_home',
      route: Routes.notes,
      icon: Icons.note_alt_outlined,
      labelBuilder: _labelNotes,
      isVisible: notesViewAvailable,
    ),
  ];

  static const List<MiniAppNavItem> _cmsMiniNav = [
    MiniAppNavItem(
      id: 'cms_home',
      route: Routes.cms,
      icon: Icons.web_stories_outlined,
      labelBuilder: _labelCms,
    ),
  ];

  static const List<MiniAppNavItem> _crmMiniNav = [
    MiniAppNavItem(
      id: 'crm_home',
      route: Routes.contacts,
      icon: Icons.badge_outlined,
      labelBuilder: _labelCrm,
    ),
  ];

  static const List<MiniAppNavItem> _meetMiniNav = [
    MiniAppNavItem(
      id: 'meet_home',
      route: Routes.meet,
      icon: Icons.video_call_outlined,
      labelBuilder: _labelMeet,
    ),
  ];

  static const List<MiniAppNavItem> _educationMiniNav = [
    MiniAppNavItem(
      id: 'education_home',
      route: Routes.education,
      icon: Icons.school_outlined,
      labelBuilder: _labelEducation,
    ),
  ];

  static const List<MiniAppNavItem> _timerMiniNav = [
    MiniAppNavItem(
      id: 'timer_home',
      route: Routes.timer,
      icon: Icons.timer_outlined,
      labelBuilder: _labelTimer,
    ),
    MiniAppNavItem(
      id: 'timer_history',
      route: Routes.timerHistory,
      icon: Icons.history,
      labelBuilder: _labelTimerHistory,
    ),
    MiniAppNavItem(
      id: 'timer_stats',
      route: Routes.timerStats,
      icon: Icons.bar_chart_outlined,
      labelBuilder: _labelTimerStats,
    ),
    MiniAppNavItem(
      id: 'timer_requests',
      route: Routes.timerRequests,
      icon: Icons.pending_actions,
      labelBuilder: _timerRequestsTitle,
      isVisible: _showTimerRequestsMiniNav,
    ),
  ];

  static bool _showTimerRequestsMiniNav(BuildContext context) {
    final isPersonalWorkspace = context.select<WorkspaceCubit, bool>(
      (cubit) => cubit.state.currentWorkspace?.personal ?? false,
    );
    return !isPersonalWorkspace;
  }

  static bool _showInventoryModule(
    BuildContext context, {
    bool listen = true,
  }) => _moduleAccessAvailable(context, 'inventory', listen: listen);

  static bool _showDriveModule(BuildContext context, {bool listen = true}) =>
      _moduleAccessAvailable(context, 'drive', listen: listen);

  static bool _showDocumentsModule(
    BuildContext context, {
    bool listen = true,
  }) =>
      _showDocumentsView(context, listen: listen) ||
      notesViewAvailable(context, listen: listen);

  static bool _showDocumentsView(BuildContext context, {bool listen = true}) =>
      _moduleAccessAvailable(context, 'documents', listen: listen);

  static bool _showCmsModule(BuildContext context, {bool listen = true}) =>
      _moduleAccessAvailable(context, 'cms', listen: listen);

  static bool _showEducationModule(
    BuildContext context, {
    bool listen = true,
  }) => _moduleAccessAvailable(context, 'education', listen: listen);

  static bool _showCrmModule(BuildContext context, {bool listen = true}) =>
      _moduleAccessAvailable(context, 'crm', listen: listen);

  static bool _showMeetModule(BuildContext context, {bool listen = true}) =>
      _moduleAccessAvailable(context, 'meet', listen: listen);

  static bool _showChatModule(BuildContext context, {bool listen = true}) =>
      _moduleAccessAvailable(context, 'chat', listen: listen);

  static bool notesViewAvailable(BuildContext context, {bool listen = true}) =>
      _moduleAccessAvailable(context, 'notes', listen: listen);

  static bool _showHabitsModule(BuildContext context, {bool listen = true}) =>
      _moduleAccessAvailable(context, 'habits', listen: listen);

  static bool _showTimerModule(BuildContext context, {bool listen = true}) =>
      _moduleAccessAvailable(context, 'timer', listen: listen);

  static bool _hideSettingsModuleFromAppsHub(
    BuildContext context, {
    bool listen = true,
  }) => false;

  static bool _moduleAccessAvailable(
    BuildContext context,
    String moduleId, {
    required bool listen,
  }) {
    bool allowed<T>(bool Function(T) project) =>
        listen ? context.select<T, bool>(project) : project(context.read<T>());
    if (!allowed<WorkspaceCubit?>(
      (cubit) => workspaceShowsModule(cubit, moduleId),
    )) {
      return false;
    }
    return switch (moduleId) {
      'inventory' => allowed<InventoryAccessCubit?>(
        (cubit) =>
            cubit?.state.status == InventoryAccessStatus.loaded &&
            cubit?.state.enabled == true,
      ),
      'education' => allowed<EducationAccessCubit?>(
        (cubit) =>
            cubit?.state.status == EducationAccessStatus.loaded &&
            cubit?.state.enabled == true,
      ),
      'cms' => allowed<CmsAccessCubit?>(
        (cubit) =>
            cubit?.state.status == CmsAccessStatus.loaded &&
            cubit?.state.enabled == true,
      ),
      'habits' => allowed<HabitsAccessCubit?>(
        (cubit) =>
            cubit?.state.status == HabitsAccessStatus.loaded &&
            cubit?.state.enabled == true,
      ),
      _ => true,
    };
  }

  static List<AppModule> modules(BuildContext context) {
    return allModules
        .where((module) => module.visibleIn(context))
        .toList(growable: false);
  }

  static String canonicalModuleId(String id) =>
      id == 'notes' ? 'documents' : id;

  static AppModule? moduleById(String? id) {
    if (id == null) return null;
    final canonicalId = canonicalModuleId(id);
    for (final module in allModules) {
      if (module.id == canonicalId) return module;
    }
    return null;
  }

  static AppModule? moduleFromLocation(String location) {
    String normalize(String value) {
      var normalized = value;
      while (normalized.length > 1 && normalized.endsWith('/')) {
        normalized = normalized.substring(0, normalized.length - 1);
      }
      return normalized;
    }

    final normalizedLocation = normalize(
      Uri.tryParse(location)?.path ?? location,
    );
    if (normalizedLocation == Routes.legacyNotes) {
      return moduleById('documents');
    }
    if (Routes.isSettingsHubLocation(normalizedLocation)) {
      return moduleById('settings');
    }
    if (normalizedLocation == Routes.crm ||
        normalizedLocation.startsWith('${Routes.crm}/')) {
      return moduleById('crm');
    }
    for (final module in allModules) {
      final normalizedRoute = normalize(module.route);
      if (normalizedLocation == normalizedRoute ||
          normalizedLocation.startsWith('$normalizedRoute/')) {
        return module;
      }
    }
    return null;
  }

  static String _labelTasks(AppLocalizations l10n) => l10n.navTasks;
  static String _labelChat(AppLocalizations l10n) => l10n.chatTitle;
  static String _labelHabits(AppLocalizations l10n) => l10n.navHabits;
  static String _labelHabitsToday(AppLocalizations l10n) =>
      l10n.habitsTodayLabel;
  static String _labelHabitsActivity(AppLocalizations l10n) =>
      l10n.habitsActivityLabel;
  static String _labelHabitsLibrary(AppLocalizations l10n) =>
      l10n.habitsLibraryLabel;
  static String _labelTaskSettings(AppLocalizations l10n) =>
      l10n.taskSettingsDockLabel;
  static String _labelAssignedTasks(AppLocalizations l10n) =>
      l10n.dashboardAssignedToMe;
  static String _labelCalendar(AppLocalizations l10n) => l10n.navCalendar;
  static String _labelCalendarAgenda(AppLocalizations l10n) =>
      l10n.calendarAgendaView;
  static String _labelDrive(AppLocalizations l10n) => l10n.driveTitle;
  static String _labelDocuments(AppLocalizations l10n) => l10n.documentsTitle;
  static String _labelNotes(AppLocalizations l10n) => l10n.notesTitle;
  static String _labelCms(AppLocalizations l10n) => l10n.cmsTitleApp;
  static String _labelEducation(AppLocalizations l10n) => l10n.educationTitle;
  static String _labelCrm(AppLocalizations l10n) => l10n.contactsTitle;
  static String _labelMeet(AppLocalizations l10n) => l10n.meetTitle;
  static String _labelInventory(AppLocalizations l10n) => l10n.inventoryTitle;
  static String _labelInventoryOverview(AppLocalizations l10n) =>
      l10n.inventoryOverviewLabel;
  static String _labelInventoryProducts(AppLocalizations l10n) =>
      l10n.inventoryProductsLabel;
  static String _labelInventorySales(AppLocalizations l10n) =>
      l10n.inventorySalesLabel;
  static String _labelInventoryAudit(AppLocalizations l10n) =>
      l10n.inventoryAuditLabel;
  static String _labelInventoryManage(AppLocalizations l10n) =>
      l10n.inventoryManageLabel;
  static String _labelStorefront(AppLocalizations l10n) => l10n.storefrontTitle;
  static String _labelTimer(AppLocalizations l10n) => l10n.navTimer;
  static String _labelTimerHistory(AppLocalizations l10n) => l10n.timerHistory;
  static String _labelTimerStats(AppLocalizations l10n) => l10n.timerStatsTitle;
  static String _timerRequestsTitle(AppLocalizations l10n) =>
      l10n.timerRequestsTitle;

  static Widget _pageTasks(BuildContext context) => const TaskBoardsPage();
  static Widget _pageChat(BuildContext context) => const ChatPage();
  static Widget _pageHabits(BuildContext context) => const HabitsPage();
  static Widget _pageCalendar(BuildContext context) => const CalendarPage();
  static Widget _pageDrive(BuildContext context) => const DrivePage();
  static Widget _pageDocuments(BuildContext context) => const DocumentsPage();
  static Widget _pageCms(BuildContext context) => const CmsPage();
  static Widget _pageEducation(BuildContext context) => const EducationPage();
  static Widget _pageCrm(BuildContext context) => const CrmPage();
  static Widget _pageMeet(BuildContext context) => const MeetPortalPage();
  static Widget _pageInventory(BuildContext context) => const InventoryPage();
  static Widget _pageTimer(BuildContext context) => const TimeTrackerPage();
  static Widget _pageSettings(BuildContext context) => const SettingsPage();

  static String _labelSettingsHub(AppLocalizations l10n) => l10n.settingsTitle;
}
