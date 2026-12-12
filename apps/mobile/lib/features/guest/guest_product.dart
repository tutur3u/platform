import 'package:flutter/material.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/l10n/l10n.dart';

enum GuestProduct {
  tasks(LucideIcons.listChecks),
  notes(LucideIcons.notebookPen),
  calendar(LucideIcons.calendarDays),
  habits(LucideIcons.circleCheck),
  finance(LucideIcons.wallet),
  timer(LucideIcons.timer),
  documents(LucideIcons.fileText),
  contacts(LucideIcons.contact),
  inventory(LucideIcons.boxes),
  mail(LucideIcons.mail);

  const GuestProduct(this.icon);
  final IconData icon;

  String label(AppLocalizations l) => switch (this) {
    tasks => l.tasksTitle,
    notes => l.notesTitle,
    calendar => l.calendarTitle,
    habits => l.habitsTitle,
    finance => l.financeTitle,
    timer => l.timerTitle,
    documents => l.documentsTitle,
    contacts => l.contactsTitle,
    inventory => l.inventoryTitle,
    mail => l.guestMail,
  };

  String title(AppLocalizations l) => switch (this) {
    contacts || inventory => l.guestName,
    mail => l.mailSubject,
    _ => l.guestTitle,
  };
}

typedef GuestEntry = Map<String, dynamic>;

/// Exact amounts, without floating point conversion or implicit rounding.
/// A separator denotes a decimal point. Thousands separators are not accepted.
int? parseGuestAmount(String input, String currency) {
  final match = RegExp(
    r'^(\d{1,12})(?:[.,](\d{1,2}))?$',
  ).firstMatch(input.trim());
  if (match == null) return null;
  final units = int.parse(match[1]!);
  final fraction = match[2];
  if (currency == 'VND') return fraction == null && units > 0 ? units : null;
  if (currency != 'USD') return null;
  final cents = units * 100 + int.parse((fraction ?? '').padRight(2, '0'));
  return cents > 0 ? cents : null;
}

String guestAmount(int amount, String currency) {
  if (currency == 'VND') return amount.toString();
  final absolute = amount.abs();
  return "${amount < 0 ? '-' : ''}${absolute ~/ 100}."
      "${(absolute % 100).toString().padLeft(2, '0')}";
}

String guestDay(DateTime date) => date.toIso8601String().split('T').first;

String guestDateTime(BuildContext context, DateTime date) {
  final local = MaterialLocalizations.of(context);
  return '${local.formatMediumDate(date)} · '
      '${TimeOfDay.fromDateTime(date).format(context)}';
}
