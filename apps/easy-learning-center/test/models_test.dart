import 'package:easy_learning_center/data/models.dart';
import 'package:easy_learning_center/l10n/strings.dart';
import 'package:easy_learning_center/ui/sections.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fakes.dart';

void main() {
  test('parses the contract example detail', () {
    final detail = ChildDetail.fromJson(detailJson(childA));
    expect(detail.child.name, 'Sam');
    expect(detail.results, hasLength(2));
    expect(detail.withResult.single.result, 'Completed');
    expect(detail.withGrade.single.grade, '8/10');
    expect(detail.withFeedback.single.feedback, 'Good progress.');
    expect(detail.invoices.single.status, InvoiceStatus.partial);
    expect(detail.results.last.publishedAt.isUtc, isTrue);
  });

  test('null name is allowed; missing id is rejected', () {
    expect(Child.fromJson(const {'id': childA, 'name': null}).name, isNull);
    expect(
      () => Child.fromJson(const {'name': 'x'}),
      throwsA(isA<FormatError>()),
    );
  });

  test('missing arrays and non-decimal amounts are rejected', () {
    expect(
      () => ChildDetail.fromJson({
        'child': {'id': childA},
        'results': <Object?>[],
      }),
      throwsA(isA<FormatError>()),
    );
    final bad = detailJson(childA);
    (bad['invoices'] as List<Map<String, dynamic>>).first['amount'] = '1,000';
    final row = (bad['invoices'] as List<Map<String, dynamic>>).first;
    expect(() => Invoice.fromJson(row), throwsA(isA<FormatError>()));
    final detail = ChildDetail.fromJson(bad);
    expect(detail.invoices, isEmpty);
    expect(detail.invoicesIncomplete, isTrue);
    expect(detail.withResult.single.result, 'Completed');
  });

  test(
    'invalid decimal rows never hide valid invoices or structural errors',
    () {
      final data = detailJson(childA);
      final valid = (data['invoices'] as List<Map<String, dynamic>>).single;
      for (final field in ['amount', 'paidAmount']) {
        for (final value in [
          '1.1234567',
          'NaN',
          'Infinity',
          '1e3',
          '',
          null,
          5,
        ]) {
          data['invoices'] = [
            {...valid, field: value},
            valid,
          ];
          final detail = ChildDetail.fromJson(data);
          expect(detail.invoicesIncomplete, isTrue);
          expect(detail.invoices.single.amount, '150000');
        }
      }
      data['invoices'] = [
        {...valid, 'id': null, 'amount': 'NaN'},
      ];
      expect(() => ChildDetail.fromJson(data), throwsA(isA<FormatError>()));
      data['invoices'] = [valid];
      data['invoicesIncomplete'] = 'false';
      expect(() => ChildDetail.fromJson(data), throwsA(isA<FormatError>()));
    },
  );

  test('invoice amounts keep precision in display and status', () {
    const amount = '9007199254740993.123456';
    final invoice = Invoice.fromJson({
      'id': childA,
      'amount': amount,
      'paidAmount': '9007199254740993.123455',
      'currency': 'VND',
      'publishedAt': '2026-01-01T00:00:00Z',
    });
    expect(invoice.status, InvoiceStatus.partial);
    expect(formatMoney(amount, 'VND', 'vi'), '$amount VND');
    expect(formatMoney('1.000001', 'USD', 'en'), '1.000001 USD');
  });

  test('invoice status follows paid amount', () {
    Invoice inv(String paid) => Invoice.fromJson({
      'id': childA,
      'amount': '100.50',
      'paidAmount': paid,
      'currency': 'VND',
      'publishedAt': '2026-01-01T00:00:00Z',
    });
    expect(inv('0').status, InvoiceStatus.unpaid);
    expect(inv('10').status, InvoiceStatus.partial);
    expect(inv('100.50').status, InvoiceStatus.paid);
  });

  test('English and Vietnamese strings have the same keys', () {
    final en = AppStrings.values['en']!.keys.toSet();
    final vi = AppStrings.values['vi']!.keys.toSet();
    expect(vi.difference(en), isEmpty);
    expect(en.difference(vi), isEmpty);
    for (final value in AppStrings.values['vi']!.values) {
      expect(value.trim(), isNotEmpty);
    }
  });
}
