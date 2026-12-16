import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:mobile/core/theme/sorbet/sorbet_tokens.dart';
import 'package:mobile/core/ui/tokens/app_color_tokens.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/meet/view/meet_room_timer_popover.dart';
import 'package:mobile/features/meet/view/meet_time_format.dart';
import 'package:mobile/l10n/l10n.dart';

/// In-meeting room duration control and plan popover, mirroring the web
/// `RoomCountdown` control on the Sorbet token layer.
///
/// - Unlimited rooms (`expiresAt == null`) never display a countdown readout.
/// - While >= 60 minutes remain, the countdown readout is hidden behind a
///   quiet circular clock affordance in the same spot so the tier and meeting
///   limit remain discoverable on tap.
/// - Below 60 minutes, the compact Sorbet pill appears smoothly through normal,
///   warning (<= 5 min), and critical (<= 1 min) urgency states, announcing
///   reveal, 5-minute, and 1-minute milestones politely.
class MeetRoomTimerControl extends StatefulWidget {
  const MeetRoomTimerControl({
    required this.expiresAt,
    this.maxRoomDurationSeconds,
    this.workspaceTier,
    this.workspaceName,
    this.startedAt,
    this.now,
    super.key,
  });

  final DateTime? expiresAt;
  final int? maxRoomDurationSeconds;
  final String? workspaceTier;
  final String? workspaceName;
  final DateTime? startedAt;

  /// Optional clock override for deterministic tests and captures.
  final DateTime? now;

  static const triggerKey = ValueKey<String>('meet-room-timer-trigger');
  static const readoutKey = ValueKey<String>('meet-room-timer-readout');
  static const popoverKey = ValueKey<String>('meet-room-timer-popover');
  static const tierPillKey = ValueKey<String>('meet-room-timer-tier-pill');
  static const upgradeHintKey = ValueKey<String>(
    'meet-room-timer-upgrade-hint',
  );

  @override
  State<MeetRoomTimerControl> createState() => _MeetRoomTimerControlState();
}

class _MeetRoomTimerControlState extends State<MeetRoomTimerControl> {
  final OverlayPortalController _popoverController = OverlayPortalController();
  final LayerLink _layerLink = LayerLink();
  late DateTime _startedAt;
  MeetRoomTimerState? _previousState;
  final Set<MeetRoomTimerAnnouncement> _announced = {};

  @override
  void initState() {
    super.initState();
    _startedAt = widget.startedAt ?? widget.now ?? DateTime.now();
    _scheduleAnnouncementCheck();
  }

  @override
  void didUpdateWidget(covariant MeetRoomTimerControl oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.expiresAt != widget.expiresAt) {
      _startedAt = widget.startedAt ?? widget.now ?? DateTime.now();
      _previousState = null;
      _announced.clear();
    }
    _scheduleAnnouncementCheck();
  }

  void _scheduleAnnouncementCheck() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final state = resolveMeetRoomTimerState(
        deadline: widget.expiresAt,
        startedAt: _startedAt,
        now: widget.now,
      );
      final milestone = nextMeetRoomTimerAnnouncement(
        _previousState,
        state,
        _announced,
      );
      _previousState = state;
      if (milestone == null) return;
      _announced.add(milestone);
      final l10n = context.l10n;
      final message = switch (milestone) {
        MeetRoomTimerAnnouncement.critical => l10n.meetTimeAnnounceCritical,
        MeetRoomTimerAnnouncement.warning => l10n.meetTimeAnnounceWarning,
        MeetRoomTimerAnnouncement.revealed => l10n.meetTimeAnnounceRevealed,
      };
      final view = View.maybeOf(context);
      if (view == null) return;
      unawaited(
        SemanticsService.sendAnnouncement(
          view,
          message,
          Directionality.of(context),
        ),
      );
    });
  }

  String? get _normalizedTier {
    final raw = widget.workspaceTier?.trim();
    if (raw == null || raw.isEmpty) return null;
    return normalizeWorkspaceTier(raw);
  }

  void _togglePopover() {
    if (_popoverController.isShowing) {
      _popoverController.hide();
    } else {
      _popoverController.show();
    }
    setState(() {});
  }

  void _hidePopover() {
    if (!_popoverController.isShowing) return;
    _popoverController.hide();
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final tier = _normalizedTier;
    final state = resolveMeetRoomTimerState(
      deadline: widget.expiresAt,
      startedAt: _startedAt,
      now: widget.now,
    );

    if (widget.expiresAt == null && tier == null) {
      return const SizedBox.shrink();
    }

    final l10n = context.l10n;
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final sorbet = SorbetTokens.maybeOf(context);
    final appColors =
        theme.extension<AppColorTokens>() ??
        AppColorTokens.fallback(theme.brightness);
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    final animDuration = reduceMotion
        ? Duration.zero
        : (sorbet?.motion.base ?? const Duration(milliseconds: 180));

    final isVisible = state.isTimerVisible;
    final isWarning =
        isVisible && state.urgency == MeetRoomTimerUrgency.warning;
    final isCritical =
        isVisible && state.urgency == MeetRoomTimerUrgency.critical;

    final Color surfaceColor;
    final Color foregroundColor;
    final Color borderColor;
    if (isCritical) {
      surfaceColor =
          sorbet?.hues.red.calm ?? colors.error.withValues(alpha: 0.12);
      foregroundColor = sorbet?.hues.red.ink ?? colors.error;
      borderColor = foregroundColor.withValues(alpha: 0.28);
    } else if (isWarning) {
      surfaceColor =
          sorbet?.hues.yellow.calm ?? appColors.warning.withValues(alpha: 0.12);
      foregroundColor = sorbet?.hues.yellow.ink ?? appColors.warning;
      borderColor = foregroundColor.withValues(alpha: 0.28);
    } else if (isVisible) {
      surfaceColor = sorbet?.surface ?? colors.surfaceContainerLowest;
      foregroundColor = colors.onSurface;
      borderColor = colors.outline;
    } else {
      surfaceColor = sorbet?.surface ?? colors.surfaceContainerLowest;
      foregroundColor = colors.onSurfaceVariant;
      borderColor = colors.outline.withValues(alpha: 0.85);
    }

    final controlHeight = sorbet?.controls.sm ?? 32;
    final numericStyle =
        (sorbet?.typography.numeric ??
                theme.textTheme.labelMedium ??
                const TextStyle(fontSize: 12))
            .copyWith(
              color: foregroundColor,
              fontWeight: FontWeight.w600,
              fontFeatures: const [FontFeature.tabularFigures()],
            );

    final semanticLabel = isVisible
        ? l10n.meetTimeRemaining
        : l10n.meetTimeInfoAction;

    final readout = isVisible && state.remainingSeconds != null
        ? formatMeetCountdownClock(state.remainingSeconds!)
        : null;

    return OverlayPortal(
      controller: _popoverController,
      overlayChildBuilder: (overlayContext) => _buildPopoverOverlay(
        overlayContext,
        state: state,
        tier: tier,
        isWarning: isWarning,
        isCritical: isCritical,
      ),
      child: CompositedTransformTarget(
        link: _layerLink,
        child: Semantics(
          button: true,
          label: semanticLabel,
          child: Tooltip(
            message: semanticLabel,
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                key: MeetRoomTimerControl.triggerKey,
                onTap: _togglePopover,
                borderRadius: BorderRadius.circular(999),
                child: AnimatedContainer(
                  duration: animDuration,
                  curve: Curves.easeOutCubic,
                  height: controlHeight,
                  constraints: BoxConstraints(minWidth: controlHeight),
                  padding: EdgeInsets.symmetric(horizontal: isVisible ? 10 : 6),
                  decoration: BoxDecoration(
                    color: surfaceColor,
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: borderColor),
                    boxShadow: sorbet?.shadows.sm,
                  ),
                  child: AnimatedSize(
                    duration: animDuration,
                    curve: Curves.easeOutCubic,
                    alignment: Alignment.centerRight,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        SizedBox.square(
                          dimension: isVisible ? 20 : 18,
                          child: Stack(
                            alignment: Alignment.center,
                            children: [
                              if (isVisible)
                                CustomPaint(
                                  size: const Size.square(20),
                                  painter: _CountdownRingPainter(
                                    fraction: state.fraction,
                                    color: foregroundColor,
                                  ),
                                ),
                              Icon(
                                Icons.schedule_rounded,
                                size: isVisible ? 11 : 16,
                                color: foregroundColor,
                              ),
                            ],
                          ),
                        ),
                        if (isVisible && readout != null) ...[
                          const SizedBox(width: 6),
                          Text(
                            readout,
                            key: MeetRoomTimerControl.readoutKey,
                            style: numericStyle,
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildPopoverOverlay(
    BuildContext context, {
    required MeetRoomTimerState state,
    required String? tier,
    required bool isWarning,
    required bool isCritical,
  }) {
    final screenWidth = MediaQuery.sizeOf(context).width;
    final popoverWidth = math.min<double>(
      288,
      math.max<double>(220, screenWidth - 32),
    );
    return Stack(
      children: [
        Positioned.fill(
          child: Semantics(
            button: true,
            label: MaterialLocalizations.of(context).modalBarrierDismissLabel,
            onTap: _hidePopover,
            child: GestureDetector(
              behavior: HitTestBehavior.translucent,
              onTap: _hidePopover,
            ),
          ),
        ),
        CompositedTransformFollower(
          link: _layerLink,
          showWhenUnlinked: false,
          targetAnchor: Alignment.bottomRight,
          followerAnchor: Alignment.topRight,
          offset: const Offset(0, 8),
          child: Focus(
            autofocus: true,
            onKeyEvent: (_, event) {
              if (event is KeyDownEvent &&
                  event.logicalKey == LogicalKeyboardKey.escape) {
                _hidePopover();
                return KeyEventResult.handled;
              }
              return KeyEventResult.ignored;
            },
            child: SizedBox(
              width: popoverWidth,
              child: MeetRoomTimerPopoverCard(
                state: state,
                expiresAt: widget.expiresAt,
                maxRoomDurationSeconds: widget.maxRoomDurationSeconds,
                tier: tier,
                workspaceName: widget.workspaceName,
                isWarning: isWarning,
                isCritical: isCritical,
                popoverKey: MeetRoomTimerControl.popoverKey,
                tierPillKey: MeetRoomTimerControl.tierPillKey,
                upgradeHintKey: MeetRoomTimerControl.upgradeHintKey,
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _CountdownRingPainter extends CustomPainter {
  const _CountdownRingPainter({required this.fraction, required this.color});

  final double fraction;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    const strokeWidth = 1.75;
    final rect = Offset.zero & size;
    final inset = rect.deflate(strokeWidth / 2);

    final trackPaint = Paint()
      ..color = color.withValues(alpha: 0.2)
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth;
    canvas.drawOval(inset, trackPaint);

    final progressPaint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round;
    final sweep = 2 * math.pi * fraction.clamp(0.0, 1.0);
    canvas.drawArc(inset, -math.pi / 2, sweep, false, progressPaint);
  }

  @override
  bool shouldRepaint(_CountdownRingPainter oldDelegate) =>
      oldDelegate.fraction != fraction || oldDelegate.color != color;
}
