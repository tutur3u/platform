// Synthetic fixtures only. No real people, IDs or accounts.
import 'dart:async';
import 'dart:convert';

import 'package:easy_learning_center/auth/auth_service.dart';
import 'package:easy_learning_center/auth/security_check.dart';
import 'package:easy_learning_center/auth/session_backend.dart';
import 'package:easy_learning_center/data/parent_api.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const childA = '00000000-0000-4000-8000-000000000001';
const childB = '00000000-0000-4000-8000-000000000011';

Map<String, dynamic> childrenJson([
  List<String> ids = const [childA, childB],
]) => {
  'children': [
    for (final id in ids) {'id': id, 'name': id == childA ? 'Sam' : 'Lee'},
  ],
};

Map<String, dynamic> detailJson(String id, {bool empty = false}) => {
  'child': {'id': id, 'name': id == childA ? 'Sam' : 'Lee'},
  'results': empty
      ? <Object>[]
      : [
          {
            'id': '00000000-0000-4000-8000-000000000002',
            'title': id == childA ? 'Reading' : 'Speaking',
            'result': 'Completed',
            'grade': '8/10',
            'feedback': 'Good progress.',
            'publishedAt': '2026-01-01T00:00:00Z',
          },
          {
            'id': '00000000-0000-4000-8000-000000000004',
            'title': 'Writing',
            'result': null,
            'grade': null,
            'feedback': null,
            'publishedAt': '2025-12-01T00:00:00+07:00',
          },
        ],
  'invoices': empty
      ? <Object>[]
      : [
          {
            'id': '00000000-0000-4000-8000-000000000003',
            'amount': '150000',
            'paidAmount': '50000',
            'currency': 'VND',
            'publishedAt': '2026-01-02T00:00:00Z',
          },
        ],
};

/// Records every request and answers from [routes] keyed by path.
class FakeBackend {
  FakeBackend(this.routes);

  final Map<String, http.Response Function()> routes;
  final requests = <http.Request>[];

  http.Client get client => MockClient((request) async {
    requests.add(request);
    final route = routes[request.url.path];
    return route == null ? http.Response('', 404) : route();
  });

  static http.Response json(Object body, [int status = 200]) => http.Response(
    jsonEncode(body),
    status,
    headers: {'content-type': 'application/json; charset=utf-8'},
  );
}

String childPath(String id) => '${ParentApi.childrenPath}/$id';

ParentApi apiFor(FakeBackend backend, {String? token = 'token-1'}) => ParentApi(
  apiBase: Uri.parse('https://api.example.test'),
  token: () async => token,
  client: backend.client,
);

class FakeAuth implements AuthService {
  FakeAuth({ParentUser? user}) : _user = user;

  ParentUser? _user;
  final _changes = StreamController<ParentUser?>.broadcast();
  AuthResult nextResult = const AuthResult.ok();
  final calls = <String>[];

  /// Security check tokens each request carried, in order.
  final tokens = <String?>[];
  int signOuts = 0;

  /// Primary sign-in leaves a partial session that needs [mfaCode].
  bool requireSecondFactor = false;
  String mfaCode = '654321';
  AuthResult? nextMfaFailure;
  String? _pendingEmail;

  void emit(ParentUser? user) {
    _user = user;
    _changes.add(user);
  }

  /// Reports a refresh that could not reach the server.
  void emitUnreachable() => _changes.addError(const SessionUnreachable());

  @override
  ParentUser? get currentUser => _user;

  @override
  Stream<ParentUser?> get userChanges => _changes.stream;

  @override
  String? get pendingSecondFactorEmail => _pendingEmail;

  @override
  Future<String?> accessToken() async => _user == null ? null : 'token-1';

  AuthResult _primary(String email) {
    if (!nextResult.success) return nextResult;
    if (requireSecondFactor) {
      _pendingEmail = email;
      return const AuthResult.secondFactor();
    }
    emit(ParentUser(id: 'parent-$email', email: email));
    return nextResult;
  }

  @override
  Future<AuthResult> passwordLogin(
    String email,
    String password, {
    String? captchaToken,
  }) async {
    calls.add('password:$email');
    tokens.add(captchaToken);
    return _primary(email);
  }

  @override
  Future<AuthResult> sendOtp(String email, {String? captchaToken}) async {
    calls.add('send:$email');
    tokens.add(captchaToken);
    return nextResult;
  }

  @override
  Future<AuthResult> verifyOtp(String email, String code) async {
    calls.add('verify:$email:$code');
    return _primary(email);
  }

  @override
  Future<AuthResult> verifySecondFactor(String code) async {
    calls.add('mfa:$code');
    final email = _pendingEmail;
    if (email == null) return const AuthResult.failed(AuthFailure.sessionLost);
    final failure = nextMfaFailure;
    if (failure != null) {
      nextMfaFailure = null;
      if (failure.failure == AuthFailure.mfaRequired) _pendingEmail = null;
      return failure;
    }
    if (code != mfaCode) {
      return const AuthResult.failed(AuthFailure.mfaInvalidCode);
    }
    _pendingEmail = null;
    emit(ParentUser(id: 'parent-$email', email: email));
    return const AuthResult.ok();
  }

  @override
  Future<void> cancelSecondFactor() async {
    calls.add('mfaCancel');
    _pendingEmail = null;
    await signOut();
  }

  @override
  Future<void> signOut() async {
    signOuts++;
    emit(null);
  }
}

/// A security check that hands out a new token per call, or holds until
/// cancelled when [hold] is set.
class FakeChallenge extends SecurityChallenge {
  FakeChallenge({this.required = true});

  @override
  final bool required;

  int issued = 0;
  bool hold = false;

  /// Answers to return instead of a token, in order (null means failed).
  final failures = <String?>[];

  @override
  Future<String?> obtain(
    BuildContext context, {
    required ValueListenable<bool> cancellation,
  }) async {
    if (hold) {
      final done = Completer<void>();
      void onCancel() {
        if (cancellation.value && !done.isCompleted) done.complete();
      }

      cancellation.addListener(onCancel);
      await done.future;
      cancellation.removeListener(onCancel);
      return null;
    }
    if (failures.isNotEmpty) return failures.removeAt(0);
    issued++;
    return 'synthetic-check-$issued';
  }
}
