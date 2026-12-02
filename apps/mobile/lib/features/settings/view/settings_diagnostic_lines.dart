import 'package:mobile/core/observability/mobile_diagnostics.dart';
import 'package:mobile/l10n/l10n.dart';

String formatSettingsDiagnosticRequest(
  MobileNetworkEvent event,
  AppLocalizations l10n,
) {
  final failure = switch (event.calendarFailure) {
    'session-verification' => l10n.settingsDiagnosticCalendarSession,
    'credential' => l10n.settingsDiagnosticCalendarCredential,
    'upstream-timeout' => l10n.settingsDiagnosticCalendarTimeout,
    'upstream-transport' => l10n.settingsDiagnosticCalendarUnreachable,
    'upstream-http' => l10n.settingsDiagnosticCalendarHttpFailure,
    'upstream-response' => l10n.settingsDiagnosticCalendarResponse,
    _ => null,
  };
  return failure == null ? event.summary : '${event.summary} · $failure';
}
