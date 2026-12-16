import 'dart:async';

import 'package:flutter/material.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/features/meet/data/meet_call_controller.dart';
import 'package:mobile/features/meet/view/meet_room_exit_actions.dart';
import 'package:mobile/features/meet/view/meet_room_sheets.dart';
import 'package:mobile/features/meet/view/meet_room_timer_control.dart';
import 'package:mobile/l10n/l10n.dart';

class MeetRoomContentHeader extends StatelessWidget {
  const MeetRoomContentHeader({
    required this.call,
    required this.joinRequested,
    required this.onLeave,
    this.fallbackTitle,
    this.workspaceTier,
    this.workspaceName,
    this.now,
    super.key,
  });

  final MeetCallController call;
  final bool joinRequested;
  final VoidCallback onLeave;
  final String? fallbackTitle;
  final String? workspaceTier;
  final String? workspaceName;
  final DateTime? now;

  @override
  Widget build(BuildContext context) {
    if (!joinRequested || call.ended) return const SizedBox.shrink();
    return LayoutBuilder(
      builder: (context, constraints) => _buildHeader(
        context,
        AppPageInsets.gutterOf(context, width: constraints.maxWidth),
      ),
    );
  }

  Widget _buildHeader(BuildContext context, double gutter) {
    final l10n = context.l10n;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        gutter,
        AppSpacing.sm,
        gutter,
        AppSpacing.xs,
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              call.title ?? fallbackTitle ?? l10n.meetTitle,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
          const SizedBox(width: AppSpacing.xs),
          MeetRoomTimerControl(
            expiresAt: call.roomExpiresAt,
            maxRoomDurationSeconds: call.maxRoomDurationSeconds,
            workspaceTier: workspaceTier,
            workspaceName: workspaceName,
            now: now,
          ),
          const SizedBox(width: AppSpacing.xs),
          IconButton(
            tooltip: l10n.meetParticipantsAndInvite,
            onPressed: () =>
                unawaited(showMeetParticipantsSheet(context, call)),
            icon: const Icon(Icons.group_add_outlined),
          ),
          if (call.role == 'host')
            MeetHostActionsMenu(
              onLeaveOrEnd: onLeave,
              onCosts: () => unawaited(showMeetCostsSheet(context, call)),
              onSettings: () => unawaited(showMeetSettingsSheet(context, call)),
            ),
        ],
      ),
    );
  }
}
