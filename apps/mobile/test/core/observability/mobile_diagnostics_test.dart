import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:mobile/core/observability/mobile_diagnostics.dart';
import 'package:mobile/features/settings/view/settings_diagnostic_lines.dart';
import 'package:mobile/l10n/l10n.dart';

void main() {
  test('requests are recorded as allowlisted metadata only', () async {
    final diagnostics = MobileDiagnostics();
    addTearDown(diagnostics.dispose);
    final failed = <MobileNetworkEvent>[];
    diagnostics.onFailedRequest = failed.add;

    await diagnostics.observe(
      'POST',
      Uri.parse(
        'https://private-token@tuturuuu.com'
        '/api/v1/workspaces/private-workspace/chat/conversations/'
        'private-conversation/messages?token=secret-query#secret-fragment',
      ),
      () async => http.Response(
        'sensitive body',
        503,
        headers: {'authorization': 'sensitive header'},
      ),
    );

    expect(failed.single.toJson(), {
      'method': 'POST',
      'host': 'tuturuuu.com',
      'route':
          '/api/v1/workspaces/:workspace/chat/conversations'
          '/:conversation/messages',
      'status': 503,
      'latency_ms': isA<int>(),
    });
    for (final secret in ['private-', 'sensitive', 'secret-']) {
      expect(diagnostics.export(), isNot(contains(secret)));
    }
  });

  test('Calendar gateway records fixed route and failure on 503', () async {
    final diagnostics = MobileDiagnostics();
    addTearDown(diagnostics.dispose);
    final failures = <MobileNetworkEvent>[];
    diagnostics.onFailedRequest = failures.add;
    for (final origin in [
      'https://infrastructure.tuturuuu.com',
      'https://tuturuuu.com/admin',
    ]) {
      await diagnostics.observe(
        'GET',
        Uri.parse(
          '$origin/api/v1/mobile-calendar/api/v1/workspaces/'
          'private-workspace/calendar/events/private-entry/guests?token=secret',
        ),
        () async => http.Response(
          'private body',
          503,
          headers: {'x-tuturuuu-calendar-failure': 'upstream-timeout'},
        ),
      );
    }

    const route =
        '/api/v1/mobile-calendar/api/v1/workspaces/'
        ':workspace/calendar/events/:entry/guests';
    expect(failures.map((event) => event.route), [route, '/admin$route']);
    for (final event in failures) {
      expect(
        event.toJson(),
        containsPair('calendar_failure', 'upstream-timeout'),
      );
      expect(event.summary, isNot(contains('upstream-timeout')));
      for (final (locale, description) in [
        ('en', 'Calendar took too long to respond'),
        ('vi', 'Lịch mất quá nhiều thời gian để phản hồi'),
      ]) {
        final l10n = lookupAppLocalizations(Locale(locale));
        final line = formatSettingsDiagnosticRequest(event, l10n);
        expect(line, contains(description));
        expect(line, isNot(contains('upstream-timeout')));
        expect(
          diagnostics.logs(
            describeRequest: (event) =>
                formatSettingsDiagnosticRequest(event, l10n),
          ),
          contains(line),
        );
      }
    }
    expect(diagnostics.export(), isNot(contains('private')));
    expect(diagnostics.export(), isNot(contains('secret')));
  });

  test(
    'Calendar failure metadata accepts only trusted origins and enums',
    () async {
      final diagnostics = MobileDiagnostics();
      addTearDown(diagnostics.dispose);
      const path = '/api/v1/mobile-calendar/api/v1/calendar/connections';
      for (final (host, status, stage) in [
        ('unknown.example', 503, 'credential'),
        ('infrastructure.tuturuuu.com', 200, 'credential'),
        ('infrastructure.tuturuuu.com', 503, 'private data'),
      ]) {
        await diagnostics.observe(
          'GET',
          Uri.https(host, path),
          () async => http.Response(
            '',
            status,
            headers: {'x-tuturuuu-calendar-failure': stage},
          ),
        );
      }
      expect(diagnostics.export(), isNot(contains('calendar_failure')));
      expect(diagnostics.export(), isNot(contains('private data')));
      expect(
        mobileDiagnosticRoute(
          '/api/v1/workspaces/private-workspace/calendar/series',
        ),
        '/api/v1/workspaces/:workspace/calendar/series',
      );
    },
  );

  test('refresh diagnostics distinguish push registration and task reads', () {
    for (final path in [
      '/api/v1/notifications/push-devices',
      '/api/v1/realtime/channels',
      '/api/v1/users/me/tasks',
    ]) {
      expect(mobileDiagnosticRoute(path), path);
      expect(mobileDiagnosticRoute('$path/private-id'), '/other');
    }
  });

  test('an unrecognized route, host, and method never appear', () async {
    final diagnostics = MobileDiagnostics();
    addTearDown(diagnostics.dispose);
    await diagnostics.observe(
      'SECRET',
      Uri.parse('https://private-host.example/private-payload'),
      () async => http.Response('', 200),
    );
    final event = diagnostics.requests.single;
    expect(event.route, '/other');
    expect(event.host, 'other');
    expect(event.method, 'OTHER');
    expect(diagnostics.logs(), isEmpty);
    diagnostics.setVerbose(enabled: true);
    expect(diagnostics.logs(), [event.summary]);
  });

  test('bounded history and account changes discard old entries', () async {
    final diagnostics = MobileDiagnostics();
    addTearDown(diagnostics.dispose);
    final uri = Uri.parse('https://tuturuuu.com/api/v1/assistant/live/token');
    for (var i = 0; i < 55; i++) {
      await diagnostics.observe(
        'POST',
        uri,
        () async => http.Response('', 200),
      );
    }
    expect(diagnostics.requests, hasLength(50));

    final pending = diagnostics.observe('POST', uri, () async {
      await Future<void>.delayed(Duration.zero);
      return http.Response('', 200);
    });
    diagnostics.clearSession();
    await pending;
    expect(diagnostics.requests, isEmpty);
  });
}
