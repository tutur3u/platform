import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/mail/view/mail_primary_action_preference.dart';
import 'package:mobile/features/mail/view/mail_reader_dock_plan.dart';

MailReaderDockPlan _plan({
  bool canSend = true,
  MailPrimaryAction preference = MailPrimaryAction.archive,
  bool quarantined = false,
  bool inTrash = false,
  bool canRestore = false,
  bool unread = false,
  bool starred = false,
  bool snoozed = false,
  bool thread = false,
  bool muted = false,
  int slots = MailReaderDockPlan.phoneSlots,
}) => MailReaderDockPlan.build(
  canSend: canSend,
  preference: preference,
  quarantined: quarantined,
  inTrash: inTrash,
  canRestore: canRestore,
  unread: unread,
  starred: starred,
  snoozed: snoozed,
  thread: thread,
  muted: muted,
  slots: slots,
);

List<MailReaderCommand> _all(MailReaderDockPlan plan) => [
  ?plan.primary,
  ...plan.bar,
  ...plan.more.expand((section) => section),
];

void main() {
  test('a phone shows Archive filled, then Reply, Delete and More', () {
    final plan = _plan(thread: true);
    expect(plan.primary, MailReaderCommand.archive);
    expect(plan.bar, [MailReaderCommand.reply, MailReaderCommand.trash]);
    expect(plan.more, [
      [MailReaderCommand.replyAll, MailReaderCommand.forward],
      [
        MailReaderCommand.star,
        MailReaderCommand.markUnread,
        MailReaderCommand.snooze,
        MailReaderCommand.mute,
        MailReaderCommand.labels,
        MailReaderCommand.move,
      ],
      [
        MailReaderCommand.appearance,
        MailReaderCommand.images,
        MailReaderCommand.share,
      ],
    ]);
  });

  test('a roomy bar holds every frequent command', () {
    final plan = _plan(slots: MailReaderDockPlan.maxSlots);
    expect(plan.primary, MailReaderCommand.archive);
    expect(plan.bar, [
      MailReaderCommand.reply,
      MailReaderCommand.replyAll,
      MailReaderCommand.forward,
      MailReaderCommand.markUnread,
      MailReaderCommand.star,
      MailReaderCommand.labels,
      MailReaderCommand.trash,
    ]);
    expect(plan.more.first, [MailReaderCommand.snooze, MailReaderCommand.move]);
  });

  test('every command has exactly one home in every state and width', () {
    const bools = [false, true];
    for (final preference in MailPrimaryAction.values) {
      for (var slots = 0; slots <= MailReaderDockPlan.maxSlots + 1; slots++) {
        for (final canSend in bools) {
          for (final canRestore in bools) {
            for (final unread in bools) {
              final plan = _plan(
                preference: preference,
                slots: slots,
                canSend: canSend,
                canRestore: canRestore,
                unread: unread,
                thread: true,
              );
              final ids = [for (final command in _all(plan)) command.id];
              expect(ids.toSet(), hasLength(ids.length), reason: '$ids');
              expect(
                ids,
                containsAll([
                  if (canSend) ...['reply', 'reply-all', 'forward'],
                  'archive',
                  'trash',
                  'read',
                  'star',
                  'labels',
                  'snooze',
                  'mute',
                  'move',
                  'appearance',
                  'images',
                  'share',
                ]),
              );
            }
          }
        }
      }
    }
  });

  test('a default of Delete fills Delete and keeps Archive on the bar', () {
    final plan = _plan(preference: MailPrimaryAction.trash);
    expect(plan.primary, MailReaderCommand.trash);
    expect(plan.bar, [MailReaderCommand.reply, MailReaderCommand.archive]);
  });

  test('a default of Mark unread follows the read state', () {
    expect(
      _plan(preference: MailPrimaryAction.markUnread).primary,
      MailReaderCommand.markUnread,
    );
    expect(
      _plan(preference: MailPrimaryAction.markUnread, unread: true).primary,
      MailReaderCommand.markRead,
    );
  });

  test('archived and trashed mail restores from the filled button', () {
    expect(_plan(canRestore: true).primary, MailReaderCommand.restore);
    final trash = _plan(canRestore: true, inTrash: true);
    expect(trash.primary, MailReaderCommand.restore);
    expect(_all(trash), isNot(contains(MailReaderCommand.trash)));
    expect(
      _plan(
        preference: MailPrimaryAction.trash,
        inTrash: true,
        canRestore: true,
      ).primary,
      MailReaderCommand.restore,
    );
  });

  test('quarantined mail offers no Archive, Move or Delete', () {
    final plan = _plan(quarantined: true);
    expect(plan.primary, isNull);
    for (final command in const [
      MailReaderCommand.archive,
      MailReaderCommand.restore,
      MailReaderCommand.move,
      MailReaderCommand.trash,
    ]) {
      expect(_all(plan), isNot(contains(command)));
    }
  });

  test('state-dependent commands follow the message', () {
    expect(_all(_plan(unread: true)), contains(MailReaderCommand.markRead));
    expect(_all(_plan(starred: true)), contains(MailReaderCommand.unstar));
    expect(_all(_plan(snoozed: true)), contains(MailReaderCommand.unsnooze));
    expect(_all(_plan()), isNot(contains(MailReaderCommand.mute)));
    expect(
      _all(_plan(thread: true, muted: true)),
      contains(MailReaderCommand.unmute),
    );
  });

  test('a mailbox that cannot send fills the bar with its own commands', () {
    final plan = _plan(canSend: false);
    expect(plan.bar, [MailReaderCommand.markUnread, MailReaderCommand.trash]);
    expect(_all(plan), isNot(contains(MailReaderCommand.reply)));
  });
}
