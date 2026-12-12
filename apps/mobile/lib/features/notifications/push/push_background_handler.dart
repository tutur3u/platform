import 'dart:convert';
import 'dart:io' show Platform;

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:mobile/core/startup/launch_mode.dart';
import 'package:mobile/core/sync/smart_sync_runtime.dart';
import 'package:mobile/features/notifications/push/inbox_push_identity.dart';
import 'package:mobile/features/notifications/push/login_notification_actions.dart';

const _pushNotificationChannelId = 'tuturuuu_notifications';
const _pushNotificationChannelName = 'Notifications';
const _pushNotificationChannelDescription =
    'Push notifications for the Tuturuuu inbox';

String? _payloadFromMessageData(Map<String, dynamic> data) {
  final notificationId = (data['notificationId'] as String?) ?? '';
  final wsId = data['wsId'] as String?;
  final entityId = data['entityId'] as String?;
  final boardId = data['boardId'] as String?;
  final hasNavigationMetadata =
      notificationId.isNotEmpty ||
      (wsId != null && wsId.isNotEmpty) ||
      (entityId != null && entityId.isNotEmpty) ||
      (boardId != null && boardId.isNotEmpty);

  if (!hasNavigationMetadata) {
    return null;
  }

  return jsonEncode({
    'notificationId': notificationId,
    'openTarget': (data['openTarget'] as String?) ?? 'inbox',
    'wsId': wsId,
    'entityId': entityId,
    'boardId': boardId,
    'userId': data['userId'],
    'expiresAt': data['expiresAt'],
    if (InboxPushIdentity.parse(data['inboxIdentity']) case final identity?)
      'inboxIdentity': identity.capsule,
  });
}

Future<void> _createNotificationChannelIfNeeded(
  FlutterLocalNotificationsPlugin plugin,
) async {
  if (!Platform.isAndroid) {
    return;
  }

  final androidImplementation = plugin
      .resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin
      >();
  if (androidImplementation == null) {
    return;
  }

  await androidImplementation.createNotificationChannel(
    const AndroidNotificationChannel(
      _pushNotificationChannelId,
      _pushNotificationChannelName,
      description: _pushNotificationChannelDescription,
      importance: Importance.high,
    ),
  );
}

@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  if (message.notification != null ||
      await LaunchMode.read() != LaunchMode.account) {
    return;
  }

  if (SmartSyncRuntime.isSilentHint(message.data)) {
    await SmartSyncRuntime.recordSilentHint();
    return;
  }

  final title =
      (message.data['title'] as String?) ??
      (message.data['notification_title'] as String?) ??
      'Tuturuuu';
  final body =
      (message.data['description'] as String?) ??
      (message.data['body'] as String?) ??
      (message.data['message'] as String?) ??
      '';

  if (title.isEmpty && body.isEmpty) {
    return;
  }

  final plugin = FlutterLocalNotificationsPlugin();
  await plugin.initialize(
    settings: InitializationSettings(
      android: const AndroidInitializationSettings('@mipmap/ic_launcher'),
      iOS: DarwinInitializationSettings(
        notificationCategories: loginNotificationCategories(),
        requestAlertPermission: false,
        requestBadgePermission: false,
        requestSoundPermission: false,
      ),
    ),
  );
  await _createNotificationChannelIfNeeded(plugin);

  await plugin.show(
    id: message.messageId.hashCode,
    title: title,
    body: body.isEmpty ? null : body,
    notificationDetails: NotificationDetails(
      android: AndroidNotificationDetails(
        _pushNotificationChannelId,
        _pushNotificationChannelName,
        channelDescription: _pushNotificationChannelDescription,
        importance: Importance.high,
        priority: Priority.high,
        tag: InboxPushIdentity.parse(message.data['inboxIdentity'])?.capsule,
        actions: message.data['openTarget'] == 'mfa_approval'
            ? loginNotificationActions()
            : null,
      ),
      iOS: DarwinNotificationDetails(
        categoryIdentifier: message.data['openTarget'] == 'mfa_approval'
            ? loginApprovalCategory
            : null,
      ),
    ),
    payload: _payloadFromMessageData(message.data),
  );
}
