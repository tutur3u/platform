part of 'mail_page.dart';

bool _isUnread(Map<String, dynamic> row) =>
    row['unread'] == true || (row['unreadCount'] as int? ?? 0) > 0;

extension _MailWorkspaceToolbar on _MailWorkspaceState {
  bool get _canSelect =>
      !_mutating && _accessVerified && _folder != 'drafts' && _canSubmitWrites;

  void _toggleSelection(String id) {
    if (!_canSelect) return;
    _updateState(() {
      if (!_selected.remove(id)) _selected.add(id);
    });
  }

  Iterable<Map<String, dynamic>> get _chosen =>
      _items.where((row) => _selected.contains(row['id']));

  bool get _allStarred => _chosen.every((row) => row['starred'] == true);

  void _selectMatching(bool Function(Map<String, dynamic>) matches) {
    if (!_canSelect) return;
    _updateState(() {
      _selected
        ..clear()
        ..addAll(_items.where(matches).map((item) => item['id'] as String));
    });
  }

  Future<void> _chooseBulkLabel(String action) async {
    final box = _mailboxId;
    final list = _visibleListKey;
    final ids = Set.of(_selected);
    final l10n = context.l10n;
    final labelId = await _chooseMailOption(
      action == 'add_label' ? l10n.mailAddLabel : l10n.mailRemoveLabel,
      {
        for (final label in _labels)
          if (label['kind'] == 'custom')
            'label:${label['id']}': label['name'] as String,
      },
      null,
    );
    if (!mounted ||
        labelId == null ||
        !_canSelect ||
        box != _mailboxId ||
        list != _visibleListKey ||
        ids.length != _selected.length ||
        !_selected.containsAll(ids)) {
      return;
    }
    final id = labelId.substring(6);
    if (_labels.any(
      (label) => label['id'] == id && label['kind'] == 'custom',
    )) {
      await _bulk(action, labelId: id);
    }
  }

  Widget _buildMailBulkToolbar() {
    final l10n = context.l10n;
    final read = !_chosen.any(_isUnread);
    final starred = _allStarred;
    final restore = _folder == 'archive' || _folder == 'trash';
    final customLabels = _labels.any((label) => label['kind'] == 'custom');
    final list = _visibleListKey;
    final ids = Set.of(_selected);
    final menu = <String, (IconData, String)>{
      'all': (Icons.select_all, l10n.mailSelectAll),
      'unread': (Icons.mark_email_unread_outlined, l10n.mailSelectUnread),
      'read': (Icons.mark_email_read_outlined, l10n.mailSelectRead),
      'starred': (Icons.star_outline, l10n.mailSelectStarred),
      'unstarred': (Icons.star_border, l10n.mailSelectUnstarred),
      if (customLabels) ...{
        'add_label': (Icons.new_label_outlined, l10n.mailAddLabel),
        'remove_label': (Icons.label_off_outlined, l10n.mailRemoveLabel),
      },
      if (_threads)
        if (_folder == 'muted')
          'unmute': (Icons.volume_up_outlined, l10n.mailUnmute)
        else
          'mute': (Icons.volume_off_outlined, l10n.mailMute),
      if (_folder == 'snoozed')
        'unsnooze': (Icons.alarm_off, l10n.mailUnsnooze)
      else
        'snooze': (Icons.snooze_outlined, l10n.mailSnooze),
      if (!read && _chosen.any((row) => !_isUnread(row)))
        'mark_unread': (Icons.mark_email_unread_outlined, l10n.mailMarkUnread),
      if (!starred && _chosen.any((row) => row['starred'] == true))
        'unstar': (Icons.star, l10n.mailUnstar),
    };
    Widget action(String name, String label, IconData icon) => IconButton(
      key: ValueKey('mail-bulk-$name'),
      tooltip: label,
      onPressed: _canSelect ? () => unawaited(_bulk(name)) : null,
      icon: Icon(icon),
    );
    return Row(
      key: const ValueKey('mail-bulk-toolbar'),
      children: [
        IconButton(
          tooltip: l10n.commonCancel,
          onPressed: _mutating ? null : () => _updateState(_selected.clear),
          icon: const Icon(Icons.close),
        ),
        Text(
          '${_selected.length}',
          semanticsLabel: l10n.mailSelectionCount(_selected.length),
        ),
        Expanded(
          child: AppHorizontalScrollView(
            child: Row(
              children: [
                if (restore)
                  action('restore', l10n.mailRestore, Icons.inbox_outlined)
                else
                  action('archive', l10n.mailArchive, Icons.archive_outlined),
                if (_folder != 'trash')
                  action('trash', l10n.mailTrash, Icons.delete_outline),
                if (read)
                  action(
                    'mark_unread',
                    l10n.mailMarkUnread,
                    Icons.mark_email_unread_outlined,
                  )
                else
                  action(
                    'mark_read',
                    l10n.mailMarkRead,
                    Icons.mark_email_read_outlined,
                  ),
                if (starred)
                  action('unstar', l10n.mailUnstar, Icons.star)
                else
                  action('star', l10n.mailStar, Icons.star_border),
              ],
            ),
          ),
        ),
        PopupMenuButton<String>(
          key: const ValueKey('mail-bulk-menu'),
          enabled: _canSelect,
          tooltip: l10n.commonMoreOptions,
          icon: const Icon(Icons.more_vert),
          itemBuilder: (_) => [
            for (final entry in menu.entries)
              PopupMenuItem(
                value: entry.key,
                child: Row(
                  spacing: AppSpacing.sm,
                  children: [
                    Icon(entry.value.$1),
                    Expanded(child: Text(entry.value.$2)),
                  ],
                ),
              ),
          ],
          onSelected: (choice) {
            if (!mounted ||
                !_canSelect ||
                list != _visibleListKey ||
                ids.length != _selected.length ||
                !_selected.containsAll(ids)) {
              return;
            }
            switch (choice) {
              case 'all':
                _selectMatching((_) => true);
              case 'read':
              case 'unread':
                _selectMatching(
                  (row) => _isUnread(row) == (choice == 'unread'),
                );
              case 'starred':
              case 'unstarred':
                _selectMatching(
                  (row) => (row['starred'] == true) == (choice == 'starred'),
                );
              case 'add_label':
              case 'remove_label':
                unawaited(_chooseBulkLabel(choice));
              case 'mute':
              case 'unmute':
              case 'snooze':
              case 'mark_unread':
              case 'unstar':
              case 'unsnooze':
                unawaited(_bulk(choice));
            }
          },
        ),
      ],
    );
  }
}
