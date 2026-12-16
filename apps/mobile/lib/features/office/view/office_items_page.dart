import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/data/repositories/office_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/office/office_kind_copy.dart';
import 'package:mobile/features/office/office_list_view.dart';
import 'package:mobile/features/office/view/office_items_body.dart';
import 'package:mobile/features/office/view/office_title_dialog.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/l10n/l10n.dart';

/// The Slides or Sheets home: every deck or workbook in the workspace, with
/// New, search and sort in the shell chrome and the app's own items in the
/// main sidebar.
class OfficeItemsPage extends StatefulWidget {
  const OfficeItemsPage({required this.kind, this.repository, super.key});

  final OfficeKind kind;
  final OfficeRepository? repository;

  @override
  State<OfficeItemsPage> createState() => _OfficeItemsPageState();
}

class _OfficeItemsPageState extends State<OfficeItemsPage> {
  late final OfficeRepository _repository =
      widget.repository ?? OfficeRepository();
  late final OfficeKindCopy _copy = OfficeKindCopy.of(widget.kind);
  final TextEditingController _search = TextEditingController();
  Timer? _searchDebounce;

  OfficeContext? _context;
  List<OfficeItem> _items = const [];
  String? _nextCursor;
  String? _error;
  bool _loading = false;
  bool _loadingMore = false;
  bool _creating = false;
  bool _searching = false;
  OfficeSort _sort = OfficeSort.edited;
  int _request = 0;

  String? get _wsId =>
      context.read<WorkspaceCubit>().state.currentWorkspace?.id;

  @override
  void initState() {
    super.initState();
    unawaited(Future<void>.delayed(Duration.zero, _reload));
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _search.dispose();
    if (widget.repository == null) _repository.dispose();
    super.dispose();
  }

  Future<void> _reload({bool append = false}) async {
    final wsId = _wsId;
    if (wsId == null || wsId.isEmpty) return;
    final request = ++_request;
    setState(() {
      if (append) {
        _loadingMore = true;
      } else {
        _loading = true;
        _error = null;
      }
    });
    try {
      // A full reload asks again, so turning the app on for the workspace
      // shows up on pull-to-refresh.
      final cached = _context;
      final admission = append && cached != null
          ? cached
          : await _repository.context(wsId, widget.kind);
      if (!admission.available) {
        if (!mounted || request != _request) return;
        setState(() => _context = admission);
        return;
      }
      final page = await _repository.listItems(
        wsId,
        widget.kind,
        query: _search.text,
        cursor: append ? _nextCursor : null,
      );
      if (!mounted || request != _request) return;
      setState(() {
        _context = admission;
        _items = append ? [..._items, ...page.items] : page.items;
        _nextCursor = page.nextCursor;
      });
    } on ApiException catch (error) {
      if (!mounted || request != _request) return;
      setState(() => _error = error.message);
    } on Object {
      if (!mounted || request != _request) return;
      setState(() => _error = context.l10n.commonSomethingWentWrong);
    } finally {
      if (mounted && request == _request) {
        setState(() {
          _loading = false;
          _loadingMore = false;
        });
      }
    }
  }

  void _onSearchChanged(String _) {
    _searchDebounce?.cancel();
    _searchDebounce = Timer(
      const Duration(milliseconds: 300),
      () => unawaited(_reload()),
    );
  }

  void _closeSearch() {
    _searchDebounce?.cancel();
    final hadQuery = _search.text.isNotEmpty;
    _search.clear();
    setState(() => _searching = false);
    if (hadQuery) unawaited(_reload());
  }

  Future<void> _open(OfficeItem item) async {
    await context.push<void>(_copy.itemPath(item.id));
    if (mounted) unawaited(_reload());
  }

  Future<void> _create() async {
    final wsId = _wsId;
    if (wsId == null || _creating) return;
    final l10n = context.l10n;
    final title = await showOfficeTitleDialog(
      context: context,
      title: _copy.newLabel(l10n),
      confirmLabel: l10n.officeCreate,
      placeholder: _copy.titlePlaceholder(l10n),
    );
    if (title == null || !mounted) return;
    setState(() => _creating = true);
    try {
      final item = await _repository.createItem(
        wsId,
        widget.kind,
        title: title,
      );
      if (!mounted || item.id.isEmpty || _wsId != wsId) return;
      setState(() => _items = [item, ..._items]);
      unawaited(_open(item));
    } on ApiException catch (error) {
      if (mounted) _toast(error.message);
    } finally {
      if (mounted) setState(() => _creating = false);
    }
  }

  Future<void> _more(OfficeItem item) async {
    final l10n = context.l10n;
    await showAppActionSheet<void>(
      context: context,
      title: item.title,
      actions: [
        AppSheetAction(
          label: l10n.officeRename,
          icon: LucideIcons.pencil,
          onPressed: () => _rename(item),
        ),
        AppSheetAction(
          label: l10n.officeArchive,
          icon: LucideIcons.archive,
          destructive: true,
          onPressed: () => _archive(item),
        ),
      ],
    );
  }

  Future<void> _rename(OfficeItem item) async {
    final wsId = _wsId;
    if (wsId == null) return;
    final l10n = context.l10n;
    final title = await showOfficeTitleDialog(
      context: context,
      title: l10n.officeRename,
      confirmLabel: l10n.officeRename,
      placeholder: _copy.titlePlaceholder(l10n),
      initialValue: item.title,
    );
    if (title == null || title == item.title || !mounted) return;
    try {
      final renamed = await _repository.renameItem(wsId, item.id, title: title);
      if (!mounted || _wsId != wsId) return;
      setState(() {
        _items = _items
            .map(
              (row) => row.id == item.id
                  ? row.copyWith(
                      title: renamed.title,
                      updatedAt: renamed.updatedAt,
                    )
                  : row,
            )
            .toList(growable: false);
      });
    } on ApiException catch (error) {
      if (mounted) _toast(error.message);
    }
  }

  Future<void> _archive(OfficeItem item) async {
    final wsId = _wsId;
    if (wsId == null) return;
    final l10n = context.l10n;
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: l10n.officeArchiveTitle(item.title),
      message: l10n.officeArchiveMessage,
      confirmLabel: l10n.officeArchive,
      cancelLabel: l10n.commonCancel,
      destructive: true,
    );
    if (!confirmed || !mounted) return;
    try {
      await _repository.archiveItem(wsId, item.id);
      if (!mounted || _wsId != wsId) return;
      setState(() => _items = [..._items.where((row) => row.id != item.id)]);
    } on ApiException catch (error) {
      if (mounted) _toast(error.message);
    }
  }

  Future<void> _pickSort() async {
    final l10n = context.l10n;
    final picked = await showAppChoiceSheet<OfficeSort>(
      context: context,
      title: l10n.officeSort,
      selected: _sort,
      choices: [
        AppSheetChoice(
          value: OfficeSort.edited,
          label: l10n.officeSortEdited,
          icon: LucideIcons.clock,
        ),
        AppSheetChoice(
          value: OfficeSort.title,
          label: l10n.officeSortTitle,
          icon: LucideIcons.caseSensitive,
        ),
      ],
    );
    if (picked != null && mounted) setState(() => _sort = picked);
  }

  void _toast(String message) => showAppToast(
    context,
    message: message,
    variant: AppAlertVariant.destructive,
  );

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final canCreate = _context?.canCreate ?? false;
    final root = _copy.root;
    return BlocListener<WorkspaceCubit, WorkspaceState>(
      listenWhen: (previous, current) =>
          previous.currentWorkspace?.id != current.currentWorkspace?.id,
      listener: (_, _) {
        setState(() {
          _context = null;
          _items = const [];
          _nextCursor = null;
        });
        unawaited(_reload());
      },
      child: AppScaffold(
        child: Stack(
          children: [
            ShellMiniNav(
              ownerId: '${widget.kind.wire}-navigation',
              locations: {root},
              deepLinkBackRoute: Routes.apps,
              items: [
                if (canCreate)
                  ShellMiniNavItemSpec(
                    id: 'compose',
                    icon: LucideIcons.plus,
                    label: _copy.newLabel(l10n),
                    enabled: !_creating,
                    callbackToken: _creating,
                    onPressed: _create,
                  ),
                ShellMiniNavItemSpec(
                  id: '${widget.kind.wire}-all',
                  icon: _copy.icon,
                  label: _copy.allLabel(l10n),
                  selected: true,
                  callbackToken: true,
                  onPressed: () {},
                  onReselect: _reload,
                ),
              ],
            ),
            ShellChromeActions(
              ownerId: '${widget.kind.wire}-actions',
              locations: {root},
              onResetSection: _closeSearch,
              actions: [
                ShellActionSpec.search(
                  id: '${widget.kind.wire}-search',
                  active: _searching,
                  tooltip: _copy.searchHint(l10n),
                  controller: _search,
                  searchHint: _copy.searchHint(l10n),
                  hasQuery: _search.text.trim().isNotEmpty,
                  onSearchChanged: _onSearchChanged,
                  onCloseSearch: _closeSearch,
                  onPressed: () {
                    if (_searching) {
                      _closeSearch();
                    } else {
                      setState(() => _searching = true);
                    }
                  },
                ),
                ShellActionSpec(
                  id: '${widget.kind.wire}-sort',
                  icon: LucideIcons.arrowUpDown,
                  tooltip: l10n.officeSort,
                  callbackToken: _sort,
                  highlighted: _sort != OfficeSort.edited,
                  onPressed: _pickSort,
                ),
                if (canCreate)
                  ShellActionSpec(
                    id: '${widget.kind.wire}-create',
                    icon: LucideIcons.plus,
                    tooltip: _copy.newLabel(l10n),
                    callbackToken: _creating,
                    enabled: !_creating,
                    onPressed: _create,
                  ),
              ],
            ),
            OfficeItemsBody(
              copy: _copy,
              hasWorkspace: (_wsId ?? '').isNotEmpty,
              admission: _context,
              items: _items,
              sort: _sort,
              loading: _loading,
              loadingMore: _loadingMore,
              hasMore: _nextCursor != null,
              searching: _search.text.trim().isNotEmpty,
              error: _error,
              canCreate: canCreate,
              onRefresh: _reload,
              onLoadMore: () => _reload(append: true),
              onCreate: _create,
              onOpen: _open,
              onMore: _more,
            ),
          ],
        ),
      ),
    );
  }
}
