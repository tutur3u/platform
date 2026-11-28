import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/kit/app_section_header.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/notifications/widgets/notifications_relative_time.dart';
import 'package:mobile/features/profile/personal_profile_workspace.dart';
import 'package:mobile/features/profile/profile_timeline_access.dart';
import 'package:mobile/features/profile/profile_timeline_repository.dart';
import 'package:mobile/features/profile/view/profile_timeline_filter.dart';
import 'package:mobile/features/profile/view/profile_timeline_grouping.dart';
import 'package:mobile/features/profile/view/profile_timeline_view.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/nova_refresh_indicator.dart';

/// Loads the signed-in user's personal activity and shows it in a
/// [ProfileTimelineView]. Activity is read only from the verified personal
/// workspace; a revoked session clears what was shown.
class ProfileTimelineSection extends StatefulWidget {
  const ProfileTimelineSection({
    this.replayToken = 0,
    this.previewLimit,
    this.repository,
    this.cacheUserId,
    this.contentTopPadding = 0,
    this.horizontalPadding = EdgeInsets.zero,
    this.filter = const ProfileTimelineFilter(),
    this.onFilterChanged,
    this.now,
    super.key,
  });

  final int replayToken;
  final int? previewLimit;
  final String? Function()? cacheUserId;
  final double contentTopPadding;

  /// Page gutters applied inside the timeline's own scroll view, so the
  /// scrollable stays full width.
  final EdgeInsets horizontalPadding;
  final ProfileTimelineFilter filter;
  final ValueChanged<ProfileTimelineFilter>? onFilterChanged;
  final ProfileTimelineRepository? repository;

  /// The current time for day labels; tests pin it.
  final DateTime? now;

  @override
  ProfileTimelineSectionState createState() => ProfileTimelineSectionState();
}

class ProfileTimelineSectionState extends State<ProfileTimelineSection> {
  late final ProfileTimelineRepository _repository =
      widget.repository ?? ProfileTimelineRepository();
  List<ProfileTimelineItem>? _items;
  String? _scope;
  int _request = 0;
  bool _failed = false;

  /// Access was refused, so retrying cannot help.
  bool _denied = false;
  bool _partial = false;
  bool _limited = false;
  bool _refreshing = false;
  Future<void>? _refreshFuture;
  bool _failureReported = false;
  bool _loadingMore = false;
  bool _pagingPaused = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final userId = context.watch<AuthCubit>().state.user?.id;
    final workspaces = context.watch<WorkspaceCubit?>();
    final workspaceId = workspaces == null
        ? null
        : verifiedPersonalProfileWorkspace(
            userId: userId,
            cacheUserId: (widget.cacheUserId ?? currentPersonalProfileUserId)(),
            workspaces: workspaces,
          )?.id;
    final scope = userId == null || workspaceId == null
        ? null
        : '$userId:$workspaceId';
    if (scope == _scope) return;
    _scope = scope;
    _items = null;
    _failed = false;
    _denied = false;
    _partial = false;
    _limited = false;
    _refreshing = false;
    _request++;
    _failureReported = false;
    _loadingMore = false;
    _pagingPaused = false;
    if (userId != null && workspaceId != null) {
      unawaited(_load(workspaceId, userId));
    }
  }

  @override
  void didUpdateWidget(covariant ProfileTimelineSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.replayToken == oldWidget.replayToken || _scope == null) return;
    final userId = context.read<AuthCubit>().state.user?.id;
    final workspaceId = verifiedPersonalProfileWorkspace(
      userId: userId,
      cacheUserId: (widget.cacheUserId ?? currentPersonalProfileUserId)(),
      workspaces: context.read<WorkspaceCubit>(),
    )?.id;
    if (userId != null && workspaceId != null) {
      unawaited(_load(workspaceId, userId));
    }
  }

  Future<void> _load(String workspaceId, String userId) {
    final existing = _refreshFuture;
    if (_refreshing && existing != null) return existing;
    late final Future<void> running;
    running = _loadSnapshot(workspaceId, userId).whenComplete(() {
      if (identical(_refreshFuture, running)) _refreshFuture = null;
    });
    _refreshFuture = running;
    return running;
  }

  Future<void> _loadSnapshot(String workspaceId, String userId) async {
    final request = ++_request;
    final immediate = _repository.peek(workspaceId, userId);
    setState(() {
      if (_items == null && immediate != null) {
        _items = immediate.items;
        _partial = immediate.partial;
        _limited = immediate.limited;
      }
      _refreshing = true;
      _loadingMore = false;
      _pagingPaused = false;
    });
    try {
      ProfileTimelineSnapshot? cached;
      try {
        cached = await _repository.cached(workspaceId, userId);
      } on Object {
        // A stale or unreadable local snapshot must not block revalidation.
      }
      if (mounted && request == _request && cached != null) {
        setState(() {
          _items = cached!.items;
          _partial = cached.partial;
          _limited = cached.limited;
        });
      }
      if (!mounted || request != _request) return;
      final fresh = await _repository.refresh(workspaceId, userId);
      if (mounted && request == _request) {
        setState(() {
          _items = fresh.items;
          _partial = fresh.partial;
          _limited = fresh.limited;
          _failed = false;
          _denied = false;
        });
        if (fresh.partial) {
          _reportFailure(request);
        } else {
          _failureReported = false;
        }
      }
    } on ApiException catch (error) {
      if (mounted && request == _request) {
        setState(() {
          _failed = true;
          if (timelineAccessDenied(error)) {
            _denied = true;
            _items = null;
            _partial = false;
            _limited = false;
            _pagingPaused = true;
          }
        });
        _reportFailure(request);
      }
    } on Exception {
      if (mounted && request == _request) {
        setState(() => _failed = true);
        _reportFailure(request);
      }
    } finally {
      if (mounted && request == _request) setState(() => _refreshing = false);
    }
  }

  Future<void> _loadMore() async {
    if (_refreshing || _loadingMore || _pagingPaused) return;
    final userId = context.read<AuthCubit>().state.user?.id;
    final ws = verifiedPersonalProfileWorkspace(
      userId: userId,
      cacheUserId: (widget.cacheUserId ?? currentPersonalProfileUserId)(),
      workspaces: context.read<WorkspaceCubit>(),
    )?.id;
    if (userId == null || ws == null || _scope != '$userId:$ws') return;
    final page = _repository.nextPage(ws, userId);
    if (page == null) return;
    final request = _request;
    setState(() => _loadingMore = true);
    try {
      final fresh = await _repository.loadMore(ws, userId, page);
      if (!mounted || request != _request) return;
      setState(() {
        _items = {
          for (final item in [...?_items, ...fresh.items])
            '${item.type}:${item.id}': item,
        }.values.toList();
        _limited = fresh.limited;
      });
    } on ApiException catch (error) {
      if (mounted && request == _request) {
        setState(() {
          _pagingPaused = true;
          if (timelineAccessDenied(error)) {
            _denied = true;
            _items = null;
            _failed = true;
            _partial = false;
            _limited = false;
          }
        });
        _reportFailure(request);
      }
    } on Exception {
      if (mounted && request == _request) {
        setState(() => _pagingPaused = true);
        _reportFailure(request);
      }
    } finally {
      if (mounted && request == _request) setState(() => _loadingMore = false);
    }
  }

  void _reportFailure(int request) {
    final unavailable = _failed || (_items?.isEmpty ?? true);
    if (_failureReported) return;
    _failureReported = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || request != _request) return;
      showAppToast(
        context,
        message: unavailable
            ? context.l10n.profileTimelineUnavailable
            : context.l10n.profileTimelinePartial,
      );
    });
  }

  @override
  void dispose() {
    _request++;
    _repository.dispose();
    super.dispose();
  }

  void _open(ProfileTimelineItem item) => unawaited(_openPersonal(item));

  Future<void> _openPersonal(ProfileTimelineItem item) async {
    final userId = context.read<AuthCubit>().state.user?.id;
    final workspaces = context.read<WorkspaceCubit>();
    final workspace = verifiedPersonalProfileWorkspace(
      userId: userId,
      cacheUserId: (widget.cacheUserId ?? currentPersonalProfileUserId)(),
      workspaces: workspaces,
    );
    if (workspace == null || _scope != '$userId:${workspace.id}') return;
    if (workspaces.state.currentWorkspace?.id != workspace.id) {
      await workspaces.selectWorkspace(workspace);
    }
    if (!mounted ||
        _scope != '$userId:${workspace.id}' ||
        context.read<AuthCubit>().state.user?.id != userId ||
        (widget.cacheUserId ?? currentPersonalProfileUserId)() != userId ||
        verifiedPersonalProfileWorkspace(
              userId: userId,
              cacheUserId:
                  (widget.cacheUserId ?? currentPersonalProfileUserId)(),
              workspaces: workspaces,
            )?.id !=
            workspace.id) {
      return;
    }
    final path = switch (item.type) {
      'task' =>
        item.boardId == null
            ? Routes.taskBoards
            : Routes.taskBoardTaskDetailPath(item.boardId!, item.id),
      'transaction' => Uri(
        path: Routes.transactions,
        queryParameters: {'transactionId': item.id},
      ).toString(),
      'note' => Routes.noteDetailPath(item.id),
      'calendar' => Routes.calendarEventDetailPath(item.id),
      _ => Routes.profileRoot,
    };
    unawaited(context.push<void>(path));
  }

  Future<void> refresh() => _reload();

  Future<void> _reload() async {
    if (_scope == null) return;
    final userId = context.read<AuthCubit>().state.user?.id;
    final workspaceId = verifiedPersonalProfileWorkspace(
      userId: userId,
      cacheUserId: (widget.cacheUserId ?? currentPersonalProfileUserId)(),
      workspaces: context.read<WorkspaceCubit>(),
    )?.id;
    if (userId != null && workspaceId != null) {
      await _load(workspaceId, userId);
    }
  }

  bool get _hasMore {
    final scope = _scope;
    if (scope == null || _pagingPaused || _partial) return false;
    final separator = scope.indexOf(':');
    return _repository.nextPage(
          scope.substring(separator + 1),
          scope.substring(0, separator),
        ) !=
        null;
  }

  @override
  Widget build(BuildContext context) {
    if (widget.previewLimit case final limit?) {
      return _buildPreview(context, limit);
    }
    if (_scope == null) {
      return Padding(
        padding: widget.horizontalPadding.copyWith(
          top: widget.contentTopPadding,
          bottom: 0,
        ),
        child: AppStateMessage(
          icon: LucideIcons.lock,
          title: context.l10n.profileTimelineUnavailable,
        ),
      );
    }
    final items = _items;
    return NovaRefreshIndicator(
      onRefresh: _reload,
      child: ProfileTimelineView(
        key: ValueKey(_scope),
        items: items ?? const [],
        filter: widget.filter,
        onFilterChanged: widget.onFilterChanged,
        contentTopPadding: widget.contentTopPadding,
        horizontalPadding: widget.horizontalPadding,
        now: widget.now,
        loading:
            (items == null && !_failed) ||
            (_refreshing && (items?.isEmpty ?? false)),
        loadingMore: _loadingMore,
        hasMore: _hasMore,
        onLoadMore: _pagingPaused || _partial
            ? null
            : () => unawaited(_loadMore()),
        onRetry: _denied ? null : () => unawaited(_reload()),
        availability:
            _failed ||
                items == null ||
                (items.isEmpty && (_partial || _limited))
            ? ProfileTimelineAvailability.unavailable
            : _partial
            ? ProfileTimelineAvailability.partial
            : ProfileTimelineAvailability.complete,
        onOpen: _open,
      ),
    );
  }

  Widget _buildPreview(BuildContext context, int limit) {
    final l10n = context.l10n;
    final items = groupProfileTimelineDays(
      _items ?? const [],
    ).values.expand((day) => day).take(limit);
    final unavailable =
        _scope == null || _failed || (items.isEmpty && (_partial || _limited));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AppSectionHeader(
          title: l10n.profileTimelineTitle,
          actionLabel: _scope == null ? null : l10n.homeSeeAll,
          onAction: _scope == null
              ? null
              : () => unawaited(context.push<void>(Routes.timeline)),
        ),
        AppGroupedCard(
          children: [
            if (_items == null && !unavailable)
              const AppSkeletonRows()
            else if (items.isEmpty)
              AppStateMessage.inline(
                icon: LucideIcons.history,
                title: unavailable
                    ? l10n.profileTimelineUnavailable
                    : l10n.profileTimelineEmpty,
                actionLabel: _scope != null && !_denied && unavailable
                    ? l10n.commonRetry
                    : null,
                onAction: _scope != null && !_denied && unavailable
                    ? _reload
                    : null,
              )
            else ...[
              // Dense rows: the icon names the source, so the title keeps
              // one line and the time sits at the end.
              for (final item in items)
                Builder(
                  builder: (context) {
                    final kind = item.kindLabel(context);
                    final title = item.trimmedTitle ?? kind;
                    final time = formatNotificationRelativeTime(
                      context,
                      item.createdAt,
                      now: widget.now,
                    );
                    return AppGroupedRow(
                      key: ValueKey((item.type, item.id)),
                      leading: Icon(item.kindIcon, size: 20),
                      title: Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: Text(
                        time,
                        style: const TextStyle(
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                      ),
                      semanticLabel: [
                        title,
                        if (title != kind) kind,
                        time,
                      ].join(', '),
                      onTap: item.canOpen ? () => _open(item) : null,
                    );
                  },
                ),
              if (_partial)
                AppStateMessage.inline(
                  icon: LucideIcons.cloudOff,
                  title: l10n.profileTimelinePartial,
                  actionLabel: l10n.commonRetry,
                  onAction: _reload,
                ),
            ],
          ],
        ),
      ],
    );
  }
}
