import 'dart:io';

import 'package:flutter/material.dart';
import 'package:mobile/core/startup/launch_mode.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/assistant/local/assistant_model_downloads.dart';
import 'package:mobile/l10n/l10n.dart';

/// A running account process may own sockets, native SDKs and background jobs.
/// Only a cold start can truthfully show that device mode is active.
Future<void> scheduleOfflineLaunch(BuildContext context) async {
  final l = context.l10n;
  final confirmed = await showAppConfirmDialog(
    context: context,
    title: l.guestOffline,
    message: l.guestRestartDetails,
    confirmLabel: l.guestSchedule,
    cancelLabel: l.commonCancel,
  );
  if (!confirmed || !context.mounted) return;
  var message = l.guestRestart;
  try {
    if (Platform.isAndroid || Platform.isIOS) {
      final downloads = AssistantModelDownloads.instance;
      final saved = await downloads.prepareOfflineLaunch(LaunchMode.guest.save);
      if (!saved) message = l.guestDownloads;
    } else {
      await LaunchMode.guest.save();
    }
  } on Object {
    message = l.guestStorageError;
  }
  if (!context.mounted) return;
  await showAppDialog<void>(
    context: context,
    builder: (dialog) => AppDialog(
      title: l.guestOffline,
      content: Text(message),
      actions: [
        AppButton.primary(
          onPressed: () => Navigator.of(dialog).pop(),
          child: Text(l.commonDone),
        ),
      ],
    ),
  );
}
