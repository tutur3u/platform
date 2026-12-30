import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_quill/flutter_quill.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/sources/api_exception.dart';
import 'package:mobile/features/mail/data/mail_repository.dart';
import 'package:mobile/features/mail/view/mail_composer.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mocktail/mocktail.dart';

class MockMailRepository extends Mock implements MailRepository {}

Future<void> openComposer(
  WidgetTester tester,
  MailRepository repository, {
  Map<String, dynamic>? draft,
}) async {
  await tester.pumpWidget(
    const MaterialApp(
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(body: Text('Inbox')),
    ),
  );
  final navigator = Navigator.of(tester.element(find.text('Inbox')));
  unawaited(
    navigator.push(
      MailComposerRoute(
        builder: (_) => MailComposer(
          repository: repository,
          workspaceId: 'ws',
          mailboxId: 'box',
          fromAddress: 'me@tuturuuu.com',
          draft: draft,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  for (final (status, code) in [
    (409, 'MAIL_DELIVERY_REJECTED'),
    (422, 'OTHER'),
    (0, null),
    (200, 'sending'),
    (200, 'failed'),
  ]) {
    testWidgets(
      'uncertain outcome $status $code never rotates the send identity',
      (tester) async {
        final repository = MockMailRepository();
        when(
          () => repository.saveDraft(
            any(),
            any(),
            any(),
            draftId: any(named: 'draftId'),
          ),
        ).thenAnswer(
          (call) async => {
            'message': {'id': call.namedArguments[#draftId] ?? 'wrong'},
          },
        );
        when(() => repository.send(any(), any(), any())).thenAnswer((_) async {
          if (status == 200) {
            return {
              'message': {
                'id': code == 'failed' ? 'other' : 'original',
                'status': code,
              },
            };
          }
          throw ApiException(
            message: 'unknown',
            statusCode: status,
            code: code,
          );
        });
        await openComposer(
          tester,
          repository,
          draft: {
            'id': 'original',
            'recipients': [
              {'kind': 'to', 'address': 'qa@example.invalid'},
            ],
          },
        );
        await tester.tap(find.text('Send').hitTestable());
        await tester.pumpAndSettle();
        await tester.tap(find.byIcon(Icons.save_outlined));
        await tester.pumpAndSettle();
        verify(
          () => repository.saveDraft('ws', 'box', any(), draftId: 'original'),
        ).called(2);
        verify(() => repository.send(any(), any(), any())).called(1);
      },
    );
  }

  testWidgets(
    'incomplete copy blocks delivery until explicit retry with remapped image',
    (tester) async {
      final repository = MockMailRepository();
      final sends = <Map<String, dynamic>>[];
      await tester.binding.setSurfaceSize(const Size(900, 1600));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      var created = 0;
      var copies = 0;
      when(
        () => repository.saveDraft(
          any(),
          any(),
          any(),
          draftId: any(named: 'draftId'),
        ),
      ).thenAnswer(
        (call) async => {
          'message': {'id': call.namedArguments[#draftId] ?? 'new${++created}'},
        },
      );
      when(
        () => repository.deleteDraft(any(), any(), any()),
      ).thenAnswer((_) async {});
      when(
        () => repository.copyAttachments('ws', 'box', any(), 'original', any()),
      ).thenAnswer(
        (_) async => {
          'attachments': [
            if (++copies > 1) {'id': 'copy', 'filename': 'image.png'},
          ],
        },
      );
      when(() => repository.send(any(), any(), any())).thenAnswer((call) async {
        sends.add(call.positionalArguments.last as Map<String, dynamic>);
        if (sends.length == 1) {
          throw const ApiException(
            message: 'Rejected',
            statusCode: 422,
            code: 'MAIL_DELIVERY_REJECTED',
          );
        }
        return {
          'message': {'id': 'new2', 'status': 'sent'},
        };
      });
      await openComposer(
        tester,
        repository,
        draft: {
          'id': 'original',
          'subject': 'Saved',
          'bodyText': 'Hello',
          'bodyHtml':
              '<img src="/api/v1/workspaces/ws/mail/mailboxes/box/drafts/original/attachments/file?inline=1"> '
              '<img src="/api/v1/workspaces/ws/mail/mailboxes/box/drafts/original/attachments/removed?preview=1"> '
              '<img src="https://assets.example.invalid/mail/api/v1/workspaces/ws/mail/mailboxes/box/drafts/original/attachments/file?preview=1">',
          'attachments': [
            {'id': 'removed', 'filename': 'remove.png'},
            {'id': 'file', 'filename': 'image.png'},
          ],
          'recipients': [
            {'kind': 'to', 'address': 'qa@example.invalid'},
          ],
        },
      );
      Future<void> send() async {
        await tester.tap(find.text('Send').hitTestable());
        await tester.pumpAndSettle();
      }

      await send();
      final remove = find.byTooltip('Remove attachment').first;
      await tester.ensureVisible(remove);
      await tester.pumpAndSettle();
      await tester.tap(remove);
      await tester.pumpAndSettle();
      expect(find.text('remove.png'), findsNothing);
      await tester.enterText(find.byType(TextField).at(3), 'Corrected');
      await send();
      expect(sends, hasLength(1));
      verify(() => repository.deleteDraft('ws', 'box', 'new1')).called(1);
      await send();
      expect(sends, hasLength(2));
      expect(sends.last['draftId'], 'new2');
      expect(sends.last['bodyHtml'], isNot(contains('/attachments/removed')));
      expect(sends.last['subject'], 'Corrected');
      expect(
        sends.last['bodyHtml'],
        contains('/drafts/new2/attachments/copy?inline=1'),
      );
      expect(
        sends.last['bodyHtml'],
        contains(
          'https://assets.example.invalid/mail/api/v1/workspaces/ws/mail/mailboxes/box/drafts/new2/attachments/copy?preview=1',
        ),
      );
      verify(
        () => repository.saveDraft('ws', 'box', any(), draftId: 'new2'),
      ).called(1);
    },
  );

  for (final legacy in [true, false]) {
    testWidgets(
      'definite refusal (legacy: $legacy) allows correction with a fresh draft',
      (tester) async {
        final repository = MockMailRepository();
        final sends = <Map<String, dynamic>>[];
        when(
          () => repository.saveDraft(
            any(),
            any(),
            any(),
            draftId: any(named: 'draftId'),
          ),
        ).thenAnswer(
          (call) async => {
            'message': {'id': call.namedArguments[#draftId] ?? 'replacement'},
          },
        );
        when(() => repository.send(any(), any(), any())).thenAnswer((
          call,
        ) async {
          sends.add(call.positionalArguments.last as Map<String, dynamic>);
          if (sends.length == 1) {
            if (legacy) {
              return {
                'message': {'id': 'original', 'status': 'failed'},
              };
            }
            throw const ApiException(
              message: 'Rejected',
              statusCode: 422,
              code: 'MAIL_DELIVERY_REJECTED',
            );
          }
          return {
            'message': {'id': 'replacement', 'status': 'sent'},
          };
        });
        await openComposer(
          tester,
          repository,
          draft: {
            'id': 'original',
            'subject': 'Saved',
            'bodyText': 'Hello',
            'recipients': [
              {'kind': 'to', 'address': 'qa@example.invalid'},
            ],
          },
        );
        await tester.tap(find.text('Send').hitTestable());
        await tester.pumpAndSettle();
        expect(sends, hasLength(1));
        await tester.enterText(find.byType(TextField).at(3), 'Corrected');
        await tester.tap(find.text('Send').hitTestable());
        await tester.pumpAndSettle();
        expect(sends.map((s) => s['draftId']), ['original', 'replacement']);
        expect(sends.last['subject'], 'Corrected');
        expect(find.byType(MailComposer), findsNothing);
      },
    );
  }
  testWidgets('failed back-save keeps the draft and locks edits while saving', (
    tester,
  ) async {
    final repository = MockMailRepository();
    final saving = Completer<Map<String, dynamic>>();
    when(
      () => repository.saveDraft(
        any(),
        any(),
        any(),
        draftId: any(named: 'draftId'),
      ),
    ).thenAnswer((_) => saving.future);
    await openComposer(tester, repository);
    await tester.enterText(find.byType(TextField).at(3), 'Keep this draft');
    unawaited(
      Navigator.of(tester.element(find.byType(MailComposer))).maybePop(),
    );
    await tester.pump();
    expect(
      tester.widget<TextField>(find.byType(TextField).at(3)).enabled,
      isFalse,
    );
    expect(
      tester.widget<QuillEditor>(find.byType(QuillEditor)).controller.readOnly,
      isTrue,
    );
    saving.completeError(StateError('offline'));
    await tester.pumpAndSettle();
    expect(find.text('Keep this draft'), findsOneWidget);
    expect(find.byType(MailComposer), findsOneWidget);
    expect(
      tester.widget<TextField>(find.byType(TextField).at(3)).enabled,
      isTrue,
    );
    verify(
      () => repository.saveDraft(
        any(),
        any(),
        any(),
        draftId: any(named: 'draftId'),
      ),
    ).called(1);
  });

  testWidgets('save failure preserves editor and does not send', (
    tester,
  ) async {
    final repository = MockMailRepository();
    when(
      () => repository.saveDraft(
        any(),
        any(),
        any(),
        draftId: any(named: 'draftId'),
      ),
    ).thenThrow(StateError('offline'));
    await openComposer(tester, repository);
    await tester.enterText(
      find.byType(TextField).at(0),
      'recipient@example.com',
    );
    await tester.enterText(find.byType(TextField).at(3), 'Unsaved subject');
    await tester.tap(find.text('Send').hitTestable());
    await tester.pumpAndSettle();
    expect(find.text('Unsaved subject'), findsOneWidget);
    expect(find.byType(MailComposer), findsOneWidget);
    verify(() => repository.saveDraft('ws', 'box', any())).called(1);
    verifyNever(() => repository.send(any(), any(), any()));
  });

  testWidgets('reopened draft is updated before sending with same id', (
    tester,
  ) async {
    final repository = MockMailRepository();
    final saving = Completer<Map<String, dynamic>>();
    when(
      () => repository.saveDraft(
        any(),
        any(),
        any(),
        draftId: any(named: 'draftId'),
      ),
    ).thenAnswer((_) => saving.future);
    when(() => repository.send(any(), any(), any())).thenAnswer(
      (_) async => {
        'message': {'id': 'original', 'status': 'sent'},
      },
    );
    await openComposer(
      tester,
      repository,
      draft: {
        'id': 'original',
        'subject': 'Saved',
        'bodyText': 'Hello',
        'recipients': [
          {'kind': 'to', 'address': 'recipient@example.com'},
        ],
        'attachments': <dynamic>[],
        'inReplyTo': '<parent@example.com>',
        'references': ['<parent@example.com>'],
      },
    );
    await tester.enterText(find.byType(TextField).at(3), 'Updated subject');
    await tester.tap(find.text('Send').hitTestable());
    await tester.pump();
    verifyNever(() => repository.send(any(), any(), any()));
    saving.complete({
      'message': {'id': 'original'},
    });
    await tester.pumpAndSettle();
    final calls = verifyInOrder([
      () =>
          repository.saveDraft('ws', 'box', captureAny(), draftId: 'original'),
      () => repository.send('ws', 'box', captureAny()),
    ]);
    verifyNever(
      () => repository.saveDraft(
        any(),
        any(),
        any(),
        draftId: any(named: 'draftId'),
      ),
    );
    verifyNever(() => repository.send(any(), any(), any()));
    final saved = calls[0].captured.single as Map<String, dynamic>;
    final payload = calls[1].captured.single as Map<String, dynamic>;
    expect(saved['subject'], 'Updated subject');
    expect(payload['subject'], 'Updated subject');
    expect(find.byType(MailComposer), findsNothing);
    expect(find.text('Inbox'), findsOneWidget);
    expect(payload['draftId'], 'original');
    expect(payload['inReplyTo'], '<parent@example.com>');
    expect(payload['references'], ['<parent@example.com>']);
  });
}
