/// Models for EASY parent API v1, served by
/// apps/web/src/app/api/v1/partners/parent-portal.ts.
///
/// All text is plain text and is rendered without HTML or links.
library;

import 'package:flutter/foundation.dart' show immutable;

class FormatError implements Exception {
  const FormatError(this.field);
  final String field;
  @override
  String toString() => 'FormatError($field)';
}

String _requireString(Map<String, dynamic> json, String key) {
  final value = json[key];
  if (value is String && value.isNotEmpty) return value;
  throw FormatError(key);
}

String? _optionalString(Map<String, dynamic> json, String key) {
  final value = json[key];
  if (value == null) return null;
  if (value is String) return value.trim().isEmpty ? null : value;
  throw FormatError(key);
}

DateTime _requireDate(Map<String, dynamic> json, String key) {
  final parsed = DateTime.tryParse(_requireString(json, key));
  if (parsed == null) throw FormatError(key);
  return parsed;
}

List<Map<String, dynamic>> _requireList(Map<String, dynamic> json, String key) {
  final value = json[key];
  if (value is! List) throw FormatError(key);
  return [
    for (final item in value)
      if (item is Map<String, dynamic>) item else throw FormatError(key),
  ];
}

@immutable
class Child {
  const Child({required this.id, this.name});

  factory Child.fromJson(Map<String, dynamic> json) => Child(
    id: _requireString(json, 'id'),
    name: _optionalString(json, 'name'),
  );

  final String id;
  final String? name;

  @override
  bool operator ==(Object other) =>
      other is Child && other.id == id && other.name == name;

  @override
  int get hashCode => Object.hash(id, name);
}

List<Child> parseChildren(Map<String, dynamic> json) =>
    _requireList(json, 'children').map(Child.fromJson).toList();

class LearningResult {
  const LearningResult({
    required this.id,
    required this.title,
    required this.publishedAt,
    this.result,
    this.grade,
    this.feedback,
  });

  factory LearningResult.fromJson(Map<String, dynamic> json) => LearningResult(
    id: _requireString(json, 'id'),
    title: _requireString(json, 'title'),
    result: _optionalString(json, 'result'),
    grade: _optionalString(json, 'grade'),
    feedback: _optionalString(json, 'feedback'),
    publishedAt: _requireDate(json, 'publishedAt'),
  );

  final String id;
  final String title;
  final String? result;
  final String? grade;
  final String? feedback;
  final DateTime publishedAt;
}

enum InvoiceStatus { paid, partial, unpaid }

class Invoice {
  const Invoice({
    required this.id,
    required this.amount,
    required this.paidAmount,
    required this.currency,
    required this.publishedAt,
  });

  factory Invoice.fromJson(Map<String, dynamic> json) =>
      _parse(json) ?? (throw const FormatError('invoice amount'));

  static final _decimal = RegExp(r'^-?\d+(?:\.\d{1,6})?$');

  static String? _amount(Map<String, dynamic> json, String key) {
    final value = json[key];
    if (value is String) return _decimal.hasMatch(value) ? value : null;
    if (json.containsKey(key) && (value == null || value is num)) return null;
    throw FormatError(key);
  }

  static Invoice? _parse(Map<String, dynamic> json) {
    final id = _requireString(json, 'id');
    final currency = _requireString(json, 'currency');
    final publishedAt = _requireDate(json, 'publishedAt');
    final amount = _amount(json, 'amount');
    final paidAmount = _amount(json, 'paidAmount');
    if (amount == null || paidAmount == null) return null;
    return Invoice(
      id: id,
      amount: amount,
      paidAmount: paidAmount,
      currency: currency,
      publishedAt: publishedAt,
    );
  }

  /// Decimal strings in major currency units.
  final String amount;
  final String paidAmount;
  final String currency;
  final DateTime publishedAt;
  final String id;

  static BigInt _millionths(String value) {
    final parts = value.split('.');
    final fraction = parts.length == 2 ? parts.last : '';
    return BigInt.parse(parts.first + fraction.padRight(6, '0'));
  }

  InvoiceStatus get status {
    final total = _millionths(amount);
    final paid = _millionths(paidAmount);
    if (paid >= total) return InvoiceStatus.paid;
    if (paid > BigInt.zero) return InvoiceStatus.partial;
    return InvoiceStatus.unpaid;
  }
}

class ChildDetail {
  const ChildDetail({
    required this.child,
    required this.results,
    required this.invoices,
    this.invoicesIncomplete = false,
  });

  factory ChildDetail.fromJson(Map<String, dynamic> json) {
    final child = json['child'];
    if (child is! Map<String, dynamic>) throw const FormatError('child');
    final incomplete = json['invoicesIncomplete'];
    if (json.containsKey('invoicesIncomplete') && incomplete is! bool) {
      throw const FormatError('invoicesIncomplete');
    }
    final rows = _requireList(json, 'invoices');
    final invoices = rows.map(Invoice._parse).whereType<Invoice>().toList();
    return ChildDetail(
      child: Child.fromJson(child),
      results: _requireList(
        json,
        'results',
      ).map(LearningResult.fromJson).toList(),
      invoices: invoices,
      invoicesIncomplete: incomplete == true || invoices.length != rows.length,
    );
  }

  final Child child;
  final List<LearningResult> results;
  final List<Invoice> invoices;
  final bool invoicesIncomplete;

  List<LearningResult> get withResult =>
      results.where((r) => r.result != null).toList();
  List<LearningResult> get withGrade =>
      results.where((r) => r.grade != null).toList();
  List<LearningResult> get withFeedback =>
      results.where((r) => r.feedback != null).toList();
}
