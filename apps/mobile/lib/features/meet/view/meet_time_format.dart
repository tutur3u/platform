import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:mobile/core/platform/apple_store_policy.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/l10n/gen/app_localizations.dart';

/// Remaining time below this threshold reveals the in-meeting countdown timer.
const Duration meetRoomTimerRevealThreshold = Duration(hours: 1);

/// Warning tone threshold (5 minutes remaining).
const Duration meetRoomTimerWarningThreshold = Duration(minutes: 5);

/// Critical tone threshold (1 minute remaining).
const Duration meetRoomTimerCriticalThreshold = Duration(minutes: 1);

enum MeetRoomTimerKind { unlimited, hidden, visible }

enum MeetRoomTimerUrgency { normal, warning, critical }

enum MeetRoomTimerAnnouncement { revealed, warning, critical }

class MeetRoomTimerState {
  const MeetRoomTimerState({
    required this.kind,
    required this.remainingMs,
    required this.remainingSeconds,
    required this.fraction,
    required this.urgency,
  });

  const MeetRoomTimerState.unlimited()
    : kind = MeetRoomTimerKind.unlimited,
      remainingMs = null,
      remainingSeconds = null,
      fraction = 1,
      urgency = MeetRoomTimerUrgency.normal;

  final MeetRoomTimerKind kind;
  final int? remainingMs;
  final int? remainingSeconds;
  final double fraction;
  final MeetRoomTimerUrgency urgency;

  bool get isTimerVisible => kind == MeetRoomTimerKind.visible;
}

/// Resolves the room countdown display state from the server deadline.
///
/// Matches the web policy:
/// - `deadline == null` -> [MeetRoomTimerKind.unlimited] (timer never shown).
/// - `remainingSeconds >= 3600` (60:00 or more) -> [MeetRoomTimerKind.hidden].
/// - `remainingSeconds < 3600` (59:59 down to 00:00) ->
///   [MeetRoomTimerKind.visible] with normal, warning (<= 5m), or critical
///   (<= 1m) urgency.
MeetRoomTimerState resolveMeetRoomTimerState({
  required DateTime? deadline,
  DateTime? startedAt,
  DateTime? now,
}) {
  if (deadline == null) return const MeetRoomTimerState.unlimited();
  final current = now ?? DateTime.now();
  final started = startedAt ?? current;
  final remainingMs = math.max(
    0,
    deadline.millisecondsSinceEpoch - current.millisecondsSinceEpoch,
  );
  // Ceiling-to-second rounding matches web `formatClassTimer` so `60:00` stays
  // hidden and `59:59` is the exact first visible tick.
  final remainingSeconds = remainingMs <= 0 ? 0 : (remainingMs + 999) ~/ 1000;
  final revealSeconds = meetRoomTimerRevealThreshold.inSeconds;
  final totalWindowMs = math.max(
    1,
    deadline.millisecondsSinceEpoch - started.millisecondsSinceEpoch,
  );

  if (remainingSeconds >= revealSeconds) {
    return MeetRoomTimerState(
      kind: MeetRoomTimerKind.hidden,
      remainingMs: remainingMs,
      remainingSeconds: remainingSeconds,
      fraction: math.min(1, remainingMs / totalWindowMs),
      urgency: MeetRoomTimerUrgency.normal,
    );
  }

  final visibleWindowMs = math.min(
    meetRoomTimerRevealThreshold.inMilliseconds,
    totalWindowMs,
  );
  final fraction = math.min<double>(1, remainingMs / visibleWindowMs);
  final urgency = remainingSeconds <= meetRoomTimerCriticalThreshold.inSeconds
      ? MeetRoomTimerUrgency.critical
      : remainingSeconds <= meetRoomTimerWarningThreshold.inSeconds
      ? MeetRoomTimerUrgency.warning
      : MeetRoomTimerUrgency.normal;

  return MeetRoomTimerState(
    kind: MeetRoomTimerKind.visible,
    remainingMs: remainingMs,
    remainingSeconds: remainingSeconds,
    fraction: fraction,
    urgency: urgency,
  );
}

/// Determines whether transitioning from [previous] to [next] crosses an
/// accessibility announcement milestone (reveal at < 1h, 5-minute warning, or
/// 1-minute critical warning).
MeetRoomTimerAnnouncement? nextMeetRoomTimerAnnouncement(
  MeetRoomTimerState? previous,
  MeetRoomTimerState next,
  Set<MeetRoomTimerAnnouncement> announced,
) {
  if (next.kind != MeetRoomTimerKind.visible) return null;

  if (next.urgency == MeetRoomTimerUrgency.critical &&
      !(previous?.kind == MeetRoomTimerKind.visible &&
          previous?.urgency == MeetRoomTimerUrgency.critical) &&
      !announced.contains(MeetRoomTimerAnnouncement.critical)) {
    return MeetRoomTimerAnnouncement.critical;
  }

  if (next.urgency == MeetRoomTimerUrgency.warning &&
      !(previous?.kind == MeetRoomTimerKind.visible &&
          (previous?.urgency == MeetRoomTimerUrgency.warning ||
              previous?.urgency == MeetRoomTimerUrgency.critical)) &&
      !announced.contains(MeetRoomTimerAnnouncement.warning)) {
    return MeetRoomTimerAnnouncement.warning;
  }

  if (previous?.kind == MeetRoomTimerKind.hidden &&
      !announced.contains(MeetRoomTimerAnnouncement.revealed)) {
    return MeetRoomTimerAnnouncement.revealed;
  }

  return null;
}

/// Formats seconds as `MM:SS` below 1 hour and `H:MM:SS` at or above 1 hour.
String formatMeetCountdownClock(int remainingSeconds) {
  final total = math.max(0, remainingSeconds);
  final hours = total ~/ 3600;
  final mins = ((total % 3600) ~/ 60).toString().padLeft(2, '0');
  final secs = (total % 60).toString().padLeft(2, '0');
  return hours > 0 ? '$hours:$mins:$secs' : '$mins:$secs';
}

/// Returns the formatted countdown readout only when remaining time is strictly
/// below [meetRoomTimerRevealThreshold] (1 hour); returns null for unlimited
/// rooms or when >= 1 hour remains.
String? formatMeetRemainingTime(DateTime? deadline, {DateTime? now}) {
  final state = resolveMeetRoomTimerState(deadline: deadline, now: now);
  if (!state.isTimerVisible || state.remainingSeconds == null) return null;
  return formatMeetCountdownClock(state.remainingSeconds!);
}

/// Breaks a server-provided room duration ceiling in seconds into a display
/// unit (`days`, `hours`, or `minutes`).
({String unit, int value})? formatMeetLimitDuration(int? seconds) {
  if (seconds == null || seconds <= 0) return null;
  if (seconds >= 86400 && seconds % 86400 == 0) {
    return (unit: 'days', value: seconds ~/ 86400);
  }
  if (seconds >= 3600 && seconds % 3600 == 0) {
    return (unit: 'hours', value: seconds ~/ 3600);
  }
  return (unit: 'minutes', value: math.max(1, (seconds / 60).round()));
}

/// Upgrade hint is shown only for the Free tier inside the info popover.
bool shouldShowMeetUpgradeHint(String? tier) =>
    tier != null && normalizeWorkspaceTier(tier) == workspaceTierFree;

/// Plan hint copy. Apple store builds ship without upgrade prompts, so they
/// state the current access instead of suggesting an upgrade.
String meetPlanHintText(AppLocalizations l10n, {TargetPlatform? platform}) =>
    isAppleStorePlatform(platform)
    ? l10n.meetTimePlanUpgradeHintApple
    : l10n.meetTimePlanUpgradeHint;
