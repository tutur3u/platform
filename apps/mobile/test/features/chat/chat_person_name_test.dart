import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/chat/models/chat_models.dart';
import 'package:mobile/features/chat/widgets/chat_format.dart';
import 'package:mobile/l10n/l10n.dart';

void main() {
  test('a profile without a name keeps it empty, not an English label', () {
    for (final json in <Map<String, dynamic>>[
      {'id': 'ada'},
      {'id': 'ada', 'displayName': ' ', 'display_name': null},
    ]) {
      final user = ChatUserProfile.fromJson(json);
      expect(user.displayName, isEmpty);
      expect(ChatBlockedUser.fromProfile(user).displayName, isNull);
    }
    expect(
      ChatUserProfile.fromJson(const {'display_name': 'Ada'}).displayName,
      'Ada',
    );
  });

  for (final (locale, unknown) in const [
    ('en', 'Unknown'),
    ('vi', 'Không rõ'),
  ]) {
    testWidgets('a nameless person is "$unknown" in $locale', (tester) async {
      late BuildContext context;
      await tester.pumpWidget(
        Localizations(
          locale: Locale(locale),
          delegates: AppLocalizations.localizationsDelegates,
          child: Builder(
            builder: (inner) {
              context = inner;
              return const SizedBox.shrink();
            },
          ),
        ),
      );
      await tester.pumpAndSettle();

      const nameless = ChatUserProfile(id: 'ada', displayName: ' ');
      const named = ChatUserProfile(id: 'ada', displayName: ' Ada ');
      expect(chatPersonName(context, nameless), unknown);
      expect(chatPersonName(context, null), unknown);
      expect(chatPersonName(context, named), 'Ada');

      ChatMessage message(String kind) => ChatMessage.fromJson({
        'id': 'm1',
        'kind': kind,
        'sender': const {'id': 'ada'},
      });
      expect(chatSenderName(context, message('user')), unknown);
      expect(chatSenderName(context, message('assistant')), 'Mira');
    });
  }
}
