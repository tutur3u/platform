import 'package:mobile/features/mail/view/mail_primary_action_preference.dart';

/// Everything the reader can do with the open conversation. State decides
/// which half of a pair is offered: a starred message offers [unstar].
enum MailReaderCommand {
  reply('reply'),
  replyAll('reply-all'),
  forward('forward'),
  archive('archive'),
  restore('archive'),
  trash('trash'),
  markRead('read'),
  markUnread('read'),
  star('star'),
  unstar('star'),
  snooze('snooze'),
  unsnooze('snooze'),
  mute('mute'),
  unmute('mute'),
  labels('labels'),
  move('move'),
  appearance('appearance'),
  images('images'),
  share('share');

  const MailReaderCommand(this.id);

  /// Stable across a pair's states, so a control keeps its place and identity
  /// when the state flips.
  final String id;
}

/// Where each command of the open conversation lives.
///
/// The reader has one action area, a floating bar at the bottom: the shell's
/// dock on phones, Mail's own bar elsewhere. [primary] is its filled button,
/// [bar] its plain buttons and [more] the sections of its More sheet. A
/// command appears in exactly one of them.
class MailReaderDockPlan {
  const MailReaderDockPlan({
    required this.primary,
    required this.bar,
    required this.more,
  });

  /// [slots] is the number of plain buttons the bar has room for. Commands
  /// take them by how often they are used and the rest move to More.
  factory MailReaderDockPlan.build({
    required bool canSend,
    required MailPrimaryAction preference,
    required bool quarantined,
    required bool inTrash,
    required bool canRestore,
    required bool unread,
    bool starred = false,
    bool snoozed = false,
    bool thread = false,
    bool muted = false,
    int slots = phoneSlots,
  }) {
    final archive = quarantined
        ? null
        : canRestore
        ? MailReaderCommand.restore
        : MailReaderCommand.archive;
    final trash = quarantined || inTrash ? null : MailReaderCommand.trash;
    final read = unread
        ? MailReaderCommand.markRead
        : MailReaderCommand.markUnread;
    final star = starred ? MailReaderCommand.unstar : MailReaderCommand.star;
    final primary = switch (preference) {
      MailPrimaryAction.markUnread => read,
      // Delete is unavailable in Trash and quarantine, where Archive or
      // Restore takes its place.
      MailPrimaryAction.trash => trash ?? archive,
      MailPrimaryAction.archive => archive,
    };

    final ranked = [
      if (canSend) MailReaderCommand.reply,
      if (archive != null && archive != primary) archive,
      if (trash != null && trash != primary) trash,
      if (canSend) ...const [
        MailReaderCommand.replyAll,
        MailReaderCommand.forward,
      ],
      if (read != primary) read,
      star,
      MailReaderCommand.labels,
    ];
    final onBar = ranked.take(slots).toSet();

    List<MailReaderCommand> rest(List<MailReaderCommand?> commands) => [
      for (final command in commands)
        if (command != null && command != primary && !onBar.contains(command))
          command,
    ];
    return MailReaderDockPlan(
      primary: primary,
      bar: [
        for (final command in _barOrder)
          if (onBar.contains(command)) command,
      ],
      more: [
        for (final section in [
          rest([
            if (canSend) ...const [
              MailReaderCommand.reply,
              MailReaderCommand.replyAll,
              MailReaderCommand.forward,
            ],
          ]),
          rest([
            star,
            read,
            if (snoozed)
              MailReaderCommand.unsnooze
            else
              MailReaderCommand.snooze,
            if (thread)
              if (muted) MailReaderCommand.unmute else MailReaderCommand.mute,
            MailReaderCommand.labels,
            archive,
            if (!quarantined) MailReaderCommand.move,
          ]),
          rest(const [
            MailReaderCommand.appearance,
            MailReaderCommand.images,
            MailReaderCommand.share,
          ]),
          rest([trash]),
        ])
          if (section.isNotEmpty) section,
      ],
    );
  }

  /// The phone dock: two commands between Back and the filled button, with
  /// More as the third slot.
  static const int phoneSlots = 2;

  /// Slots from which every ranked command is on the bar.
  static const int maxSlots = 7;

  static const List<MailReaderCommand> _barOrder = [
    MailReaderCommand.reply,
    MailReaderCommand.replyAll,
    MailReaderCommand.forward,
    MailReaderCommand.markRead,
    MailReaderCommand.markUnread,
    MailReaderCommand.star,
    MailReaderCommand.unstar,
    MailReaderCommand.labels,
    MailReaderCommand.archive,
    MailReaderCommand.restore,
    MailReaderCommand.trash,
  ];

  /// The filled button: the user's default email action, Archive unless they
  /// chose another. Null when the message allows none.
  final MailReaderCommand? primary;
  final List<MailReaderCommand> bar;

  /// More sheet sections: replies, the message's state, its display, Delete.
  final List<List<MailReaderCommand>> more;
}
