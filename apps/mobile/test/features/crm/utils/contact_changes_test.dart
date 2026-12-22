import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/crm/utils/contact_changes.dart';

void main() {
  const loaded = <String, dynamic>{
    'full_name': 'Synthetic Student',
    'email': null,
    'phone': 'test-phone',
    'note': null,
    'archived': false,
    'archived_until': null,
  };

  test('sends only the edited field and the archive state', () {
    expect(contactChanges({...loaded, 'full_name': 'New Name'}, loaded), {
      'full_name': 'New Name',
      'archived': false,
      'archived_until': null,
    });
  });

  test('sends a cleared field', () {
    final changes = contactChanges({...loaded, 'phone': null}, loaded);
    expect(changes.containsKey('phone'), isTrue);
    expect(changes['phone'], isNull);
    expect(changes.containsKey('email'), isFalse);
  });

  test('sends a cleared field that is only submitted when edited', () {
    final changes = contactChanges({...loaded, 'ethnicity': null}, loaded);
    expect(changes.containsKey('ethnicity'), isTrue);
    expect(changes['ethnicity'], isNull);
  });
}
