import 'dart:async';

import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/core/utils/search_text.dart';
import 'package:mobile/features/guest/guest_editor.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/l10n/l10n.dart';

class GuestProductPage extends StatefulWidget {
  const GuestProductPage({
    required this.product,
    required this.store,
    super.key,
  });

  final GuestProduct product;
  final GuestStore store;

  @override
  State<GuestProductPage> createState() => _GuestProductPageState();
}

class _GuestProductPageState extends State<GuestProductPage> {
  GuestProduct get product => widget.product;
  bool _busy = false;
  final _filter = TextEditingController();
  String _query = '';
  Timer? _dayCheck;
  String _today = guestDay(DateTime.now());

  @override
  void initState() {
    super.initState();
    if (product == GuestProduct.habits) {
      _dayCheck = Timer.periodic(const Duration(seconds: 30), (_) {
        final day = guestDay(DateTime.now());
        if (day != _today) setState(() => _today = day);
      });
    }
  }

  @override
  void dispose() {
    _filter.dispose();
    _dayCheck?.cancel();
    super.dispose();
  }

  Future<void> _edit([GuestEntry? entry]) async {
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) =>
            GuestEditor(store: widget.store, product: product, entry: entry),
      ),
    );
    if (mounted && saved == true && _query.isNotEmpty) {
      _filter.clear();
      setState(() => _query = '');
    }
  }

  Future<void> _change(GuestEntry entry, [GuestEntry? changes]) async {
    if (_busy) return;
    final id = entry['id'] as String;
    final l = context.l10n;
    if (changes == null) {
      final confirmed = await showAppConfirmDialog(
        context: context,
        title: l.guestDelete,
        message: entry['title'] as String,
        confirmLabel: l.commonDelete,
        cancelLabel: l.commonCancel,
        destructive: true,
      );
      if (!confirmed || !mounted) return;
    }
    setState(() => _busy = true);
    try {
      if (changes == null) {
        await widget.store.remove(product.name, id);
      } else {
        await widget.store.put(product.name, id, {...entry, ...changes});
      }
    } on Object {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(l.guestStorageError)));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget? _control(GuestEntry entry) {
    final l = context.l10n;
    if (product == GuestProduct.tasks) {
      return Checkbox(
        value: entry['done'] == true,
        semanticLabel: l.commonDone,
        onChanged: _busy ? null : (done) => _change(entry, {'done': done}),
      );
    }
    if (product == GuestProduct.habits) {
      final days = (entry['days'] as List<dynamic>? ?? [])
          .cast<String>()
          .toSet();
      return Checkbox(
        value: days.contains(_today),
        semanticLabel: l.calendarToday,
        onChanged: _busy
            ? null
            : (done) {
                final today = guestDay(DateTime.now());
                if (done ?? false) {
                  days.add(today);
                } else {
                  days.remove(today);
                }
                unawaited(_change(entry, {'days': days.toList()}));
              },
      );
    }
    if (product == GuestProduct.timer && entry['end'] == null) {
      return AppIconButton(
        icon: const Icon(LucideIcons.square),
        tooltip: l.timerStop,
        onPressed: _busy
            ? null
            : () => _change(entry, {
                'end': DateTime.now().toUtc().toIso8601String(),
              }),
      );
    }
    return null;
  }

  Widget _subtitle(GuestEntry entry) {
    final l = context.l10n;
    final date = DateTime.parse(entry['date'] as String).toLocal();
    final details = entry['details'] as String;
    final extra = entry['extra'] as String;
    final days = (entry['days'] as List<dynamic>?)?.length ?? 0;
    final currency = entry['currency'] as String? ?? '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (product == GuestProduct.timer)
          _Elapsed(
            start: date,
            end: DateTime.tryParse(entry['end'] as String? ?? ''),
          ),
        if (product == GuestProduct.inventory)
          Text('${l.guestQuantity} · ${entry['quantity']}'),
        if (product == GuestProduct.habits) Text('${l.guestHabitDays} · $days'),
        if (product == GuestProduct.finance)
          Text('${guestAmount(entry['amount'] as int, currency)} $currency'),
        if (extra.isNotEmpty) Text(extra),
        if (details.isNotEmpty)
          Text(details, maxLines: 2, overflow: TextOverflow.ellipsis),
        if (product != GuestProduct.habits) Text(guestDateTime(context, date)),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(product.label(l))),
      body: SafeArea(
        child: Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 640),
            child: ListenableBuilder(
              listenable: widget.store,
              builder: (context, _) {
                final entries = widget.store.entries(product.name)
                  ..sort((a, b) {
                    final order = (a['date'] as String).compareTo(
                      b['date'] as String,
                    );
                    return product == GuestProduct.calendar ? order : -order;
                  });
                final running =
                    product == GuestProduct.timer &&
                    entries.any((entry) => entry['end'] == null);
                final totals = <String, int>{};
                if (product == GuestProduct.finance) {
                  for (final entry in entries) {
                    final currency = entry['currency'] as String;
                    totals[currency] =
                        (totals[currency] ?? 0) + (entry['amount'] as int);
                  }
                }
                final visible = _query.isEmpty
                    ? entries
                    : entries
                          .where(
                            (entry) =>
                                [
                                  entry['title'],
                                  entry['details'],
                                  entry['extra'],
                                ].whereType<String>().any(
                                  (value) =>
                                      foldSearchText(value).contains(_query),
                                ),
                          )
                          .toList();
                return ListView.builder(
                  padding: const EdgeInsets.all(16),
                  itemCount: visible.length + 1,
                  itemBuilder: (context, index) {
                    if (index == 0) {
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (final total in totals.entries)
                            ListTile(
                              title: Text(l.financeNetBalance),
                              subtitle: Text(
                                '${guestAmount(total.value, total.key)} '
                                '${total.key}',
                              ),
                            ),
                          if (!running)
                            AppButton.primary(
                              leading: const Icon(AppIcons.add),
                              onPressed: _busy ? null : _edit,
                              child: Text(
                                product == GuestProduct.timer
                                    ? l.timerStart
                                    : l.commonCreate,
                              ),
                            ),
                          const AppGap(8),
                          if (entries.isNotEmpty) ...[
                            AppSearchField(
                              controller: _filter,
                              placeholder: l.commonSearch,
                              clearTooltip: l.commonClearSearch,
                              onChanged: (value) => setState(
                                () => _query = foldSearchText(value),
                              ),
                            ),
                            if (visible.isEmpty) Text(l.commonNoSearchResults),
                          ],
                        ],
                      );
                    }
                    final entry = visible[index - 1];
                    return ListTile(
                      key: ValueKey(entry['id']),
                      leading: _control(entry),
                      title: Text(
                        entry['title'] as String,
                        style: entry['done'] == true
                            ? const TextStyle(
                                decoration: TextDecoration.lineThrough,
                              )
                            : null,
                      ),
                      subtitle: _subtitle(entry),
                      onTap: _busy ? null : () => _edit(entry),
                      trailing: AppIconButton(
                        icon: const Icon(LucideIcons.trash2),
                        tooltip: l.commonDelete,
                        onPressed: _busy ? null : () => _change(entry),
                      ),
                    );
                  },
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}

class _Elapsed extends StatelessWidget {
  const _Elapsed({required this.start, required this.end});

  final DateTime start;
  final DateTime? end;

  @override
  Widget build(BuildContext context) {
    String elapsed() {
      final duration = (end ?? DateTime.now()).difference(start);
      return (duration.isNegative ? Duration.zero : duration)
          .toString()
          .split('.')
          .first;
    }

    if (end != null) return Text(elapsed());
    return StreamBuilder<int>(
      stream: Stream.periodic(const Duration(seconds: 1), (i) => i),
      builder: (context, _) => Text(elapsed()),
    );
  }
}
