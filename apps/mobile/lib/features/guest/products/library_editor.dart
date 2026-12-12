import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/library_kind.dart';
import 'package:mobile/l10n/l10n.dart';

class LibraryEditor extends StatefulWidget {
  const LibraryEditor({
    required this.kind,
    required this.store,
    this.entry,
    super.key,
  });

  final LibraryKind kind;
  final GuestStore store;
  final Map<String, dynamic>? entry;

  @override
  State<LibraryEditor> createState() => _LibraryEditorState();
}

class _LibraryEditorState extends State<LibraryEditor> {
  String _original(String key) => widget.entry?[key] as String? ?? '';
  late final String _id = widget.entry?['id'] as String? ?? GuestStore.newId();
  late final _title = TextEditingController(text: _original('title'));
  late final _group = TextEditingController(text: _original('group'));
  late final _body = TextEditingController(text: _original('body'));
  bool _busy = false;
  bool _validate = false;
  bool _prompting = false;

  @override
  void dispose() {
    _title.dispose();
    _group.dispose();
    _body.dispose();
    super.dispose();
  }

  Future<void> _leave() async {
    if (_busy || _prompting) return;
    if (_title.text != _original('title') ||
        _group.text != _original('group') ||
        _body.text != _original('body')) {
      final l = context.l10n;
      _prompting = true;
      final discard = await showAppConfirmDialog(
        context: context,
        title: l.guestDiscard,
        message: _title.text.trim().isEmpty
            ? widget.kind.contentFor(l)
            : _title.text,
        confirmLabel: l.guestDiscardAction,
        cancelLabel: l.commonCancel,
        destructive: true,
      );
      _prompting = false;
      if (!mounted || !discard) return;
    }
    Navigator.of(context).pop(false);
  }

  bool get _missingBody =>
      widget.kind == LibraryKind.chat && _body.text.trim().isEmpty;

  Future<void> _save() async {
    if (_busy) return;
    final title = _title.text.trim();
    if (title.isEmpty || _missingBody) {
      setState(() => _validate = true);
      return;
    }
    setState(() => _busy = true);
    try {
      await widget.store.put(widget.kind.name, _id, <String, dynamic>{
        'title': title,
        'group': _group.text.trim(),
        'body': _body.text,
        'updated': DateTime.now().millisecondsSinceEpoch,
        'done': widget.entry?['done'] == true,
      });
      if (mounted) Navigator.of(context).pop(true);
    } on Object {
      if (!mounted) return;
      setState(() => _busy = false);
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(context.l10n.guestStorageError)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final kind = widget.kind;
    final group = kind.groupFor(l);
    final bodyLabel = switch (kind) {
      LibraryKind.chat => l.chatMessagePlaceholder,
      LibraryKind.meet => l.guestAgenda,
      _ => l.guestDetails,
    };
    return PopScope<bool>(
      canPop: false,
      onPopInvokedWithResult: (popped, _) async {
        if (!popped) await _leave();
      },
      child: Scaffold(
        appBar: AppBar(title: Text(kind.contentFor(l))),
        body: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 760),
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  AppTextField(
                    label: kind.titleFor(l),
                    placeholder: kind.titleFor(l),
                    controller: _title,
                    enabled: !_busy,
                    autocorrect: false,
                    enableSuggestions: false,
                    maxLength: 240,
                    errorText: _validate && _title.text.trim().isEmpty
                        ? l.commonRequired
                        : null,
                    onChanged: (_) {
                      if (_validate) setState(() {});
                    },
                  ),
                  if (group != null) ...[
                    const AppGap(12),
                    AppTextField(
                      label: group,
                      placeholder: group,
                      controller: _group,
                      enabled: !_busy,
                      autocorrect: false,
                      enableSuggestions: false,
                      maxLength: 240,
                    ),
                  ],
                  const AppGap(12),
                  AppTextField(
                    label: bodyLabel,
                    placeholder: bodyLabel,
                    controller: _body,
                    enabled: !_busy,
                    autocorrect: false,
                    enableSuggestions: false,
                    maxLength: 20000,
                    keyboardType: TextInputType.multiline,
                    minLines: 5,
                    maxLines: null,
                    errorText: _validate && _missingBody
                        ? l.commonRequired
                        : null,
                    onChanged: (_) {
                      if (_validate) setState(() {});
                    },
                  ),
                  const AppGap(16),
                  AppButton.primary(
                    loading: _busy,
                    onPressed: _busy ? null : _save,
                    child: Text(l.commonSave),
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
