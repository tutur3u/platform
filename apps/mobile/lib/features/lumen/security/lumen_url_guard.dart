import 'dart:io';

/// Strict URL and model-ID guard matching Lumen SPEC S-5.
///
/// - Cloud LLM endpoints are pinned to exact HTTPS origins with no redirects.
/// - Local model endpoints (Ollama / LM Studio) are restricted strictly to
///   loopback and RFC1918 private addresses (blocking public hosts, redirects,
///   embedded credentials, and cloud metadata link-local IPs like
///   `169.254.169.254`).
abstract final class LumenUrlGuard {
  static const Map<String, String> pinnedCloudHosts = {
    'openai': 'api.openai.com',
    'anthropic': 'api.anthropic.com',
    'google': 'generativelanguage.googleapis.com',
    'tuturuuu-ai': 'ai.tuturuuu.com',
  };

  static final RegExp _modelIdPattern = RegExp(
    r'^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$',
  );
  static final RegExp _ollamaCloudSuffix = RegExp(
    r'[:-]cloud$',
    caseSensitive: false,
  );
  static final RegExp _localLabelPattern = RegExp(
    r'^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.local$',
    caseSensitive: false,
  );

  /// Validates that [uri] targets the exact pinned HTTPS host for [providerId].
  static Uri requirePinnedCloudUri(String providerId, Uri uri) {
    final expectedHost = pinnedCloudHosts[providerId];
    if (expectedHost == null) {
      throw ArgumentError('Unknown cloud provider: $providerId');
    }
    if (uri.scheme != 'https' ||
        uri.host.toLowerCase() != expectedHost ||
        uri.userInfo.isNotEmpty ||
        (uri.hasPort && uri.port != 443)) {
      throw ArgumentError('Outbound request rejected by pinned-host guard');
    }
    return uri;
  }

  /// Validates and normalizes a local Ollama / LM Studio base URL.
  /// Throws [FormatException] for public hosts, link-local metadata IPs,
  /// invalid schemes, embedded credentials, or query/fragment payloads.
  static String parseLocalBaseUrl(String raw) {
    final trimmed = raw.trim();
    final uri = Uri.tryParse(trimmed);
    if (uri == null || !uri.hasScheme || uri.host.isEmpty) {
      throw const FormatException('Enter a valid local server URL.');
    }
    if (uri.scheme != 'http' && uri.scheme != 'https') {
      throw const FormatException('Only http or https local URLs are allowed.');
    }
    if (uri.userInfo.isNotEmpty || uri.hasQuery || uri.hasFragment) {
      throw const FormatException(
        'Local server URLs cannot include credentials, queries, or fragments.',
      );
    }
    if (!isAllowedLocalHost(uri.host)) {
      throw const FormatException(
        'Local model address must be localhost, *.local, or a private LAN IP.',
      );
    }
    final normalizedPath = uri.path.endsWith('/') && uri.path.length > 1
        ? uri.path.substring(0, uri.path.length - 1)
        : uri.path;
    return uri.replace(path: normalizedPath).toString();
  }

  /// True only for loopback (`localhost`, `127.0.0.0/8`, `::1`), `*.local`,
  /// and RFC1918 private IPv4 (`10/8`, `172.16/12`, `192.168/16`).
  /// Rejects `0.0.0.0`, link-local `169.254.0.0/16`, `fe80::/10`, and public
  /// addresses.
  static bool isAllowedLocalHost(String rawHost) {
    final host = rawHost
        .trim()
        .toLowerCase()
        .replaceAll('[', '')
        .replaceAll(']', '');
    if (host.isEmpty) return false;
    if (host == 'localhost') return true;
    if (_localLabelPattern.hasMatch(host)) return true;

    final ip = InternetAddress.tryParse(host);
    if (ip == null) return false;

    if (ip.type == InternetAddressType.IPv4) {
      final bytes = ip.rawAddress;
      final a = bytes[0];
      final b = bytes[1];
      // Reject 0.0.0.0/8 and link-local 169.254.0.0/16 (cloud metadata).
      if (a == 0) return false;
      if (a == 169 && b == 254) return false;
      // Loopback 127.0.0.0/8.
      if (a == 127) return true;
      // RFC1918 private ranges.
      if (a == 10) return true;
      if (a == 172 && b >= 16 && b <= 31) return true;
      if (a == 192 && b == 168) return true;
      return false;
    }

    if (ip.type == InternetAddressType.IPv6) {
      final bytes = ip.rawAddress;
      // Loopback ::1 only; reject link-local fe80::/10 and global unicast.
      var isLoopback = true;
      for (var i = 0; i < 15; i++) {
        if (bytes[i] != 0) {
          isLoopback = false;
          break;
        }
      }
      if (isLoopback && bytes[15] == 1) return true;
      // Unique local fc00::/7 (RFC 4193), excluding link-local fe80::/10.
      if ((bytes[0] & 0xfe) == 0xfc) return true;
      return false;
    }

    return false;
  }

  /// Validates model identifiers before placing them into provider URLs/bodies.
  static String requireValidModelId(String model, {bool isOllama = false}) {
    final trimmed = model.trim();
    if (!_modelIdPattern.hasMatch(trimmed) || trimmed.contains('..')) {
      throw const FormatException('Invalid model identifier.');
    }
    if (isOllama && _ollamaCloudSuffix.hasMatch(trimmed)) {
      throw const FormatException('Ollama cloud relay models are blocked.');
    }
    return trimmed;
  }
}
