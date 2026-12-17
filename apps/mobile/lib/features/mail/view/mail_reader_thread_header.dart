part of 'mail_reader.dart';

extension _MailReaderThreadHeader on _MailReaderState {
  /// The folder's own label is left out: the navbar, or the list beside the
  /// reader, already names it.
  List<Map<String, dynamic>> get _headerLabels => [
    for (final label in visibleMailLabels(
      mailRows(_messageStateMetadata?['labels'] ?? widget.summary?['labels']),
      widget.sourceFolder ?? 'inbox',
    ))
      if (label['name'] is String) label,
  ];

  /// The conversation's heading: the subject, then one line of facts that are
  /// not obvious from the page (a count above one, labels, attached files).
  Widget _threadHeader(String subject) {
    final l10n = context.l10n;
    final theme = Theme.of(context);
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    final meta = <Widget>[
      if (widget.thread && _messages.length > 1)
        DecoratedBox(
          key: const ValueKey('mail-thread-count'),
          decoration: BoxDecoration(
            color: colors.muted,
            borderRadius: BorderRadius.circular(999),
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
            child: Text(
              l10n.mailThreadMessageCount(_messages.length),
              style: tokens.typography.caption.copyWith(
                color: colors.mutedForeground,
                fontWeight: FontWeight.w500,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
        ),
      for (final label in _headerLabels)
        AppBadge.outline(child: Text(label['name'] as String)),
      if (_detail != null && _attachments.isNotEmpty) _attachmentsToggle(),
      if (_peopleFailed)
        TextButton.icon(
          key: const ValueKey('mail-people-retry'),
          style: TextButton.styleFrom(
            visualDensity: VisualDensity.compact,
            foregroundColor: colors.mutedForeground,
            textStyle: theme.textTheme.bodySmall?.copyWith(
              color: colors.mutedForeground,
            ),
          ),
          onPressed: _peopleLoading ? null : _resolvePeople,
          icon: const Icon(Icons.refresh, size: 16),
          label: Text(l10n.mailProfilesRetry),
        ),
    ];
    return Padding(
      key: _headingKey,
      padding: const EdgeInsets.only(bottom: AppSpacing.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            header: true,
            child: Text(
              subject,
              key: const ValueKey('mail-reader-subject'),
              style: theme.textTheme.titleLarge?.copyWith(
                fontSize: 20,
                height: 1.3,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          if (meta.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.xs),
            Wrap(
              spacing: AppSpacing.sm,
              runSpacing: AppSpacing.xs,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: meta,
            ),
          ],
        ],
      ),
    );
  }

  /// Swaps the messages for the conversation's files and back.
  Widget _attachmentsToggle() {
    final l10n = context.l10n;
    return AppButton(
      key: const ValueKey('mail-reader-attachments'),
      variant: AppButtonVariant.outline,
      size: AppButtonSize.small,
      onPressed: () => _updateState(() => _attachmentsTab = !_attachmentsTab),
      leading: Icon(
        _attachmentsTab ? Icons.forum_outlined : Icons.attach_file,
        size: 16,
      ),
      child: Text(
        _attachmentsTab
            ? l10n.mailConversation
            : l10n.mailAttachmentsTab(_attachments.length),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
    );
  }

  /// The Attachments tab: one, two or three columns by the pane's width.
  Widget _attachmentGrid() => LayoutBuilder(
    builder: (context, constraints) {
      final files = _attachments;
      if (files.isEmpty) return Text(context.l10n.mailNoAttachments);
      final width = constraints.maxWidth;
      final columns = mailAttachmentGridColumns(width);
      return Column(
        key: ValueKey('mail-attachment-grid-$columns'),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: AppSpacing.md,
        children: [
          for (var row = 0; row < files.length; row += columns)
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: AppSpacing.md,
              children: [
                for (var i = row; i < row + columns; i++)
                  Expanded(
                    child: i < files.length
                        ? _attachmentTile(files, i)
                        : const SizedBox.shrink(),
                  ),
              ],
            ),
        ],
      );
    },
  );

  Widget _attachmentTile(
    List<(Map<String, dynamic>, Map<String, dynamic>)> files,
    int i,
  ) => MailAttachmentTile(
    key: ValueKey('${files[i].$1['id']}:${files[i].$2['id']}'),
    repository: widget.repository,
    workspaceId: widget.workspaceId,
    mailboxId: widget.mailboxId,
    messageId: files[i].$1['id'] as String,
    file: files[i].$2,
    loadThumbnail: i < 4,
    onPreview: _busy || !canPreviewMailAttachment(files[i].$2)
        ? null
        : () => _openChild(
            MailAttachmentPreview(
              repository: widget.repository,
              workspaceId: widget.workspaceId,
              mailboxId: widget.mailboxId,
              messageId: files[i].$1['id'] as String,
              file: files[i].$2,
            ),
          ),
    onDownload: _busy ? null : () => _download(files[i].$1, files[i].$2),
  );
}

/// Columns of the Attachments tab for a content [width].
int mailAttachmentGridColumns(double width) => width >= 640
    ? 3
    : width >= 400
    ? 2
    : 1;
