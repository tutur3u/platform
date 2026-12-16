import 'dart:async';

import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/shell/cubit/sidebar_width.dart';
import 'package:mobile/features/shell/view/shell_chrome_style.dart';
import 'package:mobile/features/shell/view/shell_sidebar_edge.dart';
import 'package:mobile/features/shell/view/shell_sidebar_geometry.dart';
import 'package:mobile/features/shell/view/shell_sidebar_resize_handle.dart';
import 'package:mobile/features/shell/view/shell_sidebar_row.dart';
import 'package:mobile/l10n/l10n.dart';

/// Offline mode's desktop frame: the same resizable sidebar as the account
/// app, listing the device products, with Sign in pinned at the bottom.
class GuestSidebarFrame extends StatefulWidget {
  const GuestSidebarFrame({
    required this.selected,
    required this.onSelected,
    required this.onSignIn,
    required this.body,
    super.key,
  });

  /// The open product, or null for the offline home.
  final GuestProduct? selected;
  final ValueChanged<GuestProduct?> onSelected;
  final VoidCallback? onSignIn;
  final Widget body;

  /// Where the labelled width is kept: shared with the account app's sidebar.
  @visibleForTesting
  static SidebarWidthPreference widthPreference =
      const SidebarWidthPreference();

  @override
  State<GuestSidebarFrame> createState() => _GuestSidebarFrameState();
}

class _GuestSidebarFrameState extends State<GuestSidebarFrame> {
  double _width = sidebarDefaultWidth;
  bool _collapsed = false;
  double? _drag;

  @override
  void initState() {
    super.initState();
    unawaited(
      GuestSidebarFrame.widthPreference.read().then((width) {
        if (mounted && _drag == null) setState(() => _width = width);
      }),
    );
  }

  void _land(SidebarSnap snap) {
    setState(() {
      _drag = null;
      _collapsed = snap.collapsed;
      _width = snap.width;
    });
    if (!snap.collapsed) {
      unawaited(GuestSidebarFrame.widthPreference.write(snap.width));
    }
  }

  @override
  Widget build(BuildContext context) {
    final maxWidth = sidebarMaxWidthFor(MediaQuery.sizeOf(context).width);
    final width = _width.clamp(sidebarMinWidth, maxWidth);
    SidebarSnap snap(double raw, {bool magnetic = true}) => snapSidebarWidth(
      raw,
      previous: width,
      maxWidth: maxWidth,
      magnetic: magnetic,
    );
    final drag = _drag == null ? null : snap(_drag!);
    final extended = drag == null ? !_collapsed : !drag.collapsed;
    final extent = extended
        ? (drag?.width ?? width)
        : shellNavigationRailExtent;
    return AdaptiveShellFrame(
      railExtent: extent,
      railPaintExtent: extent + ShellSidebarEdge.overhang,
      body: widget.body,
      rail: ShellSidebarEdge(
        expanded: extended,
        onToggle: () => setState(() => _collapsed = !_collapsed),
        resize: ShellSidebarResize(
          width: width,
          collapsed: _collapsed,
          maxWidth: maxWidth,
          onStart: () => setState(
            () => _drag = _collapsed ? shellNavigationRailExtent : width,
          ),
          onUpdate: (delta) {
            final raw = _drag;
            if (raw != null) setState(() => _drag = raw + delta);
          },
          onEnd: () => _land(snap(_drag ?? width)),
          onSet: (raw) => _land(snap(raw, magnetic: false)),
          onReset: () => _land(
            const SidebarSnap(collapsed: false, width: sidebarDefaultWidth),
          ),
        ),
        child: _GuestSidebar(
          extended: extended,
          selected: widget.selected,
          onSelected: widget.onSelected,
          onSignIn: widget.onSignIn,
        ),
      ),
    );
  }
}

class _GuestSidebar extends StatelessWidget {
  const _GuestSidebar({
    required this.extended,
    required this.selected,
    required this.onSelected,
    required this.onSignIn,
  });

  final bool extended;
  final GuestProduct? selected;
  final ValueChanged<GuestProduct?> onSelected;
  final VoidCallback? onSignIn;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final style = ShellChromeStyle.of(context);
    final tokens = AppTokens.of(context);
    const rowPadding = EdgeInsetsDirectional.fromSTEB(8, 8, 7, 8);
    return DecoratedBox(
      key: const ValueKey('guest-sidebar'),
      decoration: BoxDecoration(
        color: style.page,
        border: BorderDirectional(end: BorderSide(color: style.border)),
      ),
      child: Material(
        type: MaterialType.transparency,
        child: SafeArea(
          right: false,
          child: FocusTraversalGroup(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SizedBox(
                  height: 60,
                  child: Row(
                    children: [
                      SizedBox(
                        width: shellNavigationRailExtent - 1,
                        child: Center(
                          child: Image.asset(
                            'assets/logos/transparent.png',
                            width: 28,
                            height: 28,
                            semanticLabel: l.appTitle,
                          ),
                        ),
                      ),
                      if (extended)
                        Expanded(
                          child: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                l.appTitle,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: tokens.typography.ui.copyWith(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w600,
                                  color: style.foreground,
                                ),
                              ),
                              Text(
                                l.guestOffline,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: tokens.typography.xSmall.copyWith(
                                  color: style.mutedForeground,
                                ),
                              ),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
                Divider(height: 1, color: style.border),
                Expanded(
                  child: ListView(
                    padding: rowPadding,
                    children: [
                      ShellSidebarRow(
                        key: const ValueKey('guest-nav-home'),
                        extended: extended,
                        glyph: const Icon(LucideIcons.house),
                        label: l.navHome,
                        selected: selected == null,
                        onTap: () => onSelected(null),
                      ),
                      const SizedBox(height: AppSpacing.xxs),
                      for (final product in GuestProduct.values) ...[
                        ShellSidebarRow(
                          key: ValueKey('guest-product-${product.name}'),
                          extended: extended,
                          glyph: Icon(product.icon),
                          label: product.label(l),
                          selected: selected == product,
                          onTap: () => onSelected(product),
                        ),
                        const SizedBox(height: AppSpacing.xxs),
                      ],
                    ],
                  ),
                ),
                Divider(height: 1, color: style.border),
                Padding(
                  padding: rowPadding,
                  child: ShellSidebarRow(
                    key: const ValueKey('guest-sign-in'),
                    extended: extended,
                    primary: true,
                    glyph: const Icon(LucideIcons.logIn),
                    label: l.loginSignIn,
                    onTap: onSignIn,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
