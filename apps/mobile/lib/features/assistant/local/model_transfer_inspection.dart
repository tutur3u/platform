import 'dart:io';

import 'package:background_downloader/background_downloader.dart';
import 'package:flutter/services.dart';

// FileDownloader installs retry handlers on construction and start() can
// reschedule killed jobs. Guest admission may only inspect local state.
const _native = MethodChannel('com.bbflight.background_downloader');
final _storage = LocalStorePersistentStorage();

Future<bool> modelTransfersIdle() async {
  if (!Platform.isAndroid && !Platform.isIOS) return true;
  return await inspectModelTransfers(
    _storage,
  ).timeout(const Duration(seconds: 5), onTimeout: () => false);
}

/// Include paused tasks and recoverable records from older model catalogs.
/// The app only uses background_downloader for public model transfers.
Future<bool> inspectModelTransfers(PersistentStorage storage) async {
  final tasks = await _native.invokeListMethod<Object?>('allTasks');
  if (tasks == null || tasks.isNotEmpty) return false;
  if ((await storage.retrieveAllPausedTasks()).isNotEmpty) return false;
  final records = await storage.retrieveAllTaskRecords();
  return records.every((record) => record.status.isFinalState);
}
