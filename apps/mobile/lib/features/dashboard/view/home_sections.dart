part of 'dashboard_page.dart';

/// "Good afternoon, Phuc" over the date, in the title and muted body roles.
class _HomeGreeting extends StatelessWidget {
  const _HomeGreeting();

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final c = tokens.colorScheme;
    final l10n = context.l10n;
    final now = HomeWallClock.of(context);
    final name = _firstName(context);
    final greeting = switch (now.hour) {
      < 12 =>
        name == null
            ? l10n.homeGreetingMorning
            : l10n.homeGreetingMorningNamed(name),
      < 18 =>
        name == null
            ? l10n.homeGreetingAfternoon
            : l10n.homeGreetingAfternoonNamed(name),
      _ =>
        name == null
            ? l10n.homeGreetingEvening
            : l10n.homeGreetingEveningNamed(name),
    };
    final date = DateFormat.MMMMEEEEd(
      Localizations.localeOf(context).toLanguageTag(),
    ).format(now);
    return Semantics(
      header: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            greeting,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: tokens.typography.title.copyWith(color: c.foreground),
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            date,
            style: tokens.typography.bodySm.copyWith(color: c.mutedForeground),
          ),
        ],
      ),
    );
  }

  /// The first word of the first non-blank name: the profile's display or
  /// full name when the profile belongs to the signed-in person, then the
  /// sign-in metadata.
  static String? _firstName(BuildContext context) {
    final actor = context.select<AuthCubit?, String?>(
      (cubit) => cubit?.state.user?.id,
    );
    // Records compare by value, so unchanged names skip a rebuild.
    final profile = context.select<ShellProfileCubit?, (String?, String?)>(
      (cubit) => switch (cubit?.state.profile) {
        final profile? when actor != null && profile.id == actor => (
          profile.displayName,
          profile.fullName,
        ),
        _ => (null, null),
      },
    );
    final metadata = context.select<AuthCubit?, (Object?, Object?)>(
      (cubit) => (
        cubit?.state.user?.userMetadata?['display_name'],
        cubit?.state.user?.userMetadata?['full_name'],
      ),
    );
    for (final name in [profile.$1, profile.$2, metadata.$1, metadata.$2]) {
      if (name is! String) continue;
      final words = name.trim().split(RegExp(r'\s+'));
      if (words.first.isNotEmpty) return words.first;
    }
    return null;
  }
}

/// One line that hands its text to Mira's composer.
class _HomePrompt extends StatefulWidget {
  const _HomePrompt({required this.onSubmit});

  final ValueChanged<String> onSubmit;

  @override
  State<_HomePrompt> createState() => _HomePromptState();
}

class _HomePromptState extends State<_HomePrompt> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit() {
    final text = _controller.text.trim();
    if (text.isEmpty) return;
    _controller.clear();
    widget.onSubmit(text);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AppTextField(
      key: const ValueKey('home-mira-prompt'),
      controller: _controller,
      placeholder: l10n.assistantAskPlaceholder,
      leading: const Icon(LucideIcons.sparkles, size: 16),
      textInputAction: TextInputAction.send,
      onSubmitted: (_) => _submit(),
      trailing: ListenableBuilder(
        listenable: _controller,
        builder: (context, _) => AppIconButton(
          icon: const Icon(LucideIcons.arrowUp, size: 16),
          tooltip: l10n.assistantSendAction,
          variant: AppButtonVariant.primary,
          size: AppButtonSize.small,
          shape: AppButtonShape.circle,
          onPressed: _controller.text.trim().isEmpty ? null : _submit,
        ),
      ),
    );
  }
}

/// Up to five recent Mira chats, newest first.
class _HomeRecents extends StatelessWidget {
  const _HomeRecents({
    required this.chats,
    required this.failed,
    required this.onOpen,
    required this.onRetry,
  });

  /// Null while the first load runs.
  final List<AssistantChatRecord>? chats;
  final bool failed;
  final ValueChanged<AssistantChatRecord> onOpen;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final c = tokens.colorScheme;
    final l10n = context.l10n;
    final now = HomeWallClock.of(context);
    final chats = this.chats;
    final List<Widget> rows;
    if (failed) {
      rows = [
        AppGroupedRow(
          title: Text(l10n.homeSectionLoadFailed),
          trailing: AppButton.ghost(
            size: AppButtonSize.small,
            onPressed: onRetry,
            child: Text(l10n.commonRetry),
          ),
        ),
      ];
    } else if (chats == null) {
      rows = const [AppSkeletonRows(count: 3)];
    } else if (chats.isEmpty) {
      rows = [
        Padding(
          padding: const EdgeInsets.all(AppLayout.rowHorizontalPadding),
          child: Text(
            l10n.assistantHistoryEmpty,
            style: tokens.typography.bodySm.copyWith(color: c.mutedForeground),
          ),
        ),
      ];
    } else {
      rows = [
        for (final chat in chats)
          AppGroupedRow(
            key: ValueKey('home-recent-${chat.id}'),
            leading: const AppIconTile(icon: LucideIcons.messageSquare),
            title: Text(
              chat.title?.trim().isNotEmpty ?? false
                  ? chat.title!.trim()
                  : l10n.assistantUntitledChat,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            trailing: switch (chat.updatedAt ?? chat.createdAt) {
              final at? => Text(
                formatAppRelativeTime(context, at, now: now),
                style: tokens.typography.caption.copyWith(
                  color: c.mutedForeground,
                ),
              ),
              null => null,
            },
            onTap: () => onOpen(chat),
          ),
      ];
    }
    return AppGroupedSection(
      caption: l10n.assistantHistoryTitle,
      children: rows,
    );
  }
}

class _WorkspaceUnavailable extends StatelessWidget {
  const _WorkspaceUnavailable({required this.state});

  final WorkspaceState state;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final isError = state.status == WorkspaceStatus.error;
    return shad.Scaffold(
      child: AppPageBody(
        kind: AppPageKind.root,
        topInset: floatingShellHeaderInset(context),
        child: AppStateMessage(
          icon: isError ? LucideIcons.cloudOff : LucideIcons.layers,
          tone: isError ? AppTone.destructive : AppTone.neutral,
          title: isError
              ? l10n.commonSomethingWentWrong
              : l10n.workspaceSelectEmpty,
          message: isError ? l10n.homeSectionLoadFailed : null,
          actionLabel: isError ? l10n.commonRetry : l10n.workspaceSelectTitle,
          onAction: isError
              ? () => context.read<WorkspaceCubit>().loadWorkspaces(
                  forceRefresh: true,
                )
              : () => showWorkspacePickerSheet(context),
        ),
      ),
    );
  }
}
