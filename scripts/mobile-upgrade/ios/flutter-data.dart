// Runs inside the Flutter app in place of its own start file. It stores and
// reads what a signed-in person has on the phone, with the app's own classes,
// so that the data has exactly the format of the app. It takes one command
// from the app's Library/Caches folder and leaves its answer there.
import 'dart:convert';
import 'dart:io';

// The app itself needs only connectivity_plus, which brings this along.
// ignore: depend_on_referenced_packages
import 'package:connectivity_plus_platform_interface/connectivity_plus_platform_interface.dart';
import 'package:flutter/widgets.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/core/config/api_config.dart';
import 'package:mobile/core/config/app_flavor.dart';
import 'package:mobile/core/startup/launch_mode.dart';
import 'package:mobile/data/repositories/task_repository.dart';
import 'package:mobile/data/sources/secure_storage.dart';
import 'package:mobile/data/sources/supabase_client.dart';
import 'package:mobile/features/notes/note_repository.dart';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Without a connection the app queues every change and sends nothing.
class _Offline extends ConnectivityPlatform {
  @override
  Future<List<ConnectivityResult>> checkConnectivity() async => [
    ConnectivityResult.none,
  ];

  @override
  Stream<List<ConnectivityResult>> get onConnectivityChanged =>
      const Stream.empty();
}

Future<Map<String, Object?>> _run(Map<String, dynamic> command) async {
  final session = command['session'] as String?;
  if (session != null) {
    await SupabaseSecureStorage().persistSession(session);
  }
  ApiConfig.configure(AppFlavor.production);
  await initSupabase();
  await CacheStore.instance.init();
  await OfflineMutationQueue.instance.init();

  final workspace = command['workspace'] as String;
  final notes = NoteRepository();
  if (command['note'] case final String title) {
    await notes.createWithContent(
      workspace,
      id: newLocalMutationId(),
      title: title,
      content: {'type': 'doc', 'content': <Object>[]},
    );
  }
  if (command['task'] case final String name) {
    await TaskRepository().createBoardTask(
      wsId: workspace,
      listId: command['list'] as String,
      name: name,
    );
  }
  switch (command['launch']) {
    case 'forget':
      await SharedPreferencesAsync().remove('device-launch-mode-v1');
    case 'guest':
      await LaunchMode.guest.save();
  }
  final pending = await CacheStore.instance.listPendingMutations();
  final cached = await notes.cached(workspace);
  return {
    'user': supabase.auth.currentUser?.id,
    'session': await SupabaseSecureStorage().accessToken(),
    'pending': [for (final record in pending) record.toJson()],
    'cachedNotes': [for (final note in cached) note.title],
  };
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const SizedBox.shrink());
  ConnectivityPlatform.instance = _Offline();
  final folder = (await getTemporaryDirectory()).path;
  final file = File('$folder/upgrade-test-command.json');
  Map<String, Object?> answer;
  try {
    final command = jsonDecode(file.readAsStringSync());
    file.deleteSync();
    answer = await _run(command as Map<String, dynamic>);
  } on Object catch (error, stack) {
    answer = {'error': '$error\n$stack'};
  }
  // Renamed when complete, so that the test never reads half an answer.
  File('$folder/upgrade-test-answer.part')
    ..writeAsStringSync(jsonEncode(answer), flush: true)
    ..renameSync('$folder/upgrade-test-answer.json');
}
