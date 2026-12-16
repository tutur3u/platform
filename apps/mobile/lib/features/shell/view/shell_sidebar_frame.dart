import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' show PointerDeviceKind;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/shell/cubit/sidebar_behavior.dart';
import 'package:mobile/features/shell/cubit/sidebar_behavior_cubit.dart';
import 'package:mobile/features/shell/cubit/sidebar_preferences.dart';
import 'package:mobile/features/shell/cubit/sidebar_width.dart';
import 'package:mobile/features/shell/view/shell_chrome_style.dart';
import 'package:mobile/features/shell/view/shell_sidebar_edge.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';
import 'package:mobile/features/shell/view/shell_sidebar_mode_menu.dart';
import 'package:mobile/features/shell/view/shell_sidebar_resize_handle.dart';
import 'package:mobile/features/shell/view/shell_sidebar_shortcuts.dart';
import 'package:mobile/features/shell/view/shell_sidebar_workspace_switcher.dart';

typedef SidebarRailBuilder =
    Widget Function(
      bool extended,
      VoidCallback dismiss, {
      VoidCallback? onBrandTap,
    });

class ShellSidebarFrame extends StatelessWidget {
  const ShellSidebarFrame({
    required this.body,
    required this.location,
    this.railBuilder,
    super.key,
  });

  final Widget body;
  final String location;
  final SidebarRailBuilder? railBuilder;

  /// Builds the preference store behind each frame's [SidebarBehaviorCubit].
  /// Tests replace it so no real API client is created.
  @visibleForTesting
  static SidebarPreferences Function() preferencesFactory =
      SidebarPreferences.new;

  /// Where the device keeps the labelled sidebar width.
  @visibleForTesting
  static SidebarWidthPreference widthPreference =
      const SidebarWidthPreference();

  @override
  Widget build(BuildContext context) {
    final wide =
        shellNavigationModeFor(MediaQuery.sizeOf(context)) ==
        ShellNavigationMode.rail;
    final userId = context.select<AuthCubit?, String?>((auth) {
      final state = auth?.state;
      return state?.status == AuthStatus.authenticated ? state?.user?.id : null;
    });
    return _SidebarPreferenceHost(
      userId: wide ? userId : null,
      wide: wide,
      child: _SidebarFrame(
        location: location,
        railBuilder: railBuilder,
        body: body,
      ),
    );
  }
}

class _SidebarPreferenceHost extends StatefulWidget {
  const _SidebarPreferenceHost({
    required this.userId,
    required this.wide,
    required this.child,
  });

  final String? userId;
  final bool wide;
  final Widget child;

  @override
  State<_SidebarPreferenceHost> createState() => _SidebarPreferenceHostState();
}

class _SidebarPreferenceHostState extends State<_SidebarPreferenceHost> {
  final _cubit = SidebarBehaviorCubit(
    preferences: ShellSidebarFrame.preferencesFactory(),
  );
  bool _started = false;

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(_SidebarPreferenceHost oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.wide != oldWidget.wide || widget.userId != oldWidget.userId) {
      _bind();
    }
  }

  void _bind() {
    if (_started) {
      unawaited(_cubit.bindAccount(widget.userId));
    } else if (widget.wide) {
      _started = true;
      unawaited(_cubit.restore(widget.userId));
    }
  }

  @override
  void dispose() {
    unawaited(_cubit.close());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      BlocProvider.value(value: _cubit, child: widget.child);
}

class _SidebarFrame extends StatefulWidget {
  const _SidebarFrame({
    required this.location,
    required this.railBuilder,
    required this.body,
  });

  final String location;
  final SidebarRailBuilder? railBuilder;
  final Widget body;

  @override
  State<_SidebarFrame> createState() => _SidebarFrameState();
}

class _SidebarFrameState extends State<_SidebarFrame>
    with SingleTickerProviderStateMixin {
  final _panelFocus = FocusScopeNode(debugLabel: 'Sidebar overlay');
  final _sidebarFocus = FocusNode(debugLabel: 'Sidebar');
  final _shortcutFocus = FocusNode(debugLabel: 'Shell shortcuts');
  late final _fade = AnimationController(vsync: this)
    ..addStatusListener(_onAnimationStatus);
  Timer? _closeTimer;
  SidebarBehavior? _behavior;
  bool _open = false;
  bool _showPanel = false;
  bool _pointerInside = false;
  bool _deferredDismiss = false;

  /// The labelled width this device keeps, and the raw width of a drag in
  /// progress.
  double _width = sidebarDefaultWidth;
  double? _dragWidth;

  @override
  void initState() {
    super.initState();
    unawaited(
      ShellSidebarFrame.widthPreference.read().then((width) {
        if (mounted && _dragWidth == null) setState(() => _width = width);
      }),
    );
  }

  void _storeWidth(double width) {
    setState(() => _width = width);
    unawaited(ShellSidebarFrame.widthPreference.write(width));
  }

  void _onAnimationStatus(AnimationStatus status) {
    if (status == AnimationStatus.dismissed && !_open && _showPanel) {
      setState(() => _showPanel = false);
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final current = ModalRoute.isCurrentOf(context) ?? true;
    if (current && _deferredDismiss) {
      _deferredDismiss = false;
      _scheduleDismiss();
    }
  }

  @override
  void didUpdateWidget(_SidebarFrame oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.location != oldWidget.location || widget.railBuilder == null) {
      _dismiss();
    }
  }

  @override
  void dispose() {
    _closeTimer?.cancel();
    _fade.dispose();
    _panelFocus.dispose();
    _sidebarFocus.dispose();
    _shortcutFocus.dispose();
    super.dispose();
  }

  void _reveal({bool transferFocus = false}) {
    _closeTimer?.cancel();
    _deferredDismiss = false;
    if (!_open) {
      setState(() {
        _open = true;
        _showPanel = true;
      });
      unawaited(_fade.forward());
    }
    if (transferFocus) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _open) _panelFocus.requestFocus();
      });
    }
  }

  void _dismiss() {
    _closeTimer?.cancel();
    _deferredDismiss = false;
    if (!_open) return;
    setState(() => _open = false);
    if (_panelFocus.hasFocus) _shortcutFocus.requestFocus();
    unawaited(_fade.reverse());
  }

  void _scheduleDismiss() {
    _closeTimer?.cancel();
    _closeTimer = Timer(const Duration(milliseconds: 180), () {
      if (!mounted || !_open) return;
      // The sidebar owns the popup's anchor and action context.
      if (ModalRoute.of(context)?.isCurrent == false) {
        _deferredDismiss = true;
        return;
      }
      if (_dragWidth != null) return;
      if (!_pointerInside && !_sidebarFocus.hasFocus) _dismiss();
    });
  }

  bool _hoverDevice(PointerDeviceKind kind) =>
      kind == PointerDeviceKind.mouse || kind == PointerDeviceKind.trackpad;

  @override
  Widget build(BuildContext context) {
    final state = context.watch<SidebarBehaviorCubit>().state;
    final cubit = context.read<SidebarBehaviorCubit>();
    final behavior =
        state.behavior ?? defaultSidebarBehaviorFor(MediaQuery.sizeOf(context));
    if (_behavior != behavior) {
      _closeTimer?.cancel();
      _deferredDismiss = false;
      _behavior = behavior;
      _open = false;
      _showPanel = false;
      _pointerInside = false;
      _dragWidth = null;
      _fade.value = 0;
    }
    final style = ShellChromeStyle.of(context);
    _fade.duration = style.motion(context, const Duration(milliseconds: 150));
    _fade.reverseDuration = _fade.duration;
    final buildRail = widget.railBuilder;
    final canSelect = buildRail != null && state.ready;
    void select(SidebarBehavior value) {
      if (value != behavior) _dismiss();
      unawaited(cubit.setBehavior(value));
    }

    final maxWidth = sidebarMaxWidthFor(MediaQuery.sizeOf(context).width);
    final width = _width.clamp(sidebarMinWidth, maxWidth);
    final drag = switch (_dragWidth) {
      null => null,
      final raw => snapSidebarWidth(raw, previous: width, maxWidth: maxWidth),
    };
    final expanded = drag == null
        ? behavior == SidebarBehavior.expanded
        : !drag.collapsed;

    void land(SidebarSnap snap) {
      if (!snap.collapsed && snap.width != _width) _storeWidth(snap.width);
      final next = snap.collapsed
          ? SidebarBehavior.collapsed
          : SidebarBehavior.expanded;
      if (canSelect) select(next);
    }

    final resize = ShellSidebarResize(
      width: width,
      collapsed: behavior != SidebarBehavior.expanded,
      maxWidth: maxWidth,
      onStart: () => setState(
        () => _dragWidth = behavior == SidebarBehavior.expanded
            ? width
            : shellNavigationRailExtent,
      ),
      onUpdate: (delta) {
        final raw = _dragWidth;
        if (raw != null) setState(() => _dragWidth = raw + delta);
      },
      onEnd: () {
        final snap = drag ?? SidebarSnap(collapsed: !expanded, width: width);
        final raw = _dragWidth;
        setState(() => _dragWidth = null);
        land(
          raw == null
              ? snap
              : snapSidebarWidth(raw, previous: width, maxWidth: maxWidth),
        );
      },
      onSet: (raw) => land(
        snapSidebarWidth(
          raw,
          previous: width,
          maxWidth: maxWidth,
          magnetic: false,
        ),
      ),
      onReset: () =>
          land(const SidebarSnap(collapsed: false, width: sidebarDefaultWidth)),
    );

    final overlay = buildRail != null && behavior.opensAsOverlay;
    // The revealed overlay panel resizes in place: its width is stored, and
    // the hover or minimal behaviour stays. It never collapses from a drag.
    void storeOverlay(SidebarSnap snap) {
      if (!snap.collapsed && snap.width != _width) _storeWidth(snap.width);
    }

    final overlayResize = ShellSidebarResize(
      width: width,
      collapsed: false,
      maxWidth: maxWidth,
      onStart: () => setState(() => _dragWidth = width),
      onUpdate: (delta) {
        final raw = _dragWidth;
        if (raw != null) setState(() => _dragWidth = raw + delta);
      },
      onEnd: () {
        final raw = _dragWidth;
        setState(() => _dragWidth = null);
        if (raw != null) {
          storeOverlay(
            snapSidebarWidth(
              math.max(raw, sidebarMinWidth),
              previous: width,
              maxWidth: maxWidth,
            ),
          );
        }
        if (!_pointerInside) _scheduleDismiss();
      },
      onSet: (raw) => storeOverlay(
        snapSidebarWidth(
          math.max(raw, sidebarMinWidth),
          previous: width,
          maxWidth: maxWidth,
          magnetic: false,
        ),
      ),
      onReset: () => storeOverlay(
        const SidebarSnap(collapsed: false, width: sidebarDefaultWidth),
      ),
    );
    final panelWidth = overlay && drag != null
        ? (drag.collapsed ? sidebarMinWidth : drag.width)
        : width;

    Widget rail(bool extended) => buildRail!(
      extended,
      _dismiss,
      onBrandTap: behavior == SidebarBehavior.hover && !extended
          ? () => _reveal(transferFocus: true)
          : null,
    );

    final restExtent = drag != null && !overlay
        ? (drag.collapsed ? shellNavigationRailExtent : drag.width)
        : switch (behavior) {
            SidebarBehavior.expanded => width,
            SidebarBehavior.minimal => shellSidebarMinimalExtent,
            SidebarBehavior.collapsed ||
            SidebarBehavior.hover => shellNavigationRailExtent,
          };
    final showPanel = overlay && _showPanel;
    return ShellSidebarShortcuts(
      focusNode: _shortcutFocus,
      onWorkspace: canSelect ? () => openSidebarWorkspacePicker(context) : null,
      behavior: behavior,
      onSelected: canSelect ? select : null,
      child: AdaptiveShellFrame(
        railExtent: restExtent,
        railPaintExtent: showPanel
            ? panelWidth + (behavior == SidebarBehavior.minimal ? 8 : 0)
            : overlay
            ? null
            : restExtent + ShellSidebarEdge.overhang,
        body: Listener(
          onPointerDown: overlay && _open ? (_) => _dismiss() : null,
          behavior: HitTestBehavior.translucent,
          child: widget.body,
        ),
        rail: buildRail == null
            ? null
            : overlay
            ? _overlayRail(
                context,
                restExtent,
                rail,
                showPanel: showPanel,
                resize: canSelect ? overlayResize : null,
              )
            : ShellSidebarEdge(
                expanded: expanded,
                onToggle: canSelect ? () => select(behavior.toggled) : null,
                resize: canSelect ? resize : null,
                child: rail(expanded),
              ),
      ),
    );
  }

  Widget _overlayRail(
    BuildContext context,
    double restExtent,
    Widget Function(bool extended) rail, {
    required bool showPanel,
    ShellSidebarResize? resize,
  }) {
    final rtl = Directionality.of(context) == TextDirection.rtl;
    final safe = MediaQuery.paddingOf(context);
    final style = ShellChromeStyle.of(context);
    final minimal = _behavior == SidebarBehavior.minimal;
    return MouseRegion(
      hitTestBehavior: HitTestBehavior.deferToChild,
      onEnter: (event) {
        if (!_hoverDevice(event.kind)) return;
        _pointerInside = true;
        _reveal();
      },
      onExit: (event) {
        if (!_hoverDevice(event.kind)) return;
        _pointerInside = false;
        _scheduleDismiss();
      },
      child: Focus(
        focusNode: _sidebarFocus,
        skipTraversal: true,
        onFocusChange: (focused) {
          if (focused && !_panelFocus.hasFocus) {
            _reveal(transferFocus: true);
          } else if (!focused && _open) {
            _scheduleDismiss();
          }
        },
        child: Stack(
          fit: StackFit.expand,
          clipBehavior: Clip.none,
          children: [
            PositionedDirectional(
              start: 0,
              top: 0,
              bottom: minimal ? null : 0,
              width: restExtent + (rtl ? safe.right : safe.left),
              child: ExcludeFocus(
                excluding: _open,
                child: ExcludeSemantics(
                  excluding: _open,
                  child: IgnorePointer(
                    ignoring: _open,
                    child: minimal
                        ? ShellSidebarLogoTrigger(
                            onTap: () => _reveal(transferFocus: true),
                          )
                        : rail(false),
                  ),
                ),
              ),
            ),
            if (showPanel)
              Padding(
                padding: EdgeInsets.all(minimal ? 4 : 0),
                child: IgnorePointer(
                  ignoring: !_open,
                  child: ExcludeFocus(
                    excluding: !_open,
                    child: ExcludeSemantics(
                      excluding: !_open,
                      child: FadeTransition(
                        key: const ValueKey('shell-sidebar-overlay'),
                        opacity: _fade,
                        child: Material(
                          color: style.page,
                          elevation: minimal ? 8 : 0,
                          clipBehavior: Clip.antiAlias,
                          borderRadius: minimal
                              ? BorderRadius.circular(12)
                              : null,
                          child: CallbackShortcuts(
                            bindings: {
                              if (_open)
                                const SingleActivator(
                                  LogicalKeyboardKey.escape,
                                ): _dismiss,
                            },
                            child: FocusScope(
                              node: _panelFocus,
                              child: Stack(
                                fit: StackFit.expand,
                                children: [
                                  rail(true),
                                  if (resize != null)
                                    PositionedDirectional(
                                      top: 0,
                                      bottom: 0,
                                      end: 0,
                                      width: ShellSidebarResizeHandle.extent,
                                      child: ShellSidebarResizeHandle(
                                        resize: resize,
                                      ),
                                    ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
