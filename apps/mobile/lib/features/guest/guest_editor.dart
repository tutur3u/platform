import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/l10n/l10n.dart';

class GuestEditor extends StatefulWidget {
  const GuestEditor({
    required this.product,
    required this.store,
    this.entry,
    super.key,
  });

  final GuestProduct product;
  final GuestStore store;
  final GuestEntry? entry;

  @override
  State<GuestEditor> createState() => _GuestEditorState();
}

class _GuestEditorState extends State<GuestEditor> {
  GuestProduct get product => widget.product;
  GuestEntry get data => widget.entry ?? const {};
  late final _title = TextEditingController(text: data['title'] as String?);
  late final _details = TextEditingController(text: data['details'] as String?);
  late final _extra = TextEditingController(text: data['extra'] as String?);
  late final String _id = data['id'] as String? ?? GuestStore.newId();
  late DateTime _date = data['date'] == null
      ? DateTime.now()
      : DateTime.parse(data['date'] as String).toLocal();
  late String _currency = data['currency'] as String? ?? 'VND';
  late bool _expense = (data['amount'] as int? ?? -1) < 0;
  late final _number = TextEditingController(
    text: switch (product) {
      GuestProduct.finance when data['amount'] != null => guestAmount(
        (data['amount'] as int).abs(),
        _currency,
      ),
      GuestProduct.inventory => data['quantity']?.toString(),
      _ => null,
    },
  );
  var _saving = false;
  var _dirty = false;
  String? _error;

  void _changed(String _) {
    _dirty = true;
  }

  Future<void> _back(bool popped, Object? result) async {
    if (popped || _saving) return;
    if (!_dirty) {
      Navigator.of(context).pop();
      return;
    }
    final l = context.l10n;
    final discard = await showAppConfirmDialog(
      context: context,
      title: l.guestDiscard,
      confirmLabel: l.guestDiscardAction,
      cancelLabel: l.commonCancel,
      destructive: true,
    );
    if (discard && mounted) Navigator.of(context).pop();
  }

  @override
  void dispose() {
    _title.dispose();
    _details.dispose();
    _extra.dispose();
    _number.dispose();
    super.dispose();
  }

  Future<void> _selectDate() async {
    final date = await showAppDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(1900),
      lastDate: DateTime(2200),
    );
    if (!mounted || date == null) return;
    final time = await showAppTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(_date),
    );
    if (!mounted || time == null) return;
    setState(() {
      _dirty = true;
      _date = DateTime(date.year, date.month, date.day, time.hour, time.minute);
    });
  }

  Future<void> _save() async {
    if (_saving) return;
    final l = context.l10n;
    final title = _title.text.trim();
    final amount = parseGuestAmount(_number.text, _currency);
    final quantity = int.tryParse(_number.text.trim(), radix: 10);
    if (title.isEmpty) {
      setState(() => _error = l.commonRequired);
      return;
    }
    if (product == GuestProduct.finance && amount == null) {
      setState(() => _error = l.financeInvalidAmount);
      return;
    }
    if (product == GuestProduct.inventory &&
        (quantity == null || quantity < 0)) {
      setState(() => _error = l.guestInvalidQuantity);
      return;
    }
    setState(() => _saving = true);
    try {
      await widget.store.put(product.name, _id, {
        ...data,
        'title': title,
        'details': _details.text,
        'extra': _extra.text.trim(),
        'date':
            (product == GuestProduct.timer && widget.entry == null
                    ? DateTime.now()
                    : _date)
                .toUtc()
                .toIso8601String(),
        if (product == GuestProduct.finance) ...{
          'amount': _expense ? -amount! : amount!,
          'currency': _currency,
        },
        if (product == GuestProduct.inventory) 'quantity': quantity,
      });
      if (mounted) Navigator.of(context).pop(true);
    } on Object {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = l.guestStorageError;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final finance = product == GuestProduct.finance;
    final extra = switch (product) {
      GuestProduct.contacts => l.guestContact,
      GuestProduct.mail => l.mailTo,
      _ => null,
    };
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: _back,
      child: Scaffold(
        appBar: AppBar(title: Text(product.label(l))),
        body: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 640),
              child: ListView(
                padding: const EdgeInsets.all(20),
                children: [
                  AppTextField(
                    controller: _title,
                    enabled: !_saving,
                    onChanged: _changed,
                    autocorrect: false,
                    enableSuggestions: false,
                    placeholder: product.title(l),
                    label: product.title(l),
                    autofocus: widget.entry == null,
                    maxLength: 240,
                  ),
                  if (extra != null) ...[
                    const AppGap(12),
                    AppTextField(
                      controller: _extra,
                      enabled: !_saving,
                      onChanged: _changed,
                      autocorrect: false,
                      enableSuggestions: false,
                      label: extra,
                      placeholder: extra,
                    ),
                  ],
                  if (finance) ...[
                    const AppGap(12),
                    Wrap(
                      spacing: 8,
                      children: [
                        for (final expense in [true, false])
                          ChoiceChip(
                            label: Text(
                              expense ? l.financeExpense : l.financeIncome,
                            ),
                            selected: _expense == expense,
                            onSelected: (_) => setState(() {
                              _dirty = true;
                              _expense = expense;
                            }),
                          ),
                        for (final currency in ['VND', 'USD'])
                          ChoiceChip(
                            label: Text(currency),
                            selected: _currency == currency,
                            onSelected: (_) => setState(() {
                              _dirty = true;
                              _currency = currency;
                            }),
                          ),
                      ],
                    ),
                  ],
                  if (finance || product == GuestProduct.inventory) ...[
                    const AppGap(12),
                    AppTextField(
                      controller: _number,
                      enabled: !_saving,
                      onChanged: _changed,
                      autocorrect: false,
                      enableSuggestions: false,
                      label: finance ? l.financeAmount : l.guestQuantity,
                      placeholder: finance && _currency == 'USD' ? '0.00' : '0',
                      keyboardType: TextInputType.numberWithOptions(
                        decimal: finance && _currency == 'USD',
                      ),
                    ),
                  ],
                  if (finance || product == GuestProduct.calendar) ...[
                    const AppGap(12),
                    AppButton.outline(
                      leading: const Icon(LucideIcons.calendarDays),
                      onPressed: _selectDate,
                      child: Text(guestDateTime(context, _date)),
                    ),
                  ],
                  const AppGap(12),
                  AppTextField(
                    controller: _details,
                    enabled: !_saving,
                    onChanged: _changed,
                    autocorrect: false,
                    enableSuggestions: false,
                    placeholder: l.guestDetails,
                    label: l.guestDetails,
                    minLines: product == GuestProduct.documents ? 10 : 3,
                    maxLines: null,
                    keyboardType: TextInputType.multiline,
                  ),
                  if (_error != null)
                    Semantics(liveRegion: true, child: Text(_error!)),
                  const AppGap(16),
                  AppButton.primary(
                    loading: _saving,
                    onPressed: _saving ? null : _save,
                    child: Text(
                      product == GuestProduct.timer && widget.entry == null
                          ? l.timerStart
                          : l.commonSave,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
