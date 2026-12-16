import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:mobile/core/theme/sorbet/sorbet_tokens.dart';
import 'package:mobile/core/ui/tokens/app_color_tokens.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/features/meet/view/meet_time_format.dart';
import 'package:mobile/l10n/l10n.dart';

/// Popover content card showing the meeting's plan/tier pill, workspace
/// provenance, remaining time, server-provided meeting limit, deadline, and an
/// upgrade hint when on the Free tier.
class MeetRoomTimerPopoverCard extends StatelessWidget {
  const MeetRoomTimerPopoverCard({
    required this.state,
    required this.expiresAt,
    required this.maxRoomDurationSeconds,
    required this.tier,
    required this.workspaceName,
    required this.isWarning,
    required this.isCritical,
    required this.popoverKey,
    required this.tierPillKey,
    required this.upgradeHintKey,
    super.key,
  });

  final MeetRoomTimerState state;
  final DateTime? expiresAt;
  final int? maxRoomDurationSeconds;
  final String? tier;
  final String? workspaceName;
  final bool isWarning;
  final bool isCritical;
  final Key popoverKey;
  final Key tierPillKey;
  final Key upgradeHintKey;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final sorbet = SorbetTokens.maybeOf(context);
    final appColors =
        theme.extension<AppColorTokens>() ??
        AppColorTokens.fallback(theme.brightness);

    final radius = sorbet?.radii.popover ?? 16;
    final innerRadius = sorbet?.radii.control ?? 10;
    final remainingSummary = _formatRemainingSummary(
      l10n,
      state.remainingSeconds,
    );
    final limitText = _formatLimitText(l10n);
    final localeTag = Localizations.localeOf(context).toLanguageTag();
    final deadlineText = expiresAt != null
        ? l10n.meetTimeDeadline(
            DateFormat.MMMd(localeTag).add_jm().format(expiresAt!.toLocal()),
          )
        : null;

    final Color remainingInk;
    if (isCritical) {
      remainingInk = sorbet?.hues.red.ink ?? colors.error;
    } else if (isWarning) {
      remainingInk = sorbet?.hues.yellow.ink ?? appColors.warning;
    } else {
      remainingInk = colors.onSurface;
    }

    final showUpgradeHint = shouldShowMeetUpgradeHint(tier);

    return Material(
      key: popoverKey,
      color: Colors.transparent,
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: sorbet?.surface ?? appColors.popover,
          borderRadius: BorderRadius.circular(radius),
          border: Border.all(color: colors.outline),
          boxShadow:
              sorbet?.shadows.md ??
              [
                BoxShadow(
                  color: Colors.black.withValues(alpha: 0.14),
                  blurRadius: 20,
                  offset: const Offset(0, 8),
                ),
              ],
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (tier != null) ...[
              Row(
                children: [
                  Expanded(
                    child: Text(
                      l10n.meetTimePlanLabel(tier!),
                      style: theme.textTheme.labelLarge?.copyWith(
                        fontWeight: FontWeight.w600,
                        color: colors.onSurface,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  _SorbetTierPill(tier: tier!, pillKey: tierPillKey),
                ],
              ),
              if (workspaceName != null &&
                  workspaceName!.trim().isNotEmpty) ...[
                const SizedBox(height: 4),
                Row(
                  children: [
                    Icon(
                      Icons.business_outlined,
                      size: 13,
                      color: colors.onSurfaceVariant,
                    ),
                    const SizedBox(width: 5),
                    Expanded(
                      child: Text(
                        l10n.meetTimePlanSource(workspaceName!.trim()),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: colors.onSurfaceVariant,
                        ),
                      ),
                    ),
                  ],
                ),
              ],
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Divider(
                  height: 1,
                  color: colors.outline.withValues(alpha: 0.7),
                ),
              ),
            ],
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: colors.surfaceContainerLow,
                borderRadius: BorderRadius.circular(innerRadius),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Flexible(
                        child: Text(
                          l10n.meetTimeRemainingLabel,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: colors.onSurfaceVariant,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          remainingSummary,
                          textAlign: TextAlign.end,
                          style: theme.textTheme.labelMedium?.copyWith(
                            color: remainingInk,
                            fontWeight: FontWeight.w600,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      ),
                    ],
                  ),
                  if (limitText != null) ...[
                    const SizedBox(height: 6),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Flexible(
                          child: Text(
                            l10n.meetTimeLimitLabel,
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: colors.onSurfaceVariant,
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Flexible(
                          child: Text(
                            limitText,
                            textAlign: TextAlign.end,
                            style: theme.textTheme.labelMedium?.copyWith(
                              color: colors.onSurface,
                              fontWeight: FontWeight.w600,
                              fontFeatures: const [
                                FontFeature.tabularFigures(),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                  if (deadlineText != null) ...[
                    const SizedBox(height: 6),
                    Text(
                      deadlineText,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: colors.onSurfaceVariant,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            if (showUpgradeHint) ...[
              const SizedBox(height: 10),
              Container(
                key: upgradeHintKey,
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  color: colors.surfaceContainerLow,
                  borderRadius: BorderRadius.circular(innerRadius),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(top: 1),
                      child: Icon(
                        Icons.auto_awesome_outlined,
                        size: 14,
                        color: colors.onSurfaceVariant,
                      ),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        l10n.meetTimePlanUpgradeHint,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: colors.onSurfaceVariant,
                          height: 1.35,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  String _formatRemainingSummary(AppLocalizations l10n, int? remainingSeconds) {
    if (remainingSeconds == null) return l10n.meetTimeUnlimited;
    if (remainingSeconds <= 0) return l10n.meetTimeExpired;
    if (remainingSeconds < 60) {
      return l10n.meetTimeRemainingSeconds(remainingSeconds);
    }
    final minutes = (remainingSeconds / 60).ceil();
    if (minutes >= 60) {
      return l10n.meetTimeRemainingHours(minutes ~/ 60, minutes % 60);
    }
    return l10n.meetTimeRemainingMinutes(minutes);
  }

  String? _formatLimitText(AppLocalizations l10n) {
    if (expiresAt == null) return l10n.meetTimeLimitUnlimited;
    final parts = formatMeetLimitDuration(maxRoomDurationSeconds);
    if (parts == null) return null;
    return switch (parts.unit) {
      'days' => l10n.meetTimeLimitDays(parts.value),
      'hours' => l10n.meetTimeLimitHours(parts.value),
      _ => l10n.meetTimeLimitMinutes(parts.value),
    };
  }
}

class _SorbetTierPill extends StatelessWidget {
  const _SorbetTierPill({required this.tier, required this.pillKey});

  final String tier;
  final Key pillKey;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final sorbet = SorbetTokens.maybeOf(context);
    final normalized = normalizeWorkspaceTier(tier);
    final isPaid = normalized != workspaceTierFree;

    final (Color bg, Color ink) = switch (normalized) {
      workspaceTierPlus => (
        sorbet?.hues.blue.calm ?? colors.primaryContainer,
        sorbet?.hues.blue.ink ?? colors.primary,
      ),
      workspaceTierPro || workspaceTierMax || workspaceTierUltra => (
        sorbet?.hues.purple.calm ?? colors.primaryContainer,
        sorbet?.hues.purple.ink ?? colors.primary,
      ),
      workspaceTierEnterprise => (
        sorbet?.hues.yellow.calm ?? colors.secondaryContainer,
        sorbet?.hues.yellow.ink ?? colors.onSecondaryContainer,
      ),
      _ => (colors.surfaceContainerLow, colors.onSurfaceVariant),
    };

    return Container(
      key: pillKey,
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: ink.withValues(alpha: 0.35)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (isPaid) ...[
            Icon(Icons.auto_awesome_rounded, size: 12, color: ink),
            const SizedBox(width: 4),
          ],
          Text(
            normalized,
            style: theme.textTheme.labelSmall?.copyWith(
              color: ink,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.3,
            ),
          ),
        ],
      ),
    );
  }
}
