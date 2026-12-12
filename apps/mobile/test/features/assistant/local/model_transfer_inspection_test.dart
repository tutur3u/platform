import 'package:background_downloader/background_downloader.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/assistant/local/model_transfer_inspection.dart';
import 'package:mocktail/mocktail.dart';

class _Storage extends Mock implements PersistentStorage {}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test(
    'inspection only queries native tasks and dormant recovery state',
    () async {
      const channel = MethodChannel('com.bbflight.background_downloader');
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final calls = <String>[];
      List<String>? tasks;
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call.method);
        return tasks;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final storage = _Storage();
      expect(await inspectModelTransfers(storage), isFalse);
      tasks = ['active'];
      expect(await inspectModelTransfers(storage), isFalse);
      tasks = [];
      when(storage.retrieveAllPausedTasks).thenAnswer(
        (_) async => [DownloadTask(url: 'https://fixture.invalid/model')],
      );
      expect(await inspectModelTransfers(storage), isFalse);
      when(storage.retrieveAllPausedTasks).thenAnswer((_) async => []);
      final task = DownloadTask(url: 'https://fixture.invalid/model');
      for (final status in TaskStatus.values) {
        when(
          storage.retrieveAllTaskRecords,
        ).thenAnswer((_) async => [TaskRecord(task, status, 0, 100)]);
        expect(await inspectModelTransfers(storage), status.isFinalState);
      }
      expect(calls, everyElement('allTasks'));
      expect(calls, hasLength(TaskStatus.values.length + 3));
    },
  );
}
