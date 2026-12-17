import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/desktop_update/desktop_update_controller.dart';
import 'package:mobile/features/desktop_update/desktop_update_gate.dart';
import 'package:mobile/features/settings/view/settings_widgets.dart';
import 'package:mobile/l10n/l10n.dart';

class DesktopUpdateSettings extends StatelessWidget {
  const DesktopUpdateSettings({super.key});

  static bool available(BuildContext context) =>
      DesktopUpdateScope.of(context) != null;

  static bool autoInstall(BuildContext context) =>
      DesktopUpdateScope.of(context)?.autoInstall ?? false;

  @override
  Widget build(BuildContext context) {
    final update = DesktopUpdateScope.of(context)!;
    final l10n = context.l10n;
    final status = switch (update.status) {
      DesktopUpdateStatus.idle => null,
      DesktopUpdateStatus.checking => l10n.desktopUpdateChecking,
      DesktopUpdateStatus.downloading => l10n.desktopUpdateDownloading,
      DesktopUpdateStatus.installing => l10n.desktopUpdateInstalling,
      DesktopUpdateStatus.current => l10n.desktopUpdateCurrent,
      DesktopUpdateStatus.offline => l10n.desktopUpdateOffline,
      DesktopUpdateStatus.manual => l10n.desktopUpdateWindowsManual,
      DesktopUpdateStatus.checkFailed => l10n.desktopUpdateCheckFailed,
      DesktopUpdateStatus.saveFailed => l10n.desktopUpdateSaveFailed,
      DesktopUpdateStatus.installFailed => l10n.desktopUpdateFailed,
      DesktopUpdateStatus.ready =>
        update.scheduled
            ? l10n.desktopUpdateScheduled
            : l10n.desktopUpdateReady(update.ready!.version),
    };
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        SettingsTile(
          grouped: true,
          icon: LucideIcons.download,
          title: l10n.desktopUpdateAutoDownload,
          showChevron: false,
          trailing: AppSwitch(
            value: update.downloads,
            semanticLabel: l10n.desktopUpdateAutoDownload,
            onChanged: update.busy
                ? null
                : (value) => update.configure(downloads: value),
          ),
        ),
        if (update.autoInstall)
          SettingsTile(
            grouped: true,
            icon: LucideIcons.monitorDown,
            title: l10n.desktopUpdateAutoInstall,
            subtitle: update.platform == 'windows'
                ? l10n.desktopUpdateUnsigned
                : l10n.desktopUpdatePermission,
            wrapSupportingText: true,
            showChevron: false,
            trailing: AppSwitch(
              value: update.automatic,
              semanticLabel: l10n.desktopUpdateAutoInstall,
              onChanged: update.busy || !update.downloads
                  ? null
                  : (value) => update.configure(automatic: value),
            ),
          ),
        SettingsTile(
          grouped: true,
          icon: LucideIcons.refreshCw,
          title: l10n.desktopUpdateCheck,
          subtitle: status,
          wrapSupportingText: true,
          showChevron: false,
          onTap: update.busy ? null : () => update.check(manual: true),
        ),
      ],
    );
  }
}
