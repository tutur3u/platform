import 'dart:async';

import 'package:flutter/material.dart' hide AppBar, Scaffold;
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/cache/cache_context.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/core/config/env.dart';
import 'package:mobile/core/layout/app_page.dart';
import 'package:mobile/core/responsive/breakpoints.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/startup/foreground_refresh.dart';
import 'package:mobile/core/ui/ui.dart'
    show AppSheetAction, showAppActionSheet, showAppConfirmDialog;
import 'package:mobile/core/utils/timezone.dart';
import 'package:mobile/core/validation/uuid.dart';
import 'package:mobile/data/models/calendar_event.dart';
import 'package:mobile/data/models/calendar_recurrence.dart';
import 'package:mobile/data/models/google_calendar_color.dart';
import 'package:mobile/data/repositories/calendar_repository.dart';
import 'package:mobile/data/repositories/calendar_series_repository.dart';
import 'package:mobile/features/calendar/cubit/calendar_cubit.dart';
import 'package:mobile/features/calendar/cubit/calendar_series_cubit.dart';
import 'package:mobile/features/calendar/utils/calendar_date_time.dart';
import 'package:mobile/features/calendar/utils/calendar_event_draft.dart';
import 'package:mobile/features/calendar/utils/calendar_recurrence_draft.dart';
import 'package:mobile/features/calendar/view/calendar_timezone_listener.dart';
import 'package:mobile/features/calendar/widgets/agenda_view.dart';
import 'package:mobile/features/calendar/widgets/calendar_connections_sheet.dart';
import 'package:mobile/features/calendar/widgets/calendar_day_panel.dart';
import 'package:mobile/features/calendar/widgets/calendar_mini_month.dart';
import 'package:mobile/features/calendar/widgets/calendar_minute_clock.dart';
import 'package:mobile/features/calendar/widgets/calendar_search_results.dart';
import 'package:mobile/features/calendar/widgets/calendar_zoom_sheet.dart';
import 'package:mobile/features/calendar/widgets/event_detail_sheet.dart';
import 'package:mobile/features/calendar/widgets/event_form_sheet.dart';
import 'package:mobile/features/calendar/widgets/event_guests_panel.dart';
import 'package:mobile/features/calendar/widgets/event_recurrence_rows.dart';
import 'package:mobile/features/calendar/widgets/month_strip.dart';
import 'package:mobile/features/calendar/widgets/month_view.dart';
import 'package:mobile/features/calendar/widgets/multi_day_schedule_view.dart';
import 'package:mobile/features/calendar/widgets/recurrence_pattern_sheet.dart';
import 'package:mobile/features/calendar/widgets/three_day_view.dart';
import 'package:mobile/features/calendar/widgets/week_view.dart';
import 'package:mobile/features/calendar/widgets/year_view.dart';
import 'package:mobile/features/settings/cubit/calendar_settings_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/nova_loading_indicator.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

part 'calendar_page_actions.dart';
part 'calendar_page_reselect.dart';
part 'calendar_page_series_actions.dart';
part 'calendar_page_views.dart';
part 'calendar_zoom_page.dart';

CalendarViewMode _defaultCalendarMode(BuildContext context) =>
    MediaQuery.sizeOf(context).width >= Breakpoints.mediumMin
    ? CalendarViewMode.week
    : CalendarViewMode.threeDays;

class CalendarPage extends StatelessWidget {
  const CalendarPage({
    super.key,
    this.initialEventId,
    this.repositoryFactory,
    this.seriesRepositoryFactory,
    this.cacheStore,
  });

  final String? initialEventId;
  final CalendarRepository Function()? repositoryFactory;
  final CalendarSeriesRepository Function()? seriesRepositoryFactory;
  final CacheStore? cacheStore;

  @override
  Widget build(BuildContext context) {
    final defaultMode = _defaultCalendarMode(context);
    return MultiBlocProvider(
      providers: [
        BlocProvider(
          create: (_) =>
              CalendarSeriesCubit(repository: seriesRepositoryFactory?.call()),
        ),
        BlocProvider(
          create: (context) {
            final wsId = context
                .read<WorkspaceCubit>()
                .state
                .currentWorkspace
                ?.id;
            final cubit = CalendarCubit(
              calendarRepository:
                  repositoryFactory?.call() ?? CalendarRepository(),
              cacheStore: cacheStore,
              defaultViewMode: defaultMode,
              initialState: wsId != null
                  ? CalendarCubit.cachedStateForWorkspace(wsId)
                  : null,
            )..setTimezone(calendarZone(context));
            if (wsId != null) {
              unawaited(cubit.loadEvents(wsId, forceRefresh: true));
            }
            return cubit;
          },
        ),
      ],
      child: CalendarMinuteClock(
        child: _CalendarView(
          initialEventId: initialEventId,
          repositoryFactory: repositoryFactory,
        ),
      ),
    );
  }
}

class _CalendarView extends StatefulWidget {
  const _CalendarView({this.initialEventId, this.repositoryFactory});

  final String? initialEventId;
  final CalendarRepository Function()? repositoryFactory;

  @override
  State<_CalendarView> createState() => _CalendarViewState();
}

class _CalendarViewState extends State<_CalendarView> {
  late final AppLifecycleListener _lifecycle;
  final _search = TextEditingController();
  bool _searching = false;
  int _resetGeneration = 0;

  void _closeSearch() {
    _search.clear();
    setState(() => _searching = false);
  }

  void _advanceResetGeneration() => setState(() => _resetGeneration++);

  @override
  void initState() {
    super.initState();
    _scheduleInitialEventOpen();
    _lifecycle = AppLifecycleListener(
      onResume: () => ForegroundRefresh.request(this, () {
        if (!mounted) return;
        final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
        final cubit = context.read<CalendarCubit>();
        if (wsId != null && !cubit.state.isRefreshing) {
          unawaited(cubit.loadEvents(wsId, forceRefresh: true));
          unawaited(context.read<CalendarSeriesCubit>().reload());
        }
      }),
    );
  }

  @override
  void didUpdateWidget(covariant _CalendarView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialEventId != widget.initialEventId) {
      _scheduleInitialEventOpen();
    }
  }

  void _scheduleInitialEventOpen() {
    final eventId = widget.initialEventId;
    if (eventId == null || eventId.isEmpty) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && widget.initialEventId == eventId) {
        unawaited(_openInitialEvent(eventId));
      }
    });
  }

  Future<void> _openInitialEvent(String eventId) async {
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId == null) return;
    final actor = currentCacheUserId();
    final repository = widget.repositoryFactory?.call() ?? CalendarRepository();
    CalendarEvent? event;
    try {
      event = await repository.getEventById(wsId, eventId);
    } on Exception {
      // The calendar remains usable if the event cannot be loaded.
    } finally {
      repository.dispose();
    }
    if (!mounted ||
        widget.initialEventId != eventId ||
        context.read<WorkspaceCubit>().state.currentWorkspace?.id != wsId ||
        currentCacheUserId() != actor) {
      return;
    }
    if (event == null) {
      shad.showToast(
        context: Navigator.of(context, rootNavigator: true).context,
        builder: (context, overlay) => shad.SurfaceCard(
          child: Text(context.l10n.calendarEventUnavailable),
        ),
      );
      context.go(Routes.calendar);
      return;
    }
    if (event.startAt case final startAt?) {
      final cubit = context.read<CalendarCubit>()
        ..selectDate(
          calendarWallDate(
            startAt,
            context.read<CalendarCubit>().state.timezone,
          ),
        );
      unawaited(cubit.ensureRangeLoaded(wsId, startAt));
    }
    await _showEventDetail(
      context,
      calendarProjectEvent(event, context.read<CalendarCubit>().state.timezone),
      sourceEvent: event,
    );
    if (mounted && widget.initialEventId == eventId) {
      context.go(Routes.calendar);
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    context.read<CalendarCubit>().updateDefaultView(
      _defaultCalendarMode(context),
    );
  }

  @override
  void dispose() {
    _search.dispose();
    _lifecycle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final calSettings = context.watch<CalendarSettingsCubit>().state;
    final locale = Localizations.localeOf(context);
    final firstDayOfWeek = calSettings.resolvedFirstDayIndex(
      locale.languageCode,
    );

    return shad.Scaffold(
      child: Stack(
        children: [
          BlocBuilder<CalendarCubit, CalendarState>(
            buildWhen: (prev, curr) => prev.viewMode != curr.viewMode,
            builder: (context, state) {
              return ShellMiniNav(
                ownerId: 'calendar-view-modes',
                locations: {
                  Routes.calendar,
                  if (widget.initialEventId case final eventId?)
                    Routes.calendarEventDetailPath(eventId),
                },
                deepLinkBackRoute: Routes.apps,
                items: [
                  ShellMiniNavItemSpec(
                    id: 'back',
                    icon: Icons.chevron_left,
                    label: l10n.navBack,
                    callbackToken: 'back',
                    onPressed: () => context.go(Routes.apps),
                  ),
                  _buildMiniNavItem(
                    context,
                    id: 'agenda',
                    label: l10n.calendarAgendaView,
                    icon: Icons.view_agenda_outlined,
                    selected: state.viewMode == CalendarViewMode.agenda,
                    mode: CalendarViewMode.agenda,
                  ),
                  _buildMiniNavItem(
                    context,
                    id: 'calendar',
                    label: l10n.calendarTitle,
                    icon: Icons.calendar_view_month,
                    selected: _isCalendarTabSelected(state.viewMode),
                    mode: _calendarTabModeFor(state.viewMode),
                  ),
                  _buildMiniNavItem(
                    context,
                    id: 'year',
                    label: l10n.calendarYearView,
                    icon: Icons.calendar_month_outlined,
                    selected: state.viewMode == CalendarViewMode.year,
                    mode: CalendarViewMode.year,
                  ),
                ],
              );
            },
          ),
          BlocBuilder<CalendarCubit, CalendarState>(
            buildWhen: (prev, curr) =>
                prev.viewMode != curr.viewMode ||
                prev.status != curr.status ||
                prev.events.length != curr.events.length,
            builder: (context, state) {
              final wsId = context
                  .read<WorkspaceCubit>()
                  .state
                  .currentWorkspace
                  ?.id;
              return ShellChromeActions(
                ownerId: 'calendar-root',
                onResetSection: () => unawaited(
                  context.read<CalendarCubit>().setViewMode(
                    _defaultCalendarMode(context),
                  ),
                ),
                locations: {
                  Routes.calendar,
                  if (widget.initialEventId case final eventId?)
                    Routes.calendarEventDetailPath(eventId),
                },
                actions: [
                  ShellActionSpec.search(
                    id: 'calendar-search',
                    active: _searching,
                    controller: _search,
                    searchHint: l10n.calendarSearchEvents,
                    tooltip: l10n.calendarSearchEvents,
                    onPressed: _searching
                        ? _closeSearch
                        : () => setState(() => _searching = true),
                    onCloseSearch: _closeSearch,
                    onSearchChanged: (_) => setState(() {}),
                  ),
                  ShellActionSpec(
                    id: 'calendar-create',
                    inDock: true,
                    icon: Icons.add,
                    tooltip: l10n.calendarNewEvent,
                    enabled: wsId != null && wsId.isNotEmpty,
                    onPressed: () => _createEvent(context),
                  ),
                  if (_isCalendarTabSelected(state.viewMode))
                    ShellActionSpec(
                      id: 'calendar-view-selector',
                      icon: Icons.arrow_drop_down_circle_outlined,
                      tooltip: _calendarModeLabel(context, state.viewMode),
                      callbackToken: 'calendar-view-${state.viewMode.name}',
                      onPressed: () => _showCalendarModeMenu(context, state),
                      highlighted: true,
                    ),
                  if ([
                    CalendarViewMode.day,
                    CalendarViewMode.threeDays,
                    CalendarViewMode.week,
                  ].contains(state.viewMode))
                    ShellActionSpec(
                      id: 'calendar-zoom',
                      icon: Icons.zoom_in,
                      tooltip: l10n.calendarTimelineZoom,
                      callbackToken: 'calendar-zoom-${state.timelineZoom}',
                      onPressed: () => showCalendarZoomSheet(
                        context,
                        zoom: state.timelineZoom,
                        onChanged: _zoomHandler(context),
                      ),
                    ),
                  if (Env.isCalendarIntegrationsEnabled)
                    ShellActionSpec(
                      id: 'calendar-connections',
                      icon: Icons.sync_alt,
                      tooltip: l10n.calendarConnectionsTitle,
                      enabled: wsId != null && wsId.isNotEmpty,
                      onPressed: () {
                        if (wsId == null || wsId.isEmpty) {
                          return;
                        }
                        unawaited(
                          showCalendarConnectionsSheet(context, wsId: wsId),
                        );
                      },
                    ),
                  ShellActionSpec(
                    id: 'calendar-today',
                    icon: Icons.today,
                    tooltip: l10n.calendarToday,
                    enabled: wsId != null && wsId.isNotEmpty,
                    onPressed: () => _resetCurrentCalendarView(context),
                  ),
                ],
              );
            },
          ),
          BlocListener<WorkspaceCubit, WorkspaceState>(
            listenWhen: (prev, curr) =>
                prev.currentWorkspace?.id != curr.currentWorkspace?.id,
            listener: (context, state) {
              if (_searching) _closeSearch();
              final wsId = state.currentWorkspace?.id;
              if (wsId != null) {
                unawaited(context.read<CalendarCubit>().loadEvents(wsId));
              }
            },
            child: CalendarTimezoneListener(
              child: MultiBlocListener(
                listeners: [
                  BlocListener<CalendarCubit, CalendarState>(
                    listenWhen: (prev, curr) =>
                        prev.fetchedRange != curr.fetchedRange ||
                        prev.timezone != curr.timezone,
                    listener: (context, _) => _loadSeries(context),
                  ),
                  BlocListener<CalendarSeriesCubit, CalendarSeriesState>(
                    listenWhen: (prev, curr) =>
                        prev.generation != curr.generation &&
                        curr.loadFailure != null &&
                        curr.loadFailure != CalendarSeriesFailure.offline,
                    listener: (context, state) => _seriesToast(
                      context,
                      context.l10n.calendarRecurrenceLoadFailed,
                    ),
                  ),
                ],
                child: BlocConsumer<CalendarCubit, CalendarState>(
                  listenWhen: (previous, current) =>
                      current.error != null && previous.error != current.error,
                  listener: (context, state) {
                    shad.showToast(
                      context: Navigator.of(
                        context,
                        rootNavigator: true,
                      ).context,
                      builder: (context, overlay) =>
                          shad.SurfaceCard(child: Text(state.error!)),
                    );
                  },
                  builder: (context, state) {
                    if (state.status == CalendarStatus.loading &&
                        !state.isRefreshing &&
                        state.events.isEmpty) {
                      return const AppLoadingIndicator.page();
                    }

                    if (state.status == CalendarStatus.error &&
                        state.events.isEmpty) {
                      return NovaRefreshIndicator.state(
                        onRefresh: () => _reload(context, retainError: true),
                        child: _ErrorView(error: state.error),
                      );
                    }

                    return AppPageBody.fullBleed(
                      consumeBottomClearance: false,
                      child: NovaRefreshIndicator(
                        onRefresh: () => _reload(context, retainError: true),
                        child: LayoutBuilder(
                          builder: (context, constraints) =>
                              BlocBuilder<
                                CalendarSeriesCubit,
                                CalendarSeriesState
                              >(
                                builder: (context, _) => _buildCalendarBody(
                                  context,
                                  state.copyWith(
                                    events: context
                                        .read<CalendarSeriesCubit>()
                                        .mergeInto(state.events),
                                  ),
                                  firstDayOfWeek,
                                  constraints.maxHeight,
                                ),
                              ),
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _navigateDays(BuildContext context, int delta) {
    final cubit = context.read<CalendarCubit>()..navigateDay(delta);
    final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
    if (wsId != null) {
      unawaited(
        cubit.ensureRangeLoaded(wsId, cubit.state.effectiveSelectedDate),
      );
    }
  }

  void _showCalendarModeMenu(BuildContext context, CalendarState state) {
    final currentMode = _calendarTabModeFor(state.viewMode);
    shad.showDropdown<void>(
      context: context,
      builder: (builderContext) {
        return shad.DropdownMenu(
          children: [
            _buildCalendarModeButton(
              context,
              currentMode: currentMode,
              mode: CalendarViewMode.day,
              label: builderContext.l10n.calendarDayView,
            ),
            _buildCalendarModeButton(
              context,
              currentMode: currentMode,
              mode: CalendarViewMode.threeDays,
              label: builderContext.l10n.calendarThreeDayView,
            ),
            _buildCalendarModeButton(
              context,
              currentMode: currentMode,
              mode: CalendarViewMode.week,
              label: builderContext.l10n.calendarWeekView,
            ),
            _buildCalendarModeButton(
              context,
              currentMode: currentMode,
              mode: CalendarViewMode.month,
              label: builderContext.l10n.calendarMonthView,
            ),
          ],
        );
      },
    );
  }

  shad.MenuButton _buildCalendarModeButton(
    BuildContext rootContext, {
    required CalendarViewMode currentMode,
    required CalendarViewMode mode,
    required String label,
  }) {
    return shad.MenuButton(
      leading: currentMode == mode
          ? const Icon(Icons.check, size: 16)
          : const SizedBox(width: 16, height: 16),
      onPressed: (menuContext) {
        final cubit = rootContext.read<CalendarCubit>();
        unawaited(cubit.setViewMode(mode));
        final wsId = rootContext
            .read<WorkspaceCubit>()
            .state
            .currentWorkspace
            ?.id;
        if (wsId != null) {
          unawaited(
            cubit.ensureRangeLoaded(wsId, cubit.state.effectiveSelectedDate),
          );
        }
      },
      child: Text(label),
    );
  }

  bool _isCalendarTabSelected(CalendarViewMode mode) {
    return mode == CalendarViewMode.day ||
        mode == CalendarViewMode.threeDays ||
        mode == CalendarViewMode.week ||
        mode == CalendarViewMode.month;
  }

  CalendarViewMode _calendarTabModeFor(CalendarViewMode mode) {
    if (_isCalendarTabSelected(mode)) {
      return mode;
    }
    return _defaultCalendarMode(context);
  }

  String _calendarModeLabel(BuildContext context, CalendarViewMode mode) {
    final l10n = context.l10n;
    return switch (_calendarTabModeFor(mode)) {
      CalendarViewMode.day => l10n.calendarDayView,
      CalendarViewMode.threeDays => l10n.calendarThreeDayView,
      CalendarViewMode.week => l10n.calendarWeekView,
      CalendarViewMode.month => l10n.calendarMonthView,
      CalendarViewMode.agenda ||
      CalendarViewMode.year => l10n.calendarThreeDayView,
    };
  }
}

class _ErrorView extends StatelessWidget {
  const _ErrorView({this.error});

  final String? error;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;

    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            Icons.error_outline,
            size: 48,
            color: Theme.of(context).colorScheme.error,
          ),
          const SizedBox(height: 16),
          Text(error ?? l10n.calendarTitle, textAlign: TextAlign.center),
          const SizedBox(height: 16),
          FilledButton.tonal(
            onPressed: () => _reload(context),
            child: Text(l10n.commonRetry),
          ),
        ],
      ),
    );
  }
}

Future<void> _reload(BuildContext context, {bool retainError = false}) async {
  final wsId = context.read<WorkspaceCubit>().state.currentWorkspace?.id;
  if (wsId != null) {
    final series = context.read<CalendarSeriesCubit>();
    await Future.wait([
      context.read<CalendarCubit>().loadEvents(
        wsId,
        forceRefresh: true,
        retainError: retainError,
      ),
      series.reload(),
    ]);
  }
}
