import 'dart:async';

import 'package:easy_learning_center/auth/auth_service.dart';
import 'package:easy_learning_center/data/models.dart';
import 'package:easy_learning_center/l10n/strings.dart';
import 'package:easy_learning_center/state/parent_controller.dart';
import 'package:easy_learning_center/ui/sections.dart';
import 'package:easy_learning_center/ui/state_views.dart';
import 'package:material_ui/material_ui.dart';

class HomePage extends StatefulWidget {
  const HomePage({
    required this.user,
    required this.controller,
    required this.onSignOut,
    required this.onLocale,
    super.key,
  });

  final ParentUser user;
  final ParentController controller;
  final Future<void> Function() onSignOut;
  final ValueChanged<Locale> onLocale;

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  Section _section = Section.results;

  @override
  void initState() {
    super.initState();
    unawaited(widget.controller.refresh());
  }

  Future<void> _confirmSignOut() async {
    final s = AppStrings.of(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(s.t('signOut')),
        content: Text(s.t('signOutConfirm')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(s.t('cancel')),
          ),
          FilledButton(
            key: const Key('confirmSignOut'),
            onPressed: () => Navigator.pop(context, true),
            child: Text(s.t('signOut')),
          ),
        ],
      ),
    );
    if (ok ?? false) await widget.onSignOut();
  }

  Future<void> _pickChild(ParentController c) async {
    final s = AppStrings.of(context);
    final picked = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 0, 24, 8),
              child: Text(
                s.t('switchChild'),
                style: Theme.of(context).textTheme.titleMedium,
              ),
            ),
            for (final child in c.children)
              ListTile(
                key: Key('child-${child.id}'),
                leading: const Icon(Icons.person_outline),
                title: Text(_childName(s, child)),
                selected: child.id == c.selectedChildId,
                trailing: child.id == c.selectedChildId
                    ? const Icon(Icons.check)
                    : null,
                onTap: () => Navigator.pop(context, child.id),
              ),
          ],
        ),
      ),
    );
    if (picked != null) await c.selectChild(picked);
  }

  @override
  Widget build(BuildContext context) {
    final s = AppStrings.of(context);
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final c = widget.controller;
        return Scaffold(
          appBar: AppBar(
            title: Text(s.t('appName')),
            actions: [
              PopupMenuButton<String>(
                key: const Key('accountMenu'),
                tooltip: MaterialLocalizations.of(context).showMenuTooltip,
                onSelected: (value) {
                  switch (value) {
                    case 'en' || 'vi':
                      widget.onLocale(Locale(value));
                    case 'signOut':
                      unawaited(_confirmSignOut());
                  }
                },
                itemBuilder: (context) => [
                  PopupMenuItem(
                    enabled: false,
                    child: Text(
                      s.t('signedInAs', {'email': widget.user.email ?? ''}),
                    ),
                  ),
                  const PopupMenuDivider(),
                  const PopupMenuItem(value: 'en', child: Text('English')),
                  const PopupMenuItem(value: 'vi', child: Text('Tiếng Việt')),
                  const PopupMenuDivider(),
                  PopupMenuItem(
                    key: const Key('signOutItem'),
                    value: 'signOut',
                    child: Text(s.t('signOut')),
                  ),
                ],
              ),
            ],
            bottom: c.children.length > 1 || c.selectedChild != null
                ? PreferredSize(
                    preferredSize: const Size.fromHeight(56),
                    child: _ChildSwitcher(
                      controller: c,
                      onTap: c.children.length > 1 ? () => _pickChild(c) : null,
                    ),
                  )
                : null,
          ),
          body: RefreshIndicator(onRefresh: c.refresh, child: _body(s, c)),
          bottomNavigationBar: c.selectedChild == null
              ? null
              : NavigationBar(
                  selectedIndex: _section.index,
                  onDestinationSelected: (i) =>
                      setState(() => _section = Section.values[i]),
                  destinations: [
                    NavigationDestination(
                      icon: const Icon(Icons.task_alt),
                      label: s.t('results'),
                    ),
                    NavigationDestination(
                      icon: const Icon(Icons.grade_outlined),
                      label: s.t('grades'),
                    ),
                    NavigationDestination(
                      icon: const Icon(Icons.forum_outlined),
                      label: s.t('feedback'),
                    ),
                    NavigationDestination(
                      icon: const Icon(Icons.receipt_long),
                      label: s.t('invoices'),
                    ),
                  ],
                ),
        );
      },
    );
  }

  Widget _body(AppStrings s, ParentController c) {
    if (c.childrenStatus == LoadStatus.failed) {
      return ErrorView(
        failure: c.failure,
        onRetry: c.refresh,
        onSignOut: _confirmSignOut,
      );
    }
    if (c.childrenStatus != LoadStatus.ready) return const SkeletonList();
    if (c.detailStatus == LoadStatus.failed) {
      return ErrorView(
        failure: c.failure,
        onSignOut: _confirmSignOut,
        onRetry: c.selectedChildId == null ? c.refresh : c.retryDetail,
      );
    }
    if (c.children.isEmpty) {
      return MessageView(
        icon: Icons.family_restroom,
        title: s.t('noChildren'),
        body: s.t('noChildrenBody'),
        actionLabel: s.t('retry'),
        onAction: c.refresh,
      );
    }
    final detail = c.detail;
    if (detail == null) return const SkeletonList();
    return SectionList(section: _section, detail: detail);
  }
}

String _childName(AppStrings s, Child child) =>
    child.name ?? '${s.t('child')} ${child.id.substring(0, 4)}';

class _ChildSwitcher extends StatelessWidget {
  const _ChildSwitcher({required this.controller, this.onTap});

  final ParentController controller;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final s = AppStrings.of(context);
    final child = controller.selectedChild;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
      child: Semantics(
        button: onTap != null,
        label: onTap != null ? s.t('switchChild') : s.t('child'),
        child: Material(
          color: Theme.of(context).colorScheme.secondaryContainer,
          borderRadius: BorderRadius.circular(24),
          child: InkWell(
            key: const Key('childSwitcher'),
            borderRadius: BorderRadius.circular(24),
            onTap: onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48),
              child: Row(
                children: [
                  const SizedBox(width: 16),
                  const Icon(Icons.person_outline),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      child == null ? '' : _childName(s, child),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  if (onTap != null) const Icon(Icons.unfold_more),
                  const SizedBox(width: 12),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
