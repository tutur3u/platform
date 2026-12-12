import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/products/library_kind.dart';
import 'package:mobile/features/guest/sync/guest_sync.dart';
import 'package:mobile/features/guest/sync/guest_target_picker.dart';
import 'package:mobile/l10n/l10n.dart';

typedef _Group = (Enum, String);

class GuestSyncView extends StatefulWidget {
  const GuestSyncView({
    required this.sync,
    required this.valid,
    required this.rows,
    required this.account,
    required this.workspace,
    required this.shared,
    super.key,
  });

  final GuestSync sync;
  final ValueListenable<bool> valid;
  final List<GuestRecord> rows;
  final String account;
  final String workspace;
  final bool shared;

  @override
  State<GuestSyncView> createState() => _GuestSyncViewState();
}

class _GuestSyncViewState extends State<GuestSyncView> {
  final _selected = <GuestRecord>{};
  bool _busy = false;
  bool _copying = false;
  String? _error;
  late final _groups = <_Group, List<GuestRecord>>{};
  _Group? _group;
  GuestSync get _sync => widget.sync;
  bool get _active => mounted && _sync.active();

  @override
  void initState() {
    super.initState();
    for (final row in widget.rows) {
      _groups.putIfAbsent((row.product, row.groupKey), () => []).add(row);
    }
    _group = _groups.keys.firstOrNull;
  }

  String _name(_Group group) {
    final l = context.l10n;
    final (product, key) = group;
    return switch (product) {
      GuestProduct.tasks =>
        key == 'true' ? l.guestSyncDoneTasks : l.guestSyncOpenTasks,
      GuestProduct.finance => '${l.financeTitle} · $key',
      final GuestProduct p => p.label(l),
      final LibraryKind kind => kind.contentFor(l),
      _ => throw StateError('Unknown device product'),
    };
  }

  String? _effect(GuestRecord row) {
    final l = context.l10n;
    if (row.asNote && row.product != GuestProduct.notes) {
      return l.guestSyncNotes;
    }
    return switch (row.product) {
      GuestProduct.calendar => l.guestSyncCalendar,
      GuestProduct.habits => l.guestSyncHabits,
      LibraryKind.drive => l.guestSyncDrive,
      LibraryKind.cms => l.guestSyncCms,
      _ => null,
    };
  }

  String _preview(GuestRecord row) => [
    if (row.product == GuestProduct.finance)
      '${guestAmount(row.data['amount'] as int, row.groupKey)} ${row.groupKey}',
    if (row.product == GuestProduct.inventory)
      '${context.l10n.guestQuantity} · ${row.data['quantity']}',
    if (row.product == GuestProduct.finance ||
        row.product == GuestProduct.calendar ||
        row.product == GuestProduct.timer)
      guestDateTime(context, row.date.toLocal()),
    if (row.data['end'] case final String end)
      guestDateTime(context, DateTime.parse(end).toLocal()),
    if (row.data['days'] case final List<dynamic> days) days.join(', '),
    if (row.extra.isNotEmpty) row.extra,
    if (row.group.isNotEmpty) row.group,
    if (row.body.isNotEmpty) row.body,
  ].join(' · ');

  Future<void> _choose() async {
    final chosen = await showAppChoiceSheet<_Group>(
      context: context,
      title: context.l10n.guestSyncTitle,
      choices: [
        for (final entry in _groups.entries)
          AppSheetChoice(
            value: entry.key,
            label: '${_name(entry.key)} (${entry.value.length})',
          ),
      ],
      selected: _group,
    );
    if (!_active || chosen == null || chosen == _group) return;
    setState(() {
      _group = chosen;
      _selected.clear();
      _error = null;
    });
  }

  String get _identity {
    final l = context.l10n;
    return '${l.guestSyncAccount} · ${widget.account}\n'
        '${l.guestSyncWorkspaceLabel} · ${widget.workspace}';
  }

  Future<bool?> _confirm({
    required String title,
    required String message,
    required String confirm,
    required String cancel,
  }) {
    final l = context.l10n;
    return showAppDialog<bool>(
      context: context,
      builder: (dialog) => ValueListenableBuilder(
        valueListenable: widget.valid,
        builder: (_, current, _) => AppDialog(
          title: title,
          content: Text(current ? message : l.guestSyncExpired),
          actions: current
              ? [
                  AppButton.ghost(
                    onPressed: () => Navigator.of(dialog).pop(false),
                    child: Text(cancel),
                  ),
                  AppButton.primary(
                    onPressed: () => Navigator.of(dialog).pop(true),
                    child: Text(confirm),
                  ),
                ]
              : [
                  AppButton.ghost(
                    onPressed: () => Navigator.of(dialog).pop(),
                    child: Text(l.commonCancel),
                  ),
                ],
        ),
      ),
    );
  }

  Future<void> _resolve(GuestRecord row) async {
    final l = context.l10n;
    final found = await _confirm(
      title: l.guestSyncResolve,
      message:
          '$_identity\n${_sync.pendingSummary(row)}\n${l.guestSyncUnknown}',
      confirm: l.guestSyncFound,
      cancel: l.guestSyncMissing,
    );
    if (!_active || found == null) return;
    setState(() => _busy = true);
    try {
      await _sync.resolve(row, found: found);
    } on Object {
      _error = l.guestStorageError;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _review() async {
    if (_busy || _selected.isEmpty || !_active) return;
    final l = context.l10n;
    final rows = _selected.toList();
    final changed = rows
        .where((row) => _sync.status(row) == GuestSyncState.changed)
        .toSet();
    setState(() {
      _busy = true;
      _error = null;
    });
    var choosing = true;
    try {
      GuestTarget? target;
      if (needsGuestTarget(rows.first.product)) {
        target = await pickGuestTarget(context, _sync, rows);
        if (target == null || !mounted || !_active) return;
      }
      choosing = false;
      final confirmed = await _confirm(
        title: l.guestSyncConfirm,
        message: [
          _identity,
          if (widget.shared) l.guestSyncShared,
          _name(_group!),
          if (target != null) target.label,
          ?_effect(rows.first),
          if (changed.isNotEmpty) l.guestSyncDuplicate,
          for (final row in rows) ...[
            '• ${row.title}',
            if (_preview(row).isNotEmpty) _preview(row),
          ],
        ].join('\n'),
        confirm: l.guestSyncCopy,
        cancel: l.commonCancel,
      );
      if (confirmed != true || !_active) return;
      setState(() => _copying = true);
      for (final row in rows) {
        if (!_active) return;
        final state = await _sync.copy(
          row,
          target: target,
          allowNewCopy: changed.contains(row),
        );
        if (!_active) return;
        setState(() => _selected.remove(row));
        if (state != GuestSyncState.copied) break;
      }
    } on Object {
      _error = choosing ? l.guestSyncFailed : l.guestStorageError;
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _copying = false;
        });
      }
    }
  }

  Widget _tile(GuestRecord row) {
    final l = context.l10n;
    final state = _sync.status(row);
    final label = switch (state) {
      GuestSyncState.blocked => row.blockReason(_sync.l10n),
      GuestSyncState.ready => null,
      GuestSyncState.copied => l.guestSyncCopied,
      GuestSyncState.changed => l.guestSyncChanged,
      GuestSyncState.retry when _sync.wasRejected(row) => l.guestSyncRejected,
      GuestSyncState.retry => [
        l.guestSyncRetry,
        ?_sync.retryTarget(row)?.label,
      ].join(' · '),
      GuestSyncState.review => l.guestSyncUnknown,
      GuestSyncState.running => l.guestSyncRunning,
    };
    final disabled =
        _busy ||
        state == GuestSyncState.blocked ||
        state == GuestSyncState.copied ||
        state == GuestSyncState.review ||
        state == GuestSyncState.running;
    final preview = _preview(row);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        AppCheckboxRow(
          padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
          title: Text(row.title),
          subtitle: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (preview.isNotEmpty)
                Text(preview, maxLines: 2, overflow: TextOverflow.ellipsis),
              if (state == GuestSyncState.changed && _sync.wasRejected(row))
                Semantics(liveRegion: true, child: Text(l.guestSyncRejected)),
              if (label != null)
                Semantics(liveRegion: true, child: Text(label)),
            ],
          ),
          value: _selected.contains(row),
          onChanged: disabled
              ? null
              : (checked) => setState(() {
                  _error = null;
                  if (checked != true) {
                    _selected.remove(row);
                  } else if (_selected.length >= 25) {
                    _error = l.guestSyncLimit;
                  } else {
                    _selected.add(row);
                  }
                }),
        ),
        if (state == GuestSyncState.review)
          AppButton.outline(
            onPressed: _busy ? null : () => _resolve(row),
            child: Text(l.guestSyncResolve),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final rows = _groups[_group] ?? [];
    return AppSheetScaffold(
      title: l.guestSyncTitle,
      slivers: [
        SliverToBoxAdapter(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(_identity),
              AppButton.ghost(
                onPressed: _busy ? null : () => Navigator.of(context).pop(true),
                child: Text(l.guestSyncWorkspace),
              ),
              if (rows.isEmpty)
                Text(l.guestSyncEmpty)
              else ...[
                Text(l.guestSyncHint),
                const AppGap(AppSpacing.sm),
                AppButton.outline(
                  onPressed: _busy || _groups.length < 2 ? null : _choose,
                  trailing: _groups.length < 2
                      ? null
                      : const Icon(LucideIcons.chevronDown),
                  child: Text('${_name(_group!)} (${rows.length})'),
                ),
                if (_effect(rows.first) case final hint?) Text(hint),
              ],
              if (_error != null)
                Semantics(liveRegion: true, child: Text(_error!)),
            ],
          ),
        ),
        SliverList.builder(
          itemCount: rows.length,
          itemBuilder: (_, index) => _tile(rows[index]),
        ),
      ],
      actions: [
        if (rows.isNotEmpty)
          AppButton.primary(
            loading: _copying,
            onPressed: _busy || _selected.isEmpty ? null : _review,
            child: Text('${l.guestSyncReview} (${_selected.length})'),
          ),
      ],
    );
  }
}
