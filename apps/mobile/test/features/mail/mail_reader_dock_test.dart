import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/mail/data/mail_repository.dart';
import 'package:mobile/features/mail/view/mail_action_bar.dart';
import 'package:mobile/features/mail/view/mail_appearance_control.dart';
import 'package:mobile/features/mail/view/mail_html_document.dart';
import 'package:mobile/features/mail/view/mail_primary_action_preference.dart';
import 'package:mobile/features/mail/view/mail_reader.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mocktail/mocktail.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/pump_app.dart';

class _Repository extends Mock implements MailRepository {}

const _folders = <Map<String, dynamic>>[
  {'id': 'folder-1', 'name': 'Receipts', 'kind': 'custom'},
];

Map<String, dynamic> _detail({bool unread = false}) => {
  'id': 'm',
  'subject': 'Dock',
  'bodyText': 'Message body',
  'fromAddress': 'sender@example.test',
  'unread': unread,
};

Future<ShellDockActionGroup> _pumpDock(
  WidgetTester tester, {
  bool canSend = true,
  MailPrimaryAction primary = MailPrimaryAction.archive,
  String? sourceFolder = 'inbox',
  Map<String, dynamic>? detail,
  MailRepository? repository,
  VoidCallback? onClose,
}) async {
  SharedPreferences.setMockInitialValues({});
  final preference = MailPrimaryActionPreference.instance;
  final previous = preference.value;
  preference.value = primary;
  addTearDown(() => preference.value = previous);
  await tester.pumpApp(
    BlocProvider(
      create: (_) => ShellTitleOverrideCubit(),
      child: MailReader(
        repository: repository ?? _Repository(),
        workspaceId: 'ws',
        mailboxId: 'box',
        sourceFolder: sourceFolder,
        folders: _folders,
        thread: false,
        canSend: canSend,
        fromAddress: 'me@example.test',
        resolvePeople: (_, _) async => {},
        detail: detail ?? _detail(),
        onClose: onClose,
      ),
    ),
  );
  await tester.pumpAndSettle();
  return tester
      .widget<ShellChromeActions>(find.byType(ShellChromeActions))
      .actionGroup!;
}

List<String> _ids(Iterable<dynamic> items) => [
  for (final item in items) (item as ShellDockMoreItem).id,
];

void main() {
  testWidgets('the dock is the only action area, with Archive filled', (
    tester,
  ) async {
    final group = await _pumpDock(tester);

    expect(group.primary?.label, 'Archive');
    expect(_ids(group.actions), ['reply', 'trash']);
    expect(
      [for (final section in group.more) _ids(section)],
      [
        ['reply-all', 'forward'],
        ['star', 'read', 'snooze', 'labels', 'move'],
        ['appearance', 'images', 'share'],
      ],
    );
    expect(group.actions.last.label, 'Delete');
    expect(
      tester
          .widget<ShellChromeActions>(find.byType(ShellChromeActions))
          .actions,
      isEmpty,
    );
    expect(find.byType(MailActionBar), findsNothing);
  });

  testWidgets('a mailbox that cannot send keeps its common commands on the '
      'bar', (tester) async {
    final group = await _pumpDock(tester, canSend: false);

    expect(_ids(group.actions), ['read', 'trash']);
    expect(group.more, isNotEmpty);
  });

  test('a saved reply preference migrates explicitly to Archive', () async {
    SharedPreferences.setMockInitialValues({
      MailPrimaryActionPreference.storageKey: 'reply',
    });
    final preference = MailPrimaryActionPreference()
      ..value = MailPrimaryAction.trash;
    await preference.load();
    expect(preference.value, MailPrimaryAction.archive);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString(MailPrimaryActionPreference.storageKey), 'archive');
  });

  testWidgets('sheet labels follow message state', (tester) async {
    final group = await _pumpDock(tester, detail: _detail(unread: true));

    final read = group.more[1].singleWhere((item) => item.id == 'read');
    expect(read.label, 'Mark as read');
  });

  testWidgets('archived mail fills the dock with Restore', (tester) async {
    final group = await _pumpDock(tester, sourceFolder: 'archive');

    expect(group.primary?.label, 'Move to inbox');
  });

  testWidgets('the appearance row selects and applies a message theme', (
    tester,
  ) async {
    final group = await _pumpDock(tester);
    final appearance =
        group.more[2].singleWhere((item) => item.id == 'appearance')
            as ShellDockChoice;
    final previous = MailAppearancePreference.instance.value;
    addTearDown(() => MailAppearancePreference.instance.value = previous);

    expect(appearance.options.map((option) => option.id), [
      'auto',
      'dark',
      'original',
      'light',
    ]);
    appearance.onSelected('dark');
    await tester.pumpAndSettle();

    expect(MailAppearancePreference.instance.value, MailMessageAppearance.dark);
    final updated =
        tester
                .widget<ShellChromeActions>(find.byType(ShellChromeActions))
                .actionGroup!
                .more[2]
                .singleWhere((item) => item.id == 'appearance')
            as ShellDockChoice;
    expect(updated.selectedId, 'dark');
  });

  testWidgets('Move in More lists the mailbox folders', (tester) async {
    final group = await _pumpDock(tester);

    (group.more[1].singleWhere((item) => item.id == 'move')
            as ShellDockGroupAction)
        .onPressed!();
    await tester.pumpAndSettle();

    expect(find.text('Receipts'), findsOneWidget);
  });
  testWidgets('a default of Mark unread marks it and returns to the list', (
    tester,
  ) async {
    final repository = _Repository();
    when(
      () => repository.changeState(
        'ws',
        'box',
        'm',
        'mark_unread',
        thread: false,
      ),
    ).thenAnswer((_) async {});
    var closed = false;
    final group = await _pumpDock(
      tester,
      primary: MailPrimaryAction.markUnread,
      repository: repository,
      onClose: () => closed = true,
    );
    final quick = group.primary!;
    expect(quick.label, 'Mark unread');

    quick.onPressed!();
    await tester.pumpAndSettle();

    verify(
      () => repository.changeState(
        'ws',
        'box',
        'm',
        'mark_unread',
        thread: false,
      ),
    ).called(1);
    expect(closed, isTrue);
  });
}
