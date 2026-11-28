import 'dart:async';

import 'package:flutter/material.dart';
import 'package:mobile/core/ui/overlays/app_info_sheet.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/l10n/l10n.dart';

/// The room Mira notice every admitted participant sees while room Mira is on.
///
/// When someone asks room Mira, the room chat context it sends to Google
/// Gemini can include other participants' messages. Those participants are
/// informed by this notice; only the person asking needs their own Mira AI
/// data consent. The notice stays in the room until Mira is turned off.
class MeetRoomMiraNotice extends StatelessWidget {
  const MeetRoomMiraNotice({
    required this.active,
    this.acceptorName,
    super.key,
  });

  final bool active;

  /// Who turned room Mira on; the notice omits the name when unknown.
  final String? acceptorName;

  @override
  Widget build(BuildContext context) {
    if (!active) return const SizedBox.shrink();
    final l10n = context.l10n;
    final name = acceptorName;
    return Padding(
      key: const ValueKey('meet-room-mira-notice'),
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.md,
        vertical: AppSpacing.xs,
      ),
      child: AppAlert(
        variant: AppAlertVariant.info,
        leading: const Icon(Icons.auto_awesome_outlined),
        title: Text(
          name == null
              ? l10n.meetRoomMiraNoticeOn
              : l10n.meetRoomMiraNoticeBy(name),
        ),
        content: Text(l10n.meetRoomMiraNoticeBody),
        trailing: AppButton.ghost(
          key: const ValueKey('meet-room-mira-notice-details'),
          density: AppButtonDensity.compact,
          onPressed: () => unawaited(
            showAppInfoSheet(
              context: context,
              title: l10n.meetRoomMiraNoticeDetailsTitle,
              body: l10n.meetRoomMiraNoticeDetailsBody,
            ),
          ),
          child: Text(l10n.meetRoomMiraNoticeDetails),
        ),
      ),
    );
  }
}
