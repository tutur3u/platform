import 'package:easy_learning_center/auth/auth_service.dart';
import 'package:easy_learning_center/auth/security_check.dart';
import 'package:easy_learning_center/l10n/strings.dart';
import 'package:easy_learning_center/ui/contact_help.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

enum _Mode { password, otpEmail, otpCode, mfaCode }

final _emailPattern = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');
final _sixDigits = RegExp(r'^\d{6}$');

class LoginPage extends StatefulWidget {
  const LoginPage({
    required this.auth,
    required this.challenge,
    this.configError,
    super.key,
  });

  final AuthService auth;

  /// Run before password sign-in and code send, once per attempt.
  final SecurityChallenge challenge;

  /// Set when the build is missing required configuration.
  final String? configError;

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _code = TextEditingController();
  _Mode _mode = _Mode.password;
  var _busy = false;
  var _checking = false;
  String? _error;

  /// The last sign-in was refused, possibly because the email is not known.
  var _refused = false;

  /// The server confirmed that no account uses the email.
  var _notRegistered = false;

  /// Bumped by every submit, step change and cancel, so a late answer from
  /// an earlier attempt never changes the page.
  var _run = 0;
  ValueNotifier<bool>? _cancel;

  @override
  void dispose() {
    // Settles an open security check; its token is never used.
    _cancel?.value = true;
    _email.dispose();
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  String _message(AppStrings s, AuthResult result) => switch (result.failure!) {
    AuthFailure.accountNotFound => s.t('emailNotRegistered'),
    AuthFailure.rateLimited => s.t('retryAfter', {
      'seconds': '${result.retryAfter ?? 60}',
    }),
    AuthFailure.securityCheck => s.t('securityCheckRejected'),
    AuthFailure.mfaRequired => s.t('mfaRequired'),
    AuthFailure.mfaInvalidCode => s.t('mfaInvalid'),
    AuthFailure.sessionLost => s.t('sessionExpired'),
    AuthFailure.offline => s.t('offline'),
    AuthFailure.invalidCredentials ||
    AuthFailure.unknown => s.t('signInFailed'),
  };

  Future<void> _submit() async {
    if (_busy || !(_form.currentState?.validate() ?? false)) return;
    final s = AppStrings.of(context);
    final run = ++_run;
    final mode = _mode;
    final check = mode == _Mode.password || mode == _Mode.otpEmail;
    final email = _email.text.trim();
    setState(() {
      _busy = true;
      _checking = check;
      _error = null;
      _refused = false;
      _notRegistered = false;
    });
    String? token;
    if (check) {
      // A fresh token for every attempt, including retries.
      final cancel = _cancel = ValueNotifier(false);
      token = await widget.challenge.obtain(context, cancellation: cancel);
      if (!mounted || run != _run) return;
      if (cancel.value || (widget.challenge.required && token == null)) {
        setState(() {
          _busy = false;
          _checking = false;
          _error = s.t(
            cancel.value ? 'securityCheckCancelled' : 'securityCheckFailed',
          );
        });
        return;
      }
      setState(() => _checking = false);
    }
    final result = switch (mode) {
      _Mode.password => await widget.auth.passwordLogin(
        email,
        _password.text,
        captchaToken: token,
      ),
      _Mode.otpEmail => await widget.auth.sendOtp(email, captchaToken: token),
      _Mode.otpCode => await widget.auth.verifyOtp(email, _code.text.trim()),
      _Mode.mfaCode => await widget.auth.verifySecondFactor(_code.text.trim()),
    };
    if (!mounted || run != _run) return;
    setState(() {
      _busy = false;
      if (result.secondFactor) {
        // The password is not kept once the first step is done.
        _password.clear();
        _code.clear();
        _mode = _Mode.mfaCode;
      } else if (!result.success) {
        _error = _message(s, result);
        _refused = result.failure == AuthFailure.invalidCredentials;
        _notRegistered = result.failure == AuthFailure.accountNotFound;
        if (mode == _Mode.mfaCode &&
            (result.failure == AuthFailure.mfaRequired ||
                result.failure == AuthFailure.sessionLost)) {
          // The partial session is gone; start again.
          _code.clear();
          _mode = _Mode.password;
        }
      } else if (mode == _Mode.otpEmail) {
        _mode = _Mode.otpCode;
      }
    });
  }

  /// Stops the running security check. Nothing is sent.
  void _cancelCheck() => _cancel?.value = true;

  Future<void> _cancelSecondFactor() async {
    if (_busy) return;
    _run++;
    setState(() {
      _busy = true;
      _error = null;
    });
    await widget.auth.cancelSecondFactor();
    if (!mounted) return;
    setState(() {
      _busy = false;
      _code.clear();
      _password.clear();
      _mode = _Mode.password;
    });
  }

  void _switchMode(_Mode mode) => setState(() {
    _run++;
    _mode = mode;
    _error = null;
    _refused = false;
    _notRegistered = false;
    _code.clear();
  });

  Widget _codeField(AppStrings s, {required bool locked, required Key key}) =>
      TextFormField(
        key: key,
        controller: _code,
        enabled: !locked,
        autofocus: true,
        keyboardType: TextInputType.number,
        autofillHints: const [AutofillHints.oneTimeCode],
        inputFormatters: [
          FilteringTextInputFormatter.digitsOnly,
          LengthLimitingTextInputFormatter(6),
        ],
        decoration: InputDecoration(
          labelText: s.t(_mode == _Mode.mfaCode ? 'mfaCode' : 'code'),
        ),
        validator: (v) =>
            _sixDigits.hasMatch(v ?? '') ? null : s.t('codeInvalid'),
        onFieldSubmitted: (_) => _submit(),
      );

  @override
  Widget build(BuildContext context) {
    final s = AppStrings.of(context);
    final theme = Theme.of(context);
    final locked = widget.configError != null || _busy;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: AutofillGroup(
                child: Form(
                  key: _form,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Semantics(
                        header: true,
                        child: Text(
                          s.t('appName'),
                          textAlign: TextAlign.center,
                          style: theme.textTheme.headlineMedium?.copyWith(
                            color: theme.colorScheme.primary,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        s.t('poweredBy'),
                        textAlign: TextAlign.center,
                        style: theme.textTheme.bodySmall,
                      ),
                      const SizedBox(height: 32),
                      Text(
                        s.t('signInTitle'),
                        style: theme.textTheme.titleLarge,
                      ),
                      const SizedBox(height: 8),
                      Text(s.t('signInSubtitle')),
                      const SizedBox(height: 24),
                      if (widget.configError != null)
                        _Notice(text: widget.configError!),
                      if (_mode == _Mode.mfaCode) ...[
                        Semantics(
                          header: true,
                          child: Text(
                            s.t('mfaTitle'),
                            style: theme.textTheme.titleMedium,
                          ),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          s.t('mfaBody', {
                            'email':
                                widget.auth.pendingSecondFactorEmail ??
                                _email.text.trim(),
                          }),
                        ),
                        const SizedBox(height: 16),
                        _codeField(
                          s,
                          locked: locked,
                          key: const Key('mfaCodeField'),
                        ),
                      ] else if (_mode == _Mode.otpCode) ...[
                        Text(s.t('codeSent', {'email': _email.text.trim()})),
                        const SizedBox(height: 16),
                        _codeField(
                          s,
                          locked: locked,
                          key: const Key('codeField'),
                        ),
                      ] else ...[
                        TextFormField(
                          key: const Key('emailField'),
                          controller: _email,
                          enabled: !locked,
                          keyboardType: TextInputType.emailAddress,
                          autofillHints: const [
                            AutofillHints.username,
                            AutofillHints.email,
                          ],
                          autocorrect: false,
                          textInputAction: _mode == _Mode.password
                              ? TextInputAction.next
                              : TextInputAction.done,
                          decoration: InputDecoration(labelText: s.t('email')),
                          validator: (v) =>
                              _emailPattern.hasMatch((v ?? '').trim())
                              ? null
                              : s.t('emailInvalid'),
                        ),
                        if (_mode == _Mode.password) ...[
                          const SizedBox(height: 16),
                          TextFormField(
                            key: const Key('passwordField'),
                            controller: _password,
                            enabled: !locked,
                            obscureText: true,
                            autofillHints: const [AutofillHints.password],
                            decoration: InputDecoration(
                              labelText: s.t('password'),
                            ),
                            validator: (v) => (v ?? '').isEmpty
                                ? s.t('passwordRequired')
                                : null,
                            onFieldSubmitted: (_) => _submit(),
                          ),
                        ],
                      ],
                      if (_error != null) ...[
                        const SizedBox(height: 16),
                        _Notice(text: _error!),
                      ],
                      const SizedBox(height: 24),
                      FilledButton(
                        key: const Key('submitButton'),
                        onPressed: locked ? null : _submit,
                        child: _busy
                            ? const SizedBox.square(
                                dimension: 22,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2.5,
                                ),
                              )
                            : Text(switch (_mode) {
                                _Mode.password => s.t('signIn'),
                                _Mode.otpEmail => s.t('sendCode'),
                                _Mode.otpCode => s.t('verifyCode'),
                                _Mode.mfaCode => s.t('mfaVerify'),
                              }),
                      ),
                      if (_checking) ...[
                        const SizedBox(height: 8),
                        Semantics(
                          liveRegion: true,
                          child: Text(
                            s.t('securityChecking'),
                            textAlign: TextAlign.center,
                          ),
                        ),
                        TextButton(
                          key: const Key('cancelCheck'),
                          onPressed: _cancelCheck,
                          child: Text(s.t('cancel')),
                        ),
                      ] else if (_mode == _Mode.mfaCode) ...[
                        const SizedBox(height: 8),
                        TextButton(
                          key: const Key('mfaCancel'),
                          onPressed: _busy ? null : _cancelSecondFactor,
                          child: Text(s.t('mfaCancel')),
                        ),
                      ] else ...[
                        const SizedBox(height: 8),
                        TextButton(
                          onPressed: locked
                              ? null
                              : () => _switchMode(switch (_mode) {
                                  _Mode.password => _Mode.otpEmail,
                                  _Mode.otpEmail => _Mode.password,
                                  _Mode.otpCode ||
                                  _Mode.mfaCode => _Mode.otpEmail,
                                }),
                          child: Text(switch (_mode) {
                            _Mode.password => s.t('useCodeInstead'),
                            _Mode.otpEmail => s.t('usePasswordInstead'),
                            _Mode.otpCode ||
                            _Mode.mfaCode => s.t('changeEmail'),
                          }),
                        ),
                      ],
                      if (_mode == _Mode.otpEmail ||
                          (_mode == _Mode.password && _refused)) ...[
                        const SizedBox(height: 16),
                        // The error already says who to contact.
                        ContactHelp(showPrompt: !_notRegistered),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Semantics(
      liveRegion: true,
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: scheme.errorContainer,
          borderRadius: BorderRadius.circular(8),
        ),
        child: Text(text, style: TextStyle(color: scheme.onErrorContainer)),
      ),
    );
  }
}
