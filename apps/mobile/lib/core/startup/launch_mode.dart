import 'dart:io';

import 'package:shared_preferences/shared_preferences.dart';

/// Only an affirmative device choice admits account services. This preference
/// carries neither an identity nor any authorization to access an account.
enum LaunchMode {
  choose,
  guest,
  account;

  static const _key = 'device-launch-mode-v1';

  static Future<LaunchMode> read() async {
    try {
      final value = await SharedPreferencesAsync().getString(_key);
      return switch (value) {
        'guest' => guest,
        'account' => account,
        _ => choose,
      };
    } on Object {
      return choose;
    }
  }

  Future<void> save() async {
    await SharedPreferencesAsync().setString(_key, name);
    if (await read() != this) throw StateError('Launch mode was not saved');
  }
}

/// Guards the main isolate against accidental HTTP, WebSocket and TCP clients.
/// Native transports must stay out of the device-only composition altogether.
final class LaunchBarrier {
  final HttpOverrides? _http = HttpOverrides.current;
  final IOOverrides? _io = IOOverrides.current;

  void block() {
    HttpOverrides.global = _NoHttp();
    IOOverrides.global = _NoSockets();
  }

  void restore() {
    HttpOverrides.global = _http;
    IOOverrides.global = _io;
  }
}

final class _NoHttp extends HttpOverrides {
  @override
  HttpClient createHttpClient(SecurityContext? context) =>
      throw const SocketException('Offline mode');
}

final class _NoSockets extends IOOverrides {
  @override
  Future<Socket> socketConnect(
    dynamic host,
    int port, {
    dynamic sourceAddress,
    int sourcePort = 0,
    Duration? timeout,
  }) async => throw const SocketException('Offline mode');

  @override
  Future<ConnectionTask<Socket>> socketStartConnect(
    dynamic host,
    int port, {
    dynamic sourceAddress,
    int sourcePort = 0,
  }) async => throw const SocketException('Offline mode');
}
