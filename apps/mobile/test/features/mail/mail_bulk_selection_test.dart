import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/cache/pending_mutation_record.dart';
import 'package:mobile/features/mail/data/mail_pending_overlay.dart';
import 'package:mobile/features/mail/data/mail_repository.dart';
import 'package:mocktail/mocktail.dart';

import 'mail_deferred_harness.dart';

void main() {
  final fixture = MailDeferredFixture()..register();
  final toolbar = find.byKey(const ValueKey('mail-bulk-toolbar'));

  Future<void> choose(WidgetTester tester, String label) async {
    await tester.tap(find.byKey(const ValueKey('mail-bulk-menu')));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text(label));
    await tester.tap(find.text(label));
    await tester.pumpAndSettle();
  }

  Future<void> select(WidgetTester tester, String subject) async {
    await tester.longPress(find.text(subject));
    await tester.pumpAndSettle();
    expect(toolbar, findsOneWidget);
  }

  Future<void> act(WidgetTester tester, String action) async {
    await tester.tap(find.byKey(ValueKey('mail-bulk-$action')));
    await tester.pumpAndSettle();
  }

  testWidgets('select loaded subsets and toggle read and star state', (
    tester,
  ) async {
    fixture.read.add('Second');
    Future<void> submit(List<String> ids, String action) =>
        fixture.repository.bulk('ws', 'box', ids, action, threads: true);
    when(() => submit(['Second'], 'mark_unread')).thenAnswer((_) async {
      fixture.read.remove('Second');
    });
    when(() => submit(['First', 'Second'], 'star')).thenAnswer((_) async {
      fixture.starred.addAll(['First', 'Second']);
    });
    when(() => submit(['First', 'Second'], 'unstar')).thenAnswer((_) async {
      fixture.starred.clear();
    });
    await fixture.mount(tester);
    await select(tester, 'First');
    await choose(tester, 'Select read');
    await act(tester, 'mark_unread');
    verify(() => submit(['Second'], 'mark_unread')).called(1);
    expect(toolbar, findsNothing);
    await select(tester, 'Second');
    await choose(tester, 'Select unread');
    await act(tester, 'star');
    verify(() => submit(['First', 'Second'], 'star')).called(1);
    await select(tester, 'First');
    await choose(tester, 'Select starred');
    await act(tester, 'unstar');
    verify(() => submit(['First', 'Second'], 'unstar')).called(1);
    expect(toolbar, findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('snooze applies one deadline to all loaded conversations', (
    tester,
  ) async {
    Future<void> write() => fixture.repository.bulk(
      'ws',
      'box',
      ['First', 'Second'],
      'snooze',
      threads: true,
      snoozedUntil: any(named: 'snoozedUntil'),
    );
    when(write).thenAnswer((_) async {});
    await fixture.mount(tester);
    await select(tester, 'First');
    await choose(tester, 'Select all loaded messages');
    await choose(tester, 'Snooze');
    verifyNever(write);
    await tester.tap(find.text('In 24 hours'));
    await tester.pumpAndSettle();
    final deadline =
        verify(
              () => fixture.repository.bulk(
                'ws',
                'box',
                ['First', 'Second'],
                'snooze',
                threads: true,
                snoozedUntil: captureAny(named: 'snoozedUntil'),
              ),
            ).captured.single
            as DateTime;
    expect(
      deadline.difference(DateTime.now()).inMinutes,
      inInclusiveRange(1439, 1440),
    );
    expect(toolbar, findsNothing);
  });

  for (final folder in ['drafts', 'sent', 'trash', 'archive']) {
    testWidgets('selection respects the saved $folder folder', (tester) async {
      final repository = fixture.repository;
      when(() => repository.savedView('ws')).thenAnswer(
        (_) async => {
          'mailboxId': 'box',
          'mailboxes': [
            {'id': 'box', 'address': 'owner@example.test', 'role': 'owner'},
          ],
          'folder': folder,
        },
      );
      final messages = folder == 'drafts' || folder == 'sent';
      if (messages) {
        when(
          () => repository.list(
            'ws',
            'box',
            folder: folder,
            query: any(named: 'query'),
            page: any(named: 'page'),
            label: any(named: 'label'),
            folderId: any(named: 'folderId'),
            forceRefresh: any(named: 'forceRefresh'),
          ),
        ).thenAnswer(
          (_) async => {
            'messages': [
              {
                'id': 'First',
                'subject': 'First',
                'fromAddress': 'owner@example.test',
                'status': folder == 'drafts' ? 'draft' : 'sent',
              },
            ],
            'pagination': {'hasMore': false},
          },
        );
      }
      await fixture.mount(tester);
      if (folder == 'drafts') {
        await tester.longPress(find.text('First'));
        await tester.pumpAndSettle();
        expect(toolbar, findsNothing);
        expect(find.text('First'), findsOneWidget);
        return;
      }
      final action = messages ? 'star' : 'restore';
      Future<void> write() =>
          repository.bulk('ws', 'box', ['First'], action, threads: !messages);
      when(write).thenAnswer((_) async {});
      await select(tester, 'First');
      if (folder == 'trash') {
        expect(find.byKey(const ValueKey('mail-bulk-trash')), findsNothing);
      }
      await act(tester, action);
      verify(write).called(1);
      expect(toolbar, findsNothing);
    });
  }

  testWidgets('failed action preserves the visible selection for retry', (
    tester,
  ) async {
    Future<void> write() =>
        fixture.repository.bulk('ws', 'box', ['First'], 'star', threads: true);
    when(write).thenThrow(StateError('offline'));
    await fixture.mount(tester);
    await select(tester, 'First');
    await act(tester, 'star');
    expect(toolbar, findsOneWidget);
    verify(write).called(1);
    when(write).thenAnswer((_) async {});
    await act(tester, 'star');
    verify(write).called(1);
    expect(toolbar, findsNothing);
  });

  for (final remove in [false, true]) {
    testWidgets('custom label remove=$remove stays bound to the actor', (
      tester,
    ) async {
      var actor = 'first';
      when(() => fixture.repository.organization('ws', 'box')).thenAnswer(
        (_) async => {
          'labels': [
            {'id': 'l', 'kind': 'custom', 'name': 'Projects'},
            {'id': 'x', 'kind': 'system', 'name': 'Internal'},
          ],
        },
      );
      Future<void> write() => fixture.repository.bulk(
        'ws',
        'box',
        ['First'],
        remove ? 'remove_label' : 'add_label',
        labelId: 'l',
        threads: true,
      );
      when(write).thenAnswer((_) async {});
      await fixture.mount(tester, currentUserId: () => actor);
      for (final changeAccount in [false, true]) {
        await select(tester, 'First');
        await choose(tester, remove ? 'Remove label' : 'Add label');
        expect(find.text('Internal'), findsNothing);
        if (changeAccount) actor = 'other';
        await tester.tap(find.text('Projects'));
        await tester.pumpAndSettle();
        if (changeAccount) {
          verifyNever(write);
        } else {
          verify(write).called(1);
        }
      }
    });
  }

  test('pending batches follow actor, mailbox, target kind and filters', () {
    final base = MailRepository.mailboxPath('ws', 'box');
    final pending = PendingMutationRecord(
      id: 'mutation',
      feature: 'mail',
      userId: 'owner',
      workspaceId: 'ws',
      method: 'POST',
      path: '$base/threads/bulk',
      createdAt: DateTime.utc(2026),
      payload: const {
        'action': 'mark_read',
        'threadIds': ['a'],
      },
      optimisticPatch: const {'entityId': 'batch'},
    );
    final rows = [
      {'id': 'a', 'unread': true, 'unreadCount': 2},
      {'id': 'b', 'unread': true},
    ];
    List<Map<String, dynamic>> read({
      String actor = 'owner',
      String box = 'box',
      String kind = 'threads',
      String query = '',
    }) => mailRows(
      overlayPendingMail(
        workspaceId: 'ws',
        actorId: actor,
        mailboxId: box,
        path:
            '${MailRepository.mailboxPath('ws', box)}/$kind'
            '?folder=inbox&page=2&query=$query',
        pending: [pending],
        source: {kind: rows},
      )[kind],
    );
    expect(read().first['unread'], isFalse);
    expect(read().first['unreadCount'], 0);
    expect(read().first['_pendingMailBatches'], ['batch']);
    expect(read().last, rows.last);
    expect(read(query: 'is:unread'), [rows.last]);
    expect(read(actor: 'other'), rows);
    expect(read(box: 'team'), rows);
    expect(read(kind: 'messages'), rows);
    expect(rows.first['unread'], isTrue);
  });
}
