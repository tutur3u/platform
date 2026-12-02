part of 'assistant_page.dart';

extension _AssistantPageLayout on _AssistantPageState {
  Widget _buildPage(BuildContext context) {
    return MultiBlocProvider(
      providers: [
        BlocProvider.value(value: _shellCubit),
        BlocProvider.value(value: _chatCubit),
        BlocProvider.value(value: _localCubit),
        BlocProvider.value(value: _liveCubit),
        BlocProvider.value(value: _liveEligibilityCubit),
      ],
      child: BlocBuilder<WorkspaceCubit, WorkspaceState>(
        key: const ValueKey('assistant-workspace-content'),
        builder: (context, workspaceState) {
          final currentWorkspace = _workspaceOf(workspaceState);
          if (currentWorkspace == null) {
            if (workspaceState.status == WorkspaceStatus.initial ||
                workspaceState.status == WorkspaceStatus.loading) {
              return const AppScaffold(
                child: Center(child: NovaLoadingIndicator()),
              );
            }
            return AppScaffold(
              child: Center(child: Text(context.l10n.assistantSelectWorkspace)),
            );
          }

          _syncWorkspace(currentWorkspace);

          return MultiBlocListener(
            listeners: [
              // Each workspace emission retires the previous scope as it
              // arrives, so a quick switch away and back still fences replies
              // even when no frame runs in between.
              BlocListener<WorkspaceCubit, WorkspaceState>(
                listenWhen: (previous, current) =>
                    _workspaceOf(previous)?.id != _workspaceOf(current)?.id,
                listener: (_, state) {
                  if (_workspaceOf(state) case final workspace?) {
                    _syncWorkspace(workspace);
                  }
                },
              ),
              BlocListener<AuthCubit, AuthState>(
                listenWhen: (previous, current) =>
                    previous.user?.id != current.user?.id ||
                    previous.status != current.status,
                listener: (_, _) {
                  _resetLocalActor();
                  unawaited(_voiceCapture.cancel());
                },
              ),
              BlocListener<
                AssistantVoiceCaptureCubit,
                AssistantVoiceCaptureState
              >(
                bloc: _voiceCapture,
                listenWhen: (previous, current) =>
                    current.error != null && previous.error != current.error,
                listener: (_, state) => _showInlineNotice(
                  state.error == AssistantVoiceCaptureError.permission
                      ? context.l10n.voicePermission
                      : context.l10n.voiceRecordingError,
                ),
              ),
              BlocListener<AssistantChromeCubit, AssistantChromeState>(
                listenWhen: (previous, current) =>
                    previous.isLiveMode != current.isLiveMode,
                listener: (_, state) {
                  _liveHaptics.onLiveModeChanged(isLiveMode: state.isLiveMode);
                  if (state.isLiveMode) unawaited(_voiceCapture.cancel());
                },
              ),
              BlocListener<AssistantLocalChatCubit, AssistantLocalChatState>(
                listenWhen: (previous, current) =>
                    previous.chat.messages != current.chat.messages,
                listener: (_, _) => _transcriptFollower.followUpdate(),
              ),
              BlocListener<AssistantChatCubit, AssistantChatState>(
                listenWhen: (previous, current) =>
                    previous.messages != current.messages ||
                    previous.history.length != current.history.length,
                listener: (context, state) {
                  if (!_hasTranscript(state, _liveCubit.state)) {
                    _scheduleScrollToTop();
                    return;
                  }
                  _transcriptFollower.followUpdate();
                },
              ),
              BlocListener<AssistantChatCubit, AssistantChatState>(
                listenWhen: (previous, current) =>
                    previous.status != AssistantChatStatus.error &&
                    current.status == AssistantChatStatus.error,
                listener: (_, state) {
                  final failure = classifyAssistantReplyFailure(
                    error: state.error,
                    diagnostics: state.diagnostics,
                  );
                  if (!assistantReplyFailureIsDenial(failure)) return;
                  if (_inputController.text.trim().isNotEmpty) return;
                  // Only the refused send's own typed message is a draft to
                  // restore; a voice note's prompt never is.
                  final failed = _chatCubit.failedRequestId;
                  if (failed == null || _chatCubit.isVoiceNote(failed)) return;
                  final lastUser = state.messages
                      .where(
                        (message) =>
                            message.role == 'user' &&
                            (message.clientRequestId == failed ||
                                message.id == failed),
                      )
                      .lastOrNull;
                  if (lastUser == null) return;
                  final prompt = lastUser.parts
                      .where((part) => part.type == 'text')
                      .map((part) => part.text ?? '')
                      .join('\n\n')
                      .trim();
                  if (prompt.isEmpty) return;
                  _inputController.value = TextEditingValue(
                    text: prompt,
                    selection: TextSelection.collapsed(offset: prompt.length),
                  );
                },
              ),
              BlocListener<AssistantChatCubit, AssistantChatState>(
                listenWhen: (previous, current) =>
                    _activeConversationKey(previous) !=
                    _activeConversationKey(current),
                listener: (context, state) {
                  _transcriptFollower.resume();
                  _dismissComposerInput();
                },
              ),
              BlocListener<AssistantLiveCubit, AssistantLiveState>(
                listener: (context, state) => _liveHaptics.observe(
                  state,
                  scope: (
                    _currentActor(),
                    _voiceActorScopeEpoch,
                    _shellCubit.state.workspace?.id,
                  ),
                  isActive:
                      mounted &&
                      _appIsForeground &&
                      WidgetsBinding.instance.lifecycleState ==
                          AppLifecycleState.resumed &&
                      (TickerMode.valuesOf(context).enabled ||
                          _isLiveCallPresented) &&
                      context.read<AssistantChromeCubit>().state.isLiveMode &&
                      _currentActor() != null &&
                      _shellCubit.state.workspace?.id == state.workspaceId,
                ),
              ),
              BlocListener<AssistantLiveCubit, AssistantLiveState>(
                listenWhen: (previous, current) =>
                    previous.userDraft != current.userDraft ||
                    previous.userTranscript != current.userTranscript ||
                    previous.assistantDraft != current.assistantDraft ||
                    previous.assistantTranscript !=
                        current.assistantTranscript ||
                    previous.assistantParts != current.assistantParts ||
                    previous.status != current.status,
                listener: (context, state) {
                  if (!_hasTranscript(_chatCubit.state, state)) {
                    _scheduleScrollToTop();
                    return;
                  }
                  _transcriptFollower.followUpdate();
                },
              ),
              BlocListener<AssistantChromeCubit, AssistantChromeState>(
                listenWhen: (previous, current) =>
                    previous.isFullscreen != current.isFullscreen,
                listener: (context, chromeState) {
                  if (_shellCubit.state.isImmersive !=
                      chromeState.isFullscreen) {
                    _shellCubit.setImmersiveMode(chromeState.isFullscreen);
                  }
                },
              ),
              BlocListener<AssistantShellCubit, AssistantShellState>(
                listenWhen: (previous, current) =>
                    previous.isImmersive != current.isImmersive,
                listener: (context, shellState) {
                  final chromeCubit = context.read<AssistantChromeCubit>();
                  if (chromeCubit.state.isFullscreen !=
                      shellState.isImmersive) {
                    chromeCubit.setFullscreen(value: shellState.isImmersive);
                  }
                },
              ),
            ],
            child: BlocBuilder<AssistantShellCubit, AssistantShellState>(
              builder: (context, shellState) {
                return BlocBuilder<AssistantChatCubit, AssistantChatState>(
                  builder: (context, remoteChatState) {
                    final local = context
                        .watch<AssistantLocalChatCubit>()
                        .state;
                    final localLane = local.local || local.blocked;
                    final headerHeight = assistantHeaderContentHeight(
                      context,
                      location: Routes.assistant,
                    );
                    final chatState = localLane ? local.chat : remoteChatState;
                    return BlocBuilder<AssistantLiveCubit, AssistantLiveState>(
                      builder: (context, remoteLiveState) {
                        final liveState = localLane
                            ? const AssistantLiveState()
                            : remoteLiveState;
                        final chrome = context
                            .watch<AssistantChromeCubit>()
                            .state;
                        final isFullscreen = chrome.isFullscreen;
                        // Pending preferences block sends and retained content.
                        // Preserve the requested dock presentation.
                        final isLiveMode = chrome.isLiveMode && !local.local;
                        final liveCameraController =
                            _liveCubit.cameraController;
                        final isVisibleLiveSession = _isVisibleLiveSession(
                          chatState,
                          liveState,
                        );
                        final hasTranscript = _hasTranscript(
                          chatState,
                          liveState,
                        );
                        final showTranscript =
                            hasTranscript ||
                            chatState.isBusy ||
                            chatState.status == AssistantChatStatus.error;
                        bool onTranscriptNotification(
                          Notification notification,
                        ) {
                          if (notification is ScrollNotification) {
                            return _transcriptFollower.observeNotification(
                              notification,
                            );
                          }
                          if (notification is ScrollMetricsNotification &&
                              hasTranscript) {
                            _transcriptFollower.followUpdate();
                          }
                          return false;
                        }

                        context.watch<AssistantLiveEligibilityCubit>();
                        final hasLiveAccess =
                            !localLane && _hasLiveAccess(shellState);
                        final isPersonalWorkspace = currentWorkspace.personal;
                        const scrollDismissBehavior =
                            ScrollViewKeyboardDismissBehavior.onDrag;
                        final messageActionsCurrent = _messageActionScope(
                          chatState,
                        );
                        Future<void> removeComposerAttachment(
                          String attachmentId,
                        ) {
                          return _chatCubit.removeComposerAttachment(
                            wsId: currentWorkspace.id,
                            attachmentId: attachmentId,
                          );
                        }

                        Future<void> retryComposerAttachment(
                          String attachmentId,
                        ) async {
                          // Captured before the await: an actor or workspace
                          // change meanwhile must not upload into the new one.
                          final guard = _remoteGuard(currentWorkspace.id);
                          final scopeVersion =
                              _chatCubit.attachmentScopeVersion;
                          if (!guard.current) return;
                          final timezone = await getCurrentTimezoneIdentifier();
                          if (!mounted || !guard.current) return;
                          await _chatCubit.retryComposerAttachment(
                            wsId: currentWorkspace.id,
                            attachmentId: attachmentId,
                            modelId: _shellCubit.state.selectedModel.value,
                            timezone: timezone,
                            expectedWorkspaceVersion: scopeVersion,
                            isCurrentActor: () => guard.current,
                          );
                        }

                        final liveUiState = deriveAssistantLiveUiState(
                          shellState: shellState,
                          liveState: liveState,
                          isEligible: hasLiveAccess,
                          isVisibleLiveSession: isVisibleLiveSession,
                          showBlockedReason: false,
                        );
                        final showLiveStrip =
                            !isLiveMode && liveUiState.showExpandedStageCard;
                        _maybeResetEmptyStateScroll(
                          workspaceId: currentWorkspace.id,
                          chatId: chatState.chat?.id ?? chatState.storedChatId,
                          hasTranscript: hasTranscript,
                          showLiveStrip: showLiveStrip || isLiveMode,
                        );
                        Widget page(bool sidebarShown) {
                          final recent = localLane || sidebarShown
                              ? null
                              : _recentConversations(
                                  currentWorkspace.id,
                                  remoteChatState,
                                );
                          return AppScaffold(
                            child: SafeArea(
                              top: false,
                              bottom: false,
                              // The thread is a full-width scrollable; its
                              // content is centred by the root page insets.
                              child: GestureDetector(
                                behavior: HitTestBehavior.translucent,
                                onTap: _dismissKeyboard,
                                child: Stack(
                                  children: [
                                    if (isLiveMode)
                                      _buildLiveModeView(
                                        currentWorkspace.id,
                                        chatState,
                                        liveState,
                                        liveUiState,
                                        shellState,
                                        liveCameraController,
                                      )
                                    else ...[
                                      Stack(
                                        children: [
                                          NotificationListener<Notification>(
                                            onNotification:
                                                onTranscriptNotification,
                                            // A resting finger pauses follow.
                                            child: Listener(
                                              onPointerDown: (_) =>
                                                  _transcriptFollower
                                                      .pointerDown(),
                                              onPointerUp: (_) =>
                                                  _transcriptFollower
                                                      .pointerUp(),
                                              onPointerCancel: (_) =>
                                                  _transcriptFollower
                                                      .pointerUp(),
                                              child: CustomScrollView(
                                                controller: _scrollController,
                                                keyboardDismissBehavior:
                                                    scrollDismissBehavior,
                                                physics: _AssistantPageState
                                                    ._assistantScrollPhysics,
                                                slivers: [
                                                  _threadPage(
                                                    headerHeight: headerHeight,
                                                    wsId: currentWorkspace.id,
                                                    chatState: chatState,
                                                    liveState: liveState,
                                                    shellState: shellState,
                                                    camera:
                                                        liveCameraController,
                                                    showLiveStrip:
                                                        showLiveStrip,
                                                    showTranscript:
                                                        showTranscript,
                                                    recent: recent,
                                                  ),
                                                ],
                                              ),
                                            ),
                                          ),
                                          if (!localLane &&
                                              _showCreationBanner(
                                                remoteChatState,
                                                currentWorkspace.id,
                                              ))
                                            Positioned(
                                              top:
                                                  floatingShellHeaderInset(
                                                    context,
                                                    minimumContentHeight:
                                                        headerHeight,
                                                  ) +
                                                  8,
                                              left: 16,
                                              right: 16,
                                              child: _creationBanner(
                                                context,
                                                currentWorkspace.id,
                                              ),
                                            ),
                                          if (chatState.status ==
                                              AssistantChatStatus.restoring)
                                            Positioned(
                                              top:
                                                  floatingShellHeaderInset(
                                                    context,
                                                    minimumContentHeight:
                                                        headerHeight,
                                                  ) +
                                                  12,
                                              left: 0,
                                              right: 0,
                                              child: const NovaLoadingIndicator(
                                                size: 20,
                                              ),
                                            ),
                                        ],
                                      ),
                                      // Under the scroll-to-bottom button,
                                      // which stays fully visible above it.
                                      _composerScrim(context),
                                      if (hasTranscript)
                                        AssistantScrollToBottomOverlay(
                                          bottomClearance:
                                              _composerReservedSpace(context),
                                          composerVisible: true,
                                          composerHeight: _composerHeight,
                                          isFullscreen: isFullscreen,
                                          navigationExpanded:
                                              chrome.navigationExpanded,
                                          visible: _showScrollToBottomFab,
                                          onPressed:
                                              _handleScrollToBottomPressed,
                                        ),
                                    ],
                                    if (isLiveMode)
                                      _buildLiveDock(
                                        wsId: currentWorkspace.id,
                                        chatState: chatState,
                                        liveState: liveState,
                                        chrome: chrome,
                                      )
                                    else
                                      _buildComposer(
                                        context: context,
                                        wsId: currentWorkspace.id,
                                        chatState: chatState,
                                        liveState: liveState,
                                        liveUiState: liveUiState,
                                        shellState: shellState,
                                        local: local,
                                        isPersonalWorkspace:
                                            isPersonalWorkspace,
                                        localLane: localLane,
                                        chrome: chrome,
                                        messageActionsCurrent:
                                            messageActionsCurrent,
                                        removeComposerAttachment:
                                            removeComposerAttachment,
                                        retryComposerAttachment:
                                            retryComposerAttachment,
                                      ),
                                    _localHeader(shellState, local),
                                    ShellChromeActions(
                                      ownerId: 'assistant-root',
                                      locations: const {Routes.assistant},
                                      actions: _buildChromeActions(
                                        context,
                                        wsId: currentWorkspace.id,
                                        shellState: shellState,
                                        chatState: chatState,
                                        liveState: liveState,
                                        isLiveMode: isLiveMode,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          );
                        }

                        return _historySplit(
                          hidden: isLiveMode || localLane,
                          sidebar: () => _buildHistorySidebar(
                            wsId: currentWorkspace.id,
                            chatState: remoteChatState,
                            headerHeight: headerHeight,
                          ),
                          page: page,
                        );
                      },
                    );
                  },
                );
              },
            ),
          );
        },
      ),
    );
  }

  Widget _creationBanner(BuildContext context, String wsId) =>
      AssistantCreationHoldBanner(
        onCheckHistory: () => unawaited(_openConversations(context, wsId)),
        onStartNewChat: () => unawaited(_startNewFromCreationBanner(wsId)),
        onDismiss: () => _dismissCreationBanner(wsId),
      );

  /// Root page gutters and centring for the full-width thread scrollable;
  /// the bottom reserves the composer instead of the plain dock clearance.
  Widget _transcriptPage({
    required double headerHeight,
    required Widget sliver,
  }) => SliverLayoutBuilder(
    builder: (context, constraints) => SliverPadding(
      padding: AppPageInsets.of(
        context,
        width: constraints.crossAxisExtent,
        kind: AppPageKind.root,
        topInset:
            floatingShellHeaderInset(
              context,
              minimumContentHeight: headerHeight,
            ) +
            AppSpacing.xs,
        consumeBottomClearance: false,
      ).copyWith(bottom: _composerReservedSpace(context)),
      sliver: sliver,
    ),
  );

  /// The thread: the live stage and transcript, or the new-chat screen
  /// filling the space between the header and composer.
  Widget _threadPage({
    required double headerHeight,
    required String wsId,
    required AssistantChatState chatState,
    required AssistantLiveState liveState,
    required AssistantShellState shellState,
    required CameraController? camera,
    required bool showLiveStrip,
    required bool showTranscript,
    required Widget? recent,
  }) => _transcriptPage(
    headerHeight: headerHeight,
    sliver: !showTranscript && !showLiveStrip
        ? SliverAssistantHome(
            bottomReserve: _composerReservedSpace(context),
            builder: (context, availableHeight) =>
                BlocSelector<
                  AssistantVoiceCaptureCubit,
                  AssistantVoiceCaptureState,
                  bool
                >(
                  bloc: _voiceCapture,
                  selector: (state) => state.recording,
                  builder: (_, listening) => AssistantHomeView(
                    assistantName: shellState.soul.name,
                    thinking: chatState.status == AssistantChatStatus.restoring,
                    listening: listening,
                    now: widget.conversationsClock?.call(),
                    onPromptSelected: _applyStarterPrompt,
                    availableHeight: availableHeight,
                    recent: recent,
                  ),
                ),
          )
        : SliverList.list(
            children: [
              if (showLiveStrip) ...[
                _buildLiveStageCard(wsId, chatState, liveState, camera),
                const SizedBox(height: 12),
              ],
              if (showTranscript)
                _buildTranscriptSection(chatState, liveState, shellState),
            ],
          ),
  );

  Widget _buildTranscriptSection(
    AssistantChatState chatState,
    AssistantLiveState liveState,
    AssistantShellState shellState,
  ) {
    final current = _messageActionScope(chatState);
    final remote = !_localCubit.state.local && !_localCubit.state.blocked;
    final billingWsId =
        shellState.sendCreditWorkspace(chatState.workspaceId ?? '') ??
        _personalWorkspaceId() ??
        chatState.workspaceId;
    return AssistantTranscriptSection(
      chatState: chatState,
      liveState: liveState,
      assistantName: shellState.soul.name,
      documentLayout: true,
      actorId: _currentActor(),
      canPersistMessage: remote ? _chatCubit.canPersistMessage : null,
      needsReactionRefresh: remote ? _chatCubit.needsReactionRefresh : null,
      isActionCurrent: current,
      onJumpToReply: _transcriptFollower.suspend,
      onReply: _shouldSendThroughLive(chatState, liveState)
          ? null
          : (id) => _replyToMessage(id, current),
      onReact: (id, reaction) =>
          unawaited(_reactToMessage(id, reaction, current)),
      onRefreshReactions: (id) => unawaited(_reactToMessage(id, null, current)),
      canReport: remote
          ? (id) => _chatCubit.replyReportTarget(id) != null
          : null,
      onReport: (id) => unawaited(_reportReply(id, current)),
      onOpenBilling: billingWsId == null || isAppleStorePlatform()
          ? null
          : () => unawaited(
              openMobileLink(context, assistantLiveBillingUri(billingWsId)),
            ),
      onLearnMore: (failure) => unawaited(_handleDenialLearnMore(failure)),
      onRetry: () => _localCubit.state.local || _localCubit.state.blocked
          ? _localCubit.state.selectedModelId == null
                ? _showLiveSettings()
                : _localCubit.select(_localCubit.state.selectedModelId)
          : _retryRemote(shellState),
    );
  }

  Future<void> _handleDenialLearnMore(AssistantReplyFailure failure) async {
    if (!mounted) return;
    if (isAppleStorePlatform()) {
      final l10n = context.l10n;
      await showAppSheet<void>(
        context: context,
        builder: (sheetContext) => AppSheetScaffold(
          title: l10n.assistantReplyDeniedInfoTitle,
          showCloseButton: false,
          actions: [
            AppButton.primary(
              onPressed: () => Navigator.of(sheetContext).maybePop(),
              child: Text(l10n.assistantLiveBlockedGotIt),
            ),
          ],
          child: Text(
            assistantReplyFailureLabel(l10n, failure),
            style: AppTokens.of(sheetContext).typography.p,
          ),
        ),
      );
      return;
    }
    final target = failure == AssistantReplyFailure.access
        ? Uri.https(
            'docs.tuturuuu.com',
            '/platform/architecture/workspaces-permissions',
          )
        : Uri.https('tuturuuu.com', '/pricing');
    await openMobileLink(context, target);
  }
}
