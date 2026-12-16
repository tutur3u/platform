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
import 'package:mobile/features/office_sheets/data/sheet_editor_controller.dart';
import 'package:mobile/features/office_sheets/data/sheet_workbook.dart';
import 'package:mobile/features/office_sheets/view/sheet_workbook_editor.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mobile/features/shell/view/shell_mini_nav.dart';
import 'package:mobile/features/shell/view/shell_title_override.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/l10n/l10n.dart';

/// Opens one workbook: formula bar, grid and sheet tabs. Saves are manual
/// (Save or Cmd/Ctrl+S) and revision checked, like the web Sheets editor.
class SheetsWorkbookPage extends StatefulWidget {
  const SheetsWorkbookPage({required this.itemId, this.repository, super.key});

  final String itemId;
  final OfficeRepository? repository;

  @override
  State<SheetsWorkbookPage> createState() => _SheetsWorkbookPageState();
}

class _SheetsWorkbookPageState extends State<SheetsWorkbookPage> {
  late final OfficeRepository _repository =
      widget.repository ?? OfficeRepository();

  OfficeItem? _item;
  OfficeAccess _access = const OfficeAccess(
    canRead: false,
    canEdit: false,
    canManage: false,
  );
  SheetEditorController? _book;
  bool _loading = true;
  bool _unsupported = false;
  String? _error;
  bool _saving = false;
  bool _saveFailed = false;
  int _failedChangeCount = 0;

  String get _location => Routes.sheetWorkbookPath(widget.itemId);
  String? get _wsId =>
      context.read<WorkspaceCubit>().state.currentWorkspace?.id;

  /// Read-only without edit access or a revision the save can build on,
  /// matching the web editor.
  bool get _readOnly =>
      !_access.canEdit || _unsupported || (_item?.revision ?? 0) <= 0;
  bool get _dirty => _book?.dirty ?? false;

  OfficeSaveState get _saveState {
    if (_saving) return OfficeSaveState.saving;
    if (_dirty) {
      return _saveFailed ? OfficeSaveState.error : OfficeSaveState.dirty;
    }
    return OfficeSaveState.saved;
  }

  @override
  void initState() {
    super.initState();
    unawaited(Future<void>.delayed(Duration.zero, _load));
  }

  @override
  void dispose() {
    _replaceBook(null);
    if (widget.repository == null) _repository.dispose();
    super.dispose();
  }

  void _replaceBook(SheetEditorController? next) {
    _book
      ?..removeListener(_onBookChanged)
      ..dispose();
    _book = next?..addListener(_onBookChanged);
  }

  void _onBookChanged() {
    if (!mounted) return;
    setState(() {
      // A new edit after a failed save is unsaved work again, not a failure.
      if (_saveFailed && _book?.changeCount != _failedChangeCount) {
        _saveFailed = false;
      }
    });
  }

  void _markSaveFailed(SheetEditorController book) {
    _saving = false;
    _saveFailed = true;
    _failedChangeCount = book.changeCount;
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
      final item = detail.item;
      // Bearer requests reach any readable item, so check the kind here as
      // the web Sheets route does.
      if (item.kind != OfficeKind.sheet.wire || !detail.access.canRead) {
        setState(() {
          _item = null;
          _unsupported = true;
          _replaceBook(null);
        });
        return;
      }
      final firstSheetName = context.l10n.sheetsNewSheetName(1);
      final workbook =
          hasSheetEditorSchema(
            contentSchema: item.contentSchema,
            contentSchemaVersion: item.contentSchemaVersion,
            content: item.content,
          )
          ? parseSheetWorkbook(
              item.content,
              () => SheetWorkbook.empty(
                id: createSheetId(),
                name: firstSheetName,
              ),
            )
          : null;
      setState(() {
        _item = item;
        _access = detail.access;
        _unsupported = workbook == null;
        _saving = false;
        _saveFailed = false;
        _replaceBook(
          workbook == null
              ? null
              : SheetEditorController(workbook, readOnly: _readOnly),
        );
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

  Future<void> _save() async {
    final wsId = _wsId;
    final item = _item;
    final book = _book;
    if (wsId == null || item == null || book == null || _readOnly) return;
    if (_saving || !_dirty) return;
    final workbook = book.snapshot();
    final changes = book.changeCount;
    setState(() => _saving = true);
    try {
      final revision = await _repository.saveContent(
        wsId,
        item.id,
        content: workbook.toJson(),
        baseRevision: item.revision,
      );
      if (!mounted) return;
      book.markSaved(changes);
      setState(() {
        // Read the live item: a rename may have finished during the save.
        _item = _item?.copyWith(revision: revision, updatedAt: DateTime.now());
        _saving = false;
        _saveFailed = false;
      });
    } on OfficeRevisionConflict {
      if (!mounted) return;
      setState(() => _markSaveFailed(book));
      if (await confirmOfficeOpenLatest(context) && mounted) await _load();
    } on Object {
      if (!mounted) return;
      setState(() => _markSaveFailed(book));
      showAppToast(
        context,
        message: context.l10n.officeSaveFailed,
        variant: AppAlertVariant.destructive,
      );
    }
  }

  void _onSavePressed() => unawaited(_save());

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

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final item = _item;
    final ready = item != null && !_loading && _error == null;
    final saveState = _saveState;
    return OfficeUnsavedGuard(
      dirty: _dirty && !_readOnly,
      child: CallbackShortcuts(
        bindings: {
          const SingleActivator(LogicalKeyboardKey.keyS, meta: true):
              _onSavePressed,
          const SingleActivator(LogicalKeyboardKey.keyS, control: true):
              _onSavePressed,
        },
        child: AppScaffold(
          child: Stack(
            children: [
              ShellMiniNav(
                ownerId: 'sheets-workbook-nav',
                locations: {_location},
                deepLinkBackRoute: Routes.sheets,
                items: const [],
              ),
              ShellTitleOverride(
                ownerId: 'sheets-workbook-title',
                locations: {_location},
                title: item?.title ?? l10n.officeSheetsTitle,
                titleActionToken: (widget.itemId, ready, _access.canEdit),
                showLeadingBrand: false,
                onTitleSubmitted: ready && _access.canEdit && !_unsupported
                    ? _rename
                    : null,
              ),
              ShellChromeActions(
                ownerId: 'sheets-workbook-actions',
                locations: {_location},
                actions: [
                  if (!_readOnly)
                    ShellActionSpec(
                      id: 'sheets-save',
                      icon: LucideIcons.save,
                      tooltip: officeSaveLabel(l10n, saveState),
                      enabled: ready && _dirty && !_saving,
                      isLoading: _saving,
                      highlighted: _dirty,
                      callbackToken: saveState,
                      onPressed: _onSavePressed,
                    ),
                ],
              ),
              _body(context, saveState),
            ],
          ),
        ),
      ),
    );
  }

  Widget _body(BuildContext context, OfficeSaveState saveState) {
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
    final book = _book;
    if (_unsupported || book == null) {
      return AppStateMessage(
        icon: LucideIcons.fileSpreadsheet,
        title: l10n.officeUnsupportedTitle,
        message: _item == null ? null : l10n.officeUnsupportedDescription,
      );
    }
    return AppPageBody.fullBleed(
      child: SheetWorkbookEditor(
        controller: book,
        statusBar: OfficeEditorStatusBar(
          readOnly: _readOnly,
          saveState: saveState,
        ),
      ),
    );
  }
}
