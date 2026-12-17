part of 'mail_reader.dart';

extension _MailReaderBody on _MailReaderState {
  /// Standalone readers (outside the shared shell) keep a plain app bar for
  /// Back and the title; their commands are in the floating bar.
  PreferredSizeWidget _fallbackAppBar(String subject) => AppBar(
    backgroundColor: AppTokens.of(context).colorScheme.background,
    surfaceTintColor: Colors.transparent,
    title: Text(_navbarTitle(subject)),
  );

  /// The opening frame while the body hydrates: the inbox row's sender and
  /// snippet when known, then placeholders in the shape of the message.
  Widget _summaryPreview() {
    final l10n = context.l10n;
    final theme = Theme.of(context);
    final tokens = AppTokens.of(context);
    final summary = widget.summary ?? const <String, dynamic>{};
    final sender = widget.thread
        ? mailRows(
            summary['participants'],
          ).map((p) => p['displayName'] ?? p['address']).join(', ')
        : (summary['fromName'] ?? summary['fromAddress']) as String? ?? '';
    final snippet =
        (summary[widget.thread ? 'latestSnippet' : 'snippet'] as String?) ?? '';
    final failed = _loadError != null;
    final known = sender.isNotEmpty || snippet.isNotEmpty;
    return Semantics(
      label: failed ? null : l10n.commonLoading,
      child: Column(
        key: const ValueKey('mail-reader-summary'),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (failed)
            AppAlert(
              key: const ValueKey('mail-reader-load-error'),
              variant: AppAlertVariant.destructive,
              title: Text(l10n.mailOpenFailed),
              trailing: TextButton.icon(
                onPressed: () => unawaited(_hydrate()),
                icon: const Icon(Icons.refresh),
                label: Text(l10n.commonRetry),
              ),
            ),
          if (known)
            Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.md),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (sender.isNotEmpty)
                    Text(
                      sender,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleSmall,
                    ),
                  if (snippet.isNotEmpty) ...[
                    const SizedBox(height: AppSpacing.sm),
                    Text(
                      snippet,
                      style: theme.textTheme.bodyLarge?.copyWith(
                        height: 1.5,
                        color: tokens.colorScheme.mutedForeground,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          if (!failed && known)
            const ExcludeSemantics(child: MailMessageSkeleton(bodyLines: 4))
          else if (!failed)
            const MailThreadSkeleton(),
        ],
      ),
    );
  }

  bool _messageExpanded(Map<String, dynamic> message) =>
      _expandedMessages[message['id']] ??
      (!widget.thread || message['id'] == _messages.last['id']);

  /// "to me" when this mailbox received it, else "to Name", plus a count of
  /// the other recipients.
  String _recipientLabel(Map<String, dynamic> message) {
    final l10n = context.l10n;
    final rows = mailRows(
      message['recipients'],
    ).where((row) => const {'to', 'cc', 'bcc'}.contains(row['kind'])).toList();
    if (rows.isEmpty) return l10n.mailMessageDetails;
    final mailbox = widget.fromAddress.trim().toLowerCase();
    String address(Map<String, dynamic> row) =>
        (row['address'] as String? ?? '').trim().toLowerCase();
    final mine =
        mailbox.isNotEmpty && rows.any((row) => address(row) == mailbox);
    final first = rows.firstWhere(
      (row) => row['kind'] == 'to',
      orElse: () => rows.first,
    );
    final base = mine
        ? l10n.mailToMe
        : l10n.mailToRecipient(
            MailReaderIdentity.visibleName(
              first['address'] as String? ?? '',
              first['displayName'] as String?,
              _person(first['address'] as String?),
              l10n.mailMember,
            ),
          );
    return rows.length > 1 ? '$base +${rows.length - 1}' : base;
  }

  /// A folded message shows up to two lines of its text.
  String? _collapsedSnippet(Map<String, dynamic> message) {
    final raw =
        (message['snippet'] as String?) ??
        (message['bodyText'] as String?) ??
        '';
    final snippet = raw
        .substring(0, raw.length.clamp(0, 240))
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();
    return snippet.isEmpty ? null : snippet;
  }

  /// Reply, Reply all and Forward for one message of the conversation; the
  /// bar's Reply answers the newest.
  Future<void> _messageMenu(Map<String, dynamic> message) async {
    final l10n = context.l10n;
    final value = await showAppActionSheet<String>(
      context: context,
      useRootNavigator: true,
      title: _subjectText,
      actions: [
        AppSheetAction(
          label: l10n.mailReply,
          icon: Icons.reply_outlined,
          value: 'reply',
        ),
        AppSheetAction(
          label: l10n.mailReplyAll,
          icon: Icons.reply_all_outlined,
          value: 'reply_all',
        ),
        AppSheetAction(
          label: l10n.mailForward,
          icon: Icons.forward_outlined,
          value: 'forward',
        ),
      ],
    );
    if (!mounted || value == null) return;
    await _reply(
      message,
      all: value == 'reply_all',
      forward: value == 'forward',
    );
  }

  /// One message. A [flat] message runs edge to edge with a hairline above
  /// it; a wide reader shows rounded cards. Either way its body reaches the
  /// sides, so designed mail gets the full width.
  Widget _messageCard(Map<String, dynamic> message, {required bool flat}) {
    final tokens = AppTokens.of(context);
    final id = message['id'] as String;
    final expanded = _messageExpanded(message);
    final detailsOpen = expanded && _detailsOpen.contains(id);
    final foldable = widget.thread && _messages.length > 1;
    // The bar answers the newest message; an older one needs its own way in.
    final canReply =
        widget.canSend &&
        expanded &&
        !_busy &&
        foldable &&
        id != _messages.last['id'];
    final colors = tokens.colorScheme;
    final shown = {for (final label in _headerLabels) label['name']};
    final labels = [
      for (final label in visibleMailLabels(
        mailRows(message['labels']),
        widget.sourceFolder ?? 'inbox',
      ))
        if (label['name'] case final String name when !shown.contains(name))
          name,
    ];
    final hairline = colors.border.withValues(alpha: 0.6);
    return AnimatedContainer(
      key: ValueKey('mail-message-$id'),
      duration: const Duration(milliseconds: 180),
      curve: Curves.easeOutCubic,
      clipBehavior: flat ? Clip.none : Clip.antiAlias,
      margin: flat ? null : const EdgeInsets.only(bottom: AppSpacing.sm),
      decoration: flat
          ? BoxDecoration(
              border: Border(top: BorderSide(color: hairline)),
            )
          : BoxDecoration(
              color: colors.card,
              borderRadius: BorderRadius.circular(tokens.radiusXl + 4),
              border: Border.all(color: hairline),
              boxShadow: expanded ? tokens.depth.raised : AppElevation.none,
            ),
      padding: EdgeInsets.only(
        top: AppSpacing.sm,
        bottom: expanded ? AppSpacing.md : AppSpacing.sm,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.lg),
            child: MailMessageHeader(
              address: message['fromAddress'] as String? ?? '',
              name: message['fromName'] as String?,
              profile: _person(message['fromAddress'] as String?),
              date: mailMessageDate(message),
              recipients: _recipientLabel(message),
              snippet: expanded ? null : _collapsedSnippet(message) ?? '',
              labels: labels,
              detailsOpen: detailsOpen,
              onTap: foldable
                  ? () => _updateState(() => _expandedMessages[id] = !expanded)
                  : null,
              onToggleDetails: expanded
                  ? () => _updateState(() {
                      if (!_detailsOpen.remove(id)) _detailsOpen.add(id);
                    })
                  : null,
              onReply: canReply ? () => unawaited(_messageMenu(message)) : null,
            ),
          ),
          AnimatedSize(
            duration: const Duration(milliseconds: 180),
            curve: Curves.easeOutCubic,
            alignment: AlignmentDirectional.topStart,
            child: !expanded
                ? const SizedBox(width: double.infinity)
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (detailsOpen)
                        Container(
                          key: ValueKey('mail-details-$id'),
                          margin: const EdgeInsets.fromLTRB(
                            AppSpacing.lg,
                            AppSpacing.sm,
                            AppSpacing.lg,
                            0,
                          ),
                          padding: const EdgeInsets.fromLTRB(
                            AppSpacing.md,
                            AppSpacing.md,
                            AppSpacing.md,
                            0,
                          ),
                          decoration: BoxDecoration(
                            border: Border.all(color: colors.border),
                            borderRadius: tokens.borderRadiusMd,
                          ),
                          child: MailMessageDetails(
                            message: message,
                            people: _people,
                          ),
                        ),
                      const SizedBox(height: AppSpacing.sm),
                      MailMessageContent(
                        key: ValueKey(id),
                        repository: widget.repository,
                        workspaceId: widget.workspaceId,
                        mailboxId: widget.mailboxId,
                        message: message,
                        threadId: _id,
                        // The action bar's More holds these controls.
                        showControls: false,
                        renderedDocuments: widget.renderedDocuments,
                        imagesVisible: _showImages,
                        onImagesChanged: widget.notificationEntry
                            ? (_) => _toggleReaderImages()
                            : null,
                      ),
                    ],
                  ),
          ),
        ],
      ),
    );
  }
}
