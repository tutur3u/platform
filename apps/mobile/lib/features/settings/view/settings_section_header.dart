import 'package:flutter/widgets.dart';
import 'package:mobile/core/layout/layout_tokens.dart';
import 'package:mobile/core/responsive/breakpoints.dart';
import 'package:mobile/core/ui/ui.dart';

/// Maximum content width (including gutters) for single-column Settings views:
/// ~720dp of reading space centered on desktop and tablet, full width on phone.
double? settingsSingleColumnMaxWidth(DeviceClass deviceClass) =>
    AppLayout.maxContentWidth(AppPageKind.reading, deviceClass);

/// Web-parity section heading at the top of a single-column Settings pane.
class SettingsSectionHeader extends StatelessWidget {
  const SettingsSectionHeader({
    required this.title,
    this.description,
    super.key,
  });

  final String title;
  final String? description;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final desc = description?.trim();
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            header: true,
            child: Text(
              title,
              style: tokens.typography.title.copyWith(
                color: tokens.colorScheme.foreground,
              ),
            ),
          ),
          if (desc != null && desc.isNotEmpty) ...[
            const AppGap(AppSpacing.xs),
            Text(
              desc,
              style: tokens.typography.bodySm.copyWith(
                color: tokens.colorScheme.mutedForeground,
              ),
            ),
          ],
        ],
      ),
    );
  }
}
