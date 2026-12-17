part of 'mail_reader.dart';

IconData _mailMessageActionIcon(String action) => switch (action) {
  'snooze' => Icons.snooze_outlined,
  'unsnooze' => Icons.alarm_off_outlined,
  'mute' => Icons.volume_off_outlined,
  'unmute' => Icons.volume_up_outlined,
  'archive' => Icons.archive_outlined,
  'mark_read' => Icons.mark_email_read_outlined,
  'mark_unread' => Icons.mark_email_unread_outlined,
  'restore' => Icons.inbox_outlined,
  'trash' => Icons.delete_outline,
  'star' => Icons.star_border,
  'unstar' => Icons.star,
  _ => Icons.more_horiz,
};

/// A command as the dock, the floating bar and the More sheet render it.
typedef _MailCommandEntry = ({
  String id,
  IconData icon,
  String label,
  bool enabled,
  bool destructive,
  Future<void> Function() run,
});

extension _MailReaderChrome on _MailReaderState {
  bool get _unread =>
      _unreadOverride ?? _messages.any((message) => message['unread'] == true);

  bool get _muted =>
      _mutedOverride ?? (_messageStateMetadata?['muted'] == true);

  // Dock entries use method tear-offs, which compare equal across rebuilds, so
  // the registered group only changes when its contents do.
  Future<void> _replyLast() async {
    if (_messages.isNotEmpty) await _reply(_messages.last);
  }

  Future<void> _replyAllLast() async {
    if (_messages.isNotEmpty) await _reply(_messages.last, all: true);
  }

  Future<void> _forwardLast() async {
    if (_messages.isNotEmpty) await _reply(_messages.last, forward: true);
  }

  Future<void> _toggleStar() => _action(_starred ? 'unstar' : 'star');

  Future<void> _toggleRead() => _action(_unread ? 'mark_read' : 'mark_unread');

  /// As the default action, Mark unread returns to the list like Archive.
  Future<void> _quickToggleRead() =>
      _action(_unread ? 'mark_read' : 'mark_unread', close: !_unread);

  Future<void> _archiveOrRestore() =>
      _action(_canRestore ? 'restore' : 'archive', close: true);

  /// Delete closes the reader at once; the inbox offers Undo.
  Future<void> _trashMessage() => _action('trash', close: true);

  Future<void> _toggleSnooze() =>
      _action(_messageSnoozed ? 'unsnooze' : 'snooze');

  Future<void> _toggleMute() => _action(_muted ? 'unmute' : 'mute');

  Future<void> _toggleImagesAsync() async => _toggleReaderImages();

  Future<void> _chooseAppearanceAsync() => _chooseAppearance();

  void _setAppearance(String id) {
    unawaited(MailAppearancePreference.instance.selectMode(id));
  }

  /// Shares the newest message as plain text through the system sheet.
  Future<void> _shareMessage() async {
    final message = _messages.lastOrNull;
    if (message == null) return;
    final subject = _subjectText;
    final box = context.findRenderObject() as RenderBox?;
    await SharePlus.instance.share(
      ShareParams(
        subject: subject,
        text: mailShareText(
          subject: subject,
          message: message,
          profile: _person(message['fromAddress'] as String?),
          hiddenFallback: context.l10n.mailMember,
        ),
        sharePositionOrigin: box == null
            ? null
            : box.localToGlobal(Offset.zero) & box.size,
      ),
    );
  }

  String get _subjectText {
    final subject = widget.thread
        ? ((_detail?['thread'] as Map<String, dynamic>?)?['subject'] as String?)
        : (_detail?['subject'] as String?);
    return subject?.trim().isNotEmpty == true
        ? subject!.trim()
        : context.l10n.mailNoSubject;
  }

  /// The navbar shows where the message lives until its subject heading
  /// scrolls away, then the subject.
  String _navbarTitle(String subject) {
    if (_subjectInTitle && subject.isNotEmpty) return subject;
    final l10n = context.l10n;
    return switch (widget.sourceFolder) {
      'archive' => l10n.mailArchive,
      'trash' => l10n.mailTrash,
      'snoozed' => l10n.mailSnoozed,
      'muted' => l10n.mailMuted,
      'sent' => l10n.mailSent,
      'starred' => l10n.mailStarred,
      'spam' => l10n.mailSpam,
      'blocked' => l10n.mailBlocked,
      _ => l10n.mailInbox,
    };
  }

  Widget _readerChrome(String subject, {required bool dock}) => Stack(
    children: [
      ShellTitleOverride(
        ownerId: 'mail-reader',
        locations: const {Routes.mail},
        title: _navbarTitle(subject),
        showLeadingBrand: false,
      ),
      ShellChromeActions(
        ownerId: 'mail-reader',
        locations: const {Routes.mail},
        actionGroup: dock ? _dockGroup() : null,
        // The reader sits in Mail's own navigator at the Mail location, so
        // the dock's Back closes it back to the list instead of leaving Mail.
        // While the reader animates out, Back does nothing; the registration
        // retires with the reader. A reader opened from Notifications leaves
        // Back to the shell, which returns there in one step.
        onBack:
            widget.notificationEntry &&
                (ShellRouteTransitionScope.maybeOf(
                      context,
                    )?.hasNotificationsOrigin() ??
                    false)
            ? null
            : _closeFromBack,
      ),
    ],
  );

  MailReaderDockPlan _dockPlan({int slots = MailReaderDockPlan.phoneSlots}) =>
      MailReaderDockPlan.build(
        canSend: widget.canSend,
        preference: MailPrimaryActionPreference.instance.value,
        quarantined: _quarantined,
        inTrash: widget.sourceFolder == 'trash',
        canRestore: _canRestore,
        unread: _unread,
        starred: _starred,
        snoozed: _messageSnoozed,
        thread: widget.thread,
        muted: _muted,
        slots: slots,
      );

  _MailCommandEntry _commandEntry(
    MailReaderCommand command, {
    bool primary = false,
  }) {
    final l10n = context.l10n;
    final ready = !_busy && _detail != null;
    final (icon, label, run, enabled) = switch (command) {
      MailReaderCommand.reply => (
        Icons.reply_outlined,
        l10n.mailReply,
        _replyLast,
        ready && _messages.isNotEmpty,
      ),
      MailReaderCommand.replyAll => (
        Icons.reply_all_outlined,
        l10n.mailReplyAll,
        _replyAllLast,
        ready && _messages.isNotEmpty,
      ),
      MailReaderCommand.forward => (
        Icons.forward_outlined,
        l10n.mailForward,
        _forwardLast,
        ready && _messages.isNotEmpty,
      ),
      MailReaderCommand.archive => (
        Icons.archive_outlined,
        l10n.mailArchive,
        _archiveOrRestore,
        ready && !_readPending,
      ),
      MailReaderCommand.restore => (
        Icons.inbox_outlined,
        l10n.mailRestore,
        _archiveOrRestore,
        ready && !_readPending,
      ),
      MailReaderCommand.trash => (
        _mailMessageActionIcon('trash'),
        l10n.commonDelete,
        _trashMessage,
        ready && !_readPending,
      ),
      MailReaderCommand.markRead => (
        _mailMessageActionIcon('mark_read'),
        l10n.mailMarkRead,
        primary ? _quickToggleRead : _toggleRead,
        ready && !_readPending,
      ),
      MailReaderCommand.markUnread => (
        _mailMessageActionIcon('mark_unread'),
        l10n.mailMarkUnread,
        primary ? _quickToggleRead : _toggleRead,
        ready && !_readPending,
      ),
      MailReaderCommand.star => (
        Icons.star_border_rounded,
        l10n.mailStar,
        _toggleStar,
        ready,
      ),
      MailReaderCommand.unstar => (
        Icons.star_rounded,
        l10n.mailUnstar,
        _toggleStar,
        ready,
      ),
      MailReaderCommand.snooze => (
        _mailMessageActionIcon('snooze'),
        l10n.mailSnooze,
        _toggleSnooze,
        ready,
      ),
      MailReaderCommand.unsnooze => (
        _mailMessageActionIcon('unsnooze'),
        l10n.mailUnsnooze,
        _toggleSnooze,
        ready,
      ),
      MailReaderCommand.mute => (
        _mailMessageActionIcon('mute'),
        l10n.mailMute,
        _toggleMute,
        ready,
      ),
      MailReaderCommand.unmute => (
        _mailMessageActionIcon('unmute'),
        l10n.mailUnmute,
        _toggleMute,
        ready,
      ),
      MailReaderCommand.labels => (
        Icons.label_outline,
        l10n.mailLabels,
        _readerLabels,
        ready,
      ),
      MailReaderCommand.move => (
        Icons.drive_file_move_outlined,
        l10n.mailMove,
        _moveMessage,
        ready,
      ),
      MailReaderCommand.appearance => (
        Icons.contrast_rounded,
        l10n.mailMessageAppearance,
        _chooseAppearanceAsync,
        true,
      ),
      MailReaderCommand.images => (
        _showImages ? Icons.image_outlined : Icons.image_not_supported_outlined,
        _showImages ? l10n.mailHideImages : l10n.mailLoadImages,
        _toggleImagesAsync,
        true,
      ),
      MailReaderCommand.share => (
        Icons.ios_share_outlined,
        l10n.commonShare,
        _shareMessage,
        _detail != null,
      ),
    };
    return (
      id: command.id,
      icon: icon,
      label: label,
      enabled: enabled,
      destructive: command == MailReaderCommand.trash,
      run: run,
    );
  }

  /// The phone's one action area: Back, the plan's bar with More, and the
  /// default action (Archive) as the filled circle.
  ShellDockActionGroup _dockGroup() {
    final plan = _dockPlan();
    final appearance = MailAppearancePreference.instance.value;

    ShellDockGroupAction action(
      MailReaderCommand command, {
      bool primary = false,
    }) {
      final entry = _commandEntry(command, primary: primary);
      return ShellDockGroupAction(
        id: entry.id,
        icon: entry.icon,
        label: entry.label,
        enabled: entry.enabled,
        destructive: entry.destructive,
        onPressed: entry.run,
      );
    }

    ShellDockMoreItem more(MailReaderCommand command) =>
        command == MailReaderCommand.appearance
        ? ShellDockChoice(
            id: command.id,
            icon: Icons.contrast_rounded,
            label: context.l10n.mailMessageAppearance,
            options: [
              for (final choice in mailAppearanceLabels(context).entries)
                (id: choice.key, label: choice.value),
            ],
            selectedId: appearance?.name ?? 'auto',
            onSelected: _setAppearance,
          )
        : action(command);

    return ShellDockActionGroup(
      primary: switch (plan.primary) {
        null => null,
        final command => action(command, primary: true),
      },
      actions: [for (final command in plan.bar) action(command)],
      more: [
        for (final section in plan.more)
          [for (final command in section) more(command)],
      ],
    );
  }

  Future<void> _chooseAppearance() async {
    final preference = MailAppearancePreference.instance;
    final selected = preference.value?.name ?? 'auto';
    final value = await showAppActionSheet<String>(
      context: context,
      useRootNavigator: true,
      title: context.l10n.mailMessageAppearance,
      actions: [
        for (final choice in mailAppearanceLabels(context).entries)
          AppSheetAction(
            label: choice.value,
            icon: choice.key == selected ? Icons.check : null,
            value: choice.key,
          ),
      ],
    );
    if (value != null) await preference.selectMode(value);
  }

  /// The floating bar's More sheet: what [plan] left off the bar.
  Future<void> _chooseAction(MailReaderDockPlan plan) async {
    if (_busy || _detail == null) return;
    final entries = [
      for (final section in plan.more)
        for (final command in section) _commandEntry(command),
    ];
    final value = await showAppActionSheet<String>(
      context: context,
      useRootNavigator: true,
      title: _subjectText,
      actions: [
        for (final entry in entries)
          AppSheetAction(
            label: entry.label,
            icon: entry.icon,
            value: entry.id,
            destructive: entry.destructive,
            enabled: entry.enabled,
          ),
      ],
    );
    if (!mounted || value == null) return;
    await entries.firstWhere((entry) => entry.id == value).run();
  }

  /// Lists the destinations for the open message and applies the chosen one.
  Future<void> _moveMessage() async {
    if (_busy || _detail == null || _quarantined) return;
    final l10n = context.l10n;
    final destinations = mailMoveDestinations(
      sourceFolder: widget.sourceFolder,
      folders: widget.folders,
    );
    if (destinations.isEmpty) return;
    final destination = await showAppActionSheet<MailMoveDestination>(
      context: context,
      useRootNavigator: true,
      title: l10n.mailSwipeMove,
      actions: [
        for (final item in destinations)
          AppSheetAction(
            label: switch (item.action) {
              'restore' => l10n.mailInbox,
              'archive' => l10n.mailArchive,
              'trash' => l10n.mailTrash,
              _ => item.name!,
            },
            icon: switch (item.action) {
              'restore' => Icons.inbox_outlined,
              'archive' => Icons.archive_outlined,
              'trash' => Icons.delete_outline,
              _ => Icons.folder_outlined,
            },
            value: item,
            destructive: item.action == 'trash',
          ),
      ],
    );
    if (!mounted || destination == null) return;
    await _action(
      destination.action,
      close: true,
      folderId: destination.folderId,
    );
  }
}
