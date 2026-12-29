import 'dart:async';
import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/sources/api_exception.dart';
import 'package:mobile/features/mail/data/mail_repository.dart';
import 'package:mobile/features/mail/view/mail_body_editor.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/nova_loading_indicator.dart';

class MailComposerRoute extends MaterialPageRoute<void> {
  MailComposerRoute({required super.builder});
}

class MailComposer extends StatefulWidget {
  const MailComposer({
    required this.repository,
    required this.workspaceId,
    required this.mailboxId,
    required this.fromAddress,
    super.key,
    this.draft,
    this.reply,
    this.replyAll = false,
    this.forward = false,
    this.signatureText,
    this.signatureHtml,
  });
  final MailRepository repository;
  final String workspaceId;
  final String mailboxId;
  final String fromAddress;
  final Map<String, dynamic>? draft;
  final Map<String, dynamic>? reply;
  final bool replyAll;
  final bool forward;
  final String? signatureText;
  final String? signatureHtml;

  @override
  State<MailComposer> createState() => _MailComposerState();
}

class _MailComposerState extends State<MailComposer> {
  final _to = TextEditingController();
  final _cc = TextEditingController();
  final _bcc = TextEditingController();
  final _subject = TextEditingController();
  final _body = MailBodyController();
  String? _draftId;
  String? _rejectedSource;
  List<Map<String, dynamic>> _attachments = [];
  bool _busy = false;
  bool _dirty = false;
  bool _canPop = false;
  bool _forwardCopied = false;

  @override
  void initState() {
    super.initState();
    final draft = widget.draft;
    if (draft != null) {
      _draftId = draft['id'] as String;
      final recipients = mailRows(draft['recipients']);
      String addresses(String kind) => recipients
          .where((r) => r['kind'] == kind)
          .map((r) => r['address'] as String)
          .join(', ');
      _to.text = addresses('to');
      _cc.text = addresses('cc');
      _bcc.text = addresses('bcc');
      _subject.text = draft['subject'] as String? ?? '';
      _body.load(
        draft['bodyText'] as String? ?? '',
        html: draft['bodyHtml'] as String?,
      );
      _attachments = mailRows(draft['attachments']);
    }
    final reply = widget.reply;
    if (reply != null) {
      final recipients = mailRows(reply['recipients']);
      final replyTo = recipients
          .where((r) => r['kind'] == 'reply_to')
          .map((r) => r['address'] as String)
          .toList();
      final sender = reply['fromAddress'] as String;
      final addresses =
          <String>{
            ...replyTo.isEmpty ? [sender] : replyTo,
            if (widget.replyAll)
              ...recipients
                  .where((r) => r['kind'] == 'to')
                  .map((r) => r['address'] as String),
          }..removeWhere(
            (a) => a.toLowerCase() == widget.fromAddress.toLowerCase(),
          );
      _to.text = widget.forward ? '' : addresses.join(', ');
      if (widget.replyAll) {
        _cc.text = recipients
            .where((r) => r['kind'] == 'cc')
            .map((r) => r['address'] as String)
            .where(
              (a) =>
                  a.toLowerCase() != widget.fromAddress.toLowerCase() &&
                  !addresses.contains(a),
            )
            .toSet()
            .join(', ');
      }
      final subject = reply['subject'] as String? ?? '';
      _subject.text =
          RegExp(
            widget.forward ? '^fwd?:' : '^re:',
            caseSensitive: false,
          ).hasMatch(subject)
          ? subject
          : '${widget.forward ? 'Fwd' : 'Re'}: $subject';
      _body.text = '\n\n$sender:\n${reply['bodyText'] ?? ''}';
    }
    if (draft == null) {
      const escape = HtmlEscape();
      final signatureHtml =
          widget.signatureHtml ??
          escape.convert(widget.signatureText ?? '').replaceAll('\n', '<br>');
      final quoteText = reply == null ? '' : _body.text;
      final quoteHtml = reply == null
          ? ''
          : '<blockquote type="cite"><p>${escape.convert(reply['fromAddress'] as String)}</p>${reply['sanitizedHtml'] ?? escape.convert(reply['bodyText'] as String? ?? '').replaceAll('\n', '<br>')}</blockquote>';
      _body.load(
        '\n\n${widget.signatureText ?? ''}$quoteText',
        html:
            '<p><br></p>${signatureHtml.isEmpty ? '' : '<div data-mail-signature="true">$signatureHtml</div>'}$quoteHtml',
      );
    }
    for (final controller in [_to, _cc, _bcc, _subject, _body]) {
      controller.addListener(() => _dirty = true);
    }
  }

  @override
  void dispose() {
    for (final controller in [_to, _cc, _bcc, _subject, _body]) {
      controller.dispose();
    }
    super.dispose();
  }

  List<String> _addresses(String value) => value
      .split(RegExp('[,;\n]'))
      .map((value) => value.trim())
      .where((value) => value.isNotEmpty)
      .toList();

  Map<String, dynamic> get _payload => {
    'to': _addresses(_to.text),
    'cc': _addresses(_cc.text),
    'bcc': _addresses(_bcc.text),
    'subject': _subject.text,
    'bodyText': _body.text,
    'bodyHtml': _body.html,
    if (widget.draft != null) ...{
      'recipientDisplayNames': {
        for (final recipient in mailRows(widget.draft!['recipients']))
          if (recipient['displayName'] != null)
            recipient['address'] as String: recipient['displayName'],
      },
      'inReplyTo': widget.draft!['inReplyTo'],
      'references': widget.draft!['references'] ?? <String>[],
    },
    if (widget.reply != null && !widget.forward) ...{
      'inReplyTo': widget.reply!['internetMessageId'],
      'references': [
        ...widget.reply!['references'] as List<dynamic>? ?? [],
        if (widget.reply!['internetMessageId'] != null)
          widget.reply!['internetMessageId'],
      ],
    },
  };

  Future<void> _save() async {
    if (!mounted) throw StateError('Mail session changed');
    final result = await widget.repository.saveDraft(
      widget.workspaceId,
      widget.mailboxId,
      _payload,
      draftId: _draftId,
    );
    if (!mounted) throw StateError('Mail session changed');
    final savedId = (result['message'] as Map<String, dynamic>)['id'] as String;
    final source = _rejectedSource;
    if (source != null) {
      if (savedId.isEmpty || savedId == source) {
        throw StateError('Expected a fresh mail draft');
      }
      if (_attachments.isNotEmpty) {
        await _copyRejectedFiles(source, savedId);
        if (!mounted) return;
      }
      _rejectedSource = null;
    }
    _draftId = savedId;
    if (widget.forward && !_forwardCopied && widget.reply != null) {
      final ids = mailRows(
        widget.reply!['attachments'],
      ).map((a) => a['id'] as String).toList();
      if (ids.isNotEmpty) {
        final copied = await widget.repository.copyAttachments(
          widget.workspaceId,
          widget.mailboxId,
          _draftId!,
          widget.reply!['id'] as String,
          ids,
        );
        if (!mounted) throw StateError('Mail session changed');
        _attachments = mailRows(copied['attachments']);
      }
      _forwardCopied = true;
    }
    _dirty = false;
  }

  // Keep the failed message and its attachment IDs intact until the whole
  // replacement is usable. A partial copy must never become sendable.
  Future<void> _copyRejectedFiles(String source, String target) async {
    final repository = widget.repository;
    final workspace = widget.workspaceId;
    final mailbox = widget.mailboxId;
    final ids = _attachments.map((file) => file['id'] as String).toList();
    try {
      final result = await repository.copyAttachments(
        workspace,
        mailbox,
        target,
        source,
        ids,
      );
      if (!mounted) return;
      final copies = mailRows(result['attachments']);
      final newIds = copies.map((file) => file['id'] as String).toList();
      if (copies.length != ids.length ||
          newIds.toSet().length != ids.length ||
          newIds.any((id) => id.isEmpty || ids.contains(id))) {
        throw StateError('Incomplete mail attachment copy');
      }
      final html = _body.html;
      final paths = {
        for (var i = 0; i < ids.length; i++)
          '/drafts/$source/attachments/${ids[i]}':
              '/drafts/$target/attachments/${newIds[i]}',
      };
      final rewritten = html?.replaceAllMapped(
        _inlineImage,
        (match) =>
            match[0]!.replaceFirst(match[2]!, paths[match[2]] ?? match[2]!),
      );
      if (rewritten != html) {
        await repository.saveDraft(workspace, mailbox, {
          ..._payload,
          'bodyHtml': rewritten,
        }, draftId: target);
        if (!mounted) return;
        _body.load(_body.text, html: rewritten);
      }
      _attachments = copies;
    } on Object {
      if (mounted) {
        try {
          await repository.deleteDraft(workspace, mailbox, target);
        } on Object {
          // Cleanup is best effort. Keep the original copy source on failure.
        }
      }
      rethrow;
    }
  }

  static final _inlineImage = RegExp(
    r'''(<img\b[^>]*?\bsrc\s*=\s*["'](?:https://[^/"'\s]+)?(?:/mail)?/api/v1/workspaces/[^/]+/mail/mailboxes/[^/]+)(/drafts/[^/]+/attachments/[^?"']+)(?:\?[^"']*)?["'][^>]*>''',
    caseSensitive: false,
  );

  void _removeInlineImage(String draft, String file) {
    final html = _body.html;
    if (html == null) return;
    final path = '/drafts/$draft/attachments/$file';
    final updated = html.replaceAllMapped(
      _inlineImage,
      (match) => match[2] == path ? '' : match[0]!,
    );
    if (updated != html) {
      _body.load(_body.text, html: updated);
      _dirty = true;
    }
  }

  Future<void> _perform(Future<void> Function() action) async {
    if (_busy) return;
    _body.quill.readOnly = true;
    setState(() => _busy = true);
    try {
      await action();
    } on Object {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(context.l10n.mailActionFailed)));
      }
    } finally {
      if (mounted) {
        _body.quill.readOnly = false;
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _close() async {
    if (_busy) return;
    if (_dirty) {
      await _perform(_save);
      if (_dirty) return;
    }
    if (!mounted) return;
    setState(() => _canPop = true);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) Navigator.of(context).pop();
    });
  }

  Future<void> _attach() async {
    final file = await FilePicker.pickFile();
    if (file == null || !mounted) return;
    await _perform(() async {
      if (await file.length() > 25 * 1024 * 1024) {
        throw StateError('Attachment too large');
      }
      final bytes = await file.readAsBytes();
      await _save();
      final result = await widget.repository.uploadAttachment(
        widget.workspaceId,
        widget.mailboxId,
        _draftId!,
        bytes,
        file.name,
      );
      if (mounted) {
        setState(
          () => _attachments.add(result['attachment'] as Map<String, dynamic>),
        );
      }
    });
  }

  void _retainRejectedDraft() {
    _rejectedSource = _draftId;
    _draftId = null;
    _dirty = true;
  }

  Future<void> _send() async {
    final recipients = [
      ..._addresses(_to.text),
      ..._addresses(_cc.text),
      ..._addresses(_bcc.text),
    ];
    if (recipients.isEmpty ||
        recipients.any(
          (a) => !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(a),
        )) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(context.l10n.mailInvalidRecipient)),
      );
      return;
    }
    await _perform(() async {
      await _save();
      try {
        final response = await widget.repository.send(
          widget.workspaceId,
          widget.mailboxId,
          {..._payload, 'draftId': _draftId},
        );
        final message = response['message'];
        final status = message is Map<String, dynamic>
            ? message['status']
            : null;
        if (status == 'failed' &&
            message is Map<String, dynamic> &&
            message['id'] == _draftId &&
            _draftId != null) {
          _retainRejectedDraft();
          throw StateError('Mail delivery rejected');
        }
        if (status != 'sent' && status != 'queued') {
          throw const ApiException(
            message: 'Mail delivery needs review',
            statusCode: 0,
            failureKind: ApiFailureKind.response,
          );
        }
      } on ApiException catch (error) {
        if (error.failureKind == ApiFailureKind.http &&
            error.statusCode == 422 &&
            error.code == 'MAIL_DELIVERY_REJECTED') {
          _retainRejectedDraft();
        }
        rethrow;
      }
      if (!mounted) return;
      _dirty = false;
      setState(() => _canPop = true);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) Navigator.of(context).pop();
      });
    });
  }

  Future<void> _generate() async {
    final selection = _body.quill.selection;
    final originalText = _body.text;
    final selected =
        selection.isValid &&
        !selection.isCollapsed &&
        selection.end <= originalText.length;
    final prompt = TextEditingController();
    final instructions = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(context.l10n.mailAiDraft),
        content: TextField(
          controller: prompt,
          minLines: 2,
          maxLines: 5,
          decoration: InputDecoration(
            hintText: context.l10n.inputPlaceholderMailDraftInstructions,
            labelText: context.l10n.mailAiInstructions,
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(prompt.text.trim()),
            child: Text(context.l10n.mailGenerate),
          ),
        ],
      ),
    );
    prompt.dispose();
    if (instructions == null || instructions.isEmpty || !mounted) return;
    await _perform(() async {
      final result = await widget.repository
          .aiDraft(widget.workspaceId, widget.mailboxId, {
            'mode': selected || _body.text.trim().isNotEmpty
                ? 'rewrite'
                : 'draft',
            'instructions': selected
                ? 'Rewrite only the selected passage. Return only its '
                      'replacement, without greeting, subject, signature, '
                      'or quoted history. $instructions'
                : instructions,
            'bodyText': selected
                ? originalText.substring(selection.start, selection.end)
                : _body.text,
            'subject': _subject.text,
            'recipients': _addresses(_to.text),
            if (widget.reply?['threadId'] != null)
              'threadId': widget.reply!['threadId'],
          });
      if (!mounted) return;
      final accepted = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(context.l10n.mailAiDraft),
          content: SingleChildScrollView(
            child: SelectableText(
              '${result['subject']}\n\n${result['content']}',
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(context).pop(false),
              child: Text(context.l10n.commonCancel),
            ),
            TextButton(
              onPressed: () => Navigator.of(context).pop(true),
              child: Text(context.l10n.commonApply),
            ),
          ],
        ),
      );
      if (accepted != true || !mounted) return;
      if (selected) {
        if (_body.text != originalText) return;
        final content = result['content'] as String;
        _body.quill.replaceText(
          selection.start,
          selection.end - selection.start,
          content,
          TextSelection.collapsed(offset: selection.start + content.length),
        );
        return;
      }
      _subject.text = result['subject'] as String;
      _body.text = result['content'] as String;
    });
  }

  Future<void> _deleteDraft() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(context.l10n.mailDeleteDraft),
        content: Text(context.l10n.mailDeleteDraftConfirmation),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(context.l10n.commonCancel),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(context.l10n.commonDelete),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await _perform(() async {
      await widget.repository.deleteDraft(
        widget.workspaceId,
        widget.mailboxId,
        _draftId!,
      );
      if (!mounted) return;
      _dirty = false;
      await _closeAfterDelete();
    });
  }

  Future<void> _closeAfterDelete() async {
    setState(() => _canPop = true);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) Navigator.of(context).pop();
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return PopScope(
      canPop: _canPop,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_close());
      },
      child: Scaffold(
        appBar: AppBar(
          automaticallyImplyLeading: false,
          leadingWidth: 104,
          leading: AppButton.ghost(
            onPressed: _busy ? null : _close,
            child: Text(l10n.commonCancel, overflow: TextOverflow.ellipsis),
          ),
          title: Text(l10n.mailCompose),
          actions: [
            if (_draftId != null)
              IconButton(
                tooltip: l10n.mailDeleteDraft,
                onPressed: _busy ? null : _deleteDraft,
                icon: const Icon(Icons.delete_outline),
              ),
            IconButton(
              tooltip: l10n.mailSaveDraft,
              onPressed: _busy ? null : () => _perform(_save),
              icon: const Icon(Icons.save_outlined),
            ),
          ],
        ),
        body: AbsorbPointer(
          absorbing: _busy,
          child: AppPageListView(
            kind: AppPageKind.form,
            children: [
              if (_busy) const NovaLoadingIndicator(size: 20),
              InputDecorator(
                decoration: InputDecoration(labelText: l10n.mailFrom),
                child: Text(widget.fromAddress),
              ),
              for (final field in [
                (_to, l10n.mailTo),
                (_cc, l10n.mailCc),
                (_bcc, l10n.mailBcc),
              ])
                TextField(
                  controller: field.$1,
                  enabled: !_busy,
                  keyboardType: TextInputType.emailAddress,
                  decoration: InputDecoration(
                    hintText: context.l10n.profileEmailHint,
                    labelText: field.$2,
                  ),
                ),
              TextField(
                controller: _subject,
                enabled: !_busy,
                decoration: InputDecoration(
                  hintText: context.l10n.inputPlaceholderMailSubject,
                  labelText: l10n.mailSubject,
                ),
              ),
              MailBodyEditor(controller: _body),
              for (final attachment in _attachments)
                ListTile(
                  title: Text(attachment['filename'] as String),
                  trailing: IconButton(
                    tooltip: l10n.mailRemoveAttachment,
                    icon: const Icon(Icons.close),
                    onPressed: () => _perform(() async {
                      if (_rejectedSource != null) {
                        _removeInlineImage(
                          _rejectedSource!,
                          attachment['id'] as String,
                        );
                        _attachments.remove(attachment);
                        _dirty = true;
                        return;
                      }
                      await widget.repository.removeAttachment(
                        widget.workspaceId,
                        widget.mailboxId,
                        _draftId!,
                        attachment['id'] as String,
                      );
                      if (mounted) {
                        _removeInlineImage(
                          _draftId!,
                          attachment['id'] as String,
                        );
                        setState(() => _attachments.remove(attachment));
                      }
                    }),
                  ),
                ),
            ],
          ),
        ),
        bottomNavigationBar: SafeArea(
          top: false,
          child: Padding(
            padding: EdgeInsets.fromLTRB(
              AppSpacing.sm,
              AppSpacing.sm,
              AppSpacing.sm,
              AppSpacing.sm + MediaQuery.viewInsetsOf(context).bottom,
            ),
            child: Row(
              children: [
                AppIconButton(
                  tooltip: l10n.mailAttach,
                  icon: const Icon(Icons.attach_file),
                  onPressed: _busy ? null : _attach,
                ),
                AppIconButton(
                  tooltip: l10n.mailAiDraft,
                  icon: const Icon(Icons.auto_awesome_outlined),
                  onPressed: _busy ? null : _generate,
                ),
                const Spacer(),
                AppButton.primary(
                  leading: const Icon(Icons.send_outlined, size: 18),
                  onPressed: _busy ? null : _send,
                  child: Text(l10n.mailSend),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
