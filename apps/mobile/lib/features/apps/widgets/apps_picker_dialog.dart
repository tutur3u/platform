import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/draft_route_guard.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/core/utils/search_text.dart';
import 'package:mobile/features/apps/app_launch_guard.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/features/apps/view/apps_hub_page.dart';
import 'package:mobile/features/apps/view/apps_hub_results.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/l10n/l10n.dart';

/// Desktop's app switcher: the Apps page (search, pinned, recents and
/// categories) in a near-fullscreen dialog over the current page, as web's
/// "Platform" switcher. Phones keep the dedicated Apps page.
Future<void> showAppsPickerDialog(BuildContext context) {
  if (DraftRouteGuard.instance.hasBlockingRoute) return Future.value();
  final tabs = context.read<AppTabCubit>();
  final workspaces = context.read<WorkspaceCubit?>();
  final router = GoRouter.of(context);
  final size = MediaQuery.sizeOf(context);
  final scope = appLaunchScopeOf(context);
  return showAppDialog<void>(
    context: context,
    useRootNavigator: true,
    maxWidth: (size.width - 2 * AppSpacing.xxxl).clamp(440, 1200),
    builder: (dialogContext) {
      Widget child = BlocProvider.value(
        value: tabs,
        child: AppsPickerDialog(
          onOpen: (module) {
            if (!context.mounted ||
                !canLaunchApp(context, module, scope: scope)) {
              return;
            }
            Navigator.of(dialogContext).pop();
            unawaited(tabs.select(module));
            router.go(module.route);
          },
        ),
      );
      if (workspaces != null) {
        child = BlocProvider.value(value: workspaces, child: child);
      }
      return child;
    },
  );
}

class AppsPickerDialog extends StatefulWidget {
  const AppsPickerDialog({required this.onOpen, super.key});

  final ValueChanged<AppModule> onOpen;

  @override
  State<AppsPickerDialog> createState() => _AppsPickerDialogState();
}

class _AppsPickerDialogState extends State<AppsPickerDialog> {
  final _search = TextEditingController();
  final _focus = FocusNode(debugLabel: 'apps-picker-search');

  @override
  void dispose() {
    _search.dispose();
    _focus.dispose();
    super.dispose();
  }

  /// A submitted query, resolved in the next build against the same live
  /// dependencies as the displayed results.
  String? _pending;

  /// Enter opens the only match, as on the Apps page.
  void _submit(String submitted) {
    final query = foldSearchText(submitted);
    if (query.isEmpty) return;
    setState(() => _pending = query);
  }

  void _resolvePending(BuildContext context) {
    final query = _pending;
    if (query == null) return;
    _pending = null;
    final matches = appsHubResults(context, context.read<AppTabCubit>(), query);
    if (matches.length != 1) return;
    final module = matches.single;
    final availability = appsHubAvailability(context);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      // Availability can change between this build and the callback.
      if (!mounted ||
          foldSearchText(_search.text) != query ||
          appsHubAvailability(this.context) != availability) {
        return;
      }
      widget.onOpen(module);
    });
  }

  @override
  Widget build(BuildContext context) {
    _resolvePending(context);
    final l10n = context.l10n;
    return SizedBox.expand(
      key: const ValueKey('apps-picker-dialog'),
      child: MediaQuery.removePadding(
        context: context,
        removeTop: true,
        removeBottom: true,
        child: ValueListenableBuilder<TextEditingValue>(
          valueListenable: _search,
          builder: (context, value, _) => AppsHubPage(
            query: value.text,
            onSelected: widget.onOpen,
            search: AppSearchField(
              key: const ValueKey('apps-picker-search'),
              controller: _search,
              focusNode: _focus,
              autofocus: true,
              placeholder: l10n.appsHubSearchHint,
              clearTooltip: l10n.commonClearSearch,
              onSubmitted: _submit,
            ),
          ),
        ),
      ),
    );
  }
}
