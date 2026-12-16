import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/kit/kit.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/documents/workspace_document.dart';
import 'package:mobile/data/repositories/document_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/documents/documents_labels.dart';
import 'package:mobile/features/documents/view/document_list_row.dart';
import 'package:mobile/features/office/office_list_view.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/nova_refresh_indicator.dart';
import 'package:mobile/widgets/pending_sync_frame.dart';

class DocumentsPage extends StatefulWidget {
  const DocumentsPage({super.key, this.repository});

  final DocumentRepository? repository;

  @override
  State<DocumentsPage> createState() => _DocumentsPageState();
}

class _DocumentsPageState extends State<DocumentsPage> {
  static const int _pageSize = DocumentRepository.screenPageSize;

  late final DocumentRepository _repository;
  final TextEditingController _searchController = TextEditingController();
  Timer? _searchDebounce;

  List<WorkspaceDocument> _documents = const <WorkspaceDocument>[];
  bool _isLoading = false;
  bool _isLoadingMore = false;
  bool _isCreating = false;
  bool _searching = false;
  String? _error;
  int _offset = 0;
  int _total = 0;
  int _requestToken = 0;
  DocumentVisibilityFilter _visibility = DocumentVisibilityFilter.all;
  DocumentSort _sort = DocumentSort.edited;
  DocumentOwnershipFilter _ownership = DocumentOwnershipFilter.all;

  String? get _wsId =>
      context.read<WorkspaceCubit>().state.currentWorkspace?.id;

  bool get _hasMore => _documents.length < _total;

  Future<void> _openDocument(String id) async {
    final workspaceId = _wsId;
    var returned = false;
    void refresh() {
      if (mounted && _wsId == workspaceId) unawaited(_reload());
    }

    await context.push<void>(
      Routes.documentDetailPath(id),
      extra: () {
        if (returned) refresh();
      },
    );
    returned = true;
    refresh();
  }

  @override
  void initState() {
    super.initState();
    _repository = widget.repository ?? DocumentRepository();
    unawaited(Future<void>.delayed(Duration.zero, _reload));
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _searchController.dispose();
    if (widget.repository == null) {
      _repository.dispose();
    }
    super.dispose();
  }

  Future<void> _reload({bool append = false}) async {
    final wsId = _wsId;
    if (wsId == null || wsId.isEmpty) return;

    final requestToken = ++_requestToken;
    final nextOffset = append ? _offset + _pageSize : 0;
    setState(() {
      if (append) {
        _isLoadingMore = true;
      } else {
        _isLoading = true;
        _error = null;
      }
    });

    try {
      final page = await _repository.listDocuments(
        wsId,
        search: _searchController.text,
        limit: _pageSize,
        offset: nextOffset,
      );
      if (!mounted || requestToken != _requestToken) return;
      setState(() {
        _documents = append
            ? <WorkspaceDocument>[..._documents, ...page.documents]
            : page.documents;
        _offset = page.offset;
        _total = page.total;
      });
    } on ApiException catch (error) {
      if (!mounted || requestToken != _requestToken) return;
      setState(() => _error = error.message);
    } on Object {
      if (!mounted || requestToken != _requestToken) return;
      setState(() => _error = context.l10n.commonSomethingWentWrong);
    } finally {
      if (mounted && requestToken == _requestToken) {
        setState(() {
          _isLoading = false;
          _isLoadingMore = false;
        });
      }
    }
  }

  void _onSearchChanged(String value) {
    _searchDebounce?.cancel();
    _searchDebounce = Timer(const Duration(milliseconds: 300), () {
      unawaited(_reload());
    });
  }

  void _closeSearch() {
    _searchDebounce?.cancel();
    _searchController.clear();
    setState(() => _searching = false);
    unawaited(_reload());
  }

  Future<void> _loadMore() async {
    if (_isLoading || _isLoadingMore || !_hasMore) return;
    await _reload(append: true);
  }

  Future<void> _createDocument() async {
    final wsId = _wsId;
    if (wsId == null || wsId.isEmpty || _isCreating) return;
    setState(() => _isCreating = true);
    try {
      final documentId = await _repository.createDocument(wsId, name: '');
      if (!mounted) return;
      if (documentId.isEmpty) return;
      unawaited(_openDocument(documentId));
    } on ApiException catch (error) {
      if (!mounted) return;
      _toast(error.message, destructive: true);
    } finally {
      if (mounted) setState(() => _isCreating = false);
    }
  }

  Future<void> _pickSort() async {
    final picked = await showAppChoiceSheet<DocumentSort>(
      context: context,
      title: context.l10n.documentsSort,
      selected: _sort,
      choices: [
        AppSheetChoice(
          value: DocumentSort.edited,
          label: context.l10n.documentsSortEdited,
          icon: LucideIcons.clock,
        ),
        AppSheetChoice(
          value: DocumentSort.title,
          label: context.l10n.documentsSortTitle,
          icon: LucideIcons.caseSensitive,
        ),
      ],
    );
    if (picked == null || !mounted) return;
    setState(() => _sort = picked);
  }

  void _toast(String message, {bool destructive = false}) {
    showAppToast(
      context,
      message: message,
      variant: destructive
          ? AppAlertVariant.destructive
          : AppAlertVariant.neutral,
    );
  }

  List<WorkspaceDocument> _visible(String locale) {
    final filtered =
        _documents.where((document) {
          if (!documentMatchesOwnership(document, _ownership)) return false;
          return switch (_visibility) {
            DocumentVisibilityFilter.all => true,
            DocumentVisibilityFilter.privateOnly => !document.isPublic,
            DocumentVisibilityFilter.publicOnly => document.isPublic,
          };
        }).toList()..sort((a, b) {
          if (_sort == DocumentSort.title) {
            final titleA = documentDisplayTitle(
              name: a.name,
              untitled: '',
              editedAt: documentEditedAt(a.editedAtRaw),
              locale: locale,
            );
            final titleB = documentDisplayTitle(
              name: b.name,
              untitled: '',
              editedAt: documentEditedAt(b.editedAtRaw),
              locale: locale,
            );
            return titleA.toLowerCase().compareTo(titleB.toLowerCase());
          }
          final aTime = documentEditedAt(a.editedAtRaw);
          final bTime = documentEditedAt(b.editedAtRaw);
          if (aTime == null && bTime == null) return 0;
          if (aTime == null) return 1;
          if (bTime == null) return -1;
          return bTime.compareTo(aTime);
        });
    return filtered;
  }

  /// Recency groups for the edited sort, as on the web Docs list; the title
  /// sort stays one alphabetical list.
  List<(OfficeDateGroup?, List<WorkspaceDocument>)> _grouped(
    List<WorkspaceDocument> visible,
  ) {
    if (_sort == DocumentSort.title) return [(null, visible)];
    final now = DateTime.now();
    final groups = <OfficeDateGroup, List<WorkspaceDocument>>{};
    for (final document in visible) {
      final group = officeDateGroup(
        documentEditedAt(document.editedAtRaw),
        now,
      );
      groups.putIfAbsent(group, () => []).add(document);
    }
    return [
      for (final group in OfficeDateGroup.values)
        if (groups[group] case final rows?) (group, rows),
    ];
  }

  String _groupLabel(AppLocalizations l10n, OfficeDateGroup group) =>
      switch (group) {
        OfficeDateGroup.today => l10n.officeGroupToday,
        OfficeDateGroup.yesterday => l10n.officeGroupYesterday,
        OfficeDateGroup.week => l10n.officeGroupWeek,
        OfficeDateGroup.earlier => l10n.officeGroupEarlier,
      };

  IconData _ownershipIcon(DocumentOwnershipFilter filter) => switch (filter) {
    DocumentOwnershipFilter.all => LucideIcons.fileText,
    DocumentOwnershipFilter.mine => LucideIcons.user,
    DocumentOwnershipFilter.shared => LucideIcons.users,
    DocumentOwnershipFilter.meetings => LucideIcons.video,
  };

  String _ownershipLabel(
    AppLocalizations l10n,
    DocumentOwnershipFilter filter,
  ) => switch (filter) {
    DocumentOwnershipFilter.all => l10n.documentsFilterAll,
    DocumentOwnershipFilter.mine => l10n.documentsFilterMine,
    DocumentOwnershipFilter.shared => l10n.documentsFilterShared,
    DocumentOwnershipFilter.meetings => l10n.documentsFilterMeetings,
  };

  String _emptyTitle(AppLocalizations l10n) => switch (_ownership) {
    DocumentOwnershipFilter.all => l10n.documentsTitle,
    DocumentOwnershipFilter.mine => l10n.documentsEmptyMine,
    DocumentOwnershipFilter.shared => l10n.documentsEmptyShared,
    DocumentOwnershipFilter.meetings => l10n.documentsEmptyMeetings,
  };

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final hasWorkspace = _wsId != null && _wsId!.isNotEmpty;
    final locale = Localizations.localeOf(context).toLanguageTag();
    final visible = _visible(locale);
    final personal = context.select<WorkspaceCubit, bool>(
      (cubit) => cubit.state.currentWorkspace?.personal ?? false,
    );

    return BlocListener<WorkspaceCubit, WorkspaceState>(
      listenWhen: (previous, current) =>
          previous.currentWorkspace?.id != current.currentWorkspace?.id,
      listener: (context, state) {
        final filters = documentOwnershipFilters(
          personal: state.currentWorkspace?.personal ?? false,
        );
        setState(() {
          _documents = const <WorkspaceDocument>[];
          if (!filters.contains(_ownership)) {
            _ownership = DocumentOwnershipFilter.all;
          }
        });
        unawaited(_reload());
      },
      child: AppScaffold(
        child: Stack(
          children: [
            ShellMiniNav(
              ownerId: 'documents-root-nav',
              locations: const {Routes.documents},
              deepLinkBackRoute: Routes.apps,
              items: [
                ShellMiniNavItemSpec(
                  id: 'compose',
                  icon: LucideIcons.plus,
                  label: l10n.documentsNewDocument,
                  callbackToken: _isCreating,
                  enabled: hasWorkspace && !_isCreating,
                  onPressed: _createDocument,
                ),
                for (final filter in documentOwnershipFilters(
                  personal: personal,
                ))
                  ShellMiniNavItemSpec(
                    id: 'documents-${filter.name}',
                    icon: _ownershipIcon(filter),
                    label: _ownershipLabel(l10n, filter),
                    callbackToken: (filter, _ownership),
                    selected: _ownership == filter,
                    enabled: hasWorkspace,
                    onPressed: () => setState(() => _ownership = filter),
                    onReselect: _reload,
                  ),
              ],
            ),
            ShellChromeActions(
              ownerId: 'documents-root-actions',
              locations: const {Routes.documents},
              onResetSection: _closeSearch,
              actions: [
                ShellActionSpec.search(
                  id: 'documents-search',
                  active: _searching,
                  tooltip: l10n.documentsSearchHint,
                  controller: _searchController,
                  searchHint: l10n.documentsSearchHint,
                  hasQuery: _searchController.text.trim().isNotEmpty,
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
                  id: 'documents-sort',
                  icon: LucideIcons.arrowUpDown,
                  tooltip: l10n.documentsSort,
                  callbackToken: _sort,
                  enabled: hasWorkspace,
                  highlighted: _sort != DocumentSort.edited,
                  onPressed: _pickSort,
                ),
                ShellActionSpec(
                  id: 'documents-create',
                  icon: LucideIcons.plus,
                  tooltip: l10n.documentsNewDocument,
                  callbackToken: _isCreating,
                  enabled: hasWorkspace && !_isCreating,
                  onPressed: _createDocument,
                ),
              ],
            ),
            NovaRefreshIndicator(
              onRefresh: _reload,
              child: AppPageListView(
                physics: const AlwaysScrollableScrollPhysics(),
                children: [
                  AppFilterBar<DocumentVisibilityFilter>(
                    options: [
                      AppFilterOption(
                        value: DocumentVisibilityFilter.all,
                        label: l10n.documentsFilterAll,
                      ),
                      AppFilterOption(
                        value: DocumentVisibilityFilter.privateOnly,
                        label: l10n.documentsFilterPrivate,
                        icon: LucideIcons.lock,
                      ),
                      AppFilterOption(
                        value: DocumentVisibilityFilter.publicOnly,
                        label: l10n.documentsFilterPublic,
                        icon: LucideIcons.globe,
                      ),
                    ],
                    selected: _visibility,
                    onSelected: (value) => setState(() => _visibility = value),
                  ),
                  const SizedBox(height: AppLayout.itemGap),
                  if (!hasWorkspace)
                    AppStateMessage(
                      icon: LucideIcons.fileText,
                      title: l10n.documentsTitle,
                      message: l10n.documentsEmptyDescription,
                    )
                  else if (_isLoading && _documents.isEmpty)
                    const AppSkeletonRows(count: 6)
                  else if (_error != null)
                    AppStateMessage(
                      icon: LucideIcons.circleAlert,
                      title: l10n.commonSomethingWentWrong,
                      message: _error,
                      tone: AppTone.destructive,
                      actionLabel: l10n.commonRetry,
                      onAction: _reload,
                    )
                  else if (visible.isEmpty)
                    AppStateMessage(
                      icon: _ownershipIcon(_ownership),
                      title: _emptyTitle(l10n),
                      message: _documents.isEmpty
                          ? l10n.documentsEmptyDescription
                          : l10n.documentsEmptyFiltered,
                    )
                  else
                    for (final (group, documents) in _grouped(visible))
                      AppGroupedSection.spaced(
                        caption: group == null
                            ? null
                            : _groupLabel(l10n, group),
                        children: [
                          for (final document in documents)
                            PendingSyncFrame(
                              workspaceId: _wsId ?? '',
                              feature: 'documents',
                              entityId: document.id,
                              child: DocumentListRow(
                                document: document,
                                owner: documentOwnerLabel(document, l10n),
                                locale: locale,
                                onTap: () =>
                                    unawaited(_openDocument(document.id)),
                              ),
                            ),
                        ],
                      ),
                  if (_hasMore) ...[
                    const SizedBox(height: AppSpacing.sm),
                    Center(
                      child: AppButton.secondary(
                        onPressed: _isLoadingMore ? null : _loadMore,
                        child: _isLoadingMore
                            ? const AppLoadingIndicator.inline()
                            : Text(l10n.commonLoadMore),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
