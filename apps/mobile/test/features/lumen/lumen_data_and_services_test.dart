import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/lumen/data/lumen_data_transfer.dart';
import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/models/lumen_workspace_models.dart';
import 'package:mobile/features/lumen/services/lumen_graph_service.dart';
import 'package:mobile/features/lumen/services/lumen_retrieval_service.dart';

void main() {
  group('LumenStore & Studio revocation', () {
    test(
      'seeds default collections, isolates projects, and revokes Studio edit',
      () async {
        final store = await LumenStore.inMemory();
        addTearDown(store.close);

        final snap = store.loadSnapshot(store.activeProjectId());
        expect(
          snap.collections.map((c) => c.id),
          containsAll(['default-notes', 'default-tasks', 'default-contacts']),
        );

        final rec = await store.createRecord(
          store.activeProjectId(),
          collectionId: 'default-notes',
          data: const {'title': 'Alpha', 'body': 'Body', 'tags': 'research'},
        );
        await store.updateRecord(store.activeProjectId(), rec.id, const {
          'title': 'Alpha v2',
          'body': 'Updated',
          'tags': 'research',
        });
        final afterEdit = store.loadSnapshot(store.activeProjectId());
        expect(afterEdit.records.first.history, hasLength(1));

        // Studio edit revokes selection from existing chat threads.
        final mem = await store.upsertStudioEntry(
          store.activeProjectId(),
          kind: LumenStudioKind.memory,
          title: 'Rules',
          body: 'Original instructions',
        );
        await store.saveThreads(store.activeProjectId(), [
          LumenChatThread(
            id: 't1',
            title: 'Thread 1',
            createdAt: 1,
            updatedAt: 1,
            selectedStudioEntryIds: [mem.id],
          ),
        ]);
        await store.upsertStudioEntry(
          store.activeProjectId(),
          id: mem.id,
          kind: LumenStudioKind.memory,
          title: 'Rules',
          body: 'Edited instructions',
        );
        final afterStudioEdit = store.loadSnapshot(store.activeProjectId());
        expect(afterStudioEdit.threads.first.selectedStudioEntryIds, isEmpty);

        // Multi-project isolation.
        final proj2 = await store.createProject(
          workspaceName: 'Lab',
          name: 'Graph',
        );
        expect(store.loadSnapshot(proj2.id).records, isEmpty);
      },
    );
  });

  group('LumenDataTransfer', () {
    test(
      'round-trips lumen-export v1 JSON and neutralizes CSV formulas',
      () async {
        final store = await LumenStore.inMemory();
        addTearDown(store.close);
        final transfer = LumenDataTransfer();

        final n1 = await store.createRecord(
          store.activeProjectId(),
          collectionId: 'default-notes',
          data: const {
            'title': '=SUM(A1:A5)',
            'body': '+cmd|calc',
            'tags': 'csv',
          },
        );
        final n2 = await store.createRecord(
          store.activeProjectId(),
          collectionId: 'default-notes',
          data: const {'title': 'Normal', 'body': 'Text', 'tags': 'csv'},
        );
        await store.createRelationship(
          store.activeProjectId(),
          sourceId: n1.id,
          targetId: n2.id,
          label: 'references',
        );

        final snap = store.loadSnapshot(store.activeProjectId());
        final csv = transfer.exportCollectionCsv(
          snap.collections.first,
          snap.records,
        );
        expect(csv, contains("'=SUM(A1:A5)"));
        expect(csv, contains("'+cmd|calc"));

        final exportedJson = transfer.exportJsonSnapshot(snap);
        final store2 = await LumenStore.inMemory();
        addTearDown(store2.close);
        final imported = await transfer.importJsonSnapshot(
          store2,
          store2.activeProjectId(),
          exportedJson,
        );
        expect(imported.records, 2);
        final snap2 = store2.loadSnapshot(store2.activeProjectId());
        expect(snap2.relationships.where((r) => !r.removed), hasLength(1));
      },
    );

    test(
      'encrypted backup round-trips and fails closed on wrong passphrase',
      () async {
        final store = await LumenStore.inMemory();
        addTearDown(store.close);
        await store.createRecord(
          store.activeProjectId(),
          collectionId: 'default-notes',
          data: const {'title': 'Secret Note', 'body': 'Protected payload'},
        );
        final transfer = LumenDataTransfer();
        final snap = store.loadSnapshot(store.activeProjectId());

        await expectLater(
          transfer.createEncryptedBackup(snap, passphrase: 'short'),
          throwsFormatException,
        );

        const passphrase = 'correct-horse-battery-staple';
        final envelope = await transfer.createEncryptedBackup(
          snap,
          passphrase: passphrase,
        );
        final decrypted = await transfer.decryptEncryptedBackup(
          envelope,
          passphrase: passphrase,
        );
        expect(decrypted, contains('Secret Note'));

        await expectLater(
          transfer.decryptEncryptedBackup(
            envelope,
            passphrase: 'wrong-passphrase-123',
          ),
          throwsA(anything),
        );

        // Tamper with AAD header revision -> MAC check must fail.
        final tampered = Map<String, dynamic>.from(
          jsonDecode(envelope) as Map<String, dynamic>,
        );
        final header = Map<String, dynamic>.from(
          tampered['header'] as Map<String, dynamic>,
        )..['revision'] = 99;
        tampered['header'] = header;
        await expectLater(
          transfer.decryptEncryptedBackup(
            jsonEncode(tampered),
            passphrase: passphrase,
          ),
          throwsA(anything),
        );

        // Excessive PBKDF2 iterations must be rejected immediately (DoS guard).
        final excessive = Map<String, dynamic>.from(
          jsonDecode(envelope) as Map<String, dynamic>,
        );
        final excessiveHeader = Map<String, dynamic>.from(
          excessive['header'] as Map<String, dynamic>,
        )..['iterations'] = 5000000;
        excessive['header'] = excessiveHeader;
        await expectLater(
          transfer.decryptEncryptedBackup(
            jsonEncode(excessive),
            passphrase: passphrase,
          ),
          throwsFormatException,
        );
      },
    );
  });

  group('LumenRetrievalService & LumenGraphService', () {
    test(
      'runs EN/VI benchmark and computes Graph Review links, duplicates, and gaps',
      () async {
        const retrieval = LumenRetrievalService();
        final results = retrieval.runBuiltInBenchmark();
        expect(results, hasLength(LumenRetrievalMode.values.length));
        final hybrid = results.firstWhere(
          (r) => r.mode == LumenRetrievalMode.hybrid,
        );
        expect(hybrid.hitRate, greaterThanOrEqualTo(0.75));

        final store = await LumenStore.inMemory();
        addTearDown(store.close);
        await store.createRecord(
          store.activeProjectId(),
          collectionId: 'default-notes',
          data: const {
            'title': 'Graph Alpha',
            'body': 'Local graph note',
            'tags': 'graph',
          },
        );
        await store.createRecord(
          store.activeProjectId(),
          collectionId: 'default-notes',
          data: const {
            'title': 'Graph Beta',
            'body': 'Another graph note',
            'tags': 'graph',
          },
        );
        await store.createRecord(
          store.activeProjectId(),
          collectionId: 'default-notes',
          data: const {
            'title': 'Graph Alpha',
            'body': 'Duplicate title',
            'tags': 'dup',
          },
        );

        const graph = LumenGraphService();
        final snap = store.loadSnapshot(store.activeProjectId());
        final review = graph.computeReview(snap);
        expect(
          review.any((s) => s.kind == LumenReviewSuggestionKind.duplicate),
          isTrue,
        );
        expect(
          review.any((s) => s.kind == LumenReviewSuggestionKind.connect),
          isTrue,
        );
        expect(
          review.any((s) => s.kind == LumenReviewSuggestionKind.gap),
          isTrue,
        );
      },
    );
  });
}
