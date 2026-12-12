import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/core/utils/search_text.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/library_editor.dart';
import 'package:mobile/features/guest/products/library_kind.dart';
import 'package:mobile/l10n/l10n.dart';

/// Local writing surfaces never instantiate a provider, file picker or account.
class GuestLibrary extends StatelessWidget {
  const GuestLibrary({required this.store, super.key});

  final GuestStore store;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Column(
      children: [
        for (final kind in LibraryKind.values)
          ListTile(
            leading: Icon(kind.icon),
            title: Text(kind.nameFor(l)),
            subtitle: Text(kind.contentFor(l)),
            trailing: const Icon(AppIcons.forward),
            onTap: () => Navigator.of(context).push<void>(
              MaterialPageRoute(
                builder: (_) => _LibraryPage(store: store, kind: kind),
              ),
            ),
          ),
      ],
    );
  }
}

class _LibraryPage extends StatefulWidget {
  const _LibraryPage({required this.store, required this.kind});
  final GuestStore store;
  final LibraryKind kind;

  @override
  State<_LibraryPage> createState() => _LibraryPageState();
}

class _LibraryPageState extends State<_LibraryPage> {
  String _query = '';
  bool _busy = false;
  final _filter = TextEditingController();

  @override
  void dispose() {
    _filter.dispose();
    super.dispose();
  }

  Future<void> _edit([Map<String, dynamic>? entry]) async {
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) =>
            LibraryEditor(kind: widget.kind, store: widget.store, entry: entry),
      ),
    );
    if (mounted && saved == true) {
      _filter.clear();
      setState(() => _query = '');
    }
  }

  Future<void> _change(Map<String, dynamic> entry, {bool? done}) async {
    if (_busy) return;
    final l = context.l10n;
    if (done == null) {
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
      final id = entry['id'] as String;
      if (done == null) {
        await widget.store.remove(widget.kind.name, id);
      } else {
        await widget.store.put(widget.kind.name, id, {...entry, 'done': done});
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

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final kind = widget.kind;
    return Scaffold(
      appBar: AppBar(title: Text(kind.nameFor(l))),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: ListenableBuilder(
              listenable: widget.store,
              builder: (context, _) {
                final rows = widget.store.entries(kind.name)
                  ..sort(
                    (a, b) =>
                        (b['updated'] as int).compareTo(a['updated'] as int),
                  );
                final matches = rows
                    .where(
                      (entry) => [entry['title'], entry['group'], entry['body']]
                          .whereType<String>()
                          .any(
                            (field) => foldSearchText(field).contains(_query),
                          ),
                    )
                    .toList();
                return ListView.builder(
                  padding: const EdgeInsets.all(16),
                  itemCount: matches.length + 1,
                  itemBuilder: (context, index) {
                    if (index == 0) {
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            kind.contentFor(l),
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                          const AppGap(12),
                          AppButton.primary(
                            leading: const Icon(AppIcons.add),
                            onPressed: _busy ? null : _edit,
                            child: Text(l.guestNew),
                          ),
                          if (rows.isNotEmpty) ...[
                            const AppGap(12),
                            AppSearchField(
                              controller: _filter,
                              clearTooltip: l.commonClearSearch,
                              placeholder: l.commonSearch,
                              onChanged: (value) => setState(
                                () => _query = foldSearchText(value),
                              ),
                            ),
                            if (matches.isEmpty) Text(l.commonNoSearchResults),
                            if (kind == LibraryKind.education)
                              LinearProgressIndicator(
                                value:
                                    rows
                                        .where((row) => row['done'] == true)
                                        .length /
                                    rows.length,
                                semanticsLabel: l.guestLessons,
                              ),
                          ],
                        ],
                      );
                    }
                    final entry = matches[index - 1];
                    return ListTile(
                      key: ValueKey(entry['id'] as String),
                      enabled: !_busy,
                      leading: kind == LibraryKind.education
                          ? Checkbox(
                              value: entry['done'] == true,
                              onChanged: _busy
                                  ? null
                                  : (value) => _change(entry, done: value),
                            )
                          : Icon(kind.icon),
                      title: Text(entry['title'] as String),
                      subtitle: Text(
                        [entry['group'], entry['body']]
                            .whereType<String>()
                            .where((s) => s.isNotEmpty)
                            .join(' · '),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      onTap: () => _edit(entry),
                      trailing: AppIconButton(
                        tooltip: l.commonDelete,
                        icon: const Icon(LucideIcons.trash2),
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
