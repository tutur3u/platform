import 'dart:async';

import 'package:easy_learning_center/l10n/strings.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

/// Public support contacts of EASY Learning Center.
abstract final class CenterContact {
  static const email = 'easycenter24ts@gmail.com';
  static const phone = '0977183161';

  static final emailUri = Uri(scheme: 'mailto', path: email);
  static final phoneUri = Uri(scheme: 'tel', path: '+84977183161');
}

/// Tells a parent whose email the center has not registered how to get help.
///
/// The prompt is a question, because it also appears before the platform has
/// checked the email and after a refused password, which does not say why.
class ContactHelp extends StatelessWidget {
  const ContactHelp({
    this.launch = launchUrl,
    this.showPrompt = true,
    super.key,
  });

  final bool showPrompt;

  /// Opens the mail or phone app. Replaced in tests.
  final Future<bool> Function(Uri uri) launch;

  /// Copies [value] when no app can open [uri], such as on a tablet without
  /// a phone app.
  Future<void> _open(BuildContext context, Uri uri, String value) async {
    final messenger = ScaffoldMessenger.of(context);
    final copied = AppStrings.of(context).t('copied', {'value': value});
    var opened = false;
    try {
      opened = await launch(uri);
    } on PlatformException {
      opened = false;
    }
    if (opened) return;
    await Clipboard.setData(ClipboardData(text: value));
    messenger.showSnackBar(SnackBar(content: Text(copied)));
  }

  @override
  Widget build(BuildContext context) {
    final s = AppStrings.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (showPrompt) ...[
          Text(s.t('contactHelp'), textAlign: TextAlign.center),
          const SizedBox(height: 4),
        ],
        Wrap(
          alignment: WrapAlignment.center,
          spacing: 8,
          children: [
            TextButton.icon(
              key: const Key('contactEmail'),
              onPressed: () => unawaited(
                _open(context, CenterContact.emailUri, CenterContact.email),
              ),
              icon: const Icon(Icons.mail_outline),
              label: const Text(CenterContact.email),
            ),
            TextButton.icon(
              key: const Key('contactPhone'),
              onPressed: () => unawaited(
                _open(context, CenterContact.phoneUri, CenterContact.phone),
              ),
              icon: const Icon(Icons.phone_outlined),
              label: const Text(CenterContact.phone),
            ),
          ],
        ),
      ],
    );
  }
}
