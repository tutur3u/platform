part of 'mail_reader.dart';

/// Layout width of one icon button in the bar, with the gap after it.
const double _barSlotWidth = kAppMinTapTarget + 4;

/// The reader's one action area outside the phone dock: a floating bar with
/// the default action filled, then the plan's commands by available width,
/// More and, in a split pane, Close.
extension _MailReaderPaneHeader on _MailReaderState {
  Widget _readerActionBar({
    required double bottomClearance,
    required bool closable,
    required bool compact,
  }) => LayoutBuilder(
    builder: (context, constraints) {
      final l10n = context.l10n;
      final room = MailActionBar.innerWidth(constraints.maxWidth);
      // The filled button, More and Close always show.
      final fixed = closable ? 3 : 2;
      final slots = ((room / _barSlotWidth).floor() - fixed).clamp(
        1,
        MailReaderDockPlan.maxSlots,
      );
      final plan = _dockPlan(slots: slots);
      final primary = plan.primary;
      // Words go to the two commands used most, once every icon fits. A
      // [compact] bar, for a phone on its side, shows icons only.
      final named = [
        ?primary,
        if (plan.bar.contains(MailReaderCommand.reply)) MailReaderCommand.reply,
      ];
      // A named button is measured by its word instead of an icon slot.
      final icons =
          fixed + plan.bar.length - (primary == null ? 1 : 0) - named.length;
      final labelled =
          !compact &&
          room >=
              icons * _barSlotWidth +
                  named.fold<double>(
                    0,
                    (sum, command) =>
                        sum +
                        MailBarButton.labelExtent(
                          context,
                          _commandEntry(command).label,
                        ),
                  );
      final ready = !_busy && _detail != null;

      Widget button(MailReaderCommand command, {bool filled = false}) {
        final entry = _commandEntry(command, primary: filled);
        return MailBarButton(
          key: ValueKey('mail-reader-${entry.id}'),
          icon: entry.icon,
          iconColor: command == MailReaderCommand.unstar
              ? AppTokens.of(context).colorScheme.warning
              : null,
          label: entry.label,
          shortcut: mailReaderShortcut(command),
          showLabel: labelled && named.contains(command),
          variant: filled
              ? AppButtonVariant.primary
              : command == MailReaderCommand.reply
              ? AppButtonVariant.secondary
              : AppButtonVariant.ghost,
          onPressed: entry.enabled ? () => unawaited(entry.run()) : null,
        );
      }

      return MailActionBar(
        surfaceKey: const ValueKey('mail-reader-bar'),
        label: l10n.mailMessageActions,
        bottomClearance: bottomClearance,
        fadesContent: true,
        children: [
          if (primary != null) button(primary, filled: true),
          for (final command in plan.bar) button(command),
          MailBarButton(
            key: const ValueKey('mail-reader-more'),
            icon: Icons.more_horiz,
            label: l10n.commonMoreOptions,
            showLabel: false,
            onPressed: ready ? () => unawaited(_chooseAction(plan)) : null,
          ),
          if (closable)
            MailBarButton(
              key: const ValueKey('mail-reader-close'),
              icon: Icons.close,
              label: MaterialLocalizations.of(context).closeButtonTooltip,
              shortcut: supportsDesktopShortcuts() ? 'Esc' : null,
              showLabel: false,
              onPressed: _close,
            ),
        ],
      );
    },
  );

  /// The subject once its heading has scrolled away, for a split pane whose
  /// navbar belongs to the inbox.
  Widget _paneSubject(String subject) {
    final tokens = AppTokens.of(context);
    return ExcludeSemantics(
      child: DecoratedBox(
        key: const ValueKey('mail-pane-subject'),
        decoration: BoxDecoration(
          color: tokens.colorScheme.background,
          border: Border(bottom: BorderSide(color: tokens.colorScheme.border)),
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: AppSpacing.lg,
            vertical: AppSpacing.sm,
          ),
          child: Text(
            subject,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.titleSmall,
          ),
        ),
      ),
    );
  }
}

bool handleMailReaderCommand(
  State<MailReader>? reader,
  MailKeyboardCommand command,
) {
  if (reader is! _MailReaderState ||
      reader._busy ||
      reader._childRouteOpen ||
      reader._accessRevoked ||
      reader._closing) {
    return false;
  }
  final canReply =
      reader.widget.canSend &&
      reader._messages.isNotEmpty &&
      !reader._quarantined;
  final run = switch (command) {
    MailKeyboardCommand.compose when reader.widget.canSend =>
      () => reader._reply(null),
    MailKeyboardCommand.reply when canReply => reader._replyLast,
    MailKeyboardCommand.replyAll when canReply => reader._replyAllLast,
    MailKeyboardCommand.forward when canReply => reader._forwardLast,
    MailKeyboardCommand.archive
        when !reader._quarantined &&
            reader.widget.sourceFolder != 'archive' &&
            reader.widget.sourceFolder != 'trash' =>
      () => reader._action('archive', close: true),
    MailKeyboardCommand.trash
        when !reader._quarantined && reader.widget.sourceFolder != 'trash' =>
      reader._trashMessage,
    MailKeyboardCommand.unread when !reader._readPending =>
      () => reader._action('mark_unread'),
    MailKeyboardCommand.star => reader._toggleStar,
    _ => null,
  };
  if (run == null ||
      (reader._detail == null && command != MailKeyboardCommand.compose)) {
    return false;
  }
  unawaited(run());
  return true;
}
