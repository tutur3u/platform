part of 'crm_page.dart';

extension _CrmPageActions on _CrmPageState {
  Future<void> _showUserSheet({CrmUser? user}) async {
    final result = await _showOwnedSheet<bool>(
      context: context,
      builder: (context) => _UserFormSheet(
        wsId: _wsId!,
        repository: _repository,
        initialUser: user,
        canEditPrivateProfile: user == null
            ? _workspacePermissions.containsPermission(
                'view_users_private_info',
              )
            : (_userPermissions?.hasPrivateInfo ?? false),
        canEdit: user == null ? _canCreateUsers : _canUpdateUsers,
        onSubmit: (payload) async {
          if (!mounted) throw StateError('CRM session changed');
          if (user == null) {
            await _repository.createUser(_wsId!, payload);
          } else {
            await _repository.updateUser(_wsId!, user.id, payload);
          }
        },
      ),
    );

    if (result == true && mounted) {
      await _loadInitial();
    }
  }

  Future<void> _deleteUser(CrmUser user) async {
    final confirmed = await _showOwnedDialog<bool>(
      context: context,
      builder: (context) => AppDialog(
        title: context.l10n.commonDelete,
        content: Text(context.l10n.crmDeleteUserConfirm),
        actions: [
          AppButton.ghost(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(context.l10n.commonCancel),
          ),
          AppButton.primary(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(context.l10n.commonDelete),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    try {
      await _repository.deleteUser(_wsId!, user.id);
      if (!mounted) return;
      _toast(context.l10n.crmDeleteUserSuccess);
      await _loadInitial();
    } on ApiException catch (error) {
      if (!mounted) return;
      _toast(error.message, destructive: true);
    }
  }

  Future<void> _showFeedbackSheet(CrmUser user) async {
    await _showOwnedSheet<void>(
      context: context,
      builder: (context) => FractionallySizedBox(
        heightFactor: 0.88,
        child: _FeedbackSheet(
          wsId: _wsId!,
          user: user,
          groups: _groups,
          repository: _repository,
          canManageFeedbacks: _canManageFeedbacks,
        ),
      ),
    );
  }

  Future<void> _unlinkContactAccount(
    CrmUser contact,
    CrmLinkedUser account,
  ) async {
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: context.l10n.crmContactAccountUnlink,
      message: context.l10n.crmContactAccountUnlinkConfirm,
      confirmLabel: context.l10n.crmContactAccountUnlink,
      cancelLabel: context.l10n.commonCancel,
      destructive: true,
    );
    if (!confirmed || !mounted) return;

    try {
      await _repository.unlinkContactAccount(
        widget.workspaceId,
        contact.id,
        account.id,
      );
      if (mounted) await _loadInitial();
    } on ApiException catch (error) {
      if (mounted) _toast(error.message, destructive: true);
    }
  }

  Future<void> _showContactAccountInvitation(CrmUser contact) =>
      _showOwnedSheet<void>(
        context: context,
        builder: (context) => ContactAccountInvitation(
          loadAccounts: () =>
              _repository.getContactAccountChoices(widget.workspaceId),
          createInvitation: (accountId) =>
              _repository.inviteToContactAccountLink(
                widget.workspaceId,
                contact.id,
                accountId,
              ),
          revokeInvitation: () => _repository.revokeContactAccountLink(
            widget.workspaceId,
            contact.id,
          ),
          shareInvitation: (link, position) async {
            if (!mounted) return;
            await SharePlus.instance.share(
              ShareParams(uri: link, sharePositionOrigin: position),
            );
          },
        ),
      );

  Future<void> _showDuplicateSheet() async {
    final wsId = _wsId;
    if (wsId == null) return;

    try {
      final result = await _repository.detectDuplicates(wsId);
      if (!mounted) return;
      await _showOwnedSheet<void>(
        context: context,
        builder: (context) => FractionallySizedBox(
          heightFactor: 0.88,
          child: ContactMergeSheet(
            result: result,
            confirmBulkMerge: (count) async {
              final confirmed = await _showOwnedDialog<bool>(
                context: this.context,
                builder: (dialogContext) {
                  final l10n = dialogContext.l10n;
                  return AppDialog(
                    title: l10n.crmBulkMerge,
                    content: Text(l10n.crmBulkMergeConfirm(count)),
                    actions: [
                      AppButton.ghost(
                        onPressed: () => Navigator.of(dialogContext).pop(false),
                        child: Text(l10n.commonCancel),
                      ),
                      AppButton.destructive(
                        onPressed: () => Navigator.of(dialogContext).pop(true),
                        child: Text(l10n.crmBulkMerge),
                      ),
                    ],
                  );
                },
              );
              return confirmed ?? false;
            },
            onMerge: (sourceId, targetId) => _repository.mergeUsers(
              wsId,
              sourceId: sourceId,
              targetId: targetId,
            ),
          ),
        ),
      );
      if (!mounted) return;
      await _loadInitial();
    } on ApiException catch (error) {
      if (!mounted) return;
      _toast(error.message, destructive: true);
    }
  }

  Future<void> _showUsersFilterSheet() async {
    final result = await _showOwnedSheet<Map<String, dynamic>>(
      context: context,
      builder: (context) => _UsersFilterSheet(
        groups: _groups,
        status: _status,
        linkStatus: _linkStatus,
        requireAttention: _requireAttention,
        groupMembership: _groupMembership,
        includedGroups: _includedGroups,
        excludedGroups: _excludedGroups,
      ),
    );
    if (result == null || !mounted) return;

    _updateState(() {
      _status = result['status'] as String;
      _linkStatus = result['linkStatus'] as String;
      _requireAttention = result['requireAttention'] as String;
      _groupMembership = result['groupMembership'] as String;
      _includedGroups = (result['includedGroups'] as List<dynamic>)
          .cast<String>();
      _excludedGroups = (result['excludedGroups'] as List<dynamic>)
          .cast<String>();
    });
    await _loadInitial();
  }

  Future<void> _showAuditFilterSheet() async {
    final result = await _showOwnedSheet<Map<String, dynamic>>(
      context: context,
      builder: (context) => _AuditFilterSheet(
        range: _auditRange,
        eventKind: _auditEventKind,
        source: _auditSource,
        affectedUserQuery: _affectedUserQuery,
        actorQuery: _actorQuery,
      ),
    );
    if (result == null || !mounted) return;
    _updateState(() {
      _auditRange = result['range'] as DateTimeRange;
      _auditEventKind = result['eventKind'] as String;
      _auditSource = result['source'] as String;
      _affectedUserQuery = result['affectedUserQuery'] as String;
      _actorQuery = result['actorQuery'] as String;
    });
    await _loadInitial();
  }

  Future<void> _showCrmToolsSheet() async {
    final l10n = context.l10n;
    final action = await _showOwnedSheet<String>(
      context: context,
      builder: (context) => AppActionSheet<String>(
        title: l10n.appsHubMoreTools,
        actions: [
          if (_canCreateUsers)
            AppSheetAction(
              label: l10n.crmImportUsers,
              value: 'import',
              icon: LucideIcons.upload,
            ),
          if (_canViewUsers)
            AppSheetAction(
              label: l10n.crmExportUsers,
              value: 'export',
              icon: LucideIcons.download,
            ),
          if (_canViewUsers &&
              _workspacePermissions.containsPermission('delete_users') &&
              _workspacePermissions.containsPermission('update_users'))
            AppSheetAction(
              label: l10n.crmDetectDuplicates,
              value: 'duplicates',
              icon: LucideIcons.gitMerge,
            ),
          AppSheetAction(
            label: l10n.contactsSections,
            value: 'sections',
            icon: LucideIcons.layoutGrid,
          ),
        ],
      ),
    );

    if (!mounted || action == null) return;

    switch (action) {
      case 'import':
        await _importUsers();
      case 'export':
        await _exportUsers();
      case 'duplicates':
        await _showDuplicateSheet();
      case 'sections':
        await _showSectionsSheet();
    }
  }

  Future<void> _showSectionsSheet() async {
    final l10n = context.l10n;
    final section = await _showOwnedSheet<_ContactSection>(
      context: context,
      builder: (context) => AppActionSheet<_ContactSection>(
        title: l10n.contactsSections,
        actions: [
          for (final item in _ContactSection.values)
            AppSheetAction(
              label: _sectionTitleFor(l10n, item),
              value: item,
              icon: LucideIcons.contact,
            ),
        ],
      ),
    );
    if (!mounted || section == null) return;
    await _openSection(section);
  }

  String _sectionTitleFor(AppLocalizations l10n, _ContactSection section) {
    return switch (section) {
      _ContactSection.reports => l10n.contactsReports,
      _ContactSection.attendance => l10n.contactsWorkspaceAttendance,
      _ContactSection.approvals => l10n.contactsApprovals,
      _ContactSection.guestLeads => l10n.contactsGuestLeads,
      _ContactSection.tutoring => l10n.contactsTutoring,
      _ContactSection.metrics => l10n.contactsMetrics,
      _ContactSection.structure => l10n.contactsStructure,
      _ContactSection.announcements => l10n.contactsAnnouncements,
      _ContactSection.workforce => l10n.contactsWorkforce,
    };
  }

  Future<void> _showAttendance(CrmSession session) async {
    final wsId = _wsId;
    final date = contactSessionDate(session);
    if (wsId == null || date == null) return;
    try {
      final members = await _repository.getGroupMembers(wsId, session.groupId);
      final marks = await _repository.getAttendance(
        wsId,
        session.groupId,
        date: date,
        sessionId: session.id,
      );
      if (!mounted) return;
      final marksByUser = {
        for (final mark in marks)
          if (mark.sessionId == null) mark.userId: mark,
        for (final mark in marks)
          if (mark.sessionId == session.id) mark.userId: mark,
      };
      final initial = marksByUser.map((id, mark) => MapEntry(id, mark.status));
      final saved = await _showOwnedSheet<bool>(
        context: context,
        builder: (context) => ContactAttendanceSheet(
          title: session.label,
          members: members,
          canEdit: _canCheckAttendance,
          initialStatus: initial,
          onSave: (statusByUser) async {
            final payload = contactAttendanceChanges(
              date: date,
              initial: marksByUser,
              current: statusByUser,
              sessionId: session.id,
            );
            if (payload.isNotEmpty) {
              await _repository.saveAttendance(wsId, session.groupId, payload);
            }
          },
        ),
      );
      if (saved == true && mounted) {
        _toast(context.l10n.contactsAttendanceSaved);
      }
    } on ApiException catch (error) {
      if (!mounted) return;
      _toast(error.message, destructive: true);
    }
  }

  /// Read only when a date of [group] depends on it. Without an answer the
  /// dates show in Vietnam time, and the editor does not save untouched dates.
  Future<String?> _classTimezone(String? wsId, CrmGroup? group) async {
    if (wsId == null ||
        !needsClassTimezone(group?.startingDate) &&
            !needsClassTimezone(group?.endingDate)) {
      return null;
    }
    try {
      return await _repository.getWorkspaceTimezone(wsId);
    } on ApiException {
      return null;
    }
  }

  Future<void> _showGroupEditor({CrmGroup? group}) async {
    final timezone = await _classTimezone(_wsId, group);
    if (!mounted) return;
    final saved = await _showOwnedSheet<bool>(
      context: context,
      builder: (context) => ContactGroupEditor(
        group: group,
        timezone: timezone,
        onSubmit: (payload) {
          final wsId = _wsId;
          if (wsId == null) return Future<void>.value();
          if (group == null) return _repository.createGroup(wsId, payload);
          return _repository.updateGroup(wsId, group.id, payload);
        },
      ),
    );
    if (saved == true && mounted) await _loadInitial();
  }

  Future<void> _showTagEditor({CrmGroupTag? tag}) async {
    final saved = await _showOwnedSheet<bool>(
      context: context,
      builder: (context) => ContactTagEditor(
        groups: _groups,
        tag: tag,
        onSubmit: ({required color, required groupIds, required name}) {
          final wsId = _wsId;
          if (wsId == null) return Future<void>.value();
          if (tag == null) {
            return _repository.createGroupTag(
              wsId,
              name: name,
              color: color,
              groupIds: groupIds,
            );
          }
          return _repository.updateGroupTag(
            wsId,
            tagId: tag.id,
            name: name,
            color: color,
            previousGroupIds: tag.groupIds,
            groupIds: groupIds,
          );
        },
      ),
    );
    if (saved == true && mounted) await _loadInitial();
  }

  bool get _canViewGroupPosts =>
      _workspacePermissions.containsPermission('view_user_groups_posts');

  Future<void> _showGroupPosts(CrmGroup group) async {
    final workspaceId = widget.workspaceId;
    final actorId = widget.actorId;
    bool canView() =>
        mounted &&
        _alive.value &&
        widget.workspaceId == workspaceId &&
        widget.actorId == actorId &&
        _canViewGroupPosts;
    if (!canView()) return;
    await _showOwnedSheet<void>(
      context: context,
      builder: (context) => ContactGroupPosts(
        workspaceId: workspaceId,
        group: group,
        repository: _repository,
        canView: canView,
        canEdit: () =>
            canView() &&
            _workspacePermissions.containsPermission(
              'update_user_groups_posts',
            ),
      ),
    );
  }

  Future<void> _showGroupActions(CrmGroup group) async {
    final l10n = context.l10n;
    final action = await _showOwnedSheet<String>(
      context: context,
      builder: (context) => AppActionSheet<String>(
        title: group.name,
        actions: [
          AppSheetAction(
            label: l10n.contactsPeople,
            value: 'people',
            icon: LucideIcons.contact,
          ),
          AppSheetAction(
            label: l10n.crmGroupMembers,
            value: 'members',
            icon: LucideIcons.users,
          ),
          if (_canViewGroupPosts)
            AppSheetAction(
              label: l10n.crmGroupPosts,
              value: 'posts',
              icon: LucideIcons.fileText,
            ),
          if (_canUpdateGroups)
            AppSheetAction(
              label: l10n.commonEdit,
              value: 'edit',
              icon: LucideIcons.pencil,
            ),
          if (_canDeleteGroups)
            AppSheetAction(
              label: l10n.commonDelete,
              value: 'delete',
              icon: LucideIcons.trash2,
              destructive: true,
            ),
        ],
      ),
    );
    if (!mounted || action == null) return;
    switch (action) {
      case 'people':
        _filterByGroups([group.id]);
      case 'members':
        await _showOwnedSheet<void>(
          context: context,
          builder: (context) => ContactGroupMembers(
            workspaceId: widget.workspaceId,
            group: group,
            repository: _repository,
            canManage: _canUpdateGroups,
            canSearch: _canViewUsers,
            confirmRemoval: (member) async {
              final confirmed = await _showOwnedDialog<bool>(
                context: context,
                builder: (dialogContext) => AppDialog(
                  title: l10n.crmRemoveGroupMember,
                  content: Text(l10n.crmRemoveGroupMemberConfirm(member.label)),
                  actions: [
                    AppButton.ghost(
                      onPressed: () => Navigator.of(dialogContext).pop(false),
                      child: Text(l10n.commonCancel),
                    ),
                    AppButton.destructive(
                      onPressed: () => Navigator.of(dialogContext).pop(true),
                      child: Text(l10n.crmRemoveGroupMember),
                    ),
                  ],
                ),
              );
              return confirmed ?? false;
            },
          ),
        );
      case 'posts':
        await _showGroupPosts(group);
      case 'edit':
        await _showGroupEditor(group: group);
      case 'delete':
        await _deleteGroup(group);
    }
  }

  Future<void> _showTagActions(CrmGroupTag tag) async {
    final l10n = context.l10n;
    final action = await _showOwnedSheet<String>(
      context: context,
      builder: (context) => AppActionSheet<String>(
        title: tag.name,
        actions: [
          if (tag.groupIds.isNotEmpty)
            AppSheetAction(
              label: l10n.contactsPeople,
              value: 'people',
              icon: LucideIcons.contact,
            ),
          if (_canUpdateGroups)
            AppSheetAction(
              label: l10n.commonEdit,
              value: 'edit',
              icon: LucideIcons.pencil,
            ),
          if (_canDeleteGroups)
            AppSheetAction(
              label: l10n.commonDelete,
              value: 'delete',
              icon: LucideIcons.trash2,
              destructive: true,
            ),
        ],
      ),
    );
    if (!mounted || action == null) return;
    switch (action) {
      case 'people':
        _filterByGroups(tag.groupIds);
      case 'edit':
        await _showTagEditor(tag: tag);
      case 'delete':
        await _deleteGroupTag(tag);
    }
  }

  Future<void> _deleteGroup(CrmGroup group) async {
    final confirmed = await _confirmDelete(
      context.l10n.contactsDeleteGroupConfirm,
    );
    if (confirmed != true || !mounted || _wsId == null) return;
    try {
      await _repository.deleteGroup(_wsId!, group.id);
      if (!mounted) return;
      _toast(context.l10n.contactsSaved);
      await _loadInitial();
    } on ApiException catch (error) {
      if (!mounted) return;
      _toast(error.message, destructive: true);
    }
  }

  Future<void> _deleteGroupTag(CrmGroupTag tag) async {
    final confirmed = await _confirmDelete(
      context.l10n.contactsDeleteTagConfirm,
    );
    if (confirmed != true || !mounted || _wsId == null) return;
    try {
      await _repository.deleteGroupTag(_wsId!, tag.id);
      if (!mounted) return;
      _toast(context.l10n.contactsSaved);
      await _loadInitial();
    } on ApiException catch (error) {
      if (!mounted) return;
      _toast(error.message, destructive: true);
    }
  }

  Future<bool?> _confirmDelete(String message) {
    return _showOwnedDialog<bool>(
      context: context,
      builder: (context) => AppDialog(
        title: context.l10n.commonDelete,
        content: Text(message),
        actions: [
          AppButton.ghost(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(context.l10n.commonCancel),
          ),
          AppButton.primary(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(context.l10n.commonDelete),
          ),
        ],
      ),
    );
  }

  Future<void> _showContactActions(CrmUser user) async {
    final l10n = context.l10n;
    final action = await _showOwnedSheet<String>(
      context: context,
      builder: (context) => AppActionSheet<String>(
        title: contactPrimaryNameFor(user),
        actions: [
          if (_canUpdateUsers)
            AppSheetAction(
              label: l10n.commonEdit,
              value: 'edit',
              icon: LucideIcons.pencil,
            ),
          if (_canViewFeedbacks)
            AppSheetAction(
              label: l10n.crmFeedbackAction,
              value: 'feedback',
              icon: LucideIcons.messageCircle,
            ),
          if (_canDeleteUsers)
            AppSheetAction(
              label: l10n.commonDelete,
              value: 'delete',
              icon: LucideIcons.trash2,
              destructive: true,
            ),
        ],
      ),
    );
    if (!mounted || action == null) return;
    switch (action) {
      case 'edit':
        await _showUserSheet(user: user);
      case 'feedback':
        await _showFeedbackSheet(user);
      case 'delete':
        await _deleteUser(user);
    }
  }

  void _toast(String message, {bool destructive = false}) {
    if (!mounted) return;
    showAppToast(
      context,
      message: message,
      variant: destructive
          ? AppAlertVariant.destructive
          : AppAlertVariant.neutral,
    );
  }
}
