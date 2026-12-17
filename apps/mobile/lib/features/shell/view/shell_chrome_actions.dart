import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/interaction/app_haptics.dart';
import 'package:mobile/core/responsive/adaptive_sheet.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/notifications/widgets/notifications_action_button.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/view/shell_chrome_style.dart';
import 'package:mobile/features/shell/view/shell_top_bar_button.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/app_dialog_scaffold.dart';
import 'package:mobile/widgets/nova_loading_indicator.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

/// Home's account activity shortcut belongs in the account menu when the
/// shell has a sidebar.
bool isShellSidebarAction(ShellActionSpec action) =>
    action.id == 'home-timeline';

class ShellChromeActions extends StatefulWidget {
  const ShellChromeActions({
    required this.ownerId,
    required this.locations,
    this.actions = const [],
    this.immersive = false,
    this.hidesDock = false,
    this.onBack,
    this.onResetSection,
    this.actionGroup,
    super.key,
  });

  final bool immersive;

  /// Removes the dock while the page shows its own bar of commands.
  final bool hidesDock;

  /// Replaces the dock's navigation pill and page action while this widget
  /// is mounted; the previous dock returns when it is disposed.
  final ShellDockActionGroup? actionGroup;
  final String ownerId;
  final Set<String> locations;
  final List<ShellActionSpec> actions;
  final Future<void> Function()? onBack;
  final VoidCallback? onResetSection;

  @override
  State<ShellChromeActions> createState() => _ShellChromeActionsState();
}

class _ShellChromeActionsState extends State<ShellChromeActions> {
  ShellChromeActionsCubit? _cubit;
  late final String _registrationId =
      '${widget.ownerId}#${identityHashCode(this)}';

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final nextCubit = _lookupShellChromeActionsCubit(context);
    if (_cubit != nextCubit) {
      _cubit?.unregister(_registrationId);
      _cubit = nextCubit;
    }
    _syncRegistration();
  }

  @override
  void didUpdateWidget(covariant ShellChromeActions oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!setEquals(oldWidget.locations, widget.locations) ||
        oldWidget.ownerId != widget.ownerId ||
        oldWidget.onBack != widget.onBack ||
        oldWidget.onResetSection != widget.onResetSection ||
        oldWidget.immersive != widget.immersive ||
        oldWidget.hidesDock != widget.hidesDock ||
        oldWidget.actionGroup != widget.actionGroup ||
        !listEquals(oldWidget.actions, widget.actions)) {
      _syncRegistration();
    }
  }

  void _syncRegistration() {
    _cubit?.register(
      registrationId: _registrationId,
      ownerId: widget.ownerId,
      immersive: widget.immersive,
      hidesDock: widget.hidesDock,
      locations: widget.locations,
      actions: widget.actions,
      onBack: widget.onBack,
      onResetSection: widget.onResetSection,
      actionGroup: widget.actionGroup,
    );
  }

  @override
  void dispose() {
    _cubit?.unregister(_registrationId);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}

class ShellInjectedActionsHost extends StatefulWidget {
  const ShellInjectedActionsHost({
    required this.matchedLocation,
    this.includeNotifications = false,
    this.dockPageAction = true,
    this.includeSidebarActions = true,
    super.key,
  });

  final String matchedLocation;
  final bool includeNotifications;
  final bool dockPageAction;
  final bool includeSidebarActions;

  @override
  State<ShellInjectedActionsHost> createState() =>
      _ShellInjectedActionsHostState();
}

class _ShellInjectedActionsHostState extends State<ShellInjectedActionsHost> {
  List<ShellActionSpec> _retainedActions = const <ShellActionSpec>[];
  String? _pendingClearLocation;

  @override
  void didUpdateWidget(covariant ShellInjectedActionsHost oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.matchedLocation == widget.matchedLocation) {
      return;
    }

    final cubit = _lookupShellChromeActionsCubit(context);
    if (cubit == null) {
      return;
    }
    _handleResolvedActions(
      cubit.state.resolveForLocation(widget.matchedLocation),
      widget.matchedLocation,
    );
  }

  void _handleResolvedActions(
    List<ShellActionSpec> resolvedActions,
    String matchedLocation,
  ) {
    if (resolvedActions.isNotEmpty) {
      final shouldUpdatePending = _pendingClearLocation != null;
      final shouldUpdateActions = !listEquals(
        _retainedActions,
        resolvedActions,
      );
      if (!shouldUpdatePending && !shouldUpdateActions) {
        return;
      }
      setState(() {
        _pendingClearLocation = null;
        _retainedActions = resolvedActions;
      });
      return;
    }

    if (_retainedActions.isNotEmpty) {
      _scheduleClearRetainedActions(matchedLocation);
    }
  }

  void _scheduleClearRetainedActions(String matchedLocation) {
    if (_pendingClearLocation == matchedLocation) {
      return;
    }
    setState(() {
      _pendingClearLocation = matchedLocation;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _pendingClearLocation != matchedLocation) {
        return;
      }
      setState(() {
        _pendingClearLocation = null;
        _retainedActions = const <ShellActionSpec>[];
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final cubit = _lookupShellChromeActionsCubit(context);
    if (cubit == null) {
      if (widget.includeNotifications &&
          shouldShowNotificationsActionForLocation(widget.matchedLocation)) {
        return ShellNotificationsActionSlot(
          matchedLocation: widget.matchedLocation,
        );
      }
      return const SizedBox.shrink();
    }

    return BlocConsumer<ShellChromeActionsCubit, ShellChromeActionsState>(
      bloc: cubit,
      listenWhen: (previous, current) => !listEquals(
        previous.resolveForLocation(widget.matchedLocation),
        current.resolveForLocation(widget.matchedLocation),
      ),
      listener: (context, state) {
        _handleResolvedActions(
          state.resolveForLocation(widget.matchedLocation),
          widget.matchedLocation,
        );
      },
      buildWhen: (previous, current) => !listEquals(
        previous.resolveForLocation(widget.matchedLocation),
        current.resolveForLocation(widget.matchedLocation),
      ),
      builder: (context, state) {
        final resolvedActions = state.resolveForLocation(
          widget.matchedLocation,
        );
        final resolvedPlacement = switch ((
          resolvedActions.isNotEmpty,
          _retainedActions.isNotEmpty,
        )) {
          (true, _) => resolvedActions,
          (false, true) => _retainedActions,
          (false, false) => resolvedActions,
        };
        final dockAction =
            widget.dockPageAction || state.topmostModalOwner != null
            ? resolvedPlacement.where((action) => action.inDock).firstOrNull
            : null;
        final actions = resolvedPlacement
            .where(
              (action) =>
                  !identical(action, dockAction) &&
                  (widget.includeSidebarActions ||
                      !isShellSidebarAction(action)),
            )
            .toList();
        final showNotifications =
            widget.includeNotifications &&
            shouldShowNotificationsActionForLocation(widget.matchedLocation);
        final extraActionCount = actions.length + (showNotifications ? 1 : 0);

        final segmentActions = actions
            .where((action) => action.segmentGroup != null)
            .toList();
        final ordinaryActions = actions
            .where((action) => action.segmentGroup == null)
            .toList();
        final segmentGroups = segmentActions
            .map((action) => action.segmentGroup)
            .toSet();
        final slotCount =
            ordinaryActions.length +
            segmentGroups.length +
            (showNotifications ? 1 : 0);
        if (slotCount > 3) {
          final visibleCount = (2 - segmentGroups.length).clamp(0, 2);
          return Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              for (final action in ordinaryActions.take(visibleCount))
                _ShellActionButton(action: action),
              _ShellActionsOverflow(
                actions: ordinaryActions.skip(visibleCount).toList(),
                showNotifications: showNotifications,
                matchedLocation: widget.matchedLocation,
              ),
              ..._groupedActionButtons(segmentActions),
            ],
          );
        }

        return AnimatedSize(
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOutCubic,
          alignment: Alignment.centerRight,
          child: extraActionCount == 0
              ? const SizedBox(key: ValueKey<String>('shell-actions-empty'))
              : Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    ..._groupedActionButtons(ordinaryActions),
                    if (showNotifications)
                      ShellNotificationsActionSlot(
                        matchedLocation: widget.matchedLocation,
                      ),
                    ..._groupedActionButtons(segmentActions),
                  ],
                ),
        );
      },
    );
  }
}

List<Widget> _groupedActionButtons(List<ShellActionSpec> actions) {
  final seen = <String>{};
  return [
    for (final action in actions)
      if (action.segmentGroup == null)
        _ShellActionButton(action: action)
      else if (seen.add(action.segmentGroup!))
        _ShellActionSegments(
          actions: actions
              .where((item) => item.segmentGroup == action.segmentGroup)
              .toList(),
        ),
  ];
}

class _ShellActionSegments extends StatelessWidget {
  const _ShellActionSegments({required this.actions});
  final List<ShellActionSpec> actions;

  @override
  Widget build(BuildContext context) {
    final colors = shad.Theme.of(context).colorScheme;
    final style = ShellChromeStyle.of(context);
    return Container(
      key: ValueKey<String>(actions.first.segmentGroup!),
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        border: Border.all(color: colors.border),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final action in actions)
            Semantics(
              selected: action.highlighted,
              button: true,
              enabled: action.enabled,
              excludeSemantics: true,
              onTap: action.enabled ? () => _invokeShellAction(action) : null,
              label: action.tooltip,
              child: AppTooltip(
                preferBelow: true,
                message: action.tooltip ?? '',
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 200),
                  decoration: BoxDecoration(
                    color: action.highlighted
                        ? style.navSelectedFill
                        : style.navSelectedFill.withValues(alpha: 0),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: IconButton(
                    constraints: const BoxConstraints(
                      minWidth: 40,
                      minHeight: 40,
                    ),
                    padding: const EdgeInsets.all(8),
                    style: IconButton.styleFrom(
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(16),
                      ),
                    ),
                    icon: Icon(
                      action.icon,
                      size: 20,
                      color: action.highlighted
                          ? style.navSelectedInk
                          : style.mutedForeground,
                    ),
                    onPressed: action.enabled
                        ? () => _invokeShellAction(action)
                        : null,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _ShellActionsOverflow extends StatelessWidget {
  const _ShellActionsOverflow({
    required this.actions,
    required this.showNotifications,
    required this.matchedLocation,
  });

  static const _notificationsId = '__notifications__';

  final List<ShellActionSpec> actions;
  final bool showNotifications;
  final String matchedLocation;

  @override
  Widget build(BuildContext context) {
    return ShellTopBarButton(
      key: const ValueKey<String>('shell-actions-overflow'),
      tooltip: MaterialLocalizations.of(context).showMenuTooltip,
      icon: const Icon(Icons.more_horiz_rounded),
      onPressed: () async {
        // Opening the sheet registers a modal, which re-resolves the shell's
        // actions and can unmount this button before the sheet returns.
        // Resolve everything needed afterwards now, and run the chosen
        // action even if this button is gone: the action belongs to the
        // still-mounted page. Gating on `context.mounted` silently dropped
        // overflowed actions such as board Filters.
        final router = GoRouter.maybeOf(context);
        final cubit = _lookupShellChromeActionsCubit(context);
        final id = await showAdaptiveSheet<String>(
          context: context,
          builder: (sheetContext) => AppDialogScaffold(
            title: MaterialLocalizations.of(context).showMenuTooltip,
            child: Material(
              color: Colors.transparent,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  for (final action in actions)
                    ListTile(
                      enabled: action.enabled && !action.isLoading,
                      leading: action.isLoading
                          ? const NovaLoadingIndicator(size: 20)
                          : Icon(action.icon),
                      title: Text(action.tooltip ?? action.id),
                      onTap: () => Navigator.of(sheetContext).pop(action.id),
                    ),
                  if (showNotifications)
                    ListTile(
                      leading: const Icon(Icons.notifications_none_rounded),
                      title: Text(context.l10n.notificationsTitle),
                      onTap: () =>
                          Navigator.of(sheetContext).pop(_notificationsId),
                    ),
                ],
              ),
            ),
          ),
        );
        if (id == null) return;
        if (id == _notificationsId) {
          unawaited(router?.push(Routes.notifications));
          return;
        }
        // Run the page's current registration, so a page that went away while
        // the sheet was open is not called, and fresh enabled/loading state
        // applies. The modal is retired before this await resumes.
        final current = cubit == null
            ? actions
            : cubit.state.resolveForLocation(matchedLocation);
        for (final action in current) {
          if (action.id == id && action.enabled && !action.isLoading) {
            _invokeShellAction(action);
            return;
          }
        }
      },
    );
  }
}

ShellChromeActionsCubit? _lookupShellChromeActionsCubit(BuildContext context) {
  var hasProvider = false;
  context.visitAncestorElements((element) {
    if (element.widget is BlocProvider<ShellChromeActionsCubit>) {
      hasProvider = true;
      return false;
    }
    return true;
  });
  if (!hasProvider) {
    return null;
  }

  return BlocProvider.of<ShellChromeActionsCubit>(context);
}

void _invokeShellAction(ShellActionSpec action) {
  unawaited(AppHaptics.selection());
  action.onPressed?.call();
}

class _ShellActionButton extends StatelessWidget {
  const _ShellActionButton({required this.action});

  final ShellActionSpec action;

  @override
  Widget build(BuildContext context) {
    final iconChild = SizedBox.square(
      dimension: 22,
      child: AnimatedSwitcher(
        duration: const Duration(milliseconds: 180),
        switchInCurve: Curves.easeOutCubic,
        switchOutCurve: Curves.easeInCubic,
        transitionBuilder: (child, animation) {
          return FadeTransition(opacity: animation, child: child);
        },
        child: action.isLoading
            ? const Center(
                key: ValueKey<String>('loading'),
                child: SizedBox.square(
                  dimension: 16,
                  child: NovaLoadingIndicator(size: 20),
                ),
              )
            : Icon(action.icon, key: ValueKey<String>('icon-${action.id}')),
      ),
    );

    if (action.filled) {
      final label = action.tooltip ?? action.id;
      return Padding(
        padding: const EdgeInsetsDirectional.only(start: 4),
        child: AppButton.primary(
          key: ValueKey('shell-action-button-${action.id}'),
          semanticLabel: label,
          onPressed: action.enabled && !action.isLoading
              ? () => _invokeShellAction(action)
              : null,
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: MediaQuery.sizeOf(context).width * 0.38,
            ),
            child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
          ),
        ),
      );
    }
    return KeyedSubtree(
      key: ValueKey<String>('shell-action-button-${action.id}'),
      child: AnimatedOpacity(
        duration: const Duration(milliseconds: 180),
        opacity: action.enabled && !action.isLoading ? 1 : 0.6,
        child: ShellTopBarButton(
          icon: iconChild,
          tooltip: action.tooltip,
          highlighted: action.highlighted,
          filled: action.filled,
          onPressed: action.enabled && !action.isLoading
              ? () => _invokeShellAction(action)
              : null,
        ),
      ),
    );
  }
}
