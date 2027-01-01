import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/chat/data/chat_realtime_client.dart';

void main() {
  test('reconnect delay doubles from 1s to 30s in the upper half', () {
    expect(
      chatRealtimeReconnectDelay(1, 1),
      const Duration(milliseconds: 1000),
    );
    expect(chatRealtimeReconnectDelay(1, 0), const Duration(milliseconds: 500));
    expect(
      chatRealtimeReconnectDelay(2, 1),
      const Duration(milliseconds: 2000),
    );
    expect(
      chatRealtimeReconnectDelay(3, 1),
      const Duration(milliseconds: 4000),
    );
    expect(
      chatRealtimeReconnectDelay(4, 1),
      const Duration(milliseconds: 8000),
    );
    expect(
      chatRealtimeReconnectDelay(5, 1),
      const Duration(milliseconds: 16000),
    );
    expect(
      chatRealtimeReconnectDelay(20, 1),
      const Duration(milliseconds: 30000),
    );
  });

  test('enabled false keeps the SSE fallback', () async {
    final client = _client(
      ticket: (_, {conversationId}) async => {'enabled': false},
    );
    final events = await _take(client.connect('workspace'), 1);
    expect(events.single, isA<ChatRealtimeErrorEvent>());
    expect(
      (events.single as ChatRealtimeErrorEvent).message,
      'Realtime disabled',
    );
    client.dispose();
  });

  test('ticket failures back off, then wait for retry', () async {
    final waits = <Completer<void>>[];
    var opens = 0;
    final client = _client(
      ticket: (_, {conversationId}) async => {
        'enabled': true,
        'ticket': 'tok',
        'url': 'ws://127.0.0.1:9/v1/connect',
      },
      openSocket: (_, _) async {
        opens += 1;
        throw StateError('down');
      },
      wait: (delay) {
        final gate = Completer<void>();
        waits.add(gate);
        return gate.future;
      },
    );
    final events = <ChatRealtimeEvent>[];
    final subscription = client.connect('workspace').listen(events.add);

    for (var attempt = 0; attempt < 4; attempt++) {
      await _until(() => waits.length == attempt + 1);
      waits[attempt].complete();
    }
    await _until(() => events.whereType<ChatRealtimeErrorEvent>().length == 1);
    expect(opens, 5);
    expect(waits, hasLength(4));

    client.retry();
    await _until(() => events.whereType<ChatRealtimeErrorEvent>().length == 2);
    expect(opens, 6);
    expect(waits, hasLength(4));

    await subscription.cancel();
    client.dispose();
  });

  test('replays since after expiry and refetches id-only frames', () async {
    final sockets = <_ScriptedSocket>[];
    final client = _client(
      ticket: (_, {conversationId}) async => {
        'enabled': true,
        'ticket': 'tok',
        'url': 'ws://127.0.0.1:9/v1/connect',
      },
      openSocket: (url, protocols) async {
        final socket = _ScriptedSocket(url, protocols);
        sockets.add(socket);
        return socket.live;
      },
    );
    final events = <ChatRealtimeEvent>[];
    final subscription = client.connect('workspace').listen(events.add);

    await _until(() => sockets.length == 1);
    expect(sockets.single.protocols, [chatRealtimeSubprotocol, 'ticket.tok']);
    sockets.single.add({'t': 'ready', 'seq': 3, 'userId': 'self'});
    sockets.single.add({
      't': 'event',
      'seq': 4,
      'event': {
        'type': 'message.created',
        'message': {'id': 'message-1'},
      },
    });
    sockets.single.add({'t': 'typing', 'on': true, 'userId': 'self'});
    sockets.single.add({'t': 'typing', 'on': true, 'userId': 'peer'});
    await _until(() => events.whereType<ChatRealtimeResyncEvent>().length == 2);
    expect(events.whereType<ChatRealtimeMessageEvent>(), isEmpty);
    expect(events.whereType<ChatRealtimeTypingEvent>(), isEmpty);

    sockets.single.code = chatRealtimeCloseExpired;
    await sockets.single.finish();
    await _until(() => sockets.length == 2);
    expect(sockets[1].url.queryParameters['since'], '4');

    sockets[1].add({
      't': 'event',
      'seq': 5,
      'event': {
        'type': 'message.created',
        'message': {
          'id': 'message-2',
          'conversationId': '11111111-1111-4111-8111-111111111111',
          'content': 'hello',
          'kind': 'user',
          'createdAt': '2026-11-20T00:00:00.000Z',
        },
      },
    });
    await _until(() => events.whereType<ChatRealtimeMessageEvent>().isNotEmpty);
    expect(
      events.whereType<ChatRealtimeMessageEvent>().single.message.id,
      'message-2',
    );

    sockets[1].code = chatRealtimeCloseStopped;
    await sockets[1].finish();
    await _until(() => events.whereType<ChatRealtimeErrorEvent>().isNotEmpty);
    expect(sockets, hasLength(2));

    final beforeRetry = sockets.length;
    client.retry();
    await _until(() => sockets.length == beforeRetry + 1);
    final beforeReady = events.whereType<ChatRealtimeResyncEvent>().length;
    sockets.last.add({'t': 'ready', 'seq': 0, 'userId': 'self'});
    await _until(
      () => events.whereType<ChatRealtimeResyncEvent>().length > beforeReady,
    );

    await subscription.cancel();
    client.dispose();
  });

  test('expiry before ready refreshes the ticket without backoff', () async {
    final sockets = <_ScriptedSocket>[];
    final waits = <Completer<void>>[];
    final client = _client(
      ticket: (_, {conversationId}) async => {
        'enabled': true,
        'ticket': 'tok',
        'url': 'ws://127.0.0.1:9/v1/connect',
      },
      openSocket: (url, protocols) async {
        final socket = _ScriptedSocket(url, protocols);
        sockets.add(socket);
        return socket.live;
      },
      wait: (_) {
        final gate = Completer<void>();
        waits.add(gate);
        return gate.future;
      },
    );
    final subscription = client.connect('workspace').listen((_) {});
    await _until(() => sockets.length == 1);
    sockets.single.code = chatRealtimeCloseExpired;
    await sockets.single.finish();
    await _until(() => sockets.length == 2);
    expect(waits, isEmpty);

    await subscription.cancel();
    client.dispose();
  });

  test('ready while away reports background presence', () async {
    final sent = <String>[];
    final sockets = <_ScriptedSocket>[];
    final client = _client(
      ticket: (_, {conversationId}) async => {
        'enabled': true,
        'ticket': 'tok',
        'url': 'ws://127.0.0.1:9/v1/connect',
      },
      openSocket: (url, protocols) async {
        final socket = _ScriptedSocket(url, protocols, sent: sent);
        sockets.add(socket);
        return socket.live;
      },
      inForeground: false,
    );
    final subscription = client.connect('workspace').listen((_) {});
    await _until(() => sockets.length == 1);
    sockets.single.add({'t': 'ready', 'seq': 1, 'userId': 'self'});
    await _until(() => sent.isNotEmpty);
    expect(sent, ['{"state":"background","t":"presence"}']);

    await subscription.cancel();
    client.dispose();
  });

  test('ready while in front reports foreground presence', () async {
    final sent = <String>[];
    final sockets = <_ScriptedSocket>[];
    final client = _client(
      ticket: (_, {conversationId}) async => {
        'enabled': true,
        'ticket': 'tok',
        'url': 'ws://127.0.0.1:9/v1/connect',
      },
      openSocket: (url, protocols) async {
        final socket = _ScriptedSocket(url, protocols, sent: sent);
        sockets.add(socket);
        return socket.live;
      },
    );
    final subscription = client.connect('workspace').listen((_) {});
    await _until(() => sockets.length == 1);
    sockets.single.add({'t': 'ready', 'seq': 1, 'userId': 'self'});
    await _until(() => sent.isNotEmpty);
    expect(sent, ['{"state":"foreground","t":"presence"}']);

    await subscription.cancel();
    client.dispose();
  });

  test('repeats the foreground while in front and connected', () async {
    Future<List<String>> sentWhile({required bool inForeground}) async {
      final sent = <String>[];
      final sockets = <_ScriptedSocket>[];
      final client = _client(
        ticket: (_, {conversationId}) async => {
          'enabled': true,
          'ticket': 'tok',
          'url': 'ws://127.0.0.1:9/v1/connect',
        },
        openSocket: (url, protocols) async {
          final socket = _ScriptedSocket(url, protocols, sent: sent);
          sockets.add(socket);
          return socket.live;
        },
        inForeground: inForeground,
        presenceRenewal: const Duration(milliseconds: 20),
      );
      final subscription = client.connect('workspace').listen((_) {});
      await _until(() => sockets.length == 1);
      sockets.single.add({'t': 'ready', 'seq': 1, 'userId': 'self'});
      await _until(() => sent.isNotEmpty);
      await Future<void>.delayed(const Duration(milliseconds: 300));
      await subscription.cancel();
      client.dispose();
      final reports = [...sent];
      await Future<void>.delayed(const Duration(milliseconds: 60));
      expect(sent, reports);
      return reports;
    }

    final inFront = await sentWhile(inForeground: true);
    expect(inFront.length, greaterThan(2));
    expect(inFront.toSet(), {'{"state":"foreground","t":"presence"}'});
    expect(await sentWhile(inForeground: false), [
      '{"state":"background","t":"presence"}',
    ]);
  });

  test('ready after the app is already inactive reports background', () async {
    final binding = TestWidgetsFlutterBinding.ensureInitialized()
      ..handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    addTearDown(
      () => binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed),
    );
    final sent = <String>[];
    final sockets = <_ScriptedSocket>[];
    final client = ChatRealtimeClient(
      loadTicket: (_, {conversationId}) async => {
        'enabled': true,
        'ticket': 'tok',
        'url': 'ws://127.0.0.1:9/v1/connect',
      },
      openSocket: (url, protocols) async {
        final socket = _ScriptedSocket(url, protocols, sent: sent);
        sockets.add(socket);
        return socket.live;
      },
      random: () => 1,
    );
    final subscription = client.connect('workspace').listen((_) {});
    await _until(() => sockets.length == 1);
    sockets.single.add({'t': 'ready', 'seq': 1, 'userId': 'self'});
    await _until(() => sent.isNotEmpty);
    expect(sent, ['{"state":"background","t":"presence"}']);

    await subscription.cancel();
    client.dispose();
  });

  test('ready before a lifecycle report sends background presence', () async {
    final binding = TestWidgetsFlutterBinding.ensureInitialized()
      ..resetInternalState();
    addTearDown(
      () => binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed),
    );
    final sent = <String>[];
    final sockets = <_ScriptedSocket>[];
    final client = ChatRealtimeClient(
      loadTicket: (_, {conversationId}) async => {
        'enabled': true,
        'ticket': 'tok',
        'url': 'ws://127.0.0.1:9/v1/connect',
      },
      openSocket: (url, protocols) async {
        final socket = _ScriptedSocket(url, protocols, sent: sent);
        sockets.add(socket);
        return socket.live;
      },
      random: () => 1,
    );
    final subscription = client.connect('workspace').listen((_) {});
    await _until(() => sockets.length == 1);
    sockets.single.add({'t': 'ready', 'seq': 1, 'userId': 'self'});
    await _until(() => sent.isNotEmpty);
    expect(sent, ['{"state":"background","t":"presence"}']);

    await subscription.cancel();
    client.dispose();
  });

  test('a room carries read cursors, typing and presence', () async {
    const room = '11111111-1111-4111-8111-111111111111';
    final sent = <String>[];
    final sockets = <_ScriptedSocket>[];
    final client = _client(
      ticket: (_, {conversationId}) async => {
        'enabled': true,
        'ticket': 'tok',
        'url': 'ws://127.0.0.1:9/v1/connect',
      },
      openSocket: (url, protocols) async {
        final socket = _ScriptedSocket(url, protocols, sent: sent);
        sockets.add(socket);
        return socket.live;
      },
    );
    final events = <ChatRealtimeEvent>[];
    final subscription = client
        .connect('workspace', conversationId: room)
        .listen(events.add);
    await _until(() => sockets.length == 1);
    sockets.single.add({'t': 'ready', 'seq': 1, 'userId': 'self'});
    await _until(() => events.whereType<ChatRealtimeReadyEvent>().isNotEmpty);

    expect(client.sendTyping('workspace', room, typing: true), isTrue);
    expect(client.sendTyping('workspace', 'elsewhere', typing: true), isFalse);
    expect(sent.map(jsonDecode), [
      {'state': 'foreground', 't': 'presence'},
      {'on': true, 't': 'typing'},
    ]);

    final resyncs = events.whereType<ChatRealtimeResyncEvent>().length;
    sockets.single.add({
      't': 'event',
      'seq': 2,
      'event': {
        'type': 'read.updated',
        'lastReadAt': '2026-11-26 09:30:00.123456+00',
        'userId': 'peer',
      },
    });
    sockets.single.add({
      't': 'event',
      'seq': 3,
      'event': {'type': 'read.updated', 'userId': 'peer'},
    });
    // A frame without a cursor falls back to a refetch.
    await _until(
      () => events.whereType<ChatRealtimeResyncEvent>().length > resyncs,
    );
    expect(
      events.whereType<ChatRealtimeReadEvent>().single,
      ChatRealtimeReadEvent(
        conversationId: room,
        userId: 'peer',
        lastReadAt: DateTime.utc(2026, 11, 26, 9, 30, 0, 123, 456),
      ),
    );

    // Away or offline members stop typing; their own stop may be lost.
    sockets.single
      ..add({'t': 'typing', 'on': true, 'userId': 'peer'})
      ..add({'t': 'presence', 'state': 'foreground', 'userId': 'peer'})
      ..add({'t': 'presence', 'state': 'offline', 'userId': 'peer'})
      ..add({'t': 'presence', 'state': 'background', 'userId': 'self'});
    await _until(() => events.whereType<ChatRealtimeTypingEvent>().length == 2);
    expect(events.whereType<ChatRealtimeTypingEvent>(), const [
      ChatRealtimeTypingEvent(
        conversationId: room,
        actorUserId: 'peer',
        isTyping: true,
      ),
      ChatRealtimeTypingEvent(
        conversationId: room,
        actorUserId: 'peer',
        isTyping: false,
      ),
    ]);

    await subscription.cancel();
    client.dispose();
  });
}

ChatRealtimeClient _client({
  required ChatRealtimeTicketLoader ticket,
  ChatRealtimeSocketOpener? openSocket,
  Future<void> Function(Duration delay)? wait,
  bool inForeground = true,
  Duration presenceRenewal = const Duration(minutes: 2),
}) {
  return ChatRealtimeClient(
    loadTicket: ticket,
    openSocket: openSocket,
    wait: wait,
    random: () => 1,
    watchForeground: false,
    inForeground: inForeground,
    presenceRenewal: presenceRenewal,
  );
}

Future<List<ChatRealtimeEvent>> _take(
  Stream<ChatRealtimeEvent> stream,
  int count,
) async {
  final events = <ChatRealtimeEvent>[];
  final done = Completer<void>();
  final subscription = stream.listen((event) {
    events.add(event);
    if (events.length >= count && !done.isCompleted) done.complete();
  });
  await done.future.timeout(const Duration(seconds: 2));
  await subscription.cancel();
  return events;
}

Future<void> _until(bool Function() done) async {
  for (var attempt = 0; attempt < 50 && !done(); attempt++) {
    await Future<void>.delayed(Duration.zero);
  }
  expect(done(), isTrue);
}

class _ScriptedSocket {
  _ScriptedSocket(this.url, this.protocols, {List<String>? sent})
    : _sent = sent;

  final Uri url;
  final List<String> protocols;
  final List<String>? _sent;
  final StreamController<dynamic> _messages = StreamController<dynamic>();
  int? code;

  ChatRealtimeLiveSocket get live => ChatRealtimeLiveSocket(
    messages: _messages.stream,
    close: () async {
      if (!_messages.isClosed) await _messages.close();
    },
    closeCode: () => code,
    send: _sent?.add,
  );

  void add(Map<String, Object?> frame) {
    _messages.add(jsonEncode(frame));
  }

  Future<void> finish() => _messages.close();
}
