import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/data/repositories/office_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/office/view/office_editor_status.dart';
import 'package:mobile/features/office_slides/slides_deck.dart';
import 'package:mobile/features/office_slides/view/slides_editor_layout.dart';
import 'package:mobile/features/office_slides/view/slides_present_page.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/shell/view/shell_title_override.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/l10n/l10n.dart';

/// Opens one deck: Markdown source, slide list, preview, speaker notes and
/// the presenter. Saves are manual (Save or Cmd/Ctrl+S) and revision
/// checked, like the web Slides editor.
class SlidesDeckPage extends StatefulWidget {
  const SlidesDeckPage({required this.itemId, this.repository, super.key});

  final String itemId;
  final OfficeRepository? repository;

  @override
  State<SlidesDeckPage> createState() => _SlidesDeckPageState();
}

class _SlidesDeckPageState extends State<SlidesDeckPage> {
  late final OfficeRepository _repository =
      widget.repository ?? OfficeRepository();
  final TextEditingController _source = TextEditingController();
  final FocusNode _sourceFocus = FocusNode(debugLabel: 'slides-source');

  OfficeItem? _item;
  OfficeAccess _access = const OfficeAccess(
    canRead: false,
    canEdit: false,
    canManage: false,
  );
  bool _loading = true;
  bool _unsupported = false;
  String? _error;
  String _saved = '';
  OfficeSaveState _saveState = OfficeSaveState.saved;
  List<MarkdownSlide> _slides = const [];
  int _selected = 0;
  SlidesPane _pane = SlidesPane.edit;

  String get _location => Routes.slideDeckPath(widget.itemId);
  String? get _wsId =>
      context.read<WorkspaceCubit>().state.currentWorkspace?.id;
  bool get _dirty => _source.text != _saved;
  bool get _readOnly =>
      !_access.canEdit || _unsupported || (_item?.revision ?? 0) <= 0;

  @override
  void initState() {
    super.initState();
    _source.addListener(_onSourceChanged);
    unawaited(Future<void>.delayed(Duration.zero, _load));
  }

  @override
  void dispose() {
    _source
      ..removeListener(_onSourceChanged)
      ..dispose();
    _sourceFocus.dispose();
    if (widget.repository == null) _repository.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final wsId = _wsId;
    if (wsId == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final detail = await _repository.getItem(wsId, widget.itemId);
      if (!mounted) return;
      // Bearer requests reach any readable item, so check the kind here as
      // the web Slides route does.
      final item = detail.item;
      if (item.kind != OfficeKind.slides.wire || !detail.access.canRead) {
        setState(() {
          _item = null;
          _unsupported = true;
        });
        return;
      }
      final markdown = slidesMarkdownFromContent(
        schema: detail.item.contentSchema,
        version: detail.item.contentSchemaVersion,
        content: detail.item.content,
      );
      setState(() {
        _item = detail.item;
        _access = detail.access;
        _unsupported = markdown == null;
        _saved = markdown ?? '';
        _source.text = _saved;
        _saveState = OfficeSaveState.saved;
        _selected = 0;
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } on Object {
      if (mounted) {
        setState(() => _error = context.l10n.commonSomethingWentWrong);
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _onSourceChanged() {
    final text = _source.text;
    final slides = parseMarkdownDeck(text);
    final caret = _source.selection.baseOffset;
    setState(() {
      _slides = slides;
      if (caret >= 0 && _sourceFocus.hasFocus) {
        _selected = slideIndexAtOffset(text, caret);
      }
      if (_saveState != OfficeSaveState.saving) {
        _saveState = _dirty ? OfficeSaveState.dirty : OfficeSaveState.saved;
      }
    });
  }

  void _selectSlide(int index) {
    setState(() => _selected = index);
    final starts = slideStartOffsets(_source.text);
    if (index >= starts.length) return;
    var offset = starts[index];
    final text = _source.text;
    while (offset < text.length &&
        (text[offset] == '\n' || text[offset] == '\r')) {
      offset++;
    }
    _source.selection = TextSelection.collapsed(offset: offset);
  }

  void _addSlide() {
    final (next, caret) = appendSlide(
      _source.text,
      context.l10n.slidesNewHeading(_slides.length + 1),
    );
    _source.value = TextEditingValue(
      text: next,
      selection: TextSelection.collapsed(offset: caret),
    );
    setState(() {
      _selected = parseMarkdownDeck(next).length - 1;
      _pane = SlidesPane.edit;
    });
    _sourceFocus.requestFocus();
  }

  Future<void> _save() async {
    final wsId = _wsId;
    final item = _item;
    if (wsId == null || item == null || _readOnly) return;
    if (_saveState == OfficeSaveState.saving || !_dirty) return;
    final snapshot = _source.text;
    setState(() => _saveState = OfficeSaveState.saving);
    try {
      final revision = await _repository.saveContent(
        wsId,
        item.id,
        content: slidesContentFromMarkdown(snapshot),
        baseRevision: item.revision,
      );
      if (!mounted) return;
      setState(() {
        // Read the live item: a rename may have finished during the save.
        _item = _item?.copyWith(revision: revision, updatedAt: DateTime.now());
        _saved = snapshot;
        _saveState = _dirty ? OfficeSaveState.dirty : OfficeSaveState.saved;
      });
    } on OfficeRevisionConflict {
      if (!mounted) return;
      setState(() => _saveState = OfficeSaveState.error);
      if (await confirmOfficeOpenLatest(context) && mounted) await _load();
    } on Object {
      if (!mounted) return;
      setState(() => _saveState = OfficeSaveState.error);
      showAppToast(
        context,
        message: context.l10n.officeSaveFailed,
        variant: AppAlertVariant.destructive,
      );
    }
  }

  Future<void> _rename(String title) async {
    final wsId = _wsId;
    final item = _item;
    final next = title.trim();
    if (wsId == null || item == null || next.isEmpty || next == item.title) {
      return;
    }
    try {
      final renamed = await _repository.renameItem(wsId, item.id, title: next);
      if (!mounted || _item?.id != item.id) return;
      setState(() => _item = _item?.copyWith(title: renamed.title));
    } on ApiException catch (error) {
      if (mounted) {
        showAppToast(
          context,
          message: error.message,
          variant: AppAlertVariant.destructive,
        );
      }
    }
  }

  Future<void> _present() async {
    final shown = await showSlidesPresenter(
      context,
      slides: _slides,
      initialIndex: _selected,
    );
    if (shown != null && mounted) setState(() => _selected = shown);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final item = _item;
    final ready = item != null && !_loading && _error == null;
    return OfficeUnsavedGuard(
      dirty: _dirty && !_readOnly,
      child: CallbackShortcuts(
        bindings: {
          const SingleActivator(LogicalKeyboardKey.keyS, meta: true): _save,
          const SingleActivator(LogicalKeyboardKey.keyS, control: true): _save,
        },
        child: AppScaffold(
          child: Stack(
            children: [
              ShellMiniNav(
                ownerId: 'slides-deck-nav',
                locations: {_location},
                deepLinkBackRoute: Routes.slides,
                items: const [],
              ),
              ShellTitleOverride(
                ownerId: 'slides-deck-title',
                locations: {_location},
                title: item?.title ?? l10n.officeSlidesTitle,
                titleActionToken: (widget.itemId, ready, _access.canEdit),
                showLeadingBrand: false,
                onTitleSubmitted: ready && _access.canEdit && !_unsupported
                    ? _rename
                    : null,
              ),
              ShellChromeActions(
                ownerId: 'slides-deck-actions',
                locations: {_location},
                actions: [
                  ShellActionSpec(
                    id: 'slides-present',
                    icon: LucideIcons.play,
                    tooltip: l10n.slidesPresent,
                    enabled: ready && !_unsupported,
                    callbackToken: (ready, _slides.length),
                    onPressed: () => unawaited(_present()),
                  ),
                  if (!_readOnly)
                    ShellActionSpec(
                      id: 'slides-save',
                      icon: LucideIcons.save,
                      tooltip: officeSaveLabel(l10n, _saveState),
                      enabled: ready && _dirty,
                      isLoading: _saveState == OfficeSaveState.saving,
                      highlighted: _dirty,
                      callbackToken: _saveState,
                      onPressed: () => unawaited(_save()),
                    ),
                ],
              ),
              _body(context),
            ],
          ),
        ),
      ),
    );
  }

  Widget _body(BuildContext context) {
    final l10n = context.l10n;
    if (_loading) return const AppLoadingIndicator.page();
    if (_error != null) {
      return AppStateMessage(
        icon: LucideIcons.circleAlert,
        title: l10n.officeLoadErrorTitle,
        message: _error,
        tone: AppTone.destructive,
        actionLabel: l10n.commonRetry,
        onAction: _load,
      );
    }
    if (_unsupported) {
      return AppStateMessage(
        icon: LucideIcons.presentation,
        title: l10n.officeUnsupportedTitle,
        message: _item == null ? null : l10n.officeUnsupportedDescription,
      );
    }
    return AppPageBody.fullBleed(
      child: SlidesEditorLayout(
        source: _source,
        focusNode: _sourceFocus,
        slides: _slides,
        selectedIndex: _selected,
        onSelected: _selectSlide,
        readOnly: _readOnly,
        pane: _pane,
        onPaneChanged: (pane) => setState(() => _pane = pane),
        onAddSlide: _readOnly ? null : _addSlide,
        statusBar: OfficeEditorStatusBar(
          readOnly: _readOnly,
          saveState: _saveState,
          trailing: l10n.slidesCount(_slides.length),
        ),
      ),
    );
  }
}
