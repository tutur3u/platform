// dart format off
// coverage:ignore-file

// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String mastermindAskedBy(String by) {
    return 'From $by';
  }

  @override
  String get mastermindUnrecognisedValue => 'Unrecognised value';

  @override
  String get mastermindAskTruncated => 'Ask truncated; full text on the Mac';

  @override
  String get mastermindReplyFailedShort => 'Not sent · tap to retry';

  @override
  String mastermindReplySendingOption(String option) {
    return 'Sending “$option”';
  }

  @override
  String get mastermindReplyWriteOwn => 'Write your own';

  @override
  String mastermindReplySendOption(String option) {
    return 'Send “$option”';
  }

  @override
  String mastermindAskedAt(String age, String time) {
    return 'Asked $age · $time';
  }

  @override
  String get mastermindReplyUndo => 'Undo';

  @override
  String get mastermindReplyNotSentReview => 'Couldn\'t send · open to review';

  @override
  String get mastermindAnswerExpand => 'Show full answer';

  @override
  String get mastermindAnswerCollapse => 'Show less';

  @override
  String mastermindReplyQueuedAt(String time) {
    return 'Queued $time';
  }

  @override
  String get assistantNotAvailableOffline => 'Not available offline';

  @override
  String get assistantDownloadPhasePending => 'Pending';

  @override
  String get assistantDownloadPhaseQueued => 'Queued';

  @override
  String get assistantDownloadPhaseTransferring => 'Downloading';

  @override
  String get assistantDownloadPhaseRetryWait => 'Waiting to retry';

  @override
  String get assistantDownloadPhasePaused => 'Paused';

  @override
  String get assistantDownloadPhaseVerifying => 'Verifying download';

  @override
  String get adminAccountsActive => 'Access enabled';

  @override
  String get adminAccountsConfirmEmail => 'Type the account email to confirm';

  @override
  String get adminAccountsDescription => 'Manage Tuturuuu accounts and account security.';

  @override
  String get adminAccountsDisableAccess => 'Disable access';

  @override
  String get adminAccountsDisabled => 'Access disabled';

  @override
  String get adminAccountsDisplayName => 'Display name';

  @override
  String get adminAccountsEditProfile => 'Edit profile';

  @override
  String get adminAccountsEmpty => 'No accounts found';

  @override
  String get adminAccountsEnableAccess => 'Enable access';

  @override
  String get adminAccountsFailed => 'The change could not be saved. Try again.';

  @override
  String get adminAccountsMfaPolicyDescription => 'Requiring MFA invalidates previous verification. Making MFA optional keeps existing authenticators; reset them separately to remove them.';

  @override
  String get adminAccountsMore => 'Load more';

  @override
  String get adminAccountsNewPassword => 'New password (12–72 characters)';

  @override
  String get adminAccountsOptionalMfa => 'Make MFA optional';

  @override
  String get adminAccountsRequireMfa => 'Require MFA';

  @override
  String get adminAccountsResetMfa => 'Reset authenticators';

  @override
  String get adminAccountsResetMfaDescription => 'Remove all MFA factors and trusted device registrations. The user will need to register their authenticators again.';

  @override
  String get adminAccountsResetPassword => 'Reset password';

  @override
  String get adminAccountsSave => 'Save changes';

  @override
  String get adminAccountsSearch => 'Search accounts';

  @override
  String get adminAccountsTitle => 'Internal accounts';

  @override
  String get adminAccountsUnavailable => 'Unable to load accounts. Check your administrator access and try again.';

  @override
  String get adminAccountsUsername => 'Username';

  @override
  String get appLockDelay1Minute => 'After 1 minute';

  @override
  String get appLockDelay30Seconds => 'After 30 seconds';

  @override
  String get appLockDelay5Minutes => 'After 5 minutes';

  @override
  String get appLockDelayDescription => 'Choose when the app asks to unlock after you switch away.';

  @override
  String get appLockDelayImmediately => 'Immediately';

  @override
  String get appLockDelayTitle => 'Lock after leaving';

  @override
  String get appLockDisableReason => 'Authenticate to turn off app lock.';

  @override
  String get appLockEnableReason => 'Authenticate to turn on app lock.';

  @override
  String get appLockLockedDescription => 'Use biometrics or your device passcode in the system prompt to continue.';

  @override
  String get appLockLockedTitle => 'Tuturuuu is locked';

  @override
  String get appLockProtectedDevice => 'Protected on this device';

  @override
  String get appLockSaveFailedDescription => 'App lock setting couldn\'t be saved on this device. Try again.';

  @override
  String get appLockSettingsDescription => 'Require Face ID, fingerprint, or device PIN before using the app.';

  @override
  String get appLockSettingsDisabled => 'Off';

  @override
  String get appLockSettingsEnabled => 'On';

  @override
  String get appLockSettingsTitle => 'App lock';

  @override
  String get appLockHubSubtitle => 'Face ID, fingerprint, or device PIN';

  @override
  String get appLockUnavailableDescription => 'Local authentication is unavailable or was cancelled.';

  @override
  String get appLockUnlockAction => 'Unlock';

  @override
  String get appLockUnlockReason => 'Unlock Tuturuuu.';

  @override
  String get appLockUnlockingAction => 'Unlocking...';

  @override
  String get appTitle => 'Tuturuuu';

  @override
  String get appUpdateChecking => 'Checking app version...';

  @override
  String get appUpdateLater => 'Later';

  @override
  String get appUpdateNow => 'Update now';

  @override
  String get appUpdateRecommendedMessage => 'A newer version of the app is available. Update now for the latest fixes and improvements.';

  @override
  String get appUpdateRecommendedTitle => 'Update available';

  @override
  String get appUpdateRequiredMessage => 'This app version is no longer supported. Update to continue using the app.';

  @override
  String get appUpdateRequiredTitle => 'Update required';

  @override
  String get appsAddPin => 'Add pin';

  @override
  String get appsCategoryWork => 'Work';

  @override
  String get appsCategoryMoney => 'Money';

  @override
  String get appsCategoryCommunication => 'Communication';

  @override
  String get appsCategoryLearning => 'Learning';

  @override
  String get appsCategoryTools => 'Tools';

  @override
  String get appsPinnedSection => 'Pinned';

  @override
  String get appsRecentSection => 'Recents';

  @override
  String appsPin(String app) {
    return 'Pin $app';
  }

  @override
  String appsUnpin(String app) {
    return 'Unpin $app';
  }

  @override
  String get appsCustomize => 'Customize apps';

  @override
  String get appsHiddenSection => 'Hidden apps';

  @override
  String get appsHide => 'Hide app';

  @override
  String get appsHideConfirmDescription => 'It will move below your shown apps. You can show it again at any time.';

  @override
  String get appsHideConfirmTitle => 'Hide this app?';

  @override
  String get appsHubAllApps => 'All apps';

  @override
  String get appsHubCalendarDescription => 'See your agenda, upcoming events, and calendar views.';

  @override
  String get appsHubChatDescription => 'Keep team conversations, direct messages, files, and AI chats together.';

  @override
  String get appsHubCmsDescription => 'Manage CMS collections, entries, queues, and publishing.';

  @override
  String get appsHubCrmDescription => 'Manage people, feedback, imports, and audit activity in one place.';

  @override
  String get appsHubDocumentsDescription => 'Edit and share documents or keep private notes.';

  @override
  String get appsHubDriveDescription => 'Browse workspace files, folders, uploads, and secure share links.';

  @override
  String get appsHubEducationDescription => 'Manage courses, question banks, flashcards, and learner attempts.';

  @override
  String get appsHubEmpty => 'No apps found';

  @override
  String get appsHubFeatured => 'Featured';

  @override
  String get appsHubFinanceDescription => 'Manage wallets, categories, tags, and transaction history.';

  @override
  String get appsHubHabitsDescription => 'Track shared routines, streaks, and recurring progress.';

  @override
  String get appsHubHeroSubtitle => 'Choose a tool to open.';

  @override
  String get appsHubHeroTitle => 'Workspace tools';

  @override
  String get appsHubInventoryDescription => 'Run products, stock, sales, and booth operations in one place.';

  @override
  String get appsHubMailDescription => 'Read and send email, manage drafts, and organize your inbox.';

  @override
  String get appsHubMastermindDescription => 'Fleet status, decisions, releases and usage from Mastermind.';

  @override
  String get appsHubMeetDescription => 'Plan meetings, review schedules, and keep recordings visible.';

  @override
  String get appsHubMoreTools => 'More tools';

  @override
  String get appsHubNotesDescription => 'Capture ideas and connect them to your work.';

  @override
  String get appsHubNotificationsDescription => 'Review inbox activity, alerts, and archived updates.';

  @override
  String get appsHubOpenApp => 'Open';

  @override
  String get appsHubQuickAccess => 'Quick access';

  @override
  String get appsHubSearchHint => 'Search apps';

  @override
  String get appsHubSearchResults => 'Search results';

  @override
  String get appsHubSettingsDescription => 'Adjust app, workspace, and personal preferences.';

  @override
  String get appsHubTasksDescription => 'Assignments, boards, estimates, and portfolio planning.';

  @override
  String get appsHubTimerDescription => 'Track sessions, review stats, and handle time requests.';

  @override
  String get appsNoMatches => 'No matching apps';

  @override
  String get appsPinSaveFailed => 'Couldn\'t save pins. Try again.';

  @override
  String get appsReorder => 'Drag to reorder';

  @override
  String get appsShow => 'Show app';

  @override
  String get appsShowBottomTab => 'Show Apps in bottom navigation';

  @override
  String get appsUnavailableWithCurrentAccess => 'Unavailable with current access';

  @override
  String get assistantActionsTitle => 'Action';

  @override
  String get assistantActiveLabel => 'active';

  @override
  String get assistantConversationsTitle => 'Conversations';

  @override
  String get assistantConversationsThisWeek => 'This week';

  @override
  String get assistantConversationsEarlier => 'Earlier';

  @override
  String get assistantConversationNoPreview => 'No message preview';

  @override
  String assistantAskName(String name) {
    return 'Ask $name';
  }

  @override
  String get assistantConversationsLoadFailed => 'Could not load conversations';

  @override
  String assistantReplying(String name) {
    return '$name is replying';
  }

  @override
  String get assistantArchiveConversationTitle => 'Archive conversation?';

  @override
  String get assistantArchiveConversationFailed => 'Could not archive this conversation.';

  @override
  String get assistantArchiveConversationDescription => 'This conversation will be removed from your active conversations.';

  @override
  String get assistantArchiveConversation => 'Archive';

  @override
  String get assistantAskPlaceholder => 'Ask anything...';

  @override
  String get assistantAttachCaptureAction => 'Capture & Record';

  @override
  String get assistantAttachFilesAction => 'Add attachments';

  @override
  String get assistantAttachFilesSource => 'Files';

  @override
  String get assistantAttachGalleryMediaAction => 'Photos & Videos Library';

  @override
  String get assistantAttachmentClearAction => 'Clear attachments';

  @override
  String get assistantAttachmentFailedShort => 'Upload failed';

  @override
  String get assistantAttachmentSheetTitle => 'Attachments';

  @override
  String get assistantAttachmentUploadFailed => 'An attachment failed to upload. Remove it and try again before sending.';

  @override
  String get assistantAttachmentFailureForbidden => 'This chat can\'t accept attachments. Remove it or start a new chat.';

  @override
  String get assistantAttachmentFailureNetwork => 'Upload interrupted. Check your connection and tap Retry.';

  @override
  String get assistantAttachmentFailureNewChatRequired => 'Start a new chat first, then attach the file again.';

  @override
  String get assistantAttachmentFailureServer => 'Upload didn\'t finish. Tap Retry.';

  @override
  String get assistantAttachmentFailureTooLarge => 'File is larger than 32 MB. Remove it or attach a smaller file.';

  @override
  String get assistantAttachmentFailureUnsupported => 'This file type isn\'t supported. Remove it to send.';

  @override
  String assistantAttachmentNotSentMany(int count) {
    return '$count attachments didn\'t upload. Retry or remove them to send.';
  }

  @override
  String assistantAttachmentNotSentOne(String name, String reason) {
    return '$name didn\'t upload. $reason';
  }

  @override
  String get assistantAttachmentPreparing => 'Preparing';

  @override
  String get assistantAttachmentRetry => 'Retry';

  @override
  String assistantAttachmentUploadingPercent(int percent) {
    return '$percent%';
  }

  @override
  String get assistantAttachmentUploadPending => 'Wait for attachment uploads to finish before sending.';

  @override
  String get assistantAudioUnavailable => 'Audio was interrupted. Reconnect to continue this conversation.';

  @override
  String get assistantCalendarLabel => 'Calendar';

  @override
  String get assistantCancelAction => 'Cancel';

  @override
  String get assistantCaptureAudio => 'Record audio';

  @override
  String get assistantCapturePhoto => 'Take photo';

  @override
  String get assistantCaptureVideo => 'Record video';

  @override
  String get assistantCloseComposer => 'Close prompt';

  @override
  String get assistantCollapseNavigation => 'Hide navigation';

  @override
  String get assistantComingSoon => 'Coming Soon';

  @override
  String get assistantComposerMessage => 'Message';

  @override
  String get assistantComposerTools => 'Composer tools';

  @override
  String get assistantContextUpdatedLabel => 'Workspace context updated';

  @override
  String get assistantConversationTitle => 'Conversation';

  @override
  String get assistantCopiedMessageAction => 'Copied';

  @override
  String get assistantCopyMessageAction => 'Copy message';

  @override
  String assistantCreditsSummary(int remaining, String tier) {
    return '$remaining remaining • $tier';
  }

  @override
  String get assistantCreditsTitle => 'Credits';

  @override
  String get assistantCreditsUnavailable => 'Could not load your credit sources. Please try again.';

  @override
  String get assistantDoneTodayLabel => 'done today';

  @override
  String get assistantDownloadAdmissionFailure => 'This provider requires account or license approval. Open the source in your browser, accept its terms, then import the exact model file.';

  @override
  String get assistantDownloadBackgroundNotice => 'Downloads continue when you leave Settings. Wi-Fi-only transfers wait for Wi-Fi. Your system controls background timing; force-quitting may interrupt them. Reopen Settings to resume.';

  @override
  String get assistantDownloadNetworkFailure => 'The provider download was interrupted. Retry when connected, or import the exact published file.';

  @override
  String get assistantDownloadPause => 'Pause download';

  @override
  String get assistantDownloadResume => 'Resume download';

  @override
  String get assistantDownloadStorageFailure => 'The model could not be saved. Free device storage and retry. Existing models were kept.';

  @override
  String get assistantEditableLabel => 'Editable';

  @override
  String assistantEmptyGreeting(String name) {
    return 'Hi, I\'m $name';
  }

  @override
  String get assistantEnterFullscreenAction => 'Enter fullscreen';

  @override
  String get assistantExitFullscreenAction => 'Exit fullscreen';

  @override
  String get assistantExpandNavigation => 'Show navigation';

  @override
  String get assistantExportChat => 'Export chat';

  @override
  String get assistantExportShareText => 'Chat export';

  @override
  String get assistantGalleryPickError => 'Could not open your photo library. Try again.';

  @override
  String get assistantHideBottomNavLabel => 'Hide bottom nav';

  @override
  String get assistantHistoryEmpty => 'No chats yet. Start a new conversation to create one.';

  @override
  String get assistantHistoryTitle => 'Recent chats';

  @override
  String get assistantImmersiveLabel => 'Immersive';

  @override
  String get assistantInputLabel => 'Input';

  @override
  String get assistantKeepLiveBrowsingDescription => 'Mira keeps listening as you browse and can read the current app section to find relevant tasks. Live ends when you turn this off or leave the app.';

  @override
  String get assistantKeepLiveBrowsingTitle => 'Keep Live while browsing';

  @override
  String assistantLiveAccessSummary(String workspace, String source) {
    return '$workspace • $source';
  }

  @override
  String assistantLiveAccessUsingPersonal(String tier) {
    return 'Using personal $tier';
  }

  @override
  String assistantLiveAccessUsingWorkspace(String tier) {
    return 'Using workspace $tier';
  }

  @override
  String get assistantLiveCallAgain => 'Call again';

  @override
  String get assistantLiveViewTranscript => 'View transcript';

  @override
  String get assistantLiveCallEnded => 'Call ended';

  @override
  String assistantLiveCallAssistant(String assistantName) {
    return 'Call $assistantName';
  }

  @override
  String assistantLiveCallingAssistant(String assistantName) {
    return 'Calling $assistantName';
  }

  @override
  String get assistantLiveCameraPreview => 'Live camera';

  @override
  String get assistantLiveCallCamera => 'Camera';

  @override
  String get assistantLiveCallCaptions => 'Captions';

  @override
  String get assistantLiveCallCaptionsEmpty => 'Captions appear here as you talk.';

  @override
  String get assistantLiveCallClose => 'Close';

  @override
  String get assistantLiveCallConnected => 'Connected';

  @override
  String get assistantLiveCallConnecting => 'Connecting…';

  @override
  String get assistantLiveCallDuration => 'Call duration';

  @override
  String get assistantLiveCallEnd => 'End';

  @override
  String assistantLiveCallEndedWithDuration(String duration) {
    return 'Call ended · $duration';
  }

  @override
  String get assistantLiveCallFailed => 'Couldn\'t connect';

  @override
  String get assistantLiveCallKeyboard => 'Keyboard';

  @override
  String get assistantLiveCallMinimize => 'Minimize';

  @override
  String get assistantLiveCallMute => 'Mute';

  @override
  String get assistantLiveCallMuted => 'Muted';

  @override
  String get assistantLiveCallReconnecting => 'Reconnecting…';

  @override
  String get assistantLiveCallRetry => 'Retry';

  @override
  String get assistantLiveCallReturn => 'Return to call';

  @override
  String get assistantLiveCallYou => 'You';

  @override
  String get assistantLiveCancelCall => 'Cancel call';

  @override
  String get assistantLiveConnect => 'Start live session';

  @override
  String get assistantLiveDescriptionConnecting => 'Connecting your live conversation.';

  @override
  String get assistantLiveDescriptionError => 'The live session hit an error. Retry or start a fresh session.';

  @override
  String get assistantLiveDescriptionIdle => 'Tap the microphone to start talking. Your conversation stays here.';

  @override
  String get assistantLiveDescriptionListening => 'Microphone streaming is active. Mira will keep listening for new audio input.';

  @override
  String get assistantLiveDescriptionPreparing => 'Getting your live conversation ready.';

  @override
  String get assistantLiveDescriptionReady => 'Live text and audio are ready. Type a turn, talk, or share your camera feed.';

  @override
  String get assistantLiveDescriptionReconnecting => 'Reconnecting your conversation. Your transcript is still here.';

  @override
  String get assistantLiveDisconnect => 'End live session';

  @override
  String get assistantLiveDraftAssistant => 'Mira is replying';

  @override
  String get assistantLiveDraftUser => 'You are speaking';

  @override
  String get assistantLiveHideCamera => 'Hide camera';

  @override
  String get assistantLiveInfoAccessHeading => 'Current access';

  @override
  String get assistantLiveInfoDismiss => 'Got it';

  @override
  String get assistantLiveInfoTitle => 'Live information';

  @override
  String get assistantLiveInsightsTitle => 'Live insights';

  @override
  String get assistantLiveListen => 'Open mic';

  @override
  String get assistantLiveModelBadge => 'Gemini 3.8 Live';

  @override
  String get assistantLiveMute => 'Mute mic';

  @override
  String get assistantLiveNoMessagesBody => 'Use voice, text, or attachments to start a chat. Everything from the live session will sync back into this thread.';

  @override
  String get assistantLiveNoMessagesTitle => 'Your live assistant is ready';

  @override
  String get assistantLiveOpenMode => 'Open live mode';

  @override
  String get assistantLivePermissionDenied => 'Camera or microphone access is blocked. Enable permissions to use the full live mode.';

  @override
  String assistantLiveReconnectBanner(String timeLeft) {
    return 'Session rotation detected. Reconnecting with about $timeLeft remaining.';
  }

  @override
  String get assistantLiveReconnectExhausted => 'The connection kept dropping. Check your network, then retry the live session.';

  @override
  String get assistantLiveRetryAction => 'Retry live session';

  @override
  String get assistantLiveReturnToChat => 'Return to chat';

  @override
  String get assistantLiveScreenActive => 'Your screen is shared with Live';

  @override
  String get assistantLiveScreenConnectionRequired => 'Connect to Live before sharing your screen.';

  @override
  String get assistantLiveScreenMicrophoneRequired => 'Turn on the microphone before sharing your screen. Live needs the voice session to continue while you switch apps.';

  @override
  String get assistantLiveScreenPending => 'Waiting for screen-sharing permission';

  @override
  String get assistantLiveScreenPrivacy => 'Anything visible on your screen may be shared with Live. Hide private information before continuing.';

  @override
  String get assistantLiveScreenStopped => 'Screen sharing ended.';

  @override
  String get assistantLiveScreenUnavailable => 'Screen sharing could not start. Please try again.';

  @override
  String get assistantLiveSettingSaveError => 'Couldn\'t save Live settings. Try again.';

  @override
  String get assistantLiveShareScreen => 'Share screen';

  @override
  String get assistantLiveShowCamera => 'Show camera';

  @override
  String get assistantLiveStageAssistantReady => 'Waiting for the next reply';

  @override
  String get assistantLiveStageAssistantSpeaking => 'Voice response is streaming';

  @override
  String get assistantLiveStageYouListening => 'Your microphone is live';

  @override
  String get assistantLiveStageYouMuted => 'Tap the mic to speak again';

  @override
  String get assistantLiveStartTalking => 'Start talking';

  @override
  String get assistantLiveStartupAudio => 'Audio initialization';

  @override
  String assistantLiveStartupDuration(int milliseconds) {
    return '$milliseconds ms';
  }

  @override
  String get assistantLiveStartupHistory => 'Conversation history';

  @override
  String get assistantLiveStartupNote => 'Elapsed phase times stay on this device. History and audio overlap; phase times do not add up to the total. Failed attempts may include only some phases.';

  @override
  String get assistantLiveStartupReady => 'Provider ready';

  @override
  String get assistantLiveStartupSocket => 'Provider connection';

  @override
  String get assistantLiveStartupTitle => 'Last connection attempt';

  @override
  String get assistantLiveStartupToken => 'Session authorization';

  @override
  String get assistantLiveStartupTotal => 'Total elapsed time';

  @override
  String get assistantLiveStatusAvailable => 'Available';

  @override
  String get assistantLiveStatusConnecting => 'Connecting';

  @override
  String get assistantLiveStatusDisconnected => 'Not connected';

  @override
  String get assistantLiveStatusError => 'Needs attention';

  @override
  String get assistantLiveStatusPreparing => 'Preparing';

  @override
  String get assistantLiveStatusReady => 'Live';

  @override
  String get assistantLiveStatusReconnecting => 'Reconnecting';

  @override
  String get assistantLiveStatusSyncing => 'Syncing';

  @override
  String get assistantLiveStatusUnavailable => 'Unavailable';

  @override
  String get assistantLiveStopScreen => 'Stop sharing';

  @override
  String get assistantLiveSubtitle => 'Gemini 3.1 Flash Live with voice, camera, attachments, and unified chat history.';

  @override
  String get assistantLiveTierRequired => 'Live voice is available on PLUS and above.';

  @override
  String get assistantLiveTitle => 'Mira';

  @override
  String get assistantLiveTranscriptPending => 'Transcript changes are not yet synchronized.';

  @override
  String get assistantLiveTypeMessage => 'Type';

  @override
  String assistantLiveWorkspaceTierLabel(String tier) {
    return 'Workspace $tier';
  }

  @override
  String get assistantLocalBudget => 'Model storage budget exceeded. Remove a model before installing another.';

  @override
  String get assistantLocalBudgetDescription => 'Models share a 1 GiB device storage budget. Replacement temporarily needs both files.';

  @override
  String get assistantLocalBusy => 'Another model operation is running on this device.';

  @override
  String get assistantLocalDownload => 'Download';

  @override
  String get assistantLocalDownloadSource => 'Get model from publisher';

  @override
  String get assistantLocalEngineError => 'On-device inference failed. Choose the model again to reload it. Your prompt was not sent remotely.';

  @override
  String get assistantLocalHardware => 'Local inference requires a supported device with at least 4 GiB of installed memory. Android requires arm64 and Android 11 (API 30) or newer. Available memory and native loading still determine readiness.';

  @override
  String get assistantLocalHeaderIssue => 'Needs attention';

  @override
  String get assistantLocalHeaderPreparing => 'Preparing';

  @override
  String get assistantLocalHeaderReady => 'On device';

  @override
  String get assistantLocalHelp => 'Local text stays on this device. Live voice, attachments and workspace tools use remote mode.';

  @override
  String get assistantLocalHistoryNotice => 'One device-only conversation per model and workspace. Up to 32 messages are retained, subject to encrypted cache eviction.';

  @override
  String get assistantLocalImport => 'Import licensed file';

  @override
  String get assistantLocalInputError => 'Local prompts are limited to 6,000 characters.';

  @override
  String get assistantLocalIntegrity => 'This file does not match the verified model. Obtain the exact published version.';

  @override
  String get assistantLocalLicense => 'License';

  @override
  String get assistantLocalLoading => 'Preparing on-device model';

  @override
  String get assistantLocalInvalidFormat => 'This file is not a valid LiteRT-LM model. Remove it and download or import the listed model again. Your prompt was not sent remotely.';

  @override
  String get assistantLocalIncompatibleVersion => 'This model uses a LiteRT-LM format this app cannot load. Update the app or choose a compatible listed model. Your prompt was not sent remotely.';

  @override
  String get assistantLocalRuntimeUnavailable => 'The on-device runtime is unavailable on this device or app installation. Update or reinstall the app on a supported device, then choose the model again. Your prompt was not sent remotely.';

  @override
  String get assistantLocalMissing => 'The selected local model is unavailable. Download it or explicitly choose remote mode.';

  @override
  String assistantLocalMode(String model) {
    return 'On device: $model';
  }

  @override
  String get assistantLocalModeAction => 'On-device model settings';

  @override
  String get assistantLocalModeSwitch => 'Local and remote histories stay separate. Your typed draft stays in the composer.';

  @override
  String get assistantLocalNotDownloaded => 'Not downloaded';

  @override
  String get assistantLocalRemote => 'Remote models';

  @override
  String get assistantLocalRemoteHint => 'Use online providers. Local conversations are never uploaded.';

  @override
  String get assistantLocalRemove => 'Remove weights';

  @override
  String get assistantLocalSelected => 'Selected for Mira';

  @override
  String get assistantLocalSelectionUnknown => 'A previously selected local model is no longer in the catalogue. Choose a model or explicitly choose remote mode.';

  @override
  String assistantLocalSize(int size) {
    return '$size MiB';
  }

  @override
  String get assistantLocalSourceEmpty => 'Download a model below';

  @override
  String get assistantLocalStop => 'Stop local generation';

  @override
  String get assistantLocalStorageError => 'Could not save local history or mode. Your conversation has not been uploaded.';

  @override
  String get assistantLocalTextOnly => 'Local mode supports text only';

  @override
  String get assistantLocalTitle => 'On-device models';

  @override
  String get assistantLocalUnavailable => 'The local model could not be prepared. Check storage and try again.';

  @override
  String get assistantLocalUnsupported => 'On-device inference is unavailable for this device.';

  @override
  String get assistantLocalUse => 'Use on this device';

  @override
  String get assistantLocalVerified => 'Verified download';

  @override
  String get assistantMediaPreviewError => 'Could not open this media. Try again.';

  @override
  String get assistantMermaidDiagramLabel => 'Diagram';

  @override
  String get assistantMermaidRenderError => 'Couldn\'t render this Mermaid diagram.';

  @override
  String get assistantMermaidZoomHint => 'Pinch or use the zoom controls to inspect the diagram in fullscreen.';

  @override
  String get assistantMermaidZoomIn => 'Zoom in';

  @override
  String get assistantMermaidZoomOut => 'Zoom out';

  @override
  String get assistantMermaidZoomReset => 'Reset zoom';

  @override
  String get assistantMessageDelivered => 'Delivered';

  @override
  String get assistantMessageRead => 'Read';

  @override
  String get assistantMessageActionsTitle => 'Message actions';

  @override
  String get assistantMicrophoneUnavailable => 'Microphone unavailable. Check microphone access or reconnect your headset, then try again.';

  @override
  String get assistantModeFast => 'Fast';

  @override
  String get assistantModeThinking => 'Thinking';

  @override
  String get assistantResponseModeLabel => 'Response mode';

  @override
  String get assistantModelAll => 'All';

  @override
  String get assistantModelEmpty => 'No models match these filters';

  @override
  String get assistantModelFavorite => 'Add to favorites';

  @override
  String get assistantModelFavorites => 'Favorites';

  @override
  String get assistantModelFavoritesError => 'Could not sync favorites. Try again.';

  @override
  String get assistantModelHideLocked => 'Hide unavailable models';

  @override
  String get assistantModelInputCost => 'Input';

  @override
  String get assistantModelLabel => 'Model';

  @override
  String get assistantModelOutputCost => 'Output';

  @override
  String get assistantModelSourceTitle => 'Model source';

  @override
  String get assistantModelUnfavorite => 'Remove from favorites';

  @override
  String get assistantNewConversation => 'New conversation';

  @override
  String get assistantOutputLabel => 'Output';

  @override
  String get assistantPersonalCredits => 'Personal credits';

  @override
  String get assistantPersonalWorkspace => 'Personal';

  @override
  String get assistantPhotoAttachment => 'Photo';

  @override
  String get assistantPreferencesUpdatedLabel => 'Assistant preferences updated';

  @override
  String get assistantQueuedPrefix => 'Queued:';

  @override
  String get assistantQuickLabelCalendar => 'My calendar';

  @override
  String get assistantQuickLabelExpense => 'Log expense';

  @override
  String get assistantQuickLabelFocus => 'Focus block';

  @override
  String get assistantQuickLabelTasks => 'Urgent tasks';

  @override
  String get assistantQuickPromptCalendar => 'Summarize my calendar for today';

  @override
  String get assistantQuickPromptExpense => 'Log a quick expense for lunch';

  @override
  String get assistantQuickPromptFocus => 'Help me plan my next focus block';

  @override
  String get assistantQuickPromptTasks => 'Show my most urgent tasks';

  @override
  String get assistantReasoningLabel => 'Reasoning';

  @override
  String get assistantRenameAction => 'Rename';

  @override
  String get assistantRenameTitle => 'Rename assistant';

  @override
  String get assistantReplyFailed => 'Mira couldn\'t reply. Your message is saved.';

  @override
  String get assistantSaveAction => 'Save';

  @override
  String get assistantScrollToBottomAction => 'Jump to latest';

  @override
  String get assistantSearchModels => 'Search models';

  @override
  String get assistantSeeLessLabel => 'See less';

  @override
  String get assistantSeeMoreLabel => 'See more';

  @override
  String get assistantSelectWorkspace => 'Select a workspace';

  @override
  String get assistantSendAction => 'Send message';

  @override
  String get assistantSettingsTitle => 'Assistant Settings';

  @override
  String get assistantShowBottomNavLabel => 'Show bottom nav';

  @override
  String get assistantSourceLabel => 'Source';

  @override
  String get assistantSourcePersonal => 'Personal';

  @override
  String get assistantSourceWorkspace => 'Workspace';

  @override
  String get assistantStandardLabel => 'Standard';

  @override
  String get assistantStarterBacklog => 'Backlog cleanup';

  @override
  String get assistantStarterCaptionBacklog => 'Break open tasks into a clean next-step list.';

  @override
  String get assistantStarterCaptionDraft => 'Shape a concise update before you send it.';

  @override
  String get assistantStarterCaptionFocus => 'Let Mira surface the best next move.';

  @override
  String get assistantStarterCaptionPlan => 'Balance meetings, tasks, and real focus time.';

  @override
  String get assistantStarterDraft => 'Team update';

  @override
  String get assistantStarterFocus => 'Today\'s focus';

  @override
  String get assistantStarterPlan => 'Day plan';

  @override
  String get assistantStarterTitle => 'Need a place to start?';

  @override
  String get assistantTasksLabel => 'Tasks';

  @override
  String get assistantThinkingStatus => 'Thinking...';

  @override
  String get assistantToolCompleted => 'Completed';

  @override
  String get assistantToolGeneratedImage => 'Generated image';

  @override
  String get assistantToolImageUnavailable => 'The generated image is unavailable right now.';

  @override
  String get assistantToolLabel => 'Tool';

  @override
  String get assistantToolNoActionNeeded => 'No tools were needed for this reply.';

  @override
  String get assistantToolSelectedTools => 'Selected tools';

  @override
  String get assistantToolsLabel => 'Tools';

  @override
  String get assistantToolLabelTasksRead => 'Checked your tasks';

  @override
  String get assistantToolLabelTasksReadRunning => 'Checking your tasks';

  @override
  String get assistantToolLabelTaskCreate => 'Created a task';

  @override
  String get assistantToolLabelTaskCreateRunning => 'Creating a task';

  @override
  String get assistantToolLabelTaskUpdate => 'Updated a task';

  @override
  String get assistantToolLabelTaskUpdateRunning => 'Updating a task';

  @override
  String get assistantToolLabelTaskComplete => 'Completed a task';

  @override
  String get assistantToolLabelTaskCompleteRunning => 'Completing a task';

  @override
  String get assistantToolLabelTaskDelete => 'Deleted a task';

  @override
  String get assistantToolLabelTaskDeleteRunning => 'Deleting a task';

  @override
  String get assistantToolLabelBoardsRead => 'Checked your boards';

  @override
  String get assistantToolLabelBoardsReadRunning => 'Checking your boards';

  @override
  String get assistantToolLabelBoardsWrite => 'Updated your boards';

  @override
  String get assistantToolLabelBoardsWriteRunning => 'Updating your boards';

  @override
  String get assistantToolLabelCalendarRead => 'Checked your calendar';

  @override
  String get assistantToolLabelCalendarReadRunning => 'Checking your calendar';

  @override
  String get assistantToolLabelCalendarWrite => 'Updated your calendar';

  @override
  String get assistantToolLabelCalendarWriteRunning => 'Updating your calendar';

  @override
  String get assistantToolLabelEmailRead => 'Checked your email';

  @override
  String get assistantToolLabelEmailReadRunning => 'Checking your email';

  @override
  String get assistantToolLabelEmailDraft => 'Drafted a reply';

  @override
  String get assistantToolLabelEmailDraftRunning => 'Drafting a reply';

  @override
  String get assistantToolLabelFinanceRead => 'Checked your finances';

  @override
  String get assistantToolLabelFinanceReadRunning => 'Checking your finances';

  @override
  String get assistantToolLabelFinanceWrite => 'Updated your finances';

  @override
  String get assistantToolLabelFinanceWriteRunning => 'Updating your finances';

  @override
  String get assistantToolLabelTimeRead => 'Checked your time tracking';

  @override
  String get assistantToolLabelTimeReadRunning => 'Checking your time tracking';

  @override
  String get assistantToolLabelTimeWrite => 'Updated your time tracking';

  @override
  String get assistantToolLabelTimeWriteRunning => 'Updating your time tracking';

  @override
  String get assistantToolLabelHealthRead => 'Checked your health and habits';

  @override
  String get assistantToolLabelHealthReadRunning => 'Checking your health and habits';

  @override
  String get assistantToolLabelHealthWrite => 'Logged your progress';

  @override
  String get assistantToolLabelHealthWriteRunning => 'Logging your progress';

  @override
  String get assistantToolLabelDayOverview => 'Reviewed your day';

  @override
  String get assistantToolLabelDayOverviewRunning => 'Reviewing your day';

  @override
  String get assistantToolLabelMemorySave => 'Saved to memory';

  @override
  String get assistantToolLabelMemorySaveRunning => 'Saving to memory';

  @override
  String get assistantToolLabelMemoryRead => 'Checked memory';

  @override
  String get assistantToolLabelMemoryReadRunning => 'Checking memory';

  @override
  String get assistantToolLabelMemoryWrite => 'Updated memory';

  @override
  String get assistantToolLabelMemoryWriteRunning => 'Updating memory';

  @override
  String get assistantToolLabelImage => 'Created an image';

  @override
  String get assistantToolLabelImageRunning => 'Creating an image';

  @override
  String get assistantToolLabelQrCode => 'Created a QR code';

  @override
  String get assistantToolLabelQrCodeRunning => 'Creating a QR code';

  @override
  String get assistantToolLabelWebSearch => 'Searched the web';

  @override
  String get assistantToolLabelWebSearchRunning => 'Searching the web';

  @override
  String get assistantToolLabelChecks => 'Ran checks';

  @override
  String get assistantToolLabelChecksRunning => 'Running checks';

  @override
  String get assistantToolLabelFile => 'Read a file';

  @override
  String get assistantToolLabelFileRunning => 'Reading a file';

  @override
  String get assistantToolLabelWorkspace => 'Checked your workspace';

  @override
  String get assistantToolLabelWorkspaceRunning => 'Checking your workspace';

  @override
  String get assistantToolLabelSettings => 'Updated your settings';

  @override
  String get assistantToolLabelSettingsRunning => 'Updating your settings';

  @override
  String get assistantToolLabelOpenApp => 'Opened an app';

  @override
  String get assistantToolLabelOpenAppRunning => 'Opening an app';

  @override
  String get assistantToolLabelView => 'Prepared a view';

  @override
  String get assistantToolLabelViewRunning => 'Preparing a view';

  @override
  String assistantToolStepCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count steps',
      one: '1 step',
    );
    return '$_temp0';
  }

  @override
  String assistantToolStepResultCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count results',
      one: '1 result',
      zero: 'No results',
    );
    return '$_temp0';
  }

  @override
  String get assistantToolStepWorking => 'Working…';

  @override
  String get assistantToolStepDetails => 'Details';

  @override
  String get assistantToolStepHideDetails => 'Hide details';

  @override
  String get assistantToolStepRunning => 'In progress';

  @override
  String get assistantToolStepDone => 'Done';

  @override
  String get assistantToolStepFailed => 'Couldn\'t finish this step';

  @override
  String get assistantToolStepsInProgress => 'Steps in progress';

  @override
  String get assistantToolStepsDone => 'Steps done';

  @override
  String assistantToolStepsFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count steps need attention',
      one: '1 step needs attention',
    );
    return '$_temp0';
  }

  @override
  String get assistantUntitledChat => 'Untitled chat';

  @override
  String get assistantUpcomingLabel => 'upcoming';

  @override
  String get assistantVideoAttachment => 'Video';

  @override
  String get assistantViewOnlyLabel => 'View only';

  @override
  String get assistantWorkspaceAwareDescription => 'Your AI assistant for planning, questions, and quick actions.';

  @override
  String get assistantWorkspaceCredits => 'Workspace credits';

  @override
  String get assistantYouLabel => 'You';

  @override
  String get authAddAccount => 'Add account';

  @override
  String get authAddAccountDescription => 'Sign in with another account on this device.';

  @override
  String get authAddAccountFailed => 'Couldn\'t start adding another account.';

  @override
  String get authAddAccountHint => 'You\'re adding another account to this device.';

  @override
  String get authAddAccountTitle => 'Add account';

  @override
  String get authAppleBrowserLaunchFailed => 'Unable to open Apple sign-in right now.';

  @override
  String get authAppleSignInFailed => 'Apple sign-in failed. Please try again.';

  @override
  String get authContinueWithApple => 'Continue with Apple';

  @override
  String get authContinueWithEmail => 'or continue with email';

  @override
  String get authContinueWithGithub => 'Continue with GitHub';

  @override
  String get authContinueWithGoogle => 'Continue with Google';

  @override
  String get authContinueWithMicrosoft => 'Continue with Microsoft';

  @override
  String get authContinueWithQr => 'or';

  @override
  String get authContinueWithSocial => 'or use a social account';

  @override
  String get authCurrentAccountBadge => 'In use now';

  @override
  String get authCurrentAccountDescription => 'This is the account currently active on this device.';

  @override
  String get authCurrentAccountTitle => 'Current account';

  @override
  String get authDeviceRevocationUnconfirmed => 'Account removed from this device. We couldn\'t confirm that its server session ended.';

  @override
  String get authGithubBrowserLaunchFailed => 'Unable to open GitHub sign-in right now.';

  @override
  String get authGoogleBrowserLaunchFailed => 'Unable to open Google sign-in right now.';

  @override
  String get authGoogleSignInFailed => 'Google sign-in failed. Please try again.';

  @override
  String get authLogOut => 'Log out';

  @override
  String get authLogOutConfirmDialogBody => 'We\'ll switch to another saved account if one is available.';

  @override
  String get authLogOutConfirmDialogTitle => 'Log out from this device?';

  @override
  String get authLogOutCurrent => 'Log out current account';

  @override
  String get authLogOutCurrentConfirm => 'Remove this account from this device? We\'ll switch to another saved account if its session is available.';

  @override
  String get authLogOutCurrentDescription => 'Sign out this account and switch to another saved account if available.';

  @override
  String get authLogOutCurrentFailed => 'Couldn\'t log out this account.';

  @override
  String get authLogOutCurrentSuccess => 'Logged out current account.';

  @override
  String get authManageAccounts => 'Manage accounts';

  @override
  String get authManageAccountsDescription => 'Add, remove, or log out accounts on this device.';

  @override
  String get authManageAccountsEmpty => 'No other saved accounts on this device.';

  @override
  String get authMicrosoftBrowserLaunchFailed => 'Unable to open Microsoft sign-in right now.';

  @override
  String get authNoStoredAccounts => 'No saved accounts yet.';

  @override
  String get authRemoveAccount => 'Remove account';

  @override
  String authRemoveAccountConfirm(Object name) {
    return 'Remove $name from this device? You\'ll need to sign in again.';
  }

  @override
  String get authRemoveAccountFailed => 'Couldn\'t remove this account.';

  @override
  String get authRemoveAccountSuccess => 'Account removed successfully.';

  @override
  String get authSavedAccountBadge => 'Saved on device';

  @override
  String get authSavedAccountsDescription => 'Manage accounts stored on this device without changing the current one.';

  @override
  String get authSavedAccountsTitle => 'Saved accounts';

  @override
  String get authSignInAgain => 'Sign in again';

  @override
  String get authSwitchAccount => 'Switch account';

  @override
  String get authSwitchAccountDescription => 'Choose a saved account to continue.';

  @override
  String get authSwitchAccountFailed => 'Couldn\'t switch account.';

  @override
  String get authSwitchAccountSuccess => 'Switched account.';

  @override
  String get cacheCategoryCalendar => 'Calendar';

  @override
  String get cacheCategoryFinance => 'Finance';

  @override
  String get cacheCategoryMail => 'Mail';

  @override
  String get cacheCategoryMailMedia => 'Mail images';

  @override
  String get cacheCategoryMessages => 'Messages and notes';

  @override
  String get cacheCategoryOther => 'Other data';

  @override
  String get cacheCategoryTasks => 'Tasks';

  @override
  String get cacheStorageClear => 'Clear cached data';

  @override
  String get cacheStorageClearDescription => 'Downloaded data will be fetched again when needed. Pending offline changes are kept.';

  @override
  String get cacheStorageDescription => 'See cached data by category and choose how much space it can use.';

  @override
  String get cacheStorageError => 'Could not read or update cached data. Try again.';

  @override
  String get cacheStorageEstimateNote => 'Estimated saved data. Encrypted file overhead and system caches may differ.';

  @override
  String get cacheStorageLimit => 'Maximum cached data';

  @override
  String get cacheStorageTitle => 'Storage and cache';

  @override
  String get calendarSearchEvents => 'Search loaded events';

  @override
  String get calendarTimedEvents => 'Timed';

  @override
  String get taskBoardsSortDefault => 'Default order';

  @override
  String get taskBoardsSortNameAsc => 'Name A–Z';

  @override
  String get taskBoardsSortNameDesc => 'Name Z–A';

  @override
  String get taskBoardsSortNewest => 'Newest first';

  @override
  String get taskBoardsSortOldest => 'Oldest first';

  @override
  String get taskBoardsSearch => 'Search boards';

  @override
  String get calendarAgendaEmpty => 'No upcoming events';

  @override
  String get calendarAgendaView => 'Agenda';

  @override
  String calendarEventCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count events',
      one: '1 event',
    );
    return '$_temp0';
  }

  @override
  String get calendarExpandMonth => 'Expand month';

  @override
  String get calendarCollapseMonth => 'Collapse month';

  @override
  String get calendarHasEvents => 'Has events';

  @override
  String get calendarNowLabel => 'Now';

  @override
  String get calendarAllDay => 'All day';

  @override
  String calendarAllDayProgress(int current, int total) {
    return 'Day $current of $total';
  }

  @override
  String get calendarConnectionsAccounts => 'Connected accounts';

  @override
  String get calendarConnectionsAddAccount => 'Add account';

  @override
  String get calendarConnectionsDisconnect => 'Disconnect';

  @override
  String calendarConnectionsDisconnectConfirm(String account) {
    return 'Disconnect $account? Associated calendars will be disabled.';
  }

  @override
  String get calendarConnectionsEmpty => 'No accounts connected';

  @override
  String get calendarConnectionsTitle => 'Manage Calendar Accounts';

  @override
  String get calendarDayView => 'Day';

  @override
  String get calendarDeleteConfirm => 'Delete this event?';

  @override
  String get calendarDeleteEvent => 'Delete event';

  @override
  String get calendarEditEvent => 'Edit event';

  @override
  String get calendarEmpty => 'No events';

  @override
  String get calendarEventAllDay => 'All day';

  @override
  String get calendarEventCancel => 'Cancel';

  @override
  String get calendarEventColor => 'Color';

  @override
  String get calendarEventCreate => 'Create event';

  @override
  String get calendarEventCreated => 'Event created';

  @override
  String get calendarEventDelete => 'Delete';

  @override
  String get calendarEventDeleted => 'Event deleted';

  @override
  String get calendarEventDescription => 'Description';

  @override
  String get calendarEventDescriptionHint => 'Add description';

  @override
  String get calendarEventEndDate => 'End date';

  @override
  String get calendarEventEndTime => 'End time';

  @override
  String get calendarEventLocation => 'Location';

  @override
  String get calendarEventLocationHint => 'Add location';

  @override
  String get calendarEventOpenLocation => 'Open in Maps';

  @override
  String get calendarEventSave => 'Save';

  @override
  String get calendarEventStartDate => 'Start date';

  @override
  String get calendarEventStartTime => 'Start time';

  @override
  String get calendarEventTitle => 'Title';

  @override
  String get calendarEventTitleHint => 'Add title';

  @override
  String get calendarEventTitleRequired => 'Title is required';

  @override
  String get calendarEventUnavailable => 'This event is no longer available.';

  @override
  String get calendarEventUpdate => 'Update event';

  @override
  String get calendarEventUpdated => 'Event updated';

  @override
  String calendarGoogleColorEvent(String id) {
    return 'Google color $id';
  }

  @override
  String get calendarGoogleColorInherit => 'Use calendar color';

  @override
  String calendarGoogleColorLabel(String id) {
    return 'Custom label $id';
  }

  @override
  String get calendarInvalidLocalTime => 'Choose a valid start and end time. Some times do not exist when daylight saving time changes.';

  @override
  String get calendarMonthView => 'Month';

  @override
  String get calendarNewEvent => 'New event';

  @override
  String get calendarNoEvents => 'No events for this day';

  @override
  String get calendarProviderColorSeparateEdit => 'Save other changes before changing the Google color.';

  @override
  String get calendarThreeDayView => '3 Days';

  @override
  String get calendarTitle => 'Calendar';

  @override
  String get calendarToday => 'Today';

  @override
  String get calendarWeekView => 'Week';

  @override
  String get calendarYearView => 'Year';

  @override
  String get camera => 'Camera';

  @override
  String get captchaError => 'Security check failed. Please try again.';

  @override
  String get chatAccept => 'Accept';

  @override
  String get chatAccepted => 'Accepted';

  @override
  String get chatActive => 'Active';

  @override
  String get chatAi => 'AI';

  @override
  String get chatAiModel => 'AI model';

  @override
  String get chatAiSettings => 'AI settings';

  @override
  String get chatAll => 'All';

  @override
  String get chatArchive => 'Archive';

  @override
  String get chatArchived => 'Archived';

  @override
  String get chatAttach => 'Attach file';

  @override
  String get chatChannels => 'Channels';

  @override
  String get chatConversationDescriptionHint => 'Description';

  @override
  String get chatConversationTitleHint => 'Conversation title';

  @override
  String get chatConversationType => 'Conversation type';

  @override
  String get chatCost => 'Cost';

  @override
  String get chatCreate => 'Create';

  @override
  String get chatCreateConversation => 'Create conversation';

  @override
  String get chatDecline => 'Decline';

  @override
  String get chatDeleteConversation => 'Delete conversation';

  @override
  String get chatDeleteConversationConfirm => 'This archives the chat for you, or leaves a group. It does not erase messages for everyone.';

  @override
  String get chatDetails => 'Details';

  @override
  String get chatDirect => 'Direct';

  @override
  String get chatDirectory => 'Directory';

  @override
  String get chatEmailHint => 'Email address';

  @override
  String get chatFiles => 'Files';

  @override
  String get chatFriendRequests => 'Friend requests';

  @override
  String get chatGroups => 'Groups';

  @override
  String get chatIncoming => 'Incoming';

  @override
  String get chatLeaveConversation => 'Leave chat';

  @override
  String get chatLeaveConversationConfirm => 'You stop seeing this chat. Messages stay for the other people.';

  @override
  String get chatLinks => 'Links';

  @override
  String get chatLoadMore => 'Load more';

  @override
  String get chatLoading => 'Loading...';

  @override
  String get chatMembers => 'Members';

  @override
  String chatMembersCount(num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count members',
      one: '$count member',
    );
    return '$_temp0';
  }

  @override
  String get chatMessagePlaceholder => 'Message';

  @override
  String get chatMessagesLoadError => 'Couldn\'t load messages.';

  @override
  String get chatMuteNotifications => 'Mute notifications';

  @override
  String get chatMuteNotificationsDescription => 'New messages stay quiet.';

  @override
  String get chatNew => 'New chat';

  @override
  String get chatNotifications => 'Notifications';

  @override
  String get chatNoAccessDescription => 'You don\'t have permission to view chat in this workspace.';

  @override
  String get chatNoAccessTitle => 'Chat unavailable';

  @override
  String get chatNoConversationsDescription => 'Create a conversation or pick one from the directory.';

  @override
  String get chatNoConversationsTitle => 'No conversations yet';

  @override
  String get chatNoDirectoryResults => 'No people found.';

  @override
  String get chatNoMembers => 'No members yet.';

  @override
  String get chatNoMessagesDescription => 'Send the first message to start the conversation.';

  @override
  String get chatNoMessagesTitle => 'No messages yet';

  @override
  String get chatNoSearchResults => 'No results found.';

  @override
  String get chatNoSharedContent => 'No shared content yet.';

  @override
  String get chatNoWorkspace => 'Select a workspace to use chat.';

  @override
  String get chatObservability => 'Observability';

  @override
  String get chatOutgoing => 'Outgoing';

  @override
  String get chatPersonal => 'Personal';

  @override
  String get chatPhotos => 'Photos';

  @override
  String get chatPin => 'Pin';

  @override
  String get chatPinned => 'Pinned';

  @override
  String get chatRetry => 'Retry';

  @override
  String chatSafetyAlsoBlock(Object name) {
    return 'Also block $name';
  }

  @override
  String chatSafetyAlsoReport(Object name) {
    return 'Also report $name';
  }

  @override
  String get chatSafetyBlock => 'Block';

  @override
  String get chatSafetyBlockFailed => 'Couldn\'t block. Try again.';

  @override
  String get chatSafetyBlockHidden => 'Their messages are hidden from your chats, including shared groups.';

  @override
  String get chatSafetyBlockNoMessages => 'They can\'t message you or send you friend requests.';

  @override
  String chatSafetyBlockTitle(Object name) {
    return 'Block $name?';
  }

  @override
  String get chatSafetyBlockUndo => 'You can unblock them in Settings › Privacy › Blocked people.';

  @override
  String get chatSafetyBlockUnfriend => 'You\'re no longer friends, and they aren\'t told.';

  @override
  String chatSafetyBlockUser(Object name) {
    return 'Block $name';
  }

  @override
  String chatSafetyBlocked(Object name) {
    return '$name blocked';
  }

  @override
  String get chatSafetyBlockedPeople => 'Blocked people';

  @override
  String get chatSafetyBlockedPeopleEmpty => 'No one is blocked';

  @override
  String get chatSafetyCannotMessage => 'You can\'t message this person';

  @override
  String get chatSafetyDetailsLabel => 'Details (optional)';

  @override
  String get chatSafetyDetailsPlaceholder => 'Tell us what happened';

  @override
  String get chatSafetyReasonHarassment => 'Harassment or bullying';

  @override
  String get chatSafetyReasonHate => 'Hate speech';

  @override
  String get chatSafetyReasonImpersonation => 'Impersonation';

  @override
  String get chatSafetyReasonLabel => 'Reason';

  @override
  String get chatSafetyReasonOther => 'Something else';

  @override
  String get chatSafetyReasonSexual => 'Sexual content';

  @override
  String get chatSafetyReasonSpam => 'Spam or scam';

  @override
  String get chatSafetyReasonViolence => 'Violence or threats';

  @override
  String chatSafetyReportDescription(Object name) {
    return '$name won\'t be told. Our team reviews reports and removes content that breaks the community guidelines.';
  }

  @override
  String get chatSafetyReportFailed => 'Couldn\'t send the report. Try again.';

  @override
  String get chatSafetyReportMessage => 'Report message';

  @override
  String get chatSafetyReportRateLimited => 'Too many reports. Try again later.';

  @override
  String get chatSafetyReportSent => 'Report sent';

  @override
  String chatSafetyReportUser(Object name) {
    return 'Report $name';
  }

  @override
  String get chatSafetySendReport => 'Send report';

  @override
  String get chatSafetyUnblock => 'Unblock';

  @override
  String get chatSafetyUnblockFailed => 'Couldn\'t unblock. Try again.';

  @override
  String chatSafetyUnblocked(Object name) {
    return '$name unblocked';
  }

  @override
  String get chatSaveSettings => 'Save settings';

  @override
  String get chatSearch => 'Search';

  @override
  String get chatSearchMessages => 'Search messages';

  @override
  String get chatSearchPeople => 'Search people';

  @override
  String get chatSelectParticipants => 'Select participants';

  @override
  String get chatShared => 'Shared';

  @override
  String get chatSystemPrompt => 'System prompt';

  @override
  String get chatTitle => 'Chat';

  @override
  String get chatTokens => 'Tokens';

  @override
  String get chatUnpin => 'Unpin';

  @override
  String get chatUntitled => 'Untitled chat';

  @override
  String get chatWorkspace => 'Workspace';

  @override
  String get chatActionFailed => 'Couldn\'t finish that. Try again.';

  @override
  String get chatAddReaction => 'Add reaction';

  @override
  String get chatAiAgents => 'AI agents';

  @override
  String chatAttachmentCount(num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count attachments',
      one: '$count attachment',
    );
    return '$_temp0';
  }

  @override
  String get chatAttachmentOpenError => 'Couldn\'t open this file.';

  @override
  String get chatCancelReply => 'Cancel reply';

  @override
  String get chatCopyText => 'Copy text';

  @override
  String get chatDeleteMessage => 'Delete message';

  @override
  String get chatDeleteMessageConfirm => 'Everyone in this chat sees that the message was deleted.';

  @override
  String get chatDirectMessages => 'Direct messages';

  @override
  String get chatEdited => 'Edited';

  @override
  String get chatJumpToOriginal => 'Show original message';

  @override
  String get chatLoadOlderMessages => 'Load older messages';

  @override
  String get chatMessageCopied => 'Message copied';

  @override
  String get chatMessageDeleted => 'Message deleted';

  @override
  String get chatNewMessages => 'New messages';

  @override
  String get chatOriginalUnavailable => 'Original message unavailable';

  @override
  String chatPreviewFromSender(Object name, Object message) {
    return '$name: $message';
  }

  @override
  String chatPreviewFromYou(Object message) {
    return 'You: $message';
  }

  @override
  String chatReactWith(Object emoji) {
    return 'React with $emoji';
  }

  @override
  String chatReactionSummary(Object emoji, num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count reactions',
      one: '$count reaction',
    );
    return '$emoji, $_temp0';
  }

  @override
  String get chatReply => 'Reply';

  @override
  String chatReplyingTo(Object name) {
    return 'Replying to $name';
  }

  @override
  String get chatSearchConversations => 'Conversations';

  @override
  String get chatSearchHint => 'Find people, channels and messages.';

  @override
  String get chatSearchMessagesSection => 'Messages';

  @override
  String get chatSeen => 'Seen';

  @override
  String chatSeenByCount(int count) {
    return 'Seen by $count';
  }

  @override
  String chatSeenByNames(Object names) {
    return 'Seen by $names';
  }

  @override
  String get chatSelectConversationDescription => 'Pick a conversation from the list to read and reply.';

  @override
  String get chatSelectConversationTitle => 'No conversation open';

  @override
  String get chatSystemEvent => 'Conversation updated';

  @override
  String get chatToday => 'Today';

  @override
  String chatTypingMany(Object count) {
    return '$count people are typing';
  }

  @override
  String chatTypingOne(Object name) {
    return '$name is typing';
  }

  @override
  String get chatUnknownSender => 'Unknown';

  @override
  String chatUnreadCount(num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count unread messages',
      one: '$count unread message',
    );
    return '$_temp0';
  }

  @override
  String get chatYesterday => 'Yesterday';

  @override
  String get cmsAllCollections => 'All collections';

  @override
  String get cmsArchivedBacklog => 'Archived backlog';

  @override
  String get cmsCollection => 'Collection';

  @override
  String get cmsCollectionCreated => 'Collection created.';

  @override
  String get cmsCollectionDeleted => 'Collection deleted.';

  @override
  String get cmsCollectionEnabled => 'Enabled';

  @override
  String get cmsCollectionType => 'Collection type';

  @override
  String get cmsCollectionUpdated => 'Collection saved.';

  @override
  String get cmsCollections => 'Collections';

  @override
  String get cmsDeleteCollection => 'Delete collection';

  @override
  String get cmsDeleteCollectionConfirm => 'Delete this collection? Entries in the collection may also be affected.';

  @override
  String get cmsDeleteEntry => 'Delete entry';

  @override
  String get cmsDeleteEntryConfirm => 'Delete this entry? This cannot be undone.';

  @override
  String get cmsDescription => 'Description';

  @override
  String get cmsEditCollection => 'Edit collection';

  @override
  String get cmsEditEntry => 'Edit entry';

  @override
  String get cmsEntries => 'Entries';

  @override
  String get cmsEntryCreated => 'Entry created.';

  @override
  String get cmsEntryDeleted => 'Entry deleted.';

  @override
  String get cmsEntryUpdated => 'Entry saved.';

  @override
  String get cmsLibrary => 'Library';

  @override
  String get cmsNeedsAttention => 'Needs attention';

  @override
  String get cmsNewCollection => 'New collection';

  @override
  String get cmsNewEntry => 'New entry';

  @override
  String get cmsNoAccess => 'CMS is not available for this workspace.';

  @override
  String get cmsNoCollections => 'No collections yet.';

  @override
  String get cmsNoEntries => 'No entries yet.';

  @override
  String get cmsNotEnabledAction => 'Open Apps';

  @override
  String get cmsNotEnabledMessage => 'CMS isn\'t turned on for this workspace. Ask a workspace admin to connect a content project.';

  @override
  String get cmsNotEnabledTitle => 'CMS isn\'t enabled';

  @override
  String get cmsOverview => 'Overview';

  @override
  String get cmsQueueEmpty => 'Nothing waiting here.';

  @override
  String get cmsScheduledSoon => 'Scheduled soon';

  @override
  String get cmsSearchHint => 'Search collections and entries';

  @override
  String get cmsSlug => 'Slug';

  @override
  String get cmsStatus => 'Status';

  @override
  String get cmsStatusArchived => 'Archived';

  @override
  String get cmsStatusDraft => 'Draft';

  @override
  String get cmsStatusPublished => 'Published';

  @override
  String get cmsStatusScheduled => 'Scheduled';

  @override
  String get cmsSubtitle => 'Subtitle';

  @override
  String get cmsSubtitleApp => 'Manage content collections, entries, and publish queues.';

  @override
  String get cmsSummary => 'Summary';

  @override
  String get cmsTitle => 'Title';

  @override
  String get cmsTitleApp => 'CMS';

  @override
  String get cmsPipelineEyebrow => 'Publishing pipeline';

  @override
  String cmsPublishedOfTotal(int published, int total) {
    return '$published of $total published';
  }

  @override
  String cmsPipelineSupporting(int drafts, int scheduled) {
    return '$drafts in draft · $scheduled scheduled';
  }

  @override
  String cmsEntryCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count entries',
      one: '1 entry',
    );
    return '$_temp0';
  }

  @override
  String get cmsCollectionDisabled => 'Disabled';

  @override
  String get cmsCollectionsProgress => 'Publishing by collection';

  @override
  String get cmsNoCollectionsMessage => 'Collections group one kind of content, such as articles or events. Create one to start writing entries.';

  @override
  String get cmsNoEntriesMatch => 'No entries match these filters.';

  @override
  String get cmsNoEntriesMatchMessage => 'Try another status or collection, or clear the search.';

  @override
  String get cmsFilterByCollection => 'Filter by collection';

  @override
  String get cmsDetailsSection => 'Details';

  @override
  String get cmsPublishingSection => 'Publishing';

  @override
  String get cmsLoadFailed => 'Could not load content';

  @override
  String get cmsRefreshFailed => 'Could not refresh. Showing the last loaded content.';

  @override
  String get commandPaletteActionUnavailable => 'This action is unavailable here.';

  @override
  String get commandPaletteActions => 'Actions';

  @override
  String get commandPaletteCommands => 'Commands';

  @override
  String get commandPaletteControl => 'Ctrl';

  @override
  String get commandPaletteDestinations => 'Go to';

  @override
  String get commandPaletteEnterKey => 'Enter';

  @override
  String get commandPaletteEscapeKey => 'Esc';

  @override
  String get commandPaletteMoveSelection => 'Move selection';

  @override
  String get commandPaletteNewChat => 'New Mira chat';

  @override
  String get commandPaletteNewItem => 'New item';

  @override
  String get commandPaletteNewItemDescription => 'New chat in Mira, new task elsewhere';

  @override
  String get commandPaletteNoResults => 'No matching tasks or notes';

  @override
  String get commandPalettePlaceholder => 'Search commands, tasks, and notes';

  @override
  String get commandPaletteRecent => 'Recent';

  @override
  String get commandPaletteRunSelection => 'Run selected command';

  @override
  String get commandPaletteSearchResults => 'Tasks and notes';

  @override
  String get commandPaletteSearchUnavailable => 'Some search results could not be loaded.';

  @override
  String get commandPaletteShortcuts => 'Keyboard shortcuts';

  @override
  String get commandPaletteSwitchWorkspace => 'Switch workspace';

  @override
  String get commandPaletteTitle => 'Command palette';

  @override
  String get commandPaletteToggleTheme => 'Toggle light or dark theme';

  @override
  String get commandPaletteUntitledTask => 'Untitled task';

  @override
  String get commonActive => 'Active';

  @override
  String get commonAll => 'All';

  @override
  String get commonApply => 'Apply';

  @override
  String get commonArchived => 'Archived';

  @override
  String get commonBackfilled => 'Backfilled';

  @override
  String get commonCancel => 'Cancel';

  @override
  String get commonClear => 'Clear';

  @override
  String get commonClearSearch => 'Clear search';

  @override
  String get commonCopy => 'Copy';

  @override
  String get commonCreate => 'Create';

  @override
  String get commonCreated => 'Created';

  @override
  String get commonDelete => 'Delete';

  @override
  String get commonDeleted => 'Deleted';

  @override
  String get commonDone => 'Done';

  @override
  String get commonEdit => 'Edit';

  @override
  String get commonFilters => 'Filters';

  @override
  String get commonImport => 'Import';

  @override
  String get commonLinked => 'Linked';

  @override
  String get commonLive => 'Live';

  @override
  String get commonLoadMore => 'Load more';

  @override
  String get commonLoading => 'Loading';

  @override
  String get commonMoreOptions => 'More options';

  @override
  String get commonNext => 'Next';

  @override
  String get commonNoSearchResults => 'No matching results';

  @override
  String get commonOff => 'Off';

  @override
  String get commonOn => 'On';

  @override
  String get commonOpen => 'Open';

  @override
  String get commonPressBackAgainToExit => 'Press back again to exit';

  @override
  String get commonPressBackAgainToExitHint => 'Press back again within 2 seconds to close the app.';

  @override
  String get commonPrevious => 'Previous';

  @override
  String get commonReactivated => 'Reactivated';

  @override
  String get commonRefresh => 'Refresh';

  @override
  String get commonRename => 'Rename';

  @override
  String get commonRequired => 'Required';

  @override
  String get commonRetry => 'Retry';

  @override
  String get commonSave => 'Save';

  @override
  String get commonSearch => 'Search';

  @override
  String get commonSelectDate => 'Select a date';

  @override
  String get commonShare => 'Share';

  @override
  String get commonShowLess => 'Show less';

  @override
  String get commonShowMore => 'Show more';

  @override
  String get commonSomethingWentWrong => 'Something went wrong';

  @override
  String get commonUpdated => 'Updated';

  @override
  String get commonVirtual => 'Virtual';

  @override
  String get commonWithGroups => 'With groups';

  @override
  String get commonWithoutGroups => 'Without groups';

  @override
  String get connectedOnboardingSettingsDescription => 'Go through your profile, space and interests again without changing your data.';

  @override
  String get connectedOnboardingSettingsTitle => 'Replay Tuturuuu guide';

  @override
  String connectedOnboardingStep(int step, int total) {
    return 'Step $step of $total';
  }

  @override
  String get counterAppBarTitle => 'Counter';

  @override
  String get contactsAbsent => 'Absent';

  @override
  String get contactsAnnouncements => 'Announcements';

  @override
  String get contactsApprovalApprove => 'Approve';

  @override
  String get contactsApprovalConfirm => 'Approve this item?';

  @override
  String get contactsApprovalFeedbackRequired => 'Add feedback before approving this report.';

  @override
  String get contactsApprovalNotes => 'Notes';

  @override
  String get contactsApprovalReason => 'Reason for rejection';

  @override
  String get contactsApprovalReject => 'Reject';

  @override
  String get contactsApprovals => 'Approvals';

  @override
  String get contactsAttendance => 'Attendance';

  @override
  String get contactsAttendanceClear => 'Not marked';

  @override
  String get contactsAttendanceHistoryEmpty => 'No attendance this month';

  @override
  String get contactsAttendanceUnavailable => 'Attendance access is unavailable';

  @override
  String get contactsAttendanceOffline => 'Attendance isn\'t available offline';

  @override
  String get contactsPreviousMonth => 'Previous month';

  @override
  String get contactsNextMonth => 'Next month';

  @override
  String contactsAttendanceForDay(String group, String date) {
    return '$group · $date';
  }

  @override
  String get contactsAttendanceLessonRequired => 'This class has several lessons that day. Open the lesson in Schedule to mark attendance. For an earlier day, use the web page.';

  @override
  String get contactsAttendanceSaved => 'Attendance saved.';

  @override
  String get contactsAttentionCaption => 'In the loaded list';

  @override
  String get contactsColorEnergy => 'Energy';

  @override
  String get contactsColorGrowth => 'Growth';

  @override
  String get contactsColorImpact => 'Impact';

  @override
  String get contactsColorInnovation => 'Innovation';

  @override
  String get contactsCreateGroup => 'Create group';

  @override
  String get contactsCreateTag => 'Create tag';

  @override
  String get contactsDeleteGroupConfirm => 'Delete this group?';

  @override
  String get contactsDeleteTagConfirm => 'Delete this tag?';

  @override
  String get contactsDetails => 'Details';

  @override
  String get contactsEditSession => 'Edit session';

  @override
  String get contactsEditSessionOnce => 'This occurrence only';

  @override
  String get contactsEditSessionDenied => 'You no longer have permission to edit this session.';

  @override
  String get contactsEditSessionOffline => 'Connect to the internet to edit this session.';

  @override
  String get contactsEditSessionInvalidTime => 'This time is unavailable in the session’s time zone.';

  @override
  String get contactsEditSessionInvalidRange => 'End time must be after start time.';

  @override
  String get crmGroupPosts => 'Group posts';

  @override
  String get crmGroupPostsEmpty => 'No group posts yet';

  @override
  String get crmGroupPostUntitled => 'Untitled post';

  @override
  String get crmGroupPostTitle => 'Title';

  @override
  String get crmGroupPostContent => 'Content';

  @override
  String get crmGroupPostNotes => 'Notes';

  @override
  String get crmGroupPostSaveUnconfirmed => 'The save could not be confirmed. Refresh to check the post before editing again.';

  @override
  String get contactsEditGroup => 'Edit group';

  @override
  String get contactsEditTag => 'Edit tag';

  @override
  String get contactsEmpty => 'No contacts yet';

  @override
  String get contactsEmptyGroups => 'No groups yet';

  @override
  String get contactsEmptySchedule => 'No sessions in the next two weeks';

  @override
  String get contactsEmptySearch => 'No contacts match this search';

  @override
  String get contactsEmptyTags => 'No tags yet';

  @override
  String get contactsEndDate => 'End date';

  @override
  String get contactsGroupGuest => 'Guest group';

  @override
  String get contactsGroupName => 'Group name';

  @override
  String get contactsGroupNameHint => 'e.g. Morning class';

  @override
  String get contactsGroupNotes => 'Notes';

  @override
  String get contactsGroups => 'Groups';

  @override
  String get contactsGuestLeads => 'Guest leads';

  @override
  String get contactsHeroQuestion => 'Who needs attention?';

  @override
  String get contactsLate => 'Late';

  @override
  String get contactsLinkedAccounts => 'Linked accounts';

  @override
  String get contactsMetrics => 'Metrics';

  @override
  String get contactsPeople => 'People';

  @override
  String get contactsPresent => 'Present';

  @override
  String get contactsPermissionDenied => 'You do not have permission to view contacts.';

  @override
  String get contactsReportCadence => 'Reporting cadence';

  @override
  String get contactsReportEmptyList => 'No reports yet.';

  @override
  String get contactsReportMonthly => 'Monthly';

  @override
  String get contactsReportQuarterly => 'Quarterly';

  @override
  String get contactsReportSearchHint => 'Search reports';

  @override
  String get contactsReportWeekly => 'Weekly';

  @override
  String get contactsReportYearly => 'Yearly';

  @override
  String get contactsReportCreate => 'Create report';

  @override
  String get contactsReportEdit => 'Edit report';

  @override
  String get contactsReportTitle => 'Report title';

  @override
  String get contactsReportTitleHint => 'Enter a title';

  @override
  String get contactsReportContentHint => 'Enter report content';

  @override
  String get contactsReportFeedbackHint => 'Enter feedback';

  @override
  String get contactsReportOffline => 'Connect to the internet to save this report.';

  @override
  String get contactsReportSaveUncertain => 'Could not confirm the save. Close and refresh before trying again.';

  @override
  String get contactsReportContent => 'Report content';

  @override
  String contactsReportPage(int page, int total) {
    return 'Page $page of $total';
  }

  @override
  String get contactsReportPeriod => 'Reporting period';

  @override
  String get contactsReportEmptyBody => 'This report has no content or feedback yet.';

  @override
  String get contactsReports => 'Reports';

  @override
  String get contactsSaved => 'Saved.';

  @override
  String get contactsSchedule => 'Schedule';

  @override
  String get contactsSections => 'Sections';

  @override
  String get contactsSearchHint => 'Search contacts by name, email, or phone';

  @override
  String get contactsStartDate => 'Start date';

  @override
  String get contactsStructure => 'Structure';

  @override
  String get contactsTagColor => 'Color';

  @override
  String get contactsTagName => 'Tag name';

  @override
  String get contactsTagNameHint => 'e.g. Beginner';

  @override
  String get contactsTags => 'Tags';

  @override
  String get contactsTitle => 'Contacts';

  @override
  String get contactsTutoring => 'Tutoring';

  @override
  String get contactsWorkforce => 'Workforce';

  @override
  String get contactsWorkspaceAttendance => 'Attendance';

  @override
  String get crmAddFeedback => 'Add feedback';

  @override
  String get crmAddress => 'Address';

  @override
  String get crmArchived => 'Archived';

  @override
  String get crmArchivedUntil => 'Archived until';

  @override
  String crmAuditActivity(String action, String subject) {
    return '$action · $subject';
  }

  @override
  String get crmAuditActor => 'Actor';

  @override
  String get crmAuditAffectedUser => 'Affected user';

  @override
  String crmAuditBy(String actor) {
    return 'By $actor';
  }

  @override
  String get crmAuditEmptyValue => 'Empty';

  @override
  String get crmAuditEvent => 'Audit event';

  @override
  String get crmAuditRange => 'Date range';

  @override
  String get crmAuditSource => 'Source';

  @override
  String get crmAuditSystem => 'System';

  @override
  String get crmAuditTab => 'Audit log';

  @override
  String get crmAuditUnknownTime => 'Time unavailable';

  @override
  String crmAuditValueChange(String before, String after) {
    return '$before to $after';
  }

  @override
  String get crmBillingUnavailable => 'Invoice access is unavailable';

  @override
  String get crmBirthday => 'Birthday';

  @override
  String get crmBulkMerge => 'Merge reviewed pairs';

  @override
  String crmBulkMergeConfirm(int count) {
    return 'Merge $count duplicate pairs into the selected surviving contacts?';
  }

  @override
  String crmBulkMergeProgress(int completed, int total) {
    return '$completed of $total merges confirmed.';
  }

  @override
  String crmBulkMergeStopped(int completed, int total) {
    return 'Stopped after $completed of $total confirmed merges. Close this sheet and check duplicates again before retrying.';
  }

  @override
  String get crmContactAccountCreate => 'Create invitation';

  @override
  String get crmContactAccountInvitation => 'Invite account holder to link';

  @override
  String get crmContactAccountInvitationInstructions => 'Choose the workspace account that should confirm this contact link.';

  @override
  String get crmContactAccountNone => 'No matching accounts';

  @override
  String get crmContactAccountRevoke => 'Revoke invitation';

  @override
  String get crmContactAccountRevokeConfirm => 'Cancel the active invitation for this contact?';

  @override
  String get crmContactAccountUnlink => 'Unlink account';

  @override
  String get crmContactAccountUnlinkConfirm => 'Remove this account’s link to the contact?';

  @override
  String get crmContactAccountSearch => 'Find a workspace account';

  @override
  String get crmContactAccountShare => 'Share invitation';

  @override
  String get crmContactAccountShareInstructions => 'Share this invitation with the selected account holder. They must sign in and confirm.';

  @override
  String get crmContactAccountUnavailable => 'The invitation could not be completed. Check the contact and the selected account before trying again.';

  @override
  String get crmCreateUser => 'Create user';

  @override
  String get crmCsvExportFields => 'CSV columns';

  @override
  String get crmCsvExportStatus => 'Contact status';

  @override
  String get crmCsvIncomplete => 'A complete export could not be confirmed. Refresh Contacts or narrow the selection and try again.';

  @override
  String get crmCsvPromotionCount => 'Linked promotion count';

  @override
  String get crmCsvPromotionNames => 'Linked promotion names';

  @override
  String get crmCsvInvalid => 'The CSV could not be read. Check the file encoding and quoted fields.';

  @override
  String crmCsvPage(int page, int total) {
    return 'Page $page of $total';
  }

  @override
  String crmCsvSkipped(int count) {
    return '$count invalid or duplicate rows skipped.';
  }

  @override
  String get crmDeleteUserConfirm => 'Delete this user?';

  @override
  String get crmDeleteUserSuccess => 'User deleted.';

  @override
  String get crmDetectDuplicates => 'Detect duplicates';

  @override
  String get crmDisplayName => 'Display name';

  @override
  String crmDuplicateResults(int count) {
    return '$count duplicate clusters found';
  }

  @override
  String get crmEmptyAudit => 'No audit events found';

  @override
  String get crmEmptyUsers => 'No users found';

  @override
  String get crmExcludedGroups => 'Excluded groups';

  @override
  String get crmExportUsers => 'Export users';

  @override
  String get crmFeedback => 'Feedback';

  @override
  String get crmFeedbackAction => 'Feedback';

  @override
  String crmFeedbackFor(String name) {
    return 'Feedback for $name';
  }

  @override
  String get crmFullName => 'Full name';

  @override
  String get crmGroup => 'Group';

  @override
  String get crmGroupMembership => 'Group membership';

  @override
  String get crmEthnicity => 'Ethnicity';

  @override
  String get crmEthnicityPlaceholder => 'Enter ethnicity';

  @override
  String get crmGender => 'Gender';

  @override
  String get crmGenderFemale => 'Female';

  @override
  String get crmGenderMale => 'Male';

  @override
  String get crmGenderOther => 'Other';

  @override
  String get crmGenderUnset => 'Not specified';

  @override
  String get crmAddGroupMember => 'Add';

  @override
  String get crmFindGroupMember => 'Find a contact to add';

  @override
  String get crmGroupMemberRole => 'Group role';

  @override
  String get crmGroupMembers => 'Group members';

  @override
  String get crmGroupMembersEmpty => 'No members yet';

  @override
  String get crmNoGroupCandidates => 'No matching contacts to add';

  @override
  String get crmGroupMembershipUnconfirmed => 'The change could not be confirmed. Refresh the group before trying again.';

  @override
  String get crmGroupStudent => 'Student';

  @override
  String get crmGroupTeacher => 'Teacher';

  @override
  String get crmRemoveGroupMember => 'Remove';

  @override
  String crmRemoveGroupMemberConfirm(String contact) {
    return 'Remove $contact from this group?';
  }

  @override
  String get crmGuestUser => 'Guest user';

  @override
  String get crmImportEmpty => 'No valid users were found in that file.';

  @override
  String crmImportPreview(int count) {
    return 'Ready to import $count users';
  }

  @override
  String crmImportSuccess(int count) {
    return 'Imported $count users.';
  }

  @override
  String get crmImportUsers => 'Import users';

  @override
  String get crmIncludedGroups => 'Included groups';

  @override
  String get crmLinkStatus => 'Link status';

  @override
  String get crmLinkedUser => 'Linked user';

  @override
  String crmMergeBlocked(String kinds) {
    return 'Contacts with this data cannot be merged yet and stay unchanged: $kinds. Merging will work again after an update.';
  }

  @override
  String crmMergeBlockedKind(String kind) {
    String _temp0 = intl.Intl.selectLogic(
      kind,
      {
        'absence_credits': 'absence credits',
        'announcements': 'topic announcements',
        'bank_accounts': 'bank account',
        'bill_splits': 'shared bills',
        'calendar_guests': 'calendar invitations',
        'email_history': 'email history',
        'mail_blocks': 'blocked mail senders',
        'parent_links': 'parent links',
        'people': 'People entry',
        'post_history': 'post history',
        'profile_links': 'profile links',
        'stock_owners': 'stock ownership',
        'tutoring_records': 'tutoring records',
        'tutoring_sessions': 'tutoring sessions',
        'other': 'other linked data',
      },
    );
    return '$_temp0';
  }

  @override
  String get crmMergeTarget => 'Merge target';

  @override
  String get crmMergeUsers => 'Merge users';

  @override
  String get crmNationalId => 'National ID';

  @override
  String get crmNationalIdPlaceholder => 'Enter national ID';

  @override
  String get crmNote => 'Note';

  @override
  String get crmPermissionDenied => 'You do not have permission to access this Contacts view.';

  @override
  String get crmOutstandingSubscriptions => 'Outstanding subscriptions';

  @override
  String get crmPhone => 'Phone';

  @override
  String get crmRequireAttention => 'Require attention';

  @override
  String get crmSearchAuditHint => 'Search audit actor or affected user';

  @override
  String get crmSearchUsersHint => 'Search users by name, email, or phone';

  @override
  String get crmStatus => 'Status';

  @override
  String get crmTitle => 'Contacts';

  @override
  String get crmUploadAvatar => 'Upload avatar';

  @override
  String get crmUsersTab => 'Users';

  @override
  String get dashboardActiveTasksLabel => 'Active tasks';

  @override
  String get dashboardAssignedToMe => 'My tasks';

  @override
  String get dashboardEventAllDay => 'All day';

  @override
  String dashboardEventsMetric(Object count) {
    return '$count next up';
  }

  @override
  String get dashboardGreeting => 'Welcome back!';

  @override
  String get dashboardMailInbox => 'Mail Inbox';

  @override
  String get dashboardNoAssignedTasks => 'No active tasks assigned to you.';

  @override
  String get dashboardNoAssignedTasksDescription => 'You\'re clear for now. New work will appear here.';

  @override
  String get dashboardNoUpcomingEvents => 'No upcoming timed events in the next 7 days.';

  @override
  String get dashboardNoUpcomingEventsDescription => 'Your schedule looks open.';

  @override
  String get dashboardNoUpcomingMeetings => 'No meetings coming up';

  @override
  String get dashboardOpenCalendar => 'Open';

  @override
  String get dashboardOpenTasks => 'Open';

  @override
  String dashboardOverdueMetric(Object count) {
    return '$count overdue';
  }

  @override
  String get dashboardQuickActions => 'Quick actions';

  @override
  String get dashboardQuickLaunch => 'Quick launch';

  @override
  String get dashboardTaskNoDate => 'No due date';

  @override
  String get dashboardTaskOverdue => 'Overdue';

  @override
  String get dashboardTaskToday => 'Today';

  @override
  String get dashboardTaskTomorrow => 'Tomorrow';

  @override
  String get dashboardTaskUpcoming => 'Upcoming';

  @override
  String dashboardTasksMetric(Object count) {
    return '$count active';
  }

  @override
  String get dashboardTodayTitle => 'Today at a glance';

  @override
  String get dashboardUntitledEvent => 'Untitled event';

  @override
  String get dashboardUpcomingEvents => 'Upcoming events';

  @override
  String get dashboardUpcomingMeetings => 'Upcoming meetings';

  @override
  String get desktopUpdateAutoDownload => 'Download updates automatically';

  @override
  String get desktopUpdateAutoInstall => 'Install automatically at startup';

  @override
  String get desktopUpdateCancel => 'Cancel scheduled update';

  @override
  String get desktopUpdateCheck => 'Check and download updates';

  @override
  String get desktopUpdateCheckFailed => 'Couldn’t check or download updates. Try again later.';

  @override
  String get desktopUpdateChecking => 'Checking for updates…';

  @override
  String get desktopUpdateContinue => 'Continue without installing';

  @override
  String get desktopUpdateCurrent => 'Tuturuuu is up to date.';

  @override
  String get desktopUpdateDismiss => 'Dismiss update';

  @override
  String get desktopUpdateDownloading => 'Downloading update…';

  @override
  String get desktopUpdateFailed => 'Update could not be installed. Your current version is still available.';

  @override
  String get desktopUpdateInstall => 'Install and restart';

  @override
  String get desktopUpdateInstalling => 'Installing update…';

  @override
  String get desktopUpdateManual => 'Download manually';

  @override
  String get desktopUpdateNextLaunch => 'Install on next launch';

  @override
  String get desktopUpdateOffline => 'Reconnect to check for updates.';

  @override
  String get desktopUpdatePermission => 'Your system may ask for permission.';

  @override
  String desktopUpdateReady(String version) {
    return 'Tuturuuu $version is ready to install.';
  }

  @override
  String get desktopUpdateSaveFailed => 'Couldn’t save update preferences. Try again.';

  @override
  String get desktopUpdateScheduled => 'Update scheduled for the next startup.';

  @override
  String get desktopUpdateTitle => 'Desktop updates';

  @override
  String get desktopUpdateUnsigned => 'Unsigned Windows updates require manual installation.';

  @override
  String get desktopUpdateWindowsManual => 'Windows couldn’t verify the publisher. Check the release before installing manually.';

  @override
  String get deviceMfaActionFailed => 'Could not finish this step';

  @override
  String get deviceMfaCancelled => 'Device verification was cancelled. Try again and confirm with Face ID, fingerprint, or your device passcode.';

  @override
  String get deviceMfaClose => 'Close authenticator';

  @override
  String get deviceMfaCodeHint => 'Enter this code on your other device. It changes every 30 seconds.';

  @override
  String get deviceMfaCurrentDevice => 'This device';

  @override
  String get deviceMfaDefaultName => 'Tuturuuu mobile';

  @override
  String get deviceMfaDeny => 'Deny request';

  @override
  String get deviceMfaDescription => 'Use this device to verify sign-ins, show a one-time code, or approve another device.';

  @override
  String get deviceMfaEnroll => 'Register this device';

  @override
  String get deviceMfaEnrollWarning => 'Keep another authenticator as a backup. Registration may require signing in again on your other devices. This device’s secret stays in its secure storage.';

  @override
  String get deviceMfaError => 'Could not complete verification. Check your connection and authenticator, then try again.';

  @override
  String get deviceMfaExistingRequired => 'Verify your existing authenticator in your account sign-in flow, then return here to finish setup.';

  @override
  String get deviceMfaExpired => 'This request expired. Start again on the other device.';

  @override
  String get deviceMfaHideCode => 'Hide code';

  @override
  String get deviceMfaLockHint => 'Only your registered devices can approve sign-ins. Unlock here before registering another device.';

  @override
  String get deviceMfaLockRecoveryHint => 'Keep a second trusted device before locking registrations. If you lose every trusted device, you cannot unlock this setting from a new device.';

  @override
  String get deviceMfaLockTitle => 'Lock new registrations';

  @override
  String get deviceMfaLocked => 'New registrations are locked. Open these settings on an existing trusted device to unlock them.';

  @override
  String get deviceMfaManage => 'Set up authenticator';

  @override
  String get deviceMfaName => 'Device name';

  @override
  String get deviceMfaNeedBackup => 'Register a second trusted device before locking new registrations.';

  @override
  String get deviceMfaNoRequests => 'No sign-in requests. Start a sign-in on your other device.';

  @override
  String get deviceMfaNotNow => 'Not now';

  @override
  String get deviceMfaNumberHint => 'Enter the six-digit number shown on the device you are signing in to. Only approve a request you started.';

  @override
  String get deviceMfaNumberTitle => 'Is this your sign-in?';

  @override
  String get deviceMfaOffline => 'Could not reach Tuturuuu. Check your connection and try again.';

  @override
  String get deviceMfaPending => 'Setup incomplete';

  @override
  String get deviceMfaQrPaste => 'Enter a sign-in link';

  @override
  String get deviceMfaQrPasteHint => 'Paste the Tuturuuu sign-in QR link from your other device.';

  @override
  String get deviceMfaRateLimited => 'Too many attempts. Wait a minute before trying again.';

  @override
  String get deviceMfaReady => 'This device is registered';

  @override
  String get deviceMfaRemove => 'Remove this authenticator';

  @override
  String get deviceMfaRemoveDeviceHint => 'This device will no longer approve sign-ins or generate valid codes.';

  @override
  String get deviceMfaRemoveHint => 'This device will stop generating valid codes. Keep another sign-in method available.';

  @override
  String get deviceMfaRemoveTrusted => 'Remove trusted device';

  @override
  String get deviceMfaReview => 'Review sign-in request';

  @override
  String get deviceMfaSessionExpired => 'Your session could not be verified. Sign in again before changing authenticators.';

  @override
  String get deviceMfaShowCode => 'Show verification code';

  @override
  String get deviceMfaSuggestBody => 'Approve your sign-ins with device verification and generate codes for your other devices. You can manage trusted devices in Security settings.';

  @override
  String get deviceMfaSuggestTitle => 'Make this your authenticator?';

  @override
  String get deviceMfaTitle => 'Device authenticator';

  @override
  String get deviceMfaTrustedTitle => 'Trusted authenticators';

  @override
  String get deviceMfaUnavailable => 'Authenticator registration is temporarily unavailable. Try again shortly.';

  @override
  String get deviceMfaUseDevice => 'Verify with this device';

  @override
  String get deviceMfaVerifyReason => 'Verify your identity to use your Tuturuuu authenticator';

  @override
  String get deviceMfaWorking => 'Checking device security…';

  @override
  String get deviceMfaHubSubtitle => 'Approve sign-ins and show codes';

  @override
  String get deviceMfaNotRegisteredTitle => 'This device isn\'t registered';

  @override
  String deviceMfaTrustedSummary(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count trusted devices',
      one: '1 trusted device',
    );
    return '$_temp0';
  }

  @override
  String deviceMfaAddedOn(String date) {
    return 'Added $date';
  }

  @override
  String get deviceMfaRegistrationSection => 'Registration';

  @override
  String get deviceMfaBackupCalloutTitle => 'Keep a second trusted device';

  @override
  String get deviceMfaRemoveConfirmTitle => 'Remove this authenticator?';

  @override
  String deviceMfaRemoveTrustedNamed(String device) {
    return 'Remove $device';
  }

  @override
  String deviceMfaRemoveTrustedConfirmTitle(String device) {
    return 'Remove $device?';
  }

  @override
  String deviceMfaCodeChangesIn(int seconds) {
    String _temp0 = intl.Intl.pluralLogic(
      seconds,
      locale: localeName,
      other: 'Changes in $seconds seconds',
      one: 'Changes in 1 second',
    );
    return '$_temp0';
  }

  @override
  String get documentsBlockBibliography => 'Bibliography';

  @override
  String get documentsBlockEditOnWeb => 'Edit on the web';

  @override
  String get documentsBlockToggle => 'Toggle';

  @override
  String get documentsBlockUnsupported => 'Web-only block';

  @override
  String get documentsBlockVideo => 'YouTube video';

  @override
  String get documentsColorNone => 'None';

  @override
  String get documentsContentHint => 'Start writing...';

  @override
  String get documentsCreated => 'Document created.';

  @override
  String get documentsDelete => 'Delete document';

  @override
  String get documentsDeleteConfirm => 'Delete this document? This cannot be undone.';

  @override
  String get documentsDeleted => 'Document deleted.';

  @override
  String get documentsDocumentName => 'Document name';

  @override
  String get documentsEditor => 'Editor';

  @override
  String get documentsEmptyDescription => 'No documents yet. Create one to capture decisions, notes, or plans.';

  @override
  String get documentsEmptyFiltered => 'No documents match this filter.';

  @override
  String get documentsFilterAll => 'All';

  @override
  String get documentsFilterPrivate => 'Private';

  @override
  String get documentsFilterPublic => 'Public';

  @override
  String get documentsFormatAlignCenter => 'Align center';

  @override
  String get documentsFormatAlignLeft => 'Align left';

  @override
  String get documentsFormatAlignRight => 'Align right';

  @override
  String get documentsFormatBold => 'Bold';

  @override
  String get documentsFormatBullets => 'Bulleted list';

  @override
  String get documentsFormatChecklist => 'Checklist';

  @override
  String get documentsFormatCode => 'Inline code';

  @override
  String get documentsFormatCodeBlock => 'Code block';

  @override
  String get documentsFormatDivider => 'Divider';

  @override
  String get documentsFormatHeading1 => 'Heading 1';

  @override
  String get documentsFormatHeading2 => 'Heading 2';

  @override
  String get documentsFormatHeading3 => 'Heading 3';

  @override
  String get documentsFormatHighlight => 'Highlight';

  @override
  String get documentsFormatIndent => 'Indent';

  @override
  String get documentsFormatItalic => 'Italic';

  @override
  String get documentsFormatLink => 'Link';

  @override
  String get documentsFormatNumbers => 'Numbered list';

  @override
  String get documentsFormatOutdent => 'Outdent';

  @override
  String get documentsFormatQuote => 'Quote';

  @override
  String get documentsFormatRedo => 'Redo';

  @override
  String get documentsFormatStrike => 'Strikethrough';

  @override
  String get documentsFormatSubscript => 'Subscript';

  @override
  String get documentsFormatSuperscript => 'Superscript';

  @override
  String get documentsFormatTextColor => 'Text color';

  @override
  String get documentsFormatUnderline => 'Underline';

  @override
  String get documentsFormatUndo => 'Undo';

  @override
  String get documentsImageDelete => 'Delete image';

  @override
  String get documentsImageEdit => 'Edit image';

  @override
  String get documentsImageSize => 'Size';

  @override
  String get documentsImageView => 'View image';

  @override
  String get documentsInlineCitation => 'Citation';

  @override
  String get documentsInlineUnsupported => 'Web-only item';

  @override
  String get documentsInsertCamera => 'Take photo';

  @override
  String get documentsInsertFile => 'Attach file';

  @override
  String get documentsInsertImage => 'Image';

  @override
  String get documentsInsertMention => 'Mention';

  @override
  String get documentsInsertTable => 'Table';

  @override
  String get documentsInsertVideo => 'Video';

  @override
  String get documentsLinkPlaceholder => 'https://';

  @override
  String get documentsLinkTitle => 'Link';

  @override
  String get documentsMentionCustomDate => 'Pick a date';

  @override
  String get documentsMentionDates => 'Dates';

  @override
  String get documentsMentionEmpty => 'No matches';

  @override
  String get documentsMentionNextMonth => 'Next month';

  @override
  String get documentsMentionNextWeek => 'Next week';

  @override
  String get documentsMentionPeople => 'People';

  @override
  String get documentsMentionProjects => 'Projects';

  @override
  String get documentsMentionSearch => 'Search people, projects and tasks';

  @override
  String get documentsMentionTasks => 'Tasks';

  @override
  String get documentsMentionToday => 'Today';

  @override
  String get documentsMentionTomorrow => 'Tomorrow';

  @override
  String get documentsMentionUntitledProject => 'Untitled project';

  @override
  String get documentsMentionUntitledTask => 'Untitled task';

  @override
  String get documentsMentionWorkspace => 'Workspace';

  @override
  String get documentsMentionWorkspaces => 'Workspaces';

  @override
  String get documentsNewDocument => 'New document';

  @override
  String get documentsOwnerUnknown => 'Unknown';

  @override
  String get documentsOwnerWorkspace => 'Workspace';

  @override
  String get documentsOwnerYou => 'You';

  @override
  String get documentsPublic => 'Public document';

  @override
  String get documentsSaveError => 'Could not save';

  @override
  String get documentsSaved => 'Saved';

  @override
  String get documentsSaving => 'Saving';

  @override
  String get documentsSearchHint => 'Search documents';

  @override
  String get documentsShare => 'Share';

  @override
  String get documentsSort => 'Sort';

  @override
  String get documentsSortEdited => 'Last edited';

  @override
  String get documentsSortTitle => 'Title';

  @override
  String get documentsSubtitle => 'Draft and maintain workspace knowledge.';

  @override
  String get documentsTableAddColumn => 'Add column';

  @override
  String get documentsTableAddRow => 'Add row';

  @override
  String get documentsTableColumns => 'Columns';

  @override
  String get documentsTableDelete => 'Delete table';

  @override
  String get documentsTableEdit => 'Edit table';

  @override
  String get documentsTableHeaderRow => 'Header row';

  @override
  String get documentsTableInsert => 'Insert';

  @override
  String get documentsTableInsertTitle => 'Insert table';

  @override
  String get documentsTableMergedCells => 'Merged cells keep their layout. Edit their text here.';

  @override
  String get documentsTableRemoveColumn => 'Remove last column';

  @override
  String get documentsTableRemoveRow => 'Remove last row';

  @override
  String get documentsTableRichCells => 'Formatted cells keep their formatting. Edit them on the web.';

  @override
  String get documentsTableRows => 'Rows';

  @override
  String get documentsTitle => 'Documents';

  @override
  String get documentsUntitled => 'Untitled';

  @override
  String get documentsUpdated => 'Document saved.';

  @override
  String get documentsUploadFailed => 'Couldn\'t upload the file';

  @override
  String get documentsUploadFileTooLarge => 'Files can be at most 100 MB.';

  @override
  String get documentsUploadImageTooLarge => 'Images can be at most 5 MB.';

  @override
  String get documentsUploadVideoTooLarge => 'Videos can be at most 50 MB.';

  @override
  String get documentsUploading => 'Uploading…';

  @override
  String get documentsVisibilityPrivate => 'Only workspace members';

  @override
  String get documentsVisibilityPublic => 'Anyone with the link';

  @override
  String get downloadNetworkContinue => 'Continue';

  @override
  String get downloadNetworkUseWifi => 'Use Wi-Fi';

  @override
  String get downloadNetworkWarningBody => 'This download may use a large amount of data. Choose Continue to allow mobile data, or Use Wi-Fi to wait for Wi-Fi.';

  @override
  String get downloadNetworkWarningTitle => 'Download using mobile data?';

  @override
  String get driveCopyPath => 'Copy path';

  @override
  String get driveCreateFolder => 'Create folder';

  @override
  String driveDeleteManyConfirm(int count) {
    return 'Delete $count selected items?';
  }

  @override
  String driveDeleteSelected(int count) {
    return 'Delete selected ($count)';
  }

  @override
  String get driveDeleteSingleConfirm => 'Delete this item?';

  @override
  String get driveDeleteSuccess => 'Items deleted.';

  @override
  String get driveEmptyState => 'This folder is empty.';

  @override
  String get driveExportLinksTitle => 'Export links';

  @override
  String get driveFilesLabel => 'Files';

  @override
  String get driveFolderCreated => 'Folder created.';

  @override
  String get driveFolderLabel => 'Folder';

  @override
  String get driveFolderName => 'Folder name';

  @override
  String get driveFolderPath => 'Folder path';

  @override
  String get driveGoUp => 'Up';

  @override
  String get driveGridView => 'Grid view';

  @override
  String get driveLimitLabel => 'Limit';

  @override
  String get driveLinkCopied => 'Link copied.';

  @override
  String get driveListView => 'List view';

  @override
  String get driveMoveConflict => 'An entry with this name already exists.';

  @override
  String get driveMoveHere => 'Move here';

  @override
  String driveMoveLimit(int limit) {
    return 'Select up to $limit entries to move.';
  }

  @override
  String get driveMoveMissing => 'The source entry or destination folder could not be found.';

  @override
  String get driveMoveNoFolders => 'No subfolders';

  @override
  String driveMovePartial(int moved, int total, String reason) {
    return '$moved of $total files moved. $reason';
  }

  @override
  String get driveMoveProvider => 'Moving entries is unavailable for this workspace’s storage provider.';

  @override
  String get driveMoveSizeUnknown => 'Could not verify the size of an entry.';

  @override
  String get driveMoveSkipped => 'Skipped after the move stopped.';

  @override
  String driveMoveSummary(int moved, int total) {
    return 'Moved $moved of $total entries';
  }

  @override
  String get driveMoveTitle => 'Move to folder';

  @override
  String get driveMoveTooLarge => 'Move fewer entries or choose a smaller folder.';

  @override
  String get driveMoveUncertain => 'The move result is unknown. Check both folders before trying again.';

  @override
  String get drivePathCopied => 'Path copied.';

  @override
  String get drivePermissionDenied => 'You do not have permission to manage Drive.';

  @override
  String get driveRenameHint => 'New name';

  @override
  String get driveRenameSuccess => 'Item renamed.';

  @override
  String get driveRootLabel => 'Root';

  @override
  String get driveSearchHint => 'Search files and folders';

  @override
  String get driveSortNameAsc => 'Name (A-Z)';

  @override
  String get driveSortNameDesc => 'Name (Z-A)';

  @override
  String get driveSortSize => 'Largest size';

  @override
  String get driveSortUpdated => 'Recently updated';

  @override
  String get driveStorageUsage => 'Storage usage';

  @override
  String get driveTitle => 'Drive';

  @override
  String get driveUploadFiles => 'Upload files';

  @override
  String get driveUsageLabel => 'Usage';

  @override
  String get driveUsedLabel => 'Used';

  @override
  String get educationAddOption => 'Add option';

  @override
  String get educationAttemptQuizSetLabel => 'Quiz set';

  @override
  String get educationAttemptStatusCompleted => 'Completed';

  @override
  String get educationAttemptStatusIncomplete => 'Incomplete';

  @override
  String get educationAttemptStatusLabel => 'Status';

  @override
  String get educationAttemptsLabel => 'Attempts';

  @override
  String get educationContinueLearning => 'Continue learning';

  @override
  String get educationAttemptsSubtitle => 'Review learner submissions, completion state, and answer detail.';

  @override
  String get educationClearFilters => 'Clear filters';

  @override
  String get educationCourseDescriptionLabel => 'Description';

  @override
  String educationCourseModules(num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count modules',
      one: '$count module',
    );
    return '$_temp0';
  }

  @override
  String get educationCourseNameLabel => 'Course name';

  @override
  String get educationCoursesLabel => 'Courses';

  @override
  String get educationCoursesSubtitle => 'Manage learning tracks, descriptions, and module-ready course records.';

  @override
  String get educationCreateCourse => 'Create course';

  @override
  String get educationCreateFlashcard => 'Create flashcard';

  @override
  String get educationCreateQuiz => 'Create quiz';

  @override
  String get educationCreateQuizSet => 'Create quiz set';

  @override
  String educationDeleteCourseConfirm(String name) {
    return 'Delete $name?';
  }

  @override
  String get educationDeleteFlashcardConfirm => 'Delete this flashcard?';

  @override
  String get educationDeleteQuizConfirm => 'Delete this quiz?';

  @override
  String educationDeleteQuizSetConfirm(String name) {
    return 'Delete $name?';
  }

  @override
  String get educationEditCourse => 'Edit course';

  @override
  String get educationEditFlashcard => 'Edit flashcard';

  @override
  String get educationEditQuiz => 'Edit quiz';

  @override
  String get educationEditQuizSet => 'Edit quiz set';

  @override
  String get educationEmptyAttempts => 'No attempts match the current filters.';

  @override
  String get educationEmptyCourses => 'No courses yet.';

  @override
  String get educationEmptyFlashcards => 'No flashcards yet.';

  @override
  String get educationEmptyQuizSets => 'No quiz sets yet.';

  @override
  String get educationEmptyQuizzes => 'No quizzes yet.';

  @override
  String get educationFlashcardBackLabel => 'Back';

  @override
  String get educationFlashcardFrontLabel => 'Front';

  @override
  String get educationFlashcardShowAnswer => 'Show answer';

  @override
  String get educationFlashcardShowPrompt => 'Show prompt';

  @override
  String get educationLibraryFlashcardsLabel => 'Flashcards';

  @override
  String get educationLibraryFlashcardsSubtitle => 'Build quick memorization prompts with front and back content.';

  @override
  String get educationLibraryLabel => 'Library';

  @override
  String get educationLibraryQuizSetsLabel => 'Quiz sets';

  @override
  String get educationLibraryQuizSetsSubtitle => 'Organize assessments into reusable sets for modules and attempts.';

  @override
  String get educationLibraryQuizzesLabel => 'Quizzes';

  @override
  String get educationLibraryQuizzesSubtitle => 'Maintain question banks, answer choices, and correctness rules.';

  @override
  String get educationLibrarySubtitle => 'Manage reusable assessment assets for the workspace learning library.';

  @override
  String get educationOverviewHighlightsTitle => 'Highlights';

  @override
  String get educationOverviewLabel => 'Overview';

  @override
  String get educationOverviewRecentAttemptsTitle => 'Recent attempts';

  @override
  String get educationOverviewRecentCoursesTitle => 'Recent courses';

  @override
  String get educationOverviewSubtitle => 'Track learning structure, practice assets, and learner progress in one mobile workspace.';

  @override
  String get educationPracticeTitle => 'Practice';

  @override
  String get educationQuizOptionExplanationLabel => 'Explanation';

  @override
  String educationQuizOptionLabel(int index) {
    return 'Option $index';
  }

  @override
  String get educationQuizOptionValueLabel => 'Option text';

  @override
  String get educationQuizCheck => 'Check';

  @override
  String get educationQuizCorrect => 'Correct';

  @override
  String get educationQuizIncorrect => 'Not quite';

  @override
  String get educationQuizLocalNote => 'This score stays on this device.';

  @override
  String get educationQuizSaved => 'Saved to your attempts.';

  @override
  String educationCourseCompletion(int percent) {
    return '$percent% complete';
  }

  @override
  String get educationQuizQuestionLabel => 'Question';

  @override
  String educationQuizScore(Object correct, Object total) {
    return '$correct of $total';
  }

  @override
  String get educationQuizSetNameLabel => 'Quiz set name';

  @override
  String get educationSearchCoursesHint => 'Search courses';

  @override
  String get educationSearchFlashcardsHint => 'Search flashcards';

  @override
  String get educationSearchQuizSetsHint => 'Search quiz sets';

  @override
  String get educationSearchQuizzesHint => 'Search quizzes';

  @override
  String get educationTitle => 'Education';

  @override
  String get emailLabel => 'Email';

  @override
  String get financeActivityClearSearch => 'Clear search';

  @override
  String get financeActivityDefaultHint => 'Search and review money movement by day.';

  @override
  String get financeActivityLabel => 'Activity';

  @override
  String get financeActivitySearchEmptyBody => 'Try a different keyword, wallet, or category name.';

  @override
  String get financeActivitySearchHint => 'Search is open. Filter by merchant, wallet, or category.';

  @override
  String financeActivitySearchResults(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count transactions matched',
      one: '1 transaction matched',
      zero: 'No matches yet',
    );
    return '$_temp0';
  }

  @override
  String get financeAddAttachments => 'Add attachments';

  @override
  String get financeAddFirstTransaction => 'Add first transaction';

  @override
  String get financeAddTransaction => 'Add';

  @override
  String get financeAttachReceipt => 'Attach receipt';

  @override
  String get financeCloseTransactionForm => 'Close new transaction';

  @override
  String get financeNewTransaction => 'New transaction';

  @override
  String get financeRecentIncomeEntries => 'Recent income entries';

  @override
  String get financeRecentExpenseEntries => 'Recent expense entries';

  @override
  String financeTotalInCurrency(String currency) {
    return 'Total in $currency';
  }

  @override
  String get financeTransactionDate => 'Date';

  @override
  String get financeTransactionNote => 'Note';

  @override
  String get financeTransactionNotePlaceholder => 'Add a note';

  @override
  String get financeTransactionSaved => 'Transaction saved';

  @override
  String get financeAmount => 'Amount';

  @override
  String financeAttachmentCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count files selected',
      one: '1 file selected',
      zero: 'No files selected',
    );
    return '$_temp0';
  }

  @override
  String get financeAttachmentEmpty => 'No attachments selected';

  @override
  String financeAttachmentHint(int count, String size) {
    return 'Attach up to $count files. Max $size each.';
  }

  @override
  String get financeAttachmentLimitReached => 'Attachment limit reached';

  @override
  String financeAttachmentRejected(int count, String size) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count files were too large or over the limit. Max $size each.',
      one: '1 file was too large. Max $size.',
    );
    return '$_temp0';
  }

  @override
  String financeAttachmentUploadFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count attachments failed to upload',
      one: '1 attachment failed to upload',
    );
    return '$_temp0';
  }

  @override
  String financeAttachmentUploadSuccess(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count attachments uploaded',
      one: '1 attachment uploaded',
    );
    return '$_temp0';
  }

  @override
  String get financeAttachmentUploaded => 'Uploaded';

  @override
  String get financeAttachmentUploading => 'Uploading...';

  @override
  String get financeAttachments => 'Attachments';

  @override
  String get financeBasic => 'Basic';

  @override
  String get financeCategories => 'Categories';

  @override
  String get financeCategory => 'Category';

  @override
  String get financeCategoryDialogSubtitle => 'Define how this category should look and whether it counts as income or expense.';

  @override
  String get financeCategoryNameRequired => 'Category name is required';

  @override
  String get financeCheckpointsActualBalance => 'Actual balance';

  @override
  String financeCheckpointsActualBalanceWithCurrency(String currency) {
    return 'Actual balance ($currency)';
  }

  @override
  String get financeCheckpointsActualDelta => 'Actual delta';

  @override
  String get financeCheckpointsAmountRequired => 'Enter a valid actual balance';

  @override
  String get financeCheckpointsBalancePlaceholder => 'Enter balance';

  @override
  String get financeCheckpointsBatchDescription => 'Enter actual balances for every wallet you want to checkpoint at the same time.';

  @override
  String get financeCheckpointsBatchRecord => 'All-wallet check';

  @override
  String get financeCheckpointsBatchSaved => 'Wallet checkpoints saved';

  @override
  String get financeCheckpointsCategory => 'Category';

  @override
  String get financeCheckpointsCheckedAt => 'Checked at';

  @override
  String get financeCheckpointsCheckedAtRequired => 'Enter a valid checked-at time';

  @override
  String get financeCheckpointsCreateAdjustment => 'Create adjustment transaction';

  @override
  String get financeCheckpointsCreateReconciliation => 'Create reconciliation';

  @override
  String get financeCheckpointsCurrentVariance => 'Current variance';

  @override
  String get financeCheckpointsDelete => 'Delete checkpoint';

  @override
  String get financeCheckpointsDeleteDescription => 'Delete this checkpoint and recalculate the wallet audit timeline.';

  @override
  String get financeCheckpointsDeleted => 'Checkpoint deleted';

  @override
  String get financeCheckpointsDescription => 'Record real balances, compare ledger movement, and resolve differences between checks.';

  @override
  String get financeCheckpointsDescriptionLabel => 'Description';

  @override
  String get financeCheckpointsEdit => 'Edit checkpoint';

  @override
  String get financeCheckpointsEntriesRequired => 'Enter at least one wallet balance';

  @override
  String get financeCheckpointsLatest => 'Latest checkpoint';

  @override
  String get financeCheckpointsLedgerBalance => 'Ledger balance';

  @override
  String get financeCheckpointsLedgerDelta => 'Ledger delta';

  @override
  String get financeCheckpointsNoCategory => 'No category';

  @override
  String get financeCheckpointsNoCheckpoint => 'No checkpoint';

  @override
  String get financeCheckpointsNoCheckpointDetail => 'Record a checkpoint to start audited balance tracking.';

  @override
  String get financeCheckpointsNoCheckpointShort => 'No checkpoint';

  @override
  String get financeBillSplitNew => 'New split';

  @override
  String get financeBillSplitName => 'Bill name';

  @override
  String get financeBillSplitNamePlaceholder => 'e.g. Dinner';

  @override
  String get financeBillSplitMethod => 'Split method';

  @override
  String get financeBillSplitEqual => 'Equal shares';

  @override
  String get financeBillSplitExact => 'Exact amounts';

  @override
  String get financeBillSplitPercentage => 'Percentages';

  @override
  String financeBillSplitExactShare(String name, String currency) {
    return 'Share for $name ($currency)';
  }

  @override
  String financeBillSplitPercentageShare(String name) {
    return 'Share for $name (%)';
  }

  @override
  String get financeBillSplitExactTotal => 'Enter a share for each attendee that adds up to the bill total.';

  @override
  String get financeBillSplitPercentageTotal => 'Enter a percentage for each attendee that adds up to 100%.';

  @override
  String financeBillSplitAmount(String currency) {
    return 'Total ($currency)';
  }

  @override
  String get financeBillSplitPeopleEmpty => 'Search for a workspace contact or member.';

  @override
  String get financeBillSplitAddPerson => 'Add a person';

  @override
  String get financeBillSplitUnnamed => 'Unnamed person';

  @override
  String get financeBillSplitPayer => 'Payer';

  @override
  String get financeBillSplitPreview => 'Preview split';

  @override
  String get financeBillSplitComment => 'Add comment';

  @override
  String get financeBillSplitPaid => 'I paid';

  @override
  String get financeBillSplitConfirm => 'Confirm';

  @override
  String get financeBillSplitActivity => 'Activity';

  @override
  String get financeBillSplitPending => 'Awaiting confirmation';

  @override
  String get financeBillSplitConfirmed => 'Confirmed';

  @override
  String get financeBillSplitAttachProof => 'Attach proof (up to 256 KB)';

  @override
  String get financeBillSplitProofAttached => 'Proof attached';

  @override
  String get financeBillSplitProofUnavailable => 'Choose a PNG, JPEG, or WebP image up to 256 KB.';

  @override
  String get financeBillSplitViewProof => 'View payment proof';

  @override
  String get financeBillSplits => 'Bill splits';

  @override
  String get financeBillSplitsEmpty => 'No bill splits yet';

  @override
  String get financeBillSplitsUnavailable => 'Bill splits are unavailable';

  @override
  String get financeBillSplitCopyLink => 'Copy signed-in link';

  @override
  String get financeBillSplitLinkCopied => 'Link copied';

  @override
  String get financeBillSplitViewSettlement => 'View settlement';

  @override
  String get financeBillSplitBalances => 'Balances';

  @override
  String get financeBillSplitSettlement => 'Settlement';

  @override
  String get financeBillSplitSuggested => 'Suggested settlement';

  @override
  String get financeBillSplitNoTransfers => 'No transfers due';

  @override
  String financeBillSplitPays(String from, String to) {
    return '$from pays $to';
  }

  @override
  String get financeCheckpointsNoWallets => 'No wallets available';

  @override
  String get financeCheckpointsNoWalletsDetail => 'Create wallets before recording finance checkpoints.';

  @override
  String get financeCheckpointsNote => 'Note';

  @override
  String get financeCheckpointsNotePlaceholder => 'Optional context for this checkpoint';

  @override
  String get financeCheckpointsOverviewHint => 'Record actual balances and review unresolved audit windows.';

  @override
  String get financeCheckpointsReconcile => 'Reconcile';

  @override
  String financeCheckpointsReconcileDefaultDescription(String wallet) {
    return 'Wallet reconciliation for $wallet';
  }

  @override
  String get financeCheckpointsReconcileDescription => 'Create a non-reporting adjustment transaction for the signed variance in this window.';

  @override
  String get financeCheckpointsReconciliationClean => 'Checkpoint is already clean';

  @override
  String get financeCheckpointsReconciliationCreated => 'Reconciliation transaction created';

  @override
  String get financeCheckpointsRecord => 'Record checkpoint';

  @override
  String financeCheckpointsRecordDescription(String wallet) {
    return 'Save the actual balance visible in $wallet.';
  }

  @override
  String get financeCheckpointsSaveReview => 'Save checkpoint';

  @override
  String get financeCheckpointsSaved => 'Checkpoint saved';

  @override
  String get financeCheckpointsSharedNote => 'Shared note';

  @override
  String get financeCheckpointsShortLabel => 'Checkpoints';

  @override
  String get financeCheckpointsTimeline => 'Checkpoint timeline';

  @override
  String get financeCheckpointsTitle => 'Wallet checkpoints';

  @override
  String get financeCheckpointsTransactionCountHint => 'Transaction counts are based on ledger activity inside each window.';

  @override
  String get financeCheckpointsVariance => 'Variance';

  @override
  String financeCheckpointsVarianceValue(String value) {
    return 'Variance: $value';
  }

  @override
  String get financeCheckpointsWalletsSubtitle => 'Pick a wallet to review its latest checkpoint and reconciliation windows.';

  @override
  String get financeCheckpointsWalletsTitle => 'Wallet audit';

  @override
  String get financeCheckpointsWindows => 'Reconciliation windows';

  @override
  String get financeCheckpointsWindowsSubtitle => 'Each window compares real movement against ledger movement between two checkpoints.';

  @override
  String get financeConfidentialAmount => 'Confidential amount';

  @override
  String get financeConfidentialCategory => 'Confidential category';

  @override
  String get financeConfidentialDescription => 'Confidential description';

  @override
  String get financeCreateCategory => 'Create category';

  @override
  String get financeCreateFirstWallet => 'Create first wallet';

  @override
  String get financeCreateTag => 'Create tag';

  @override
  String get financeCreateTransaction => 'Create transaction';

  @override
  String get financeCreateWallet => 'Create wallet';

  @override
  String get financeCurrencyPickerSubtitle => 'Choose the code that best matches how this wallet is tracked.';

  @override
  String get financeDeleteCategory => 'Delete category';

  @override
  String get financeDeleteCategoryConfirm => 'Delete this category? Only a category that nothing uses can be deleted.';

  @override
  String get financeDeleteCategoryInUse => 'This category is still in use, so it can\'t be deleted. Move its transactions and budgets to another category first. A category used by an invoice can\'t be deleted. Some records may be in wallets you can\'t see.';

  @override
  String get financeDeletePaymentHasInvoice => 'This transaction, or the other side of its transfer, belongs to an invoice, so it can\'t be deleted on its own. Open the invoice to change or delete it.';

  @override
  String get financeDeleteTag => 'Delete tag';

  @override
  String get financeDeleteTagConfirm => 'Delete this tag?';

  @override
  String get financeDeleteTransaction => 'Delete transaction';

  @override
  String get financeDeleteTransactionConfirm => 'Delete this transaction? If it pays a debt or loan, that payment is removed from the debt or loan too.';

  @override
  String get financeDeleteTransferConfirm => 'Delete this transfer from both wallets? If either transaction pays a debt or loan, that payment is removed from the debt or loan too.';

  @override
  String get financeDeleteWallet => 'Delete wallet';

  @override
  String get financeDeleteWalletConfirm => 'Delete this wallet? All of its transactions, budgets, recurring transactions, interest settings, credit card settings, checkpoints, SePay link and role access will be deleted too.';

  @override
  String get financeDeleteWalletHasDebtPayments => 'This wallet has debt or loan payments, so it can\'t be deleted. Archive it on the Wallet checkpoints page instead.';

  @override
  String get financeDeleteWalletHasInvoices => 'This wallet has invoices or invoice payments, so it can\'t be deleted. Archive it on the Wallet checkpoints page instead.';

  @override
  String get financeDeleteWalletHasSepayEvents => 'This wallet has SePay bank events, so it can\'t be deleted. Archive it on the Wallet checkpoints page instead.';

  @override
  String get financeDeleteWalletHasTransfers => 'This wallet has transfers with another wallet, so it can\'t be deleted. Archive it on the Wallet checkpoints page instead.';

  @override
  String get financeDeleteWalletInUse => 'This wallet is still in use, so it can\'t be deleted. Archive it on the Wallet checkpoints page instead.';

  @override
  String get financeDescription => 'Description';

  @override
  String get financeDestinationAmountAuto => 'Auto';

  @override
  String get financeDestinationAmountAutoHint => 'Auto-filled from live exchange rate';

  @override
  String get financeDestinationAmountOptional => 'Destination amount';

  @override
  String get financeDestinationAmountOverride => 'Manual';

  @override
  String get financeDestinationAmountOverrideHint => 'Using custom amount — tap to switch to auto';

  @override
  String get financeDestinationWallet => 'Destination wallet';

  @override
  String get financeEditCategory => 'Edit category';

  @override
  String get financeEditTag => 'Edit tag';

  @override
  String get financeEditTransaction => 'Edit transaction';

  @override
  String get financeEditWallet => 'Edit wallet';

  @override
  String get financeExchangeRate => 'Exchange rate';

  @override
  String get financeExcludedFromReports => 'Excluded from reports';

  @override
  String get financeExpense => 'Expense';

  @override
  String get financeFrequentlyUsedCategories => 'Frequently used';

  @override
  String get financeHideAmounts => 'Hide amounts';

  @override
  String get financeIcon => 'Icon';

  @override
  String get financeIncome => 'Income';

  @override
  String get financeInvalidAmount => 'Enter a valid amount';

  @override
  String get financeInvalidColor => 'Enter a valid hex color';

  @override
  String get financeInvalidDestinationAmount => 'Enter a valid destination amount';

  @override
  String get financeInvertRate => 'Invert rate';

  @override
  String get financeManageCategoriesEmptyBody => 'Create categories for recurring income and expense patterns.';

  @override
  String get financeManageTagsEmptyBody => 'Create tags for ad-hoc labels like trips, subscriptions, or projects.';

  @override
  String get financeNet => 'Net';

  @override
  String get financeNetBalance => 'Net balance';

  @override
  String get financeNoCategories => 'No categories yet';

  @override
  String get financeNoColor => 'No color';

  @override
  String get financeNoIconsFound => 'No icons found';

  @override
  String get financeNoSearchResults => 'No matching transactions';

  @override
  String get financeNoTag => 'No tag';

  @override
  String get financeNoTags => 'No tags yet';

  @override
  String get financeNoTransactions => 'No transactions yet';

  @override
  String get financeNoWallets => 'No wallets yet';

  @override
  String get financeOverviewActionsSubtitle => 'Jump into the next thing you need to do.';

  @override
  String get financeOverviewActivitySubtitle => 'The latest movement across your wallets.';

  @override
  String get financeOverviewActivityTitle => 'Activity';

  @override
  String get financeOverviewCreateTransactionHint => 'Capture income, expenses, or transfers quickly.';

  @override
  String financeOverviewCrossCurrencyHint(String currency) {
    return 'Includes converted balances across wallets. Base currency: $currency.';
  }

  @override
  String get financeOverviewEyebrow => 'Workspace snapshot';

  @override
  String get financeOverviewLabel => 'Overview';

  @override
  String get financeOverviewManageHint => 'Shape categories, tags, and finance structure.';

  @override
  String get financeOverviewNoTransactionsBody => 'Transactions appear here once you start logging money in and out.';

  @override
  String get financeOverviewNoWalletsBody => 'Create your first wallet to start tracking balances, transfers, and categories.';

  @override
  String financeOverviewRecentCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count recent transactions',
      one: '1 recent transaction',
    );
    return '$_temp0';
  }

  @override
  String financeOverviewSingleCurrencyHint(String currency) {
    return 'Everything is already tracked in $currency.';
  }

  @override
  String financeOverviewWalletCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count wallets',
      one: '1 wallet',
    );
    return '$_temp0';
  }

  @override
  String get financeOverviewWalletSectionSubtitle => 'Your most important balances at a glance.';

  @override
  String get financeOverviewWalletSectionTitle => 'Wallets';

  @override
  String get financeOverviewWalletsHint => 'Review balances and tune each account.';

  @override
  String get financePickColor => 'Pick color';

  @override
  String get financePickerCategorySubtitle => 'Choose the bucket that best describes the transaction.';

  @override
  String get financePickerLoadingOptions => 'Loading wallets, categories, and tags...';

  @override
  String get financePickerTagSubtitle => 'Select an optional label for extra context.';

  @override
  String get financePickerWalletSubtitle => 'Pick the wallet this transaction should affect.';

  @override
  String get financePreview => 'Preview';

  @override
  String get financeQuickActions => 'Quick actions';

  @override
  String get financeRandomizeColor => 'Randomize';

  @override
  String get financeRecentTransactions => 'Recent transactions';

  @override
  String get financeReportOptIn => 'Include in reports';

  @override
  String get financeSearchCategories => 'Search categories';

  @override
  String get financeSearchIcons => 'Search icons';

  @override
  String get financeSearchTransactions => 'Search transactions';

  @override
  String get financeSearchWallets => 'Search wallets';

  @override
  String get financeSelectCategory => 'Select category';

  @override
  String get financeSelectDestinationWallet => 'Select destination wallet';

  @override
  String get financeSelectIcon => 'Select icon';

  @override
  String get financeSelectSourceWallet => 'Select source wallet';

  @override
  String get financeSelectWallet => 'Select wallet';

  @override
  String get financeSelectWalletAndCategoryFirst => 'Choose a wallet and category first';

  @override
  String get financeSelectWalletAndDestinationFirst => 'Choose source and destination wallets first';

  @override
  String get financeShowAmounts => 'Show amounts';

  @override
  String get financeSourceWallet => 'Source wallet';

  @override
  String get financeStatisticsSummary => 'Statistics summary';

  @override
  String get financeTagDialogSubtitle => 'Describe the label and choose a color that is easy to scan.';

  @override
  String get financeTagName => 'Tag name';

  @override
  String get financeTagNameRequired => 'Tag name is required';

  @override
  String get financeTags => 'Tags';

  @override
  String get financeTakenAt => 'Taken at';

  @override
  String get financeTitle => 'Finance';

  @override
  String get financeToday => 'Today';

  @override
  String get financeTotalTransactions => 'Total transactions';

  @override
  String get financeTransactionCountShort => 'tx';

  @override
  String get financeTransactionCreated => 'Transaction created';

  @override
  String get financeTransactionDeleted => 'Transaction deleted';

  @override
  String get financeTransactionDetails => 'Transaction details';

  @override
  String get financeTransactionDialogSubtitle => 'Capture the amount, source, and visibility settings in one place.';

  @override
  String get financeTransactionUpdated => 'Transaction updated';

  @override
  String get financeTransactions => 'Transactions';

  @override
  String get financeTransfer => 'Transfer';

  @override
  String get financeTransferMode => 'Transfer mode';

  @override
  String get financeTransferModeEditHint => 'Transfer mode can only be edited for existing transfers.';

  @override
  String get financeType => 'Type';

  @override
  String get financeViewAll => 'View all';

  @override
  String get financeRecurring => 'Recurring transactions';

  @override
  String get financeRecurringAddEnd => 'Add end date';

  @override
  String get financeRecurringClearEnd => 'Clear end date';

  @override
  String get financeRecurringDaily => 'Daily';

  @override
  String get financeRecurringDelete => 'Delete recurring transaction';

  @override
  String get financeRecurringEmpty => 'No recurring transactions';

  @override
  String financeRecurringEndDate(String date) {
    return 'Ends $date';
  }

  @override
  String get financeRecurringFrequency => 'Frequency';

  @override
  String get financeRecurringInactive => 'Inactive';

  @override
  String get financeRecurringMonthly => 'Monthly';

  @override
  String get financeRecurringName => 'Name';

  @override
  String get financeRecurringNew => 'New recurring transaction';

  @override
  String financeRecurringNext(String date) {
    return 'Next $date';
  }

  @override
  String get financeRecurringSignedAmount => 'Amount (negative for expenses)';

  @override
  String financeRecurringStartDate(String date) {
    return 'Starts $date';
  }

  @override
  String get financeRecurringWeekly => 'Weekly';

  @override
  String get financeRecurringYearly => 'Yearly';

  @override
  String get financeWallet => 'Wallet';

  @override
  String get financeWalletBalance => 'Balance';

  @override
  String get financeWalletBankTab => 'Bank';

  @override
  String get financeWalletClearImage => 'Clear image';

  @override
  String get financeWalletClearVisual => 'Clear visual';

  @override
  String get financeWalletCreditDetails => 'Credit details';

  @override
  String get financeWalletCreditLimit => 'Credit limit';

  @override
  String get financeWalletCreditLimitRequired => 'Credit limit must be greater than 0';

  @override
  String get financeWalletCurrency => 'Currency';

  @override
  String get financeWalletCurrencyRequired => 'Enter a valid 3-letter currency code';

  @override
  String get financeWalletDateRequired => 'Enter a date between 1 and 31';

  @override
  String get financeWalletDescriptionTooLong => 'Description must be 500 characters or fewer';

  @override
  String get financeWalletDialogSubtitle => 'Set up how this wallet should look and behave in finance.';

  @override
  String get financeWalletIconOrImage => 'Icon or image';

  @override
  String financeWalletImageCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count available',
      one: '1 available',
      zero: 'No images',
    );
    return '$_temp0';
  }

  @override
  String get financeWalletMetadata => 'Wallet metadata';

  @override
  String get financeWalletMobileTab => 'Mobile';

  @override
  String get financeWalletName => 'Wallet name';

  @override
  String get financeWalletNameRequired => 'Wallet name is required';

  @override
  String get financeWalletNoVisual => 'No visual selected';

  @override
  String get financeWalletNotFound => 'Wallet not found';

  @override
  String get financeWalletPaymentDate => 'Payment date';

  @override
  String get financeWalletPickImage => 'Pick image';

  @override
  String get financeWalletSearchEmpty => 'No matching wallets';

  @override
  String get financeWalletSearchCurrency => 'Search currencies';

  @override
  String get financeWalletSearchImage => 'Search images';

  @override
  String get financeWalletSelectCurrency => 'Select currency';

  @override
  String get financeWalletStatementDate => 'Statement date';

  @override
  String financeWalletSummaryHint(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count wallets are ready to use',
      one: '1 wallet is ready to use',
      zero: 'No wallets configured yet',
    );
    return '$_temp0';
  }

  @override
  String get financeWalletTypeCredit => 'Credit';

  @override
  String get financeWalletTypeStandard => 'Standard';

  @override
  String get financeAll => 'All';

  @override
  String get financeAllCategories => 'All categories';

  @override
  String get financeAllTime => 'All time';

  @override
  String get financeAllWallets => 'All wallets';

  @override
  String financeBudgetAlertAt(int percent) {
    return 'Alert at $percent%';
  }

  @override
  String get financeBudgetAmountRequired => 'Enter a limit greater than zero';

  @override
  String get financeBudgetCustom => 'Custom';

  @override
  String financeBudgetDaysLeft(int days) {
    String _temp0 = intl.Intl.pluralLogic(
      days,
      locale: localeName,
      other: '$days days left',
      one: '1 day left',
    );
    return '$_temp0';
  }

  @override
  String get financeBudgetDeleted => 'Budget deleted';

  @override
  String get financeBudgetEnd => 'End date';

  @override
  String get financeBudgetEndAfterStart => 'Choose an end date on or after the start date';

  @override
  String get financeBudgetIncomplete => 'Some spending has no exchange rate and is not counted';

  @override
  String financeBudgetLeft(String amount) {
    return '$amount left';
  }

  @override
  String financeBudgetLimit(String currency) {
    return 'Limit ($currency)';
  }

  @override
  String get financeBudgetMonthly => 'Monthly';

  @override
  String get financeBudgetNamePlaceholder => 'e.g. Groceries';

  @override
  String get financeBudgetDescriptionPlaceholder => 'What this budget covers';

  @override
  String get financeBudgetDeleteFailed => 'Could not delete the budget';

  @override
  String financeMonthlyBudgetScope(String currency) {
    return 'Active monthly budgets in $currency';
  }

  @override
  String get financeBudgetName => 'Budget name';

  @override
  String get financeBudgetNameRequired => 'Enter a budget name';

  @override
  String financeBudgetOfLimit(String amount) {
    return 'of $amount';
  }

  @override
  String financeBudgetOver(String amount) {
    return '$amount over budget';
  }

  @override
  String get financeBudgetSaveFailed => 'Could not update the budget';

  @override
  String get financeBudgetSaved => 'Budget saved';

  @override
  String get financeBudgetStart => 'Start date';

  @override
  String get financeBudgetYearly => 'Yearly';

  @override
  String get financeBudgets => 'Budgets';

  @override
  String get financeDeleteBudget => 'Delete budget';

  @override
  String get financeDeleteBudgetBody => 'Delete this budget? Its transactions will be kept.';

  @override
  String get financeEditBudget => 'Edit budget';

  @override
  String get financeBalanceHidden => 'Balance hidden';

  @override
  String get financeHiddenAmount => 'Hidden amount';

  @override
  String financeHiddenBalanceCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count balances hidden',
      one: '1 balance hidden',
    );
    return '$_temp0';
  }

  @override
  String get financeIn => 'In';

  @override
  String get financeMonthUnavailable => 'Monthly totals are unavailable';

  @override
  String get financeMonth => 'Month';

  @override
  String get financeNewBudget => 'New budget';

  @override
  String get financeNoAccessBody => 'You don’t have access to this finance information.';

  @override
  String get financeNoAccessTitle => 'Finance access required';

  @override
  String get financeNoBudgets => 'No budgets';

  @override
  String get financeNoBudgetsBody => 'Set a spending limit to track your progress.';

  @override
  String get financeOfflineBody => 'Connect to the internet to load finance data.';

  @override
  String get financeOfflineTitle => 'You’re offline';

  @override
  String get financeOut => 'Out';

  @override
  String get financeRecent => 'Recent activity';

  @override
  String get financeTotal => 'Total';

  @override
  String get financeTransfers => 'Transfers';

  @override
  String financeWalletCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count wallets',
      one: '1 wallet',
    );
    return '$_temp0';
  }

  @override
  String get financeWallets => 'Wallets';

  @override
  String get financeWalletsMustBeDifferent => 'Source and destination wallets must be different';

  @override
  String get financeYesterday => 'Yesterday';

  @override
  String get financeYourWallets => 'Your wallets';

  @override
  String get forgotPasswordBackToLogin => 'Back to login';

  @override
  String get forgotPasswordDescription => 'Use the web app to update your password.';

  @override
  String get forgotPasswordInstructions => 'Sign in on the web with a social account already linked to your email, then change your password from account settings.';

  @override
  String get forgotPasswordNote => 'Email-based password reset is not supported at this time.';

  @override
  String get forgotPasswordSendReset => 'Send reset link';

  @override
  String get forgotPasswordSentMessage => 'Check your inbox for the password reset link.';

  @override
  String get forgotPasswordSentTitle => 'Email sent';

  @override
  String get forgotPasswordTitle => 'Password help';

  @override
  String get gallery => 'Gallery';

  @override
  String get habitsActiveLabel => 'Active';

  @override
  String get habitsActivityEmptyBody => 'When someone logs a habit entry, it will appear here.';

  @override
  String get habitsActivityEmptyTitle => 'No logs yet';

  @override
  String get habitsActivityLabel => 'Activity';

  @override
  String get habitsActivityNoTrackers => 'Create a habit tracker first to start collecting activity.';

  @override
  String get habitsActivitySubtitle => 'Review the latest habit logs across every tracker in this workspace.';

  @override
  String get habitsActivityTitle => 'Activity';

  @override
  String get habitsAddExerciseBlock => 'Add exercise';

  @override
  String get habitsAddField => 'Add field';

  @override
  String get habitsAdvancedComposerDescription => 'Use a simple value entry for fully custom trackers.';

  @override
  String get habitsAdvancedComposerTitle => 'Custom entry';

  @override
  String get habitsAggregationBooleanAny => 'Any complete';

  @override
  String get habitsAggregationCountEntries => 'Count entries';

  @override
  String get habitsAggregationLabel => 'Aggregation';

  @override
  String get habitsAggregationMax => 'Max';

  @override
  String get habitsAggregationSum => 'Sum';

  @override
  String get habitsAppearanceLabel => 'Appearance';

  @override
  String get habitsArchiveTrackerAction => 'Archive tracker';

  @override
  String get habitsArchiveTrackerMessage => 'This tracker will be removed from the active habits view.';

  @override
  String get habitsArchiveTrackerTitle => 'Archive habit tracker?';

  @override
  String get habitsBestStreak => 'Best streak';

  @override
  String get habitsCompleteNow => 'Complete now';

  @override
  String get habitsComposerAdvancedCustom => 'Custom';

  @override
  String get habitsComposerMeasurement => 'Measurement';

  @override
  String get habitsComposerQuickCheck => 'Quick check';

  @override
  String get habitsComposerQuickIncrement => 'Quick increment';

  @override
  String get habitsComposerWorkoutSession => 'Workout';

  @override
  String get habitsConsistencyLabel => 'Consistency';

  @override
  String get habitsCreateTrackerAction => 'Create tracker';

  @override
  String get habitsCreateTrackerDescription => 'Define the goal, logging fields, and quick actions your workspace will use.';

  @override
  String get habitsCreateTrackerTitle => 'Create habit tracker';

  @override
  String get habitsCurrentPeriodMetricsTitle => 'Current period metrics';

  @override
  String get habitsCurrentStreak => 'Current streak';

  @override
  String get habitsDeleteEntryAction => 'Delete entry';

  @override
  String get habitsDeleteEntryMessage => 'This habit entry will be permanently removed.';

  @override
  String get habitsDeleteEntryTitle => 'Delete entry?';

  @override
  String get habitsDescriptionLabel => 'Description';

  @override
  String get habitsEditTrackerAction => 'Edit tracker';

  @override
  String get habitsEditTrackerDescription => 'Update the tracker structure, goal, and quick-add behavior.';

  @override
  String get habitsEditTrackerTitle => 'Edit habit tracker';

  @override
  String get habitsEmptyDescription => 'Create your first tracker to turn recurring habits into something the whole workspace can follow.';

  @override
  String get habitsEmptyTitle => 'No habit trackers yet';

  @override
  String habitsEntriesCountLabel(int count) {
    return '$count entries';
  }

  @override
  String get habitsEntriesLabel => 'Entries';

  @override
  String get habitsEntriesTab => 'Entries';

  @override
  String get habitsEntryDateLabel => 'Entry date';

  @override
  String get habitsEntryNoteLabel => 'Note';

  @override
  String get habitsEntryTagsHint => 'Comma-separated tags';

  @override
  String get habitsEntryTagsLabel => 'Tags';

  @override
  String habitsFieldCardTitle(int count) {
    return 'Field $count';
  }

  @override
  String get habitsFieldKey => 'Field key';

  @override
  String get habitsFieldKeysUnique => 'Field keys must be unique';

  @override
  String get habitsFieldLabel => 'Field label';

  @override
  String get habitsFieldOptions => 'Options';

  @override
  String get habitsFieldOptionsHint => 'Example: easy, medium, hard';

  @override
  String get habitsFieldRequired => 'Required field';

  @override
  String get habitsFieldType => 'Field type';

  @override
  String get habitsFieldTypeBoolean => 'Boolean';

  @override
  String get habitsFieldTypeDuration => 'Duration';

  @override
  String get habitsFieldTypeNumber => 'Number';

  @override
  String get habitsFieldTypeSelect => 'Select';

  @override
  String get habitsFieldTypeText => 'Text';

  @override
  String get habitsFieldUnit => 'Unit';

  @override
  String get habitsFieldsRequired => 'Add at least one valid field';

  @override
  String get habitsFieldsTitle => 'Fields';

  @override
  String get habitsFormInvalidNumber => 'Enter a valid number';

  @override
  String get habitsFormRequiredField => 'Please complete the required fields';

  @override
  String get habitsFreezeAllowanceLabel => 'Freeze allowance';

  @override
  String get habitsIconLabel => 'Icon';

  @override
  String habitsLatestValueLabel(String value) {
    return 'Latest: $value';
  }

  @override
  String get habitsLeaderboardTab => 'Leaderboard';

  @override
  String get habitsLibraryComposerChip => 'Composer';

  @override
  String get habitsLibraryCustomizeAction => 'Customize';

  @override
  String get habitsLibraryCustomizeDescription => 'Start from a blank tracker when the preset library is close but not exact.';

  @override
  String get habitsLibraryCustomizeTitle => 'Customize your own';

  @override
  String get habitsLibraryDisciplineSubtitle => 'Simple yes-or-no commitments you want to see every day.';

  @override
  String get habitsLibraryDisciplineTitle => 'Discipline';

  @override
  String get habitsLibraryGoalChip => 'Goal';

  @override
  String get habitsLibraryHealthSubtitle => 'Measurements and daily totals that keep your baseline visible.';

  @override
  String get habitsLibraryHealthTitle => 'Health';

  @override
  String get habitsLibraryLabel => 'Library';

  @override
  String get habitsLibraryRecoverySubtitle => 'Sleep, sauna, meditation, and reset rituals.';

  @override
  String get habitsLibraryRecoveryTitle => 'Recovery';

  @override
  String get habitsLibraryStrengthSubtitle => 'Heavy sessions, structured lifts, and bodyweight output.';

  @override
  String get habitsLibraryStrengthTitle => 'Strength';

  @override
  String get habitsLibrarySubtitle => 'Start from strong defaults for fitness, recovery, and disciplined daily routines.';

  @override
  String get habitsLibraryTitle => 'Library';

  @override
  String get habitsLoadError => 'Couldn\'t load habits right now';

  @override
  String get habitsLogEntryAction => 'Log entry';

  @override
  String get habitsLogEntryDescription => 'Capture a habit update without leaving the habits area.';

  @override
  String get habitsLogEntryTitle => 'Log entry';

  @override
  String get habitsLogMeasurementAction => 'Log measurement';

  @override
  String get habitsLogSessionAction => 'Log session';

  @override
  String get habitsMarkDone => 'Mark done';

  @override
  String get habitsMarkedDone => 'Marked done';

  @override
  String get habitsMeasurementDescription => 'Enter one focused measurement and compare it to the latest check-in.';

  @override
  String get habitsMeasurementTitle => 'Measurement';

  @override
  String get habitsMemberPickerLabel => 'View member';

  @override
  String get habitsMemberSummariesTitle => 'Member summaries';

  @override
  String get habitsMetricMet => 'Met';

  @override
  String get habitsMetricPending => 'Pending';

  @override
  String get habitsModeDailySummary => 'Daily summary';

  @override
  String get habitsModeEventLog => 'Event log';

  @override
  String get habitsNameLabel => 'Name';

  @override
  String get habitsNameRequired => 'Tracker name is required';

  @override
  String get habitsNoEntries => 'No entries yet';

  @override
  String get habitsNoLeaderboard => 'No leaderboard data yet';

  @override
  String get habitsOverviewLabel => 'Today';

  @override
  String get habitsOverviewTab => 'Overview';

  @override
  String get habitsPeriodDaily => 'Daily';

  @override
  String get habitsPeriodWeekly => 'Weekly';

  @override
  String get habitsPrimaryMetricLabel => 'Primary metric';

  @override
  String get habitsPrimaryMetricRequired => 'Choose a primary metric field';

  @override
  String get habitsQuickAddValuesHint => 'Example: 1, 2, 3';

  @override
  String get habitsQuickAddValuesLabel => 'Quick-add values';

  @override
  String get habitsQuickCheckDescription => 'Use one tap when this habit is simply done or not done.';

  @override
  String get habitsQuickCheckTitle => 'Quick check-in';

  @override
  String get habitsQuickIncrementDescription => 'Adjust the running total with fast chips or enter a custom amount.';

  @override
  String get habitsQuickIncrementTitle => 'Quick increments';

  @override
  String get habitsQuickLogValueRequired => 'Enter a value before saving';

  @override
  String get habitsRecoveryWindowDescription => 'Use a repair or freeze when a streak period needs help staying intact.';

  @override
  String get habitsRecoveryWindowLabel => 'Recovery windows';

  @override
  String get habitsRecoveryWindowTitle => 'Recovery window';

  @override
  String get habitsRepairStreakAction => 'Repair streak';

  @override
  String get habitsSaveEntry => 'Save entry';

  @override
  String get habitsSaveTrackerAction => 'Save tracker';

  @override
  String get habitsScopeMember => 'Member';

  @override
  String get habitsScopeSelf => 'Self';

  @override
  String get habitsScopeTeam => 'Team';

  @override
  String get habitsSearchHint => 'Search habits, rituals, or metrics';

  @override
  String get habitsSelectOptionsRequired => 'Select fields need at least one option';

  @override
  String get habitsStartDateLabel => 'Start date';

  @override
  String habitsStreakChip(int count) {
    return '$count streak';
  }

  @override
  String get habitsSummarySubtitle => 'Track rituals, routines, and shared momentum across your workspace.';

  @override
  String get habitsSummaryTargetsMet => 'Targets met';

  @override
  String get habitsSummaryTopStreak => 'Top streak';

  @override
  String get habitsSummaryTrackers => 'Trackers';

  @override
  String get habitsSummaryVolume => 'Current volume';

  @override
  String habitsTargetChip(double count) {
    return '$count target';
  }

  @override
  String get habitsTargetOperatorEq => 'Exactly';

  @override
  String get habitsTargetOperatorGte => 'At least';

  @override
  String get habitsTargetOperatorLabel => 'Target operator';

  @override
  String get habitsTargetPeriodLabel => 'Target period';

  @override
  String get habitsTargetValueLabel => 'Target value';

  @override
  String get habitsTargetValueRequired => 'Target value must be greater than zero';

  @override
  String get habitsTeamMembers => 'Team members';

  @override
  String get habitsTeamSummaryTitle => 'Team summary';

  @override
  String get habitsTemplateLabel => 'Start from a template';

  @override
  String get guestAgenda => 'Agenda';

  @override
  String get guestArticles => 'Article drafts';

  @override
  String get guestConnect => 'Connect to an account';

  @override
  String get guestConnectDetails => 'Allow network access now and on future launches? A saved account may resume and sync its pending changes. Local records stay on this device.';

  @override
  String get guestContact => 'Phone or email';

  @override
  String get guestConversation => 'Conversation';

  @override
  String get guestDelete => 'Permanently delete this record from this device?';

  @override
  String get guestDetails => 'Details';

  @override
  String get guestDeviceOnly => 'Anyone using this device can open these records. To copy selected records after signing in, open Sync device records in Privacy.';

  @override
  String get guestDiscard => 'Discard unsaved changes?';

  @override
  String get guestDiscardAction => 'Discard';

  @override
  String get guestDownloads => 'Finish or cancel model downloads first, then try again.';

  @override
  String get guestDrafts => 'Message drafts';

  @override
  String get guestFilename => 'File name';

  @override
  String get guestHabitDays => 'Days completed';

  @override
  String get guestInvalidQuantity => 'Enter a whole number of zero or more.';

  @override
  String get guestLessons => 'Lessons';

  @override
  String get guestMail => 'Email drafts';

  @override
  String get guestMeetings => 'Meeting notes';

  @override
  String get guestName => 'Name';

  @override
  String get guestNew => 'New';

  @override
  String get guestOffline => 'Offline mode';

  @override
  String get guestParticipants => 'Participants';

  @override
  String get guestQuantity => 'Quantity in stock';

  @override
  String get guestRestart => 'Fully close and reopen Tuturuuu to start offline mode. This session is still online.';

  @override
  String get guestRestartDetails => 'Offline mode starts after you fully close and reopen Tuturuuu. This session stays online until then. Account data stays separate from the local records on this device.';

  @override
  String get guestResume => 'Connect and sync';

  @override
  String get guestSchedule => 'Use offline next launch';

  @override
  String get guestStart => 'Use without an account';

  @override
  String get guestStorageError => 'Could not open or save local data. Check device storage and try again.';

  @override
  String get guestSyncAccount => 'Account';

  @override
  String get guestSyncCalendar => 'Creates one-hour events.';

  @override
  String get guestSyncChanged => 'Edited on device · create a separate copy';

  @override
  String get guestSyncCms => 'Creates unpublished drafts with the text in the summary.';

  @override
  String get guestSyncCmsSlug => 'Shorten the article slug to 120 characters or leave it blank.';

  @override
  String get guestSyncCmsSummary => 'CMS summaries allow 1,000 characters. Save the full text in Notes or shorten the draft.';

  @override
  String get guestSyncCmsTitle => 'Use an article title of 1 to 160 characters.';

  @override
  String get guestSyncConfirm => 'Copy to this workspace?';

  @override
  String get guestSyncContactEmail => 'Correct the email address or enter a phone number in offline mode.';

  @override
  String get guestSyncContactName => 'Shorten the contact name to 10,000 characters.';

  @override
  String get guestSyncContactNote => 'Contact notes allow 1,000 characters. Save longer text in Notes.';

  @override
  String get guestSyncContactPhone => 'Shorten the phone number to 10,000 characters.';

  @override
  String get guestSyncCopied => 'Copied';

  @override
  String get guestSyncCopy => 'Copy selected';

  @override
  String get guestSyncDestination => 'Choose a destination';

  @override
  String get guestSyncDoneTasks => 'Completed tasks';

  @override
  String get guestSyncDrive => 'Saves text files with unique names.';

  @override
  String get guestSyncDriveFolder => 'Choose a valid folder path of up to 1,024 characters or leave it blank.';

  @override
  String get guestSyncDriveName => 'Shorten the file name to 214 characters to fit the unique suffix.';

  @override
  String get guestSyncDuplicate => 'Edited records will create new copies. Existing copies stay unchanged.';

  @override
  String get guestSyncEmpty => 'No device records to copy here.';

  @override
  String get guestSyncExpired => 'The account or workspace changed. Open sync again.';

  @override
  String get guestSyncFailed => 'Could not load destinations. Try again.';

  @override
  String get guestSyncFound => 'I found the copy';

  @override
  String get guestSyncHabitLimit => 'Habit descriptions allow 400 characters including completion dates. Save the full history in Notes.';

  @override
  String get guestSyncHabits => 'Creates daily habits. Past check-ins are listed in the description.';

  @override
  String get guestSyncHint => 'Choose records to copy. Originals stay on this device.';

  @override
  String get guestSyncLimit => 'Choose up to 25 records at a time.';

  @override
  String get guestSyncMissing => 'I checked. No copy exists.';

  @override
  String get guestSyncNone => 'No matching destination available. Check access and try again.';

  @override
  String get guestSyncNotes => 'Copy as notes only';

  @override
  String get guestSyncOpenTasks => 'Open tasks';

  @override
  String get guestSyncRejected => 'No copy was created. Check the record and destination, then select it to retry.';

  @override
  String get guestSyncResolve => 'Check for a copy';

  @override
  String get guestSyncRetry => 'Not confirmed · select to retry';

  @override
  String get guestSyncReview => 'Review selection';

  @override
  String get guestSyncRunning => 'Stop the timer in offline mode first.';

  @override
  String get guestSyncShared => 'People with access to this workspace may see these copies.';

  @override
  String get guestSyncTimerLimit => 'Time entries must last at least one minute. Keep shorter sessions on this device or record them in Notes.';

  @override
  String get guestSyncTitle => 'Sync device records';

  @override
  String get guestSyncUnknown => 'Check the workspace before trying again. The copy may already exist.';

  @override
  String get guestSyncWorkspace => 'Change workspace';

  @override
  String get guestSyncWorkspaceLabel => 'Workspace';

  @override
  String get guestTextFiles => 'Local text files';

  @override
  String get guestTitle => 'Title';

  @override
  String get habitsTitle => 'Habits';

  @override
  String get habitsOfflineUnavailable => 'Not available offline';

  @override
  String get habitsTodayLabel => 'Today';

  @override
  String get habitsTodayTotalHint => 'Today\'s total';

  @override
  String get habitsTopStreakLabel => 'Top streak';

  @override
  String get habitsTrackerNoDescription => 'No description yet';

  @override
  String get habitsTrackingModeLabel => 'Tracking mode';

  @override
  String get habitsUseFreezeAction => 'Use freeze';

  @override
  String get habitsWorkoutBlockTitle => 'Exercise block';

  @override
  String get habitsWorkoutBlocksRequired => 'Add at least one exercise block';

  @override
  String get habitsWorkoutExerciseName => 'Exercise';

  @override
  String get habitsWorkoutReps => 'Reps';

  @override
  String get habitsWorkoutSessionDescription => 'Add one or more exercise blocks with sets, reps, and optional load.';

  @override
  String get habitsWorkoutSessionTitle => 'Workout session';

  @override
  String get habitsWorkoutSets => 'Sets';

  @override
  String get habitsWorkoutTotalReps => 'Total reps';

  @override
  String get habitsWorkoutTotalSets => 'Total sets';

  @override
  String get habitsWorkoutTotalVolume => 'Total volume';

  @override
  String get habitsWorkoutWeight => 'Weight';

  @override
  String get homeCalendarEmpty => 'No events this week.';

  @override
  String get homeCustomize => 'Customize Home';

  @override
  String get homeGreetingAfternoon => 'Good afternoon';

  @override
  String homeGreetingAfternoonNamed(String name) {
    return 'Good afternoon, $name';
  }

  @override
  String get homeGreetingEvening => 'Good evening';

  @override
  String homeGreetingEveningNamed(String name) {
    return 'Good evening, $name';
  }

  @override
  String get homeGreetingMorning => 'Good morning';

  @override
  String homeGreetingMorningNamed(String name) {
    return 'Good morning, $name';
  }

  @override
  String get homeHiddenWidgets => 'Hidden widgets';

  @override
  String get homeHideWidget => 'Hide widget';

  @override
  String get homeSectionCalendar => 'Calendar';

  @override
  String get homeNotAvailableOffline => 'Not available offline';

  @override
  String get homeSectionLoadFailed => 'Your data is safe. Try again in a moment.';

  @override
  String homeSectionLoadFailedTitle(String section) {
    return 'Couldn\'t load $section';
  }

  @override
  String get homeSectionToday => 'Today';

  @override
  String get homeSectionUpNext => 'Up next';

  @override
  String get homeSeeAll => 'See all';

  @override
  String get homeShowWidget => 'Show widget';

  @override
  String get homeTodayEmpty => 'Nothing due today.';

  @override
  String get homeUpNextEmpty => 'Nothing coming up.';

  @override
  String get homeWidgetTasks => 'Today and Up next';

  @override
  String get homeWorkspaceChipsLabel => 'Workspaces';

  @override
  String get homeWorkspaceEditPins => 'Edit pinned workspaces';

  @override
  String get homeWorkspaceFind => 'Find workspace';

  @override
  String get homeWorkspaceMore => 'More';

  @override
  String get homeWorkspaceMoreLabel => 'More workspaces';

  @override
  String get homeWorkspaceNew => 'New workspace';

  @override
  String get homeWorkspacePin => 'Pin to Home';

  @override
  String get homeWorkspacePinsDescription => 'Pinned workspaces appear as chips on Home.';

  @override
  String get homeWorkspacePinsFailed => 'Couldn\'t save pinned workspaces.';

  @override
  String get homeWorkspacePinsTitle => 'Pinned workspaces';

  @override
  String get homeWorkspaceUnpin => 'Unpin from Home';

  @override
  String get inventoryAddCategory => 'Add category';

  @override
  String get inventoryAddManufacturer => 'Add manufacturer';

  @override
  String get inventoryAddOwner => 'Add owner';

  @override
  String get inventoryAddUnit => 'Add unit';

  @override
  String get inventoryAddWarehouse => 'Add warehouse';

  @override
  String get inventoryAdjustStock => 'Adjust stock';

  @override
  String get inventoryAuditActorLabel => 'Actor';

  @override
  String get inventoryAuditAfter => 'After';

  @override
  String get inventoryAuditBefore => 'Before';

  @override
  String get inventoryAuditChangedFields => 'Changed fields';

  @override
  String inventoryAuditChanges(int count) {
    return '$count changes';
  }

  @override
  String get inventoryAuditEmpty => 'Inventory activity will appear here after products, stock, and sales are updated.';

  @override
  String get inventoryAuditEventArchived => 'Archived';

  @override
  String get inventoryAuditEventCreated => 'Created';

  @override
  String get inventoryAuditEventDeleted => 'Deleted';

  @override
  String get inventoryAuditEventReactivated => 'Reactivated';

  @override
  String get inventoryAuditEventSaleCreated => 'Sale created';

  @override
  String get inventoryAuditEventUpdated => 'Updated';

  @override
  String get inventoryAuditLabel => 'Audit';

  @override
  String get inventoryAuditNoChanges => 'No field changes';

  @override
  String get inventoryAuditOccurredAt => 'Occurred at';

  @override
  String get inventoryAuditRecentSubtitle => 'Follow product, stock, setup, and sale changes across the workspace.';

  @override
  String get inventoryAuditRecentTitle => 'Recent activity';

  @override
  String get inventoryAuditSubject => 'Subject';

  @override
  String get inventoryAuditSubtitle => 'Track who changed products, stock, setup, and sales.';

  @override
  String get inventoryCheckoutAllCategories => 'All categories';

  @override
  String get inventoryCheckoutAutoCategory => 'Auto-linked category';

  @override
  String get inventoryCheckoutAvailableProductsSubtitle => 'Adjust quantities directly from the available booth inventory.';

  @override
  String get inventoryCheckoutAvailableProductsTitle => 'Available products';

  @override
  String get inventoryCheckoutBrowseTab => 'Browse';

  @override
  String get inventoryCheckoutCartEmpty => 'Add products from the browse tab to review and submit the sale.';

  @override
  String get inventoryCheckoutCartReconciled => 'Cart updated. Review the total before submitting.';

  @override
  String inventoryCheckoutCartRemoved(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Removed $count unavailable items. Review the cart before submitting.',
      one: 'Removed $count unavailable item. Review the cart before submitting.',
    );
    return '$_temp0';
  }

  @override
  String get inventoryCheckoutCartTab => 'Cart';

  @override
  String get inventoryCheckoutCartTotal => 'Cart total';

  @override
  String get inventoryCheckoutCategoryOverride => 'Category override';

  @override
  String get inventoryCheckoutCategoryRequired => 'Choose an income category before creating the sale.';

  @override
  String get inventoryCheckoutCheckoutDetailsSubtitle => 'Choose where the sale lands before submitting the invoice.';

  @override
  String get inventoryCheckoutCheckoutDetailsTitle => 'Checkout details';

  @override
  String get inventoryCheckoutEmpty => 'No sellable inventory is available yet.';

  @override
  String get inventoryCheckoutManualCategoryRequired => 'Choose an income category when the cart mixes linked categories or has no linked category.';

  @override
  String get inventoryCheckoutNoSearchResults => 'No products match the current search.';

  @override
  String get inventoryCheckoutNoWalletSelected => 'No wallet selected';

  @override
  String get inventoryCheckoutOptionsUnavailable => 'Some checkout choices could not be refreshed. Existing periods stay available; retry to restore missing wallets, categories, products, or periods.';

  @override
  String get inventoryCheckoutPeriodRulesChanged => 'Some items do not match this period. Reconcile the cart to continue.';

  @override
  String get inventoryCheckoutProductsRequired => 'Add at least one product before creating the sale.';

  @override
  String get inventoryCheckoutReconcileCart => 'Reconcile cart';

  @override
  String get inventoryCheckoutReconcileCartHelp => 'Refresh prices and remove items that no longer match this period.';

  @override
  String get inventoryCheckoutScopeChanged => 'The account or workspace changed. Close this checkout and reopen the sale in its owning workspace.';

  @override
  String get inventoryCheckoutSelectedItems => 'Selected lines';

  @override
  String get inventoryCheckoutSubmit => 'Create sale';

  @override
  String get inventoryCheckoutSubtitle => 'Build a quick booth sale and send it through invoices.';

  @override
  String get inventoryCheckoutTitle => 'Sell';

  @override
  String get inventoryCheckoutTotalItems => 'Total items';

  @override
  String get inventoryCheckoutValidationError => 'Select a wallet, resolve the category, and add at least one product.';

  @override
  String get inventoryCheckoutWallet => 'Wallet';

  @override
  String get inventoryCheckoutWalletRequired => 'Choose a wallet before creating the sale.';

  @override
  String get inventoryCreateProduct => 'Create product';

  @override
  String get inventoryEditProduct => 'Edit product';

  @override
  String get inventoryLoadedLowStock => 'Low stock in loaded products';

  @override
  String get inventoryManageCategories => 'Product categories';

  @override
  String get inventoryManageCategoriesSubtitle => 'Group products into clear shelves, menus, or collections.';

  @override
  String get inventoryManageEmpty => 'Nothing configured yet.';

  @override
  String get inventoryManageLabel => 'Manage';

  @override
  String get inventoryManageManufacturers => 'Manufacturers';

  @override
  String get inventoryManageManufacturersSubtitle => 'Normalize product makers for filtering and reporting.';

  @override
  String get inventoryManageNameRequired => 'Enter a name.';

  @override
  String get inventoryManageOwners => 'Owners';

  @override
  String get inventoryManageOwnersSubtitle => 'Keep attribution separate from the staff member operating the booth.';

  @override
  String get inventoryManageSubtitle => 'Configure the owners and lookup data the booth depends on.';

  @override
  String get inventoryManageUnits => 'Units';

  @override
  String get inventoryManageUnitsSubtitle => 'Define how stock is counted, sold, and displayed.';

  @override
  String get inventoryManageWarehouses => 'Warehouses';

  @override
  String get inventoryManageWarehousesSubtitle => 'Separate stock locations so low-stock checks stay accurate.';

  @override
  String get inventoryNoBreakdownData => 'No breakdown data yet.';

  @override
  String get inventoryNoLinkedFinanceCategory => 'No linked finance category';

  @override
  String get inventoryNoLinkedManufacturer => 'No manufacturer';

  @override
  String get inventoryNoLowStockProducts => 'No low-stock products right now.';

  @override
  String get inventoryOverviewCategories => 'By category';

  @override
  String get inventoryOverviewCategoriesSubtitle => 'See which product groups are bringing in revenue.';

  @override
  String get inventoryOverviewExpense => 'Expense';

  @override
  String get inventoryOverviewIncome => 'Income';

  @override
  String get inventoryOverviewLabel => 'Overview';

  @override
  String get inventoryOverviewLowStock => 'Low stock';

  @override
  String get inventoryOverviewLowStockSubtitle => 'Products that need attention before the next sale.';

  @override
  String get inventoryOverviewOwners => 'By owner';

  @override
  String get inventoryOverviewOwnersSubtitle => 'Break down sales by the owner assigned to each product.';

  @override
  String get inventoryOverviewRecentSales => 'Recent sales';

  @override
  String get inventoryOverviewRecentSalesSubtitle => 'Latest invoice-backed booth sales from inventory.';

  @override
  String get inventoryOverviewSalesRevenue => 'Inventory revenue';

  @override
  String get inventoryOverviewSubtitle => 'Watch revenue, inventory pressure, and owner performance together.';

  @override
  String get inventoryOwnerArchived => 'Archived';

  @override
  String get inventoryProductAddInventoryRow => 'Add stock row';

  @override
  String get inventoryProductAmount => 'Amount';

  @override
  String get inventoryProductAmountRequired => 'Enter an amount.';

  @override
  String inventoryProductAvailableSummary(String amount, String price) {
    return '$amount available • $price';
  }

  @override
  String get inventoryProductCategory => 'Product category';

  @override
  String get inventoryProductCategoryRequired => 'Choose a product category.';

  @override
  String get inventoryProductDeleteConfirm => 'Remove this product? If existing sales reference it, the server will archive it when syncing.';

  @override
  String get inventoryProductDescription => 'Description';

  @override
  String get inventoryProductDetailsSubtitle => 'Name the product, assign ownership, and link finance defaults.';

  @override
  String get inventoryProductDetailsTitle => 'Product details';

  @override
  String get inventoryProductEditorSubtitle => 'Create booth-ready products with fixed prices and stock rows.';

  @override
  String get inventoryProductFinanceCategory => 'Linked finance category';

  @override
  String get inventoryProductInventory => 'Inventory rows';

  @override
  String get inventoryProductInventoryRows => 'Rows';

  @override
  String get inventoryProductInventorySubtitle => 'Each row represents a unit, warehouse, quantity, threshold, and price.';

  @override
  String get inventoryProductManufacturer => 'Manufacturer';

  @override
  String get inventoryProductMinAmount => 'Minimum amount';

  @override
  String get inventoryProductMinAmountRequired => 'Enter a minimum amount.';

  @override
  String get inventoryProductName => 'Product name';

  @override
  String get inventoryProductNameRequired => 'Enter a product name.';

  @override
  String get inventoryProductNumberInvalid => 'Enter a valid number.';

  @override
  String get inventoryProductOptionsUnavailable => 'Some product options could not be loaded. You can keep editing and retry to restore the missing choices.';

  @override
  String get inventoryProductOwner => 'Owner';

  @override
  String get inventoryProductOwnerRequired => 'Choose an owner.';

  @override
  String get inventoryProductPrice => 'Price';

  @override
  String get inventoryProductPriceRequired => 'Enter a price.';

  @override
  String get inventoryProductSaved => 'Product saved.';

  @override
  String get inventoryProductUnit => 'Unit';

  @override
  String get inventoryProductUnitRequired => 'Choose a unit.';

  @override
  String get inventoryProductUntitled => 'Untitled product';

  @override
  String get inventoryProductUsage => 'Usage';

  @override
  String get inventoryProductValidationError => 'Complete the required product, owner, category, and stock fields.';

  @override
  String get inventoryProductWarehouse => 'Warehouse';

  @override
  String get inventoryProductWarehouseRequired => 'Choose a warehouse.';

  @override
  String get inventoryProductsEmpty => 'Create products to start tracking stock and selling from the booth.';

  @override
  String get inventoryProductsLabel => 'Products';

  @override
  String get inventoryProductsListSubtitle => 'Tap a product to edit details, pricing, or stock rows.';

  @override
  String get inventoryProductsListTitle => 'Product catalog';

  @override
  String get inventoryProductsSubtitle => 'Search, review, and edit products prepared for the booth.';

  @override
  String get inventoryRealtimeDisabled => 'Realtime is disabled for this workspace.';

  @override
  String get inventoryRealtimeEnabled => 'Realtime enabled';

  @override
  String get inventoryRedesignAllEvents => 'All events';

  @override
  String inventoryRedesignDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count days',
      one: '1 day',
    );
    return '$_temp0';
  }

  @override
  String get inventoryRedesignLimitedData => 'Limited data. Last available snapshot shown.';

  @override
  String get inventoryRedesignLoadedRevenue => 'Revenue in loaded receipts';

  @override
  String get inventoryRedesignLoadedSearch => 'Search available records';

  @override
  String inventoryRedesignPendingCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count unsynchronized edits',
      one: '1 unsynchronized edit',
    );
    return '$_temp0';
  }

  @override
  String get inventoryRedesignPendingDeletion => 'Deletion pending confirmation';

  @override
  String get inventoryRedesignReceiptActivity => 'Receipt activity';

  @override
  String get inventoryRedesignReceiptCoverage => 'Counts from the available recent receipts, not a complete period total. Missing days are unknown. Currency and quantity totals are not inferred.';

  @override
  String inventoryRedesignRecentSample(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count available records',
      one: '1 available record',
    );
    return '$_temp0 · limited coverage';
  }

  @override
  String get inventoryRedesignSelectedLines => 'Selected lines';

  @override
  String inventoryRedesignUnknownCurrencies(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count receipts with unknown currency excluded',
      one: '1 receipt with unknown currency excluded',
    );
    return '$_temp0';
  }

  @override
  String inventoryRedesignUnknownDates(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count records without a date',
      one: '1 record without a date',
    );
    return '$_temp0';
  }

  @override
  String get inventorySaleCreated => 'Inventory sale created.';

  @override
  String get inventorySaleDeleted => 'Sale deleted.';

  @override
  String get inventorySaleUpdated => 'Sale updated.';

  @override
  String inventorySalesCreatorBadge(String name) {
    return 'By $name';
  }

  @override
  String get inventorySalesDelete => 'Delete sale';

  @override
  String get inventorySalesDeleteConfirm => 'Delete this sale and restore its stock?';

  @override
  String get inventorySalesEdit => 'Edit sale';

  @override
  String get inventorySalesEmpty => 'Sales created from invoices will appear here.';

  @override
  String get inventorySalesFallbackTitle => 'Inventory sale';

  @override
  String inventorySalesItemsCount(int count) {
    return '$count items';
  }

  @override
  String get inventorySalesLabel => 'Sales';

  @override
  String get inventorySalesLineItems => 'Line items';

  @override
  String get inventorySalesNote => 'Note';

  @override
  String get inventorySalesPeriodArchive => 'Archive period';

  @override
  String get inventorySalesPeriodArchived => 'Sales period archived.';

  @override
  String get inventorySalesPeriodAssignmentHelp => 'Use a season or event period to group this sale in reports.';

  @override
  String get inventorySalesPeriodAssignmentLabel => 'Sales period';

  @override
  String get inventorySalesPeriodCreate => 'New period';

  @override
  String get inventorySalesPeriodCreateDescription => 'Group sales into a season, convention, campaign, or operating window.';

  @override
  String get inventorySalesPeriodCreateTitle => 'Create sales period';

  @override
  String get inventorySalesPeriodDateInvalid => 'The end date must be on or after the start date.';

  @override
  String get inventorySalesPeriodEdit => 'Edit';

  @override
  String get inventorySalesPeriodEditDescription => 'Update the period name, dates, and team notes.';

  @override
  String get inventorySalesPeriodEditTitle => 'Edit sales period';

  @override
  String get inventorySalesPeriodEndsAt => 'End date';

  @override
  String get inventorySalesPeriodName => 'Name';

  @override
  String get inventorySalesPeriodNamePlaceholder => 'Summer 2026 or TuCon 2026';

  @override
  String get inventorySalesPeriodNameRequired => 'Enter a period name.';

  @override
  String get inventorySalesPeriodNoDate => 'No date';

  @override
  String get inventorySalesPeriodNotes => 'Notes';

  @override
  String get inventorySalesPeriodNotesPlaceholder => 'Optional context for your team';

  @override
  String get inventorySalesPeriodOpen => 'Open sales periods';

  @override
  String get inventorySalesPeriodProductRules => 'Product eligibility';

  @override
  String get inventorySalesPeriodProductRulesDescription => 'Choose which product sales can join this period.';

  @override
  String get inventorySalesPeriodProductsRequired => 'Choose at least one product for this rule.';

  @override
  String inventorySalesPeriodProductsSelected(int count) {
    return '$count selected';
  }

  @override
  String get inventorySalesPeriodRestore => 'Restore period';

  @override
  String get inventorySalesPeriodRestored => 'Sales period restored.';

  @override
  String get inventorySalesPeriodSave => 'Save changes';

  @override
  String get inventorySalesPeriodScopeAll => 'All products';

  @override
  String get inventorySalesPeriodScopeAllowlist => 'Only selected products';

  @override
  String get inventorySalesPeriodScopeBlocklist => 'All except selected products';

  @override
  String get inventorySalesPeriodSearchProducts => 'Search products';

  @override
  String get inventorySalesPeriodStartsAt => 'Start date';

  @override
  String get inventorySalesPeriodUnassigned => 'No period';

  @override
  String get inventorySalesPeriodUpdated => 'Sales period updated.';

  @override
  String get inventorySalesPeriodsAll => 'All periods';

  @override
  String get inventorySalesPeriodsDescription => 'Track seasons, conventions, and campaign windows.';

  @override
  String get inventorySalesPeriodsTitle => 'Sales periods';

  @override
  String get inventorySalesRecentSubtitle => 'Review the latest invoice-backed inventory sales.';

  @override
  String get inventorySalesRecentTitle => 'Sale history';

  @override
  String get inventorySalesSave => 'Save sale';

  @override
  String get inventorySalesSubtitle => 'Monitor completed inventory sales and payment destinations.';

  @override
  String get inventorySalesTitle => 'Title';

  @override
  String get inventorySaveProduct => 'Save product';

  @override
  String get inventorySearchProducts => 'Search products';

  @override
  String get inventoryItemArchived => 'Archived';

  @override
  String get inventoryItemsLoadFailed => 'Couldn\'t load products';

  @override
  String get inventoryItemsLoadMoreFailed => 'Couldn\'t load more products';

  @override
  String inventoryItemAvailable(String amount) {
    return '$amount available';
  }

  @override
  String inventoryItemMoreLocations(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count more locations',
      one: '1 more location',
    );
    return '$_temp0';
  }

  @override
  String get inventoryItemNoStock => 'No stock configured';

  @override
  String get inventoryItemStockHidden => 'Stock hidden';

  @override
  String get inventoryItemsEmptyTitle => 'No products yet';

  @override
  String get inventoryItemsNoMatch => 'No products match';

  @override
  String get inventoryItemsNoMatchMessage => 'Search matches product names. Try another name or clear the search.';

  @override
  String get inventoryItemsNoneArchived => 'No archived products';

  @override
  String get inventoryScanAction => 'Scan code';

  @override
  String get inventoryScanHint => 'Point the camera at a product QR code or barcode.';

  @override
  String inventoryScanMatches(String code) {
    return 'Name matches for “$code”';
  }

  @override
  String get inventoryScanNotFound => 'No product in this workspace matches this code.';

  @override
  String get inventoryScanNotProduct => 'This code can\'t be matched to a product.';

  @override
  String get inventoryScanSearchInstead => 'Search instead';

  @override
  String get inventoryScanTitle => 'Scan a code';

  @override
  String get inventoryScanUnavailable => 'Camera unavailable';

  @override
  String get inventorySeasonHistoricalReadOnly => 'Scheduled sale history is read only here. Recorded prices are preserved.';

  @override
  String inventorySeasonPriceAsOf(String currency, String asOf, String timeZone) {
    return 'Season prices · $currency · as of $asOf (UTC) · season dates in $timeZone';
  }

  @override
  String get inventorySeasonPriceCached => 'Offline draft using saved season prices. Prices and availability will be checked when syncing.';

  @override
  String get inventorySeasonPriceLoading => 'Checking current season prices…';

  @override
  String get inventorySeasonPriceUnavailable => 'Season prices unavailable or expired. Connect, refresh and review the cart before selling.';

  @override
  String get inventorySeasonRecoveryCheck => 'Check sale result';

  @override
  String get inventorySeasonRecoveryTitle => 'Recover sale';

  @override
  String get inventorySeasonRecoveryUnavailable => 'Sale recovery storage is unavailable. Creation is blocked until this operation can be recovered safely.';

  @override
  String get inventorySeasonRetryPending => 'Sale response uncertain. Check the recorded request before retrying its exact payload. You can leave and resume recovery in this account and workspace; do not create a replacement sale.';

  @override
  String get inventorySetupSyncFirst => 'Sync this new item before using, editing, or deleting it.';

  @override
  String get inventoryStockHealthActive => 'Active products';

  @override
  String inventoryStockHealthAsOf(String timestamp) {
    return 'Server snapshot: $timestamp UTC';
  }

  @override
  String get inventoryStockHealthDenied => 'You do not have access to stock analytics.';

  @override
  String get inventoryStockHealthIncomplete => 'Partial snapshot: some counts or the server timestamp are unavailable.';

  @override
  String get inventoryStockHealthLoading => 'Loading stock health…';

  @override
  String get inventoryStockHealthLow => 'Low stock rows';

  @override
  String get inventoryStockHealthOut => 'Out of stock rows';

  @override
  String get inventoryStockHealthOverlap => 'Low/out counts can overlap. Low/out quantity checks exclude Unlimited rows; Unlimited rows are counted separately. Bars compare row counts.';

  @override
  String get inventoryStockHealthScope => 'Current active products · all stock rows, including archived warehouses';

  @override
  String get inventoryStockHealthTitle => 'Stock health';

  @override
  String get inventoryStockHealthUnavailable => 'Stock health is unavailable. Pull to refresh to try again.';

  @override
  String get inventoryStockHealthUnconfigured => 'Products without stock rows';

  @override
  String get inventoryStockHealthUnknown => 'Unavailable';

  @override
  String get inventoryStockHealthUnlimited => 'Unlimited stock rows';

  @override
  String get inventoryStockNoRows => 'No stock rows configured.';

  @override
  String get inventoryStockUnlimited => 'Unlimited';

  @override
  String get inventoryStockUnlimitedHint => 'Leave quantity empty for unlimited stock.';

  @override
  String get inventoryTitle => 'Inventory';

  @override
  String get loginContinueWithEmail => 'Continue with email';

  @override
  String get loginForgotPassword => 'Forgot password?';

  @override
  String get loginOtpInstruction => 'Enter the 6-digit code we sent to your email.';

  @override
  String loginOtpRateLimitedInstruction(Object seconds) {
    return 'Enter your code below, or use password instead. Retry in ${seconds}s.';
  }

  @override
  String get loginResendOtp => 'Resend code';

  @override
  String loginRetryAfter(Object seconds) {
    return 'Try again in ${seconds}s';
  }

  @override
  String loginRetryIn(Object seconds) {
    return 'Retry in ${seconds}s';
  }

  @override
  String get loginSendOtp => 'Send code';

  @override
  String get loginSignIn => 'Sign in';

  @override
  String get loginSignUpPrompt => 'Don\'t have an account? Sign up';

  @override
  String get loginSubtitle => 'Sign in to continue';

  @override
  String get loginTitle => 'Welcome back';

  @override
  String get loginUseOtpInstead => 'Use email code instead';

  @override
  String get loginUsePasswordInstead => 'Use password instead';

  @override
  String get loginVerifyOtp => 'Verify code';

  @override
  String get mailAccessRequired => 'Mail requires a @tuturuuu.com account.';

  @override
  String get mailActionFailed => 'Could not complete the action. Your draft is retained; please try again.';

  @override
  String get mailAdmin => 'Admin';

  @override
  String get mailAfterArchive => 'After archiving or deleting';

  @override
  String get mailAfterArchiveList => 'Return to the list';

  @override
  String get mailAfterArchiveNext => 'Open the next conversation';

  @override
  String get mailAiDraft => 'Write with AI';

  @override
  String get mailAiInstructions => 'What would you like to say?';

  @override
  String get mailAllLabels => 'All labels and folders';

  @override
  String get mailAnyone => 'Anyone';

  @override
  String get mailAppearanceAppTheme => 'App theme';

  @override
  String get mailAppearanceOriginal => 'Original';

  @override
  String get mailArchive => 'Archive';

  @override
  String get mailAttach => 'Attach file';

  @override
  String get mailAutoApply => 'Apply automatically';

  @override
  String get mailAutoDraft => 'Automatically draft replies';

  @override
  String get mailBcc => 'Bcc';

  @override
  String get mailBlockInvalid => 'Enter a valid email address or domain that can be blocked.';

  @override
  String get mailBlockMoveExisting => 'Move existing mail from this sender to Spam';

  @override
  String get mailBlockSender => 'Block sender';

  @override
  String get mailBlockSenderPlaceholder => 'Email address or @domain';

  @override
  String get mailBlockedSenders => 'Blocked senders';

  @override
  String get mailBody => 'Message';

  @override
  String get mailCalendarLinkChanged => 'The invitation or event changed. Preview again.';

  @override
  String get mailCalendarLinkConfirm => 'Confirm link';

  @override
  String get mailCalendarLinkFailed => 'Unable to update the link. Try again.';

  @override
  String get mailCalendarLinkInvalid => 'Paste a Calendar event link containing the selected event.';

  @override
  String get mailCalendarLinkLinked => 'Calendar event linked';

  @override
  String get mailCalendarLinkNotice => 'Linking keeps both records. Replies still go to the original organizer.';

  @override
  String get mailCalendarLinkOpen => 'Open linked event';

  @override
  String get mailCalendarLinkOriginal => 'Original invitation';

  @override
  String get mailCalendarLinkPreview => 'Preview link';

  @override
  String get mailCalendarLinkSelected => 'Selected Calendar event';

  @override
  String get mailCalendarLinkTitle => 'Link to Calendar';

  @override
  String get mailCalendarLinkUnavailable => 'This event is unavailable in your account.';

  @override
  String get mailCalendarLinkUnlink => 'Remove link';

  @override
  String get mailCalendarLinkUrl => 'Calendar event link';

  @override
  String get mailCatchAll => 'Catch-all mailbox';

  @override
  String get mailCc => 'Cc';

  @override
  String get mailCompose => 'Compose';

  @override
  String get mailDefaultAction => 'Default email action';

  @override
  String get mailDeleteConfirm => 'Remove this item? This cannot be undone.';

  @override
  String get mailDeleteDraft => 'Delete draft';

  @override
  String get mailDeleteDraftConfirmation => 'Permanently delete this draft and its attachments?';

  @override
  String get mailDeliveryProvider => 'Delivery provider';

  @override
  String get mailDescription => 'Description';

  @override
  String get mailDiscardSettingsAction => 'Discard changes';

  @override
  String get mailDiscardSettingsDescription => 'Your Mail settings changes have not been saved.';

  @override
  String get mailDiscardSettingsTitle => 'Discard changes?';

  @override
  String get mailDomainDefault => 'Domain default';

  @override
  String get mailDownload => 'Download or share attachment';

  @override
  String get mailDrafts => 'Drafts';

  @override
  String get mailEmail => 'Email address';

  @override
  String get mailEmpty => 'No messages';

  @override
  String get mailEmptyFolderDescription => 'Messages for this folder will appear here.';

  @override
  String get mailFolders => 'Folders';

  @override
  String get mailForward => 'Forward';

  @override
  String get mailForwardTo => 'Forward to mailbox address';

  @override
  String get mailForwarding => 'Forwarding';

  @override
  String get mailForwardingOff => 'Off';

  @override
  String get mailGenerate => 'Generate';

  @override
  String get mailGroupAttachments => 'Who can send attachments';

  @override
  String get mailGroupPosting => 'Who can post to the group';

  @override
  String get mailGroupSendAs => 'Who can send as the group';

  @override
  String get mailInbox => 'Inbox';

  @override
  String get mailInvalidRecipient => 'Enter valid recipient email addresses.';

  @override
  String get mailInvitationAccept => 'Accept';

  @override
  String get mailInvitationDecline => 'Decline';

  @override
  String get mailInvitationFailed => 'Could not confirm your response. Retry the same response to check its status.';

  @override
  String mailInvitationIdentity(String attendee, String organizer) {
    return 'Reply as $attendee to organizer $organizer';
  }

  @override
  String get mailInvitationJoin => 'Join meeting';

  @override
  String get mailInvitationLocation => 'Location';

  @override
  String get mailInvitationPending => 'Response is pending. Check again before replying.';

  @override
  String get mailInvitationRetry => 'Retry invitation details';

  @override
  String get mailInvitationSending => 'Sending your response…';

  @override
  String mailInvitationSent(String response) {
    return 'Response sent: $response';
  }

  @override
  String get mailInvitationTentative => 'Tentative';

  @override
  String get mailInvitationTitle => 'Calendar invitation';

  @override
  String get mailInvitationWhen => 'When';

  @override
  String get mailKeyboardBack => 'Close conversation or clear selection';

  @override
  String get mailKeyboardNavigate => 'Next or previous conversation';

  @override
  String get mailKeyboardReference => 'View keyboard shortcuts';

  @override
  String get mailKeyboardSelect => 'Select conversation';

  @override
  String get mailKeyboardShortcuts => 'Keyboard shortcuts';

  @override
  String get mailLabels => 'Labels';

  @override
  String get mailLoadFailed => 'Mail could not be loaded';

  @override
  String get mailLoadFailedDescription => 'We could not retrieve your messages. Check your connection and try again.';

  @override
  String get mailLoadImages => 'Load remote images';

  @override
  String get mailHideImages => 'Hide remote images';

  @override
  String get mailLoadImagesDescription => 'Show images by default. Senders may know when you open a message.';

  @override
  String get mailLoadMore => 'Load more';

  @override
  String get mailMailbox => 'Mailbox';

  @override
  String get mailManagers => 'Managers';

  @override
  String get mailMarkAllRead => 'Mark all read';

  @override
  String get mailMarkUnread => 'Mark unread';

  @override
  String get mailMembers => 'Members';

  @override
  String get mailMessageAppearance => 'Message appearance';

  @override
  String get mailMessageDetails => 'Message details';

  @override
  String get mailMute => 'Mute thread';

  @override
  String get mailMuted => 'Muted';

  @override
  String get mailMove => 'Move';

  @override
  String get mailName => 'Name';

  @override
  String get mailNoBlockedSenders => 'No blocked senders';

  @override
  String get mailNoMailboxes => 'No mailboxes available';

  @override
  String get mailNoSubject => '(No subject)';

  @override
  String get mailOpenFailed => 'Could not open this message. Please try again.';

  @override
  String get mailOrganization => 'Organization';

  @override
  String get mailOwner => 'Owner';

  @override
  String get mailPreviewEmptyMessage => 'Pick a conversation from the list to read it here.';

  @override
  String get mailPreviewEmptyTitle => 'Select a conversation';

  @override
  String get mailReadTimeoutDescription => 'Mail took too long to respond. Wait a few seconds, then try again.';

  @override
  String get mailRefreshFailed => 'Couldn\'t refresh. Showing saved mail.';

  @override
  String get mailRemoveAttachment => 'Remove attachment';

  @override
  String get mailReply => 'Reply';

  @override
  String get mailReplyAll => 'Reply all';

  @override
  String get mailRestore => 'Move to inbox';

  @override
  String get mailSaveDraft => 'Save draft';

  @override
  String get mailSearch => 'Search mail';

  @override
  String get mailAddLabel => 'Add label';

  @override
  String get mailRemoveLabel => 'Remove label';

  @override
  String get mailSelectUnread => 'Select unread';

  @override
  String get mailSelectStarred => 'Select starred';

  @override
  String get mailSelectUnstarred => 'Select unstarred';

  @override
  String get mailSelectRead => 'Select read';

  @override
  String mailSelectionCount(int count) {
    return '$count selected';
  }

  @override
  String get mailSelectAll => 'Select all loaded messages';

  @override
  String get mailSend => 'Send';

  @override
  String get mailSender => 'Sender';

  @override
  String get mailSenderName => 'Sender name';

  @override
  String get mailSent => 'Sent';

  @override
  String get mailSettings => 'Mail settings';

  @override
  String get mailSignature => 'Signature';

  @override
  String get mailSignatureHtml => 'HTML signature';

  @override
  String get mailSignatureHtmlPlaceholder => 'Paste your signature HTML';

  @override
  String get mailSmartLabels => 'Smart labels';

  @override
  String get mailSnooze => 'Snooze';

  @override
  String get mailSnoozeCustom => 'Choose date and time';

  @override
  String get mailSnoozeDay => 'In 24 hours';

  @override
  String get mailSnoozeFuture => 'Choose a time in the future.';

  @override
  String get mailSnoozeHour => 'In one hour';

  @override
  String get mailSnoozeWeek => 'In one week';

  @override
  String get mailSnoozed => 'Snoozed';

  @override
  String get mailSpam => 'Spam';

  @override
  String get mailStar => 'Star';

  @override
  String get mailStarred => 'Starred';

  @override
  String get mailSubject => 'Subject';

  @override
  String get mailSwipeActions => 'Swipe actions';

  @override
  String get mailSwipeLeft => 'Swipe left';

  @override
  String get mailSwipeMove => 'Move to folder';

  @override
  String get mailSwipeNone => 'None';

  @override
  String get mailSwipeRead => 'Read / unread';

  @override
  String get mailSwipeRight => 'Swipe right';

  @override
  String get mailSwipeStar => 'Star / unstar';

  @override
  String get mailSwipeUndo => 'Undo';

  @override
  String get mailTitle => 'Mail';

  @override
  String get mailTo => 'To';

  @override
  String get mailTrash => 'Trash';

  @override
  String get mailUnblockRestore => 'Unblock and move affected mail to Inbox';

  @override
  String get mailUnblockSender => 'Unblock sender';

  @override
  String get mailUnmute => 'Unmute thread';

  @override
  String mailUnreadCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count unread',
      one: '1 unread',
    );
    return '$_temp0';
  }

  @override
  String get mailUnsnooze => 'Move to Inbox now';

  @override
  String get mailUnstar => 'Remove star';

  @override
  String get mailViewOriginal => 'View formatted message';

  @override
  String get mailViewer => 'Viewer';

  @override
  String get meetAccessDenied => 'You cannot join this meeting';

  @override
  String get meetAdmit => 'Admit';

  @override
  String get meetApprovedParticipant => 'Approved participant';

  @override
  String get meetAskMira => 'Ask Mira privately';

  @override
  String get meetCallEnded => 'This meeting has ended';

  @override
  String get meetCamera => 'Camera';

  @override
  String get meetCameraOff => 'Turn camera off';

  @override
  String get meetCameraOn => 'Turn camera on';

  @override
  String get meetChat => 'Chat';

  @override
  String get meetCollaboration => 'Collaborate';

  @override
  String get meetCollaborationUnavailable => 'Collaboration is unavailable. Rejoin the meeting and try again.';

  @override
  String get meetConnecting => 'Connecting to the meeting…';

  @override
  String get meetCostsUnavailable => 'Cost estimate is unavailable.';

  @override
  String get meetCreated => 'Meeting created.';

  @override
  String get meetDecline => 'Decline';

  @override
  String get meetDelete => 'Delete meeting';

  @override
  String get meetDeleteConfirm => 'Delete this meeting? This cannot be undone.';

  @override
  String get meetDeleted => 'Meeting deleted.';

  @override
  String get meetDeviceAlreadyJoined => 'You\'re already in this meeting';

  @override
  String get meetDeviceChoiceHint => 'Choose how to join from this device.';

  @override
  String get meetDeviceEchoHint => 'Mute one device to avoid audio echo.';

  @override
  String get meetDurableRequests => 'Room requests';

  @override
  String get meetDuration => 'Duration';

  @override
  String get meetEditMeeting => 'Edit meeting';

  @override
  String get meetEmptyDescription => 'No meetings yet. Schedule one to keep the team aligned.';

  @override
  String get meetEndForEveryone => 'End for everyone';

  @override
  String get meetEstimatedCosts => 'Estimated costs';

  @override
  String get meetEveryone => 'Everyone';

  @override
  String get meetFixtureConnected => 'Local meeting connected';

  @override
  String get meetFixtureReconnect => 'Reconnect meeting';

  @override
  String get meetFixtureRevoke => 'Host: stop screen share';

  @override
  String get meetForgetApproval => 'Forget approval';

  @override
  String get meetFutureStartRequired => 'Choose a future start time.';

  @override
  String get meetInstantMeeting => 'Start an instant meeting';

  @override
  String get meetInstantMeetingHint => 'Create an Untitled meeting and join now';

  @override
  String get meetInvitePeople => 'Invite people';

  @override
  String get meetInvitePeopleHint => 'Share a link to this meeting';

  @override
  String get meetJoin => 'Join call';

  @override
  String get meetJoinAnotherDevice => 'Join on another device';

  @override
  String get meetLeave => 'Leave call';

  @override
  String get meetLeaveOrEnd => 'Leave or end meeting?';

  @override
  String get meetLiveCost => 'Mira';

  @override
  String get meetLockRoom => 'Lock room';

  @override
  String get meetLowerHand => 'Lower hand';

  @override
  String get meetMediaCaptureFailed => 'Microphone or camera could not start. Check app permissions.';

  @override
  String get meetMediaConnectFailed => 'The media connection timed out. Try again.';

  @override
  String get meetMediaPublishFailed => 'Your microphone or camera could not connect to the call.';

  @override
  String get meetMediaReceiveFailed => 'Other participants\' audio or video could not connect.';

  @override
  String get meetMediaSendFailed => 'Your microphone or camera connected but is not sending media. Check the device input, then retry.';

  @override
  String get meetMediaSessionFailed => 'The call could not start a media session.';

  @override
  String get meetMediaUnavailable => 'Call audio or video could not connect.';

  @override
  String get meetMeetingName => 'Meeting name';

  @override
  String get meetMessageHint => 'Message everyone';

  @override
  String get meetMicrophone => 'Microphone';

  @override
  String meetMinutes(int count) {
    return '$count minutes';
  }

  @override
  String get meetMiraActionFailed => 'Couldn\'t update Mira\'s review. Please try again.';

  @override
  String get meetMiraApprovalHint => 'Mira will run the listed actions in this workspace. Check every input before approving.';

  @override
  String get meetMiraApprovalTitle => 'Approve workspace actions?';

  @override
  String get meetMiraApprove => 'Approve actions';

  @override
  String get meetMiraAudioMute => 'Mute Mira audio';

  @override
  String get meetMiraAudioRetry => 'Retry Mira audio';

  @override
  String get meetMiraAudioUnmute => 'Unmute Mira audio';

  @override
  String get meetMiraConsentBlocked => 'Allow sharing with Google Gemini to ask Mira.';

  @override
  String get meetMiraCost => 'Mira';

  @override
  String get meetMiraDeny => 'Deny actions';

  @override
  String get meetMiraDiscard => 'Discard draft';

  @override
  String get meetMiraReplyFailed => 'Mira couldn\'t reply to the room message.';

  @override
  String get meetMiraRetry => 'Retry Mira';

  @override
  String get meetMiraReviewFailed => 'Couldn\'t load Mira\'s private reviews.';

  @override
  String get meetMiraReviewRefresh => 'Refresh reviews';

  @override
  String get meetMiraReviews => 'Private action reviews';

  @override
  String get meetMiraReviewsHint => 'Only you can see these drafts and requests. Review the workspace actions before approving them.';

  @override
  String get meetMiraThinking => 'Mira is preparing a reply…';

  @override
  String get meetMute => 'Mute microphone';

  @override
  String get meetMuteParticipant => 'Mute participant';

  @override
  String get meetNewMeeting => 'New meeting';

  @override
  String get meetNoParticipants => 'Waiting for others to join';

  @override
  String meetNoticeChat(String name) {
    return '$name sent a message';
  }

  @override
  String meetNoticeJoined(String name) {
    return '$name joined the meeting';
  }

  @override
  String get meetNoticeView => 'View';

  @override
  String meetNoticeWaiting(String name) {
    return '$name is asking to join';
  }

  @override
  String get meetNotificationSound => 'Notification sound';

  @override
  String get meetOpenLink => 'Open link';

  @override
  String get meetPartialEstimate => 'Partial estimate. Some provider costs are not included.';

  @override
  String get meetParticipantActions => 'Participant actions';

  @override
  String get meetParticipantRecording => 'Allow participant recording';

  @override
  String get meetParticipantRecordingHint => 'Participants can start a recording when their device supports it.';

  @override
  String get meetParticipants => 'Participants';

  @override
  String get meetParticipantsAndInvite => 'Participants and invites';

  @override
  String get meetPreviewPrivate => 'Your camera preview is private until you join.';

  @override
  String get meetPrivateEmpty => 'Ask Mira privately about this meeting.';

  @override
  String get meetPrivateHint => 'Only you can see this conversation. Review an answer before sharing it with everyone.';

  @override
  String get meetPrivateMira => 'Private Mira';

  @override
  String get meetPrivateRequestFailed => 'Mira couldn\'t answer. Retry your message.';

  @override
  String get meetRaiseHand => 'Raise hand';

  @override
  String get meetReactionCelebrate => 'Celebrate';

  @override
  String get meetReactionClap => 'Clap';

  @override
  String get meetReactionHeart => 'Love';

  @override
  String get meetReactionLaugh => 'Laugh';

  @override
  String get meetReactionLike => 'Like';

  @override
  String get meetReactionWow => 'Wow';

  @override
  String get meetReactions => 'Reactions';

  @override
  String get meetReadyToJoin => 'Ready to join?';

  @override
  String get meetReconnecting => 'Reconnecting…';

  @override
  String get meetRecordingAccess => 'Share recordings with participants';

  @override
  String get meetRecordingAccessHint => 'Participants can access saved meeting recordings.';

  @override
  String meetRecordingSessions(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count recordings',
      one: '1 recording',
    );
    return '$_temp0';
  }

  @override
  String get meetRecordings => 'Recordings';

  @override
  String get meetRemoveParticipant => 'Remove participant';

  @override
  String get meetReviewCheckFailed => 'Couldn\'t check the meeting status. Try again before enabling your microphone or camera.';

  @override
  String get meetReviewHint => 'Review the transcript and notes from this meeting.';

  @override
  String get meetReviewMicrophone => 'Microphone';

  @override
  String get meetReviewNoNotes => 'No notes are available yet.';

  @override
  String get meetReviewNoTranscript => 'No transcript is available yet.';

  @override
  String get meetReviewNotes => 'Meeting notes';

  @override
  String get meetReviewNotesCost => 'Notes generation';

  @override
  String get meetReviewPrivate => 'The host has not shared this meeting\'s notes.';

  @override
  String get meetReviewSharedAudio => 'Shared audio';

  @override
  String get meetReviewTotalCost => 'Total';

  @override
  String get meetReviewTranscript => 'Transcript';

  @override
  String get meetReviewTranscriptionCost => 'Transcription';

  @override
  String get meetReviewUnavailable => 'Meeting details are temporarily unavailable.';

  @override
  String get meetReviewUnknownSpeaker => 'Unknown speaker';

  @override
  String get meetReviewUnpriced => 'Some requests are not included in this estimate.';

  @override
  String get meetRoomMiraNoticeBody => 'When someone asks Mira, Google Gemini may read this room\'s chat messages to answer.';

  @override
  String meetRoomMiraNoticeBy(String name) {
    return 'Mira is on, turned on by $name';
  }

  @override
  String get meetRoomMiraNoticeDetails => 'Details';

  @override
  String get meetRoomMiraNoticeDetailsBody => 'Mira answers when someone asks it in the room chat with @mira. To answer, it sends recent room chat messages, which can include other participants\' messages, to Google Gemini. The meeting\'s workspace decides how Mira is used, Tuturuuu runs Mira for it, and Google Gemini can process data outside Vietnam. Only the person who asks needs to allow sharing with Google Gemini. Please don\'t share sensitive personal information in the room chat.';

  @override
  String get meetRoomMiraNoticeDetailsTitle => 'Mira in this meeting';

  @override
  String get meetRoomMiraNoticeOn => 'Mira is on in this meeting';

  @override
  String get meetSaveChat => 'Save room chat';

  @override
  String get meetScheduleMeeting => 'Schedule a meeting';

  @override
  String get meetScheduleMeetingHint => 'Choose a name and time for your calendar';

  @override
  String meetScreenFixtureFrames(int count) {
    return 'Decoded receiver frames: $count';
  }

  @override
  String get meetScreenFixtureHint => 'Join the synthetic local meeting and share your screen. Media stays on this device; watch the receiver frame counter.';

  @override
  String get meetScreenFixtureTitle => 'Native screen capture test';

  @override
  String get meetScreenShareFailed => 'Screen sharing did not start. Check capture permissions and try again.';

  @override
  String get meetScreenShareHint => 'Your selected screen will be visible to everyone in this meeting until you stop sharing. Use the system chooser to select what to share. System audio is not shared.';

  @override
  String get meetSearchHint => 'Search meetings';

  @override
  String get meetSend => 'Send';

  @override
  String get meetSettings => 'Meeting settings';

  @override
  String get meetSfuEgress => 'Video and audio delivery';

  @override
  String get meetShareConfirm => 'Post to room chat';

  @override
  String get meetShareHint => 'Review or edit this answer before posting it to room chat.';

  @override
  String get meetShareNotes => 'Share meeting notes';

  @override
  String get meetShareScreen => 'Share screen';

  @override
  String get meetShareWithEveryone => 'Share with everyone';

  @override
  String get meetStopSharing => 'Stop sharing';

  @override
  String get meetSubtitle => 'Schedule meetings and keep recordings in reach.';

  @override
  String get meetSwitchCamera => 'Switch camera';

  @override
  String get meetSwitchDevice => 'Switch to this device';

  @override
  String get meetTimeAnnounceCritical => '1 minute remaining in this meeting.';

  @override
  String get meetTimeAnnounceRevealed => 'Meeting timer shown. Less than 1 hour remaining.';

  @override
  String get meetTimeAnnounceWarning => '5 minutes remaining in this meeting.';

  @override
  String meetTimeDeadline(String time) {
    return 'This meeting ends at $time.';
  }

  @override
  String get meetTimeExpired => 'Meeting time limit reached';

  @override
  String get meetTimeInfoAction => 'Meeting time and plan';

  @override
  String meetTimeLimitDays(int days) {
    String _temp0 = intl.Intl.pluralLogic(
      days,
      locale: localeName,
      other: '$days days',
      one: '$days day',
    );
    return '$_temp0';
  }

  @override
  String meetTimeLimitHours(int hours) {
    String _temp0 = intl.Intl.pluralLogic(
      hours,
      locale: localeName,
      other: '$hours hours',
      one: '$hours hour',
    );
    return '$_temp0';
  }

  @override
  String get meetTimeLimitLabel => 'Meeting limit';

  @override
  String meetTimeLimitMinutes(int minutes) {
    return '$minutes min';
  }

  @override
  String get meetTimeLimitUnlimited => 'Unlimited';

  @override
  String meetTimePlanLabel(String tier) {
    return '$tier plan';
  }

  @override
  String meetTimePlanSource(String workspace) {
    return 'Provided by workspace: $workspace';
  }

  @override
  String get meetTimePlanUpgradeHint => 'Upgrade your plan for longer meetings and AI features.';

  @override
  String get meetTimePlanUpgradeHintApple => 'Longer meetings and AI features aren\'t included with your current access.';

  @override
  String get meetTimeRemaining => 'Meeting time remaining';

  @override
  String meetTimeRemainingHours(int hours, int minutes) {
    return '${hours}h ${minutes}m left';
  }

  @override
  String get meetTimeRemainingLabel => 'Time remaining';

  @override
  String meetTimeRemainingMinutes(int minutes) {
    return '$minutes min left';
  }

  @override
  String meetTimeRemainingSeconds(int seconds) {
    return '${seconds}s left';
  }

  @override
  String get meetTimeUnlimited => 'No time limit';

  @override
  String get meetTitle => 'Meet';

  @override
  String get meetUnmute => 'Unmute microphone';

  @override
  String get meetUntitledMeeting => 'Untitled meeting';

  @override
  String get meetUpdated => 'Meeting saved.';

  @override
  String get meetWaitingForHost => 'Waiting for the host to admit you';

  @override
  String get meetYou => 'You';

  @override
  String get mfaApprovalApproveAction => 'Approve';

  @override
  String get mfaApprovalApprovedDescription => 'The browser can now continue without an authenticator code.';

  @override
  String get mfaApprovalApprovedTitle => 'Web MFA approved';

  @override
  String get mfaApprovalDialogDescription => 'Confirm that the pair code matches the web MFA page before approving.';

  @override
  String get mfaApprovalFailed => 'Couldn\'t approve this MFA request.';

  @override
  String get mfaApprovalPairCodeLabel => 'Pair code';

  @override
  String mfaApprovalPendingDescription(Object pairCode) {
    return 'Pair code $pairCode is waiting for approval.';
  }

  @override
  String get mfaApprovalRequiresMobileMfa => 'Verify MFA on this mobile session before approving web sign-ins.';

  @override
  String get mfaApprovalSettingsIdle => 'Open this screen when the web MFA page shows a pair code. Pending requests refresh automatically.';

  @override
  String get mfaApprovalSettingsTitle => 'Approve web MFA';

  @override
  String mfaApprovalPendingCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count pending',
      one: '$count pending',
    );
    return '$_temp0';
  }

  @override
  String get mfaApprovalReviewAction => 'Review';

  @override
  String get mfaCodeLabel => '6-digit code';

  @override
  String get mfaInvalidCode => 'Invalid verification code. Please try again.';

  @override
  String get mfaReviewSignIn => 'Review sign-in';

  @override
  String get mfaSignOut => 'Sign out';

  @override
  String get mfaSubtitle => 'Enter the code from your authenticator app';

  @override
  String get mfaTitle => 'Two-factor authentication';

  @override
  String get mfaVerify => 'Verify';

  @override
  String get miraChatTitle => 'Mira Chat';

  @override
  String get miraConsentAllow => 'Allow';

  @override
  String get miraConsentAttachmentBlocked => 'Allow sharing with Google Gemini to send this.';

  @override
  String get miraConsentBody => 'Mira\'s answers are generated by Google Gemini models. To reply, Mira sends what you share to Google through Tuturuuu\'s servers.';

  @override
  String get miraConsentCamera => 'Camera';

  @override
  String get miraConsentCameraDetail => 'Photos and Live video you turn on';

  @override
  String get miraConsentLiveBlocked => 'Allow sharing with Google Gemini to start Live.';

  @override
  String get miraConsentNotNow => 'Not now';

  @override
  String get miraConsentPrivacyPolicy => 'Privacy policy';

  @override
  String get miraConsentSaveFailed => 'Couldn\'t save your choice. Check your connection and try again.';

  @override
  String get miraConsentScreen => 'Screen';

  @override
  String get miraConsentScreenDetail => 'Your screen while you share it';

  @override
  String miraConsentSettingsAllowedOn(String date) {
    return 'Needed for Mira\'s cloud replies, voice and Live. Allowed $date.';
  }

  @override
  String get miraConsentSettingsError => 'Couldn\'t update this setting. Try again.';

  @override
  String get miraConsentSettingsFootnote => 'Turning this off stops Mira from sending anything new to Google. The on-device model still works offline.';

  @override
  String get miraConsentSettingsSummary => 'Needed for Mira\'s cloud replies, voice and Live.';

  @override
  String get miraConsentSettingsTitle => 'Share data with Google Gemini';

  @override
  String get miraConsentText => 'Text';

  @override
  String get miraConsentTextDetail => 'Your messages and attached files';

  @override
  String get miraConsentTitle => 'Share data with Google Gemini?';

  @override
  String get miraConsentVoice => 'Voice';

  @override
  String get miraConsentVoiceDetail => 'Voice messages and Live audio';

  @override
  String get miraConsentWhatIsSent => 'What is sent';

  @override
  String get miraConsentWhy => 'Why: only to generate Mira\'s replies to you. Nothing is sent until you allow it. You can turn this off anytime in Settings › Privacy.';

  @override
  String get miraLiveTitle => 'Mira';

  @override
  String get miraReportAction => 'Report this response';

  @override
  String get miraReportDescription => 'We\'ll review this response and the message before it to improve Mira.';

  @override
  String get miraReportDetailsLabel => 'Details (optional)';

  @override
  String get miraReportDetailsPlaceholder => 'What should Mira have said?';

  @override
  String get miraReportFailed => 'Couldn\'t send the report. Try again.';

  @override
  String get miraReportRateLimited => 'Too many reports right now. Try again later.';

  @override
  String get miraReportReasonHarmful => 'Harmful or unsafe';

  @override
  String get miraReportReasonHate => 'Offensive or hateful';

  @override
  String get miraReportReasonInaccurate => 'Wrong or made up';

  @override
  String get miraReportReasonOther => 'Something else';

  @override
  String get miraReportReasonSexual => 'Sexual content';

  @override
  String get miraReportSend => 'Send report';

  @override
  String get miraReportSent => 'Report sent';

  @override
  String get miraReportTitle => 'Report this response';

  @override
  String get navApps => 'Apps';

  @override
  String get navAssistant => 'Assistant';

  @override
  String get navBack => 'Back';

  @override
  String get navCalendar => 'Calendar';

  @override
  String get navFinance => 'Finance';

  @override
  String get navHabits => 'Habits';

  @override
  String get navHome => 'Home';

  @override
  String get navMira => 'Mira';

  @override
  String get navMore => 'More';

  @override
  String get navSettings => 'Settings';

  @override
  String get navTasks => 'Tasks';

  @override
  String get navTimer => 'Timer';

  @override
  String get navYou => 'You';

  @override
  String get notesArchive => 'Archive note';

  @override
  String get notesArchiveEmpty => 'Archived notes will appear here.';

  @override
  String get notesArchiveTab => 'Archive';

  @override
  String get notesChecklist => 'Checklist';

  @override
  String get notesConfirmPassphrase => 'Confirm passphrase';

  @override
  String get notesConfirmPin => 'Confirm PIN';

  @override
  String get notesConvertToTask => 'Convert to task';

  @override
  String get notesCreateTask => 'Create task';

  @override
  String get notesDelete => 'Delete note';

  @override
  String get notesDeleteDescription => 'Delete this note permanently? This cannot be undone.';

  @override
  String get notesDeleteError => 'Could not delete this note. Try again.';

  @override
  String get notesDeviceKeyUnavailable => 'This note was locked on another device. Open it there, or unlock on web with a passkey or phone QR transfer.';

  @override
  String get notesDeviceLockDescription => 'Use Face ID or Touch ID for everyday access. A recovery key is stored securely for passkey unlock on another device. You can also transfer access by QR.';

  @override
  String get notesDeviceUnlockReason => 'Unlock your private note';

  @override
  String get notesDone => 'Done';

  @override
  String get notesEdit => 'Edit note';

  @override
  String get notesEditLink => 'Link';

  @override
  String get notesEmpty => 'No notes yet. Capture your first idea.';

  @override
  String get notesHighlight => 'Highlight';

  @override
  String get notesInbox => 'Inbox';

  @override
  String get notesIncorrectPassphrase => 'Could not unlock this note. Check the passphrase.';

  @override
  String get notesIncorrectPin => 'Could not unlock this note. Check your PIN or try again shortly.';

  @override
  String get notesInsertButton => 'Insert';

  @override
  String get notesInsertLink => 'Insert link';

  @override
  String get notesInsertTable => 'Insert table';

  @override
  String get notesLinkEvents => 'Events';

  @override
  String get notesLinkFinance => 'Finance';

  @override
  String get notesLinkMeetings => 'Meetings';

  @override
  String get notesLinkTasks => 'Tasks';

  @override
  String get notesLinkText => 'Link text';

  @override
  String get notesLinkUrl => 'Link to a task, event, meeting or web page';

  @override
  String get notesLinkWork => 'Link work';

  @override
  String get notesLoadError => 'Could not load notes. Pull to retry.';

  @override
  String get notesLock => 'Lock note';

  @override
  String get notesLockDescription => 'Set a passphrase to encrypt this note across your devices. Keep it safe: it cannot be recovered.';

  @override
  String get notesLocked => 'Locked note';

  @override
  String get notesNew => 'New note';

  @override
  String get notesNoLinkResults => 'No matching items';

  @override
  String get notesOlder => 'Older';

  @override
  String get notesOpenLink => 'Open';

  @override
  String get notesOpenLocked => 'Open locked note';

  @override
  String get notesPasskeyUnlockFailed => 'Could not unlock with a passkey for this account. Try again or use the original phone.';

  @override
  String get notesPassphrase => 'Passphrase';

  @override
  String get notesPassphraseRequirements => 'Use at least 8 characters and enter matching passphrases.';

  @override
  String get notesPin => 'Six-digit PIN';

  @override
  String get notesPinLockDescription => 'Use a six-digit PIN on this device. Passkey recovery or a phone-to-web QR transfer can unlock it elsewhere.';

  @override
  String get notesPinRequirements => 'Enter the same six-digit PIN twice.';

  @override
  String get notesPinUnlockDescription => 'Enter your six-digit note PIN.';

  @override
  String get notesPrevious30Days => 'Previous 30 days';

  @override
  String get notesPrevious7Days => 'Previous 7 days';

  @override
  String get notesRestore => 'Restore note';

  @override
  String get notesSaveError => 'Could not save this note. Your edits are still here.';

  @override
  String get notesSaveLink => 'Save link';

  @override
  String get notesSearch => 'Search notes';

  @override
  String get notesSearchWork => 'Search linked work';

  @override
  String get notesSelectChecklistItem => 'Place the cursor in a checklist item to convert it.';

  @override
  String get notesStartWriting => 'Start writing...';

  @override
  String get notesTaskBoard => 'Board';

  @override
  String get notesTaskCreateError => 'Could not create the task. Try again.';

  @override
  String get notesTaskList => 'List';

  @override
  String get notesTaskLoadError => 'Could not load task destinations. Try again.';

  @override
  String get notesTaskNoBoards => 'No task boards available in this workspace.';

  @override
  String get notesTaskNoLists => 'This board has no task lists.';

  @override
  String get notesTitle => 'Notes';

  @override
  String get notesToday => 'Today';

  @override
  String get notesTransferApprove => 'Share unlock key';

  @override
  String notesTransferConfirmDescription(String host) {
    return 'Share this note\'s unlock key with $host?';
  }

  @override
  String get notesTransferFailed => 'Could not transfer this note\'s key. Try a new QR code.';

  @override
  String get notesTransferInvalidCode => 'This code does not match the current note.';

  @override
  String get notesTransferOriginalDeviceOnly => 'Scan this code from the phone where the note was locked, or unlock directly with a passkey on web.';

  @override
  String get notesTransferScanDescription => 'Scan the QR code shown on the locked note on web.';

  @override
  String get notesTransferTitle => 'Unlock on web';

  @override
  String get notesUnlock => 'Remove lock';

  @override
  String get notesUnlockDescription => 'Enter the note passphrase to view its content.';

  @override
  String get notesUntitled => 'Untitled note';

  @override
  String get notesUseDeviceLock => 'Use Face ID or Touch ID';

  @override
  String get notesUsePassphrase => 'Use a custom passphrase';

  @override
  String get notesUsePin => 'Use a six-digit PIN';

  @override
  String get notesVoiceActions => 'Proposed action items';

  @override
  String get notesVoiceAnalyze => 'Transcribe and analyze';

  @override
  String get notesVoiceCredits => 'Uses your personal AI credits. Review results before saving.';

  @override
  String get notesVoiceDecisions => 'Decisions';

  @override
  String get notesVoiceDelete => 'Delete private voice result';

  @override
  String get notesVoiceEvidence => 'Transcript evidence';

  @override
  String get notesVoiceFailed => 'Analysis could not start. Retry with the same recording while it is available.';

  @override
  String get notesVoiceNew => 'Record another voice note';

  @override
  String get notesVoiceNoSpeech => 'No speech was detected. Record again when ready.';

  @override
  String get notesVoicePermission => 'Microphone access is needed to record a voice note.';

  @override
  String get notesVoiceProcessing => 'Transcribing and preparing notes…';

  @override
  String get notesVoiceProposalNotice => 'Suggestions need your review. Saving does not create tasks or calendar events. Team workspace notes may be visible to workspace members.';

  @override
  String get notesVoiceQuestions => 'Open questions';

  @override
  String get notesVoiceRecommendations => 'Recommendations';

  @override
  String get notesVoiceRecord => 'Record voice note';

  @override
  String get notesVoiceRecordingError => 'Recording could not be captured. Please try again.';

  @override
  String get notesVoiceReview => 'Review voice note';

  @override
  String get notesVoiceReviewRequired => 'Processing needs review. We will not automatically repeat a paid request.';

  @override
  String get notesVoiceSave => 'Save note to this workspace';

  @override
  String get notesVoiceSaved => 'Voice note saved';

  @override
  String get notesVoiceSummary => 'Summary';

  @override
  String get notesVoiceTranscript => 'Transcript';

  @override
  String get notesVoiceUnavailable => 'Could not update voice analysis. Your available result is retained.';

  @override
  String get notesYesterday => 'Yesterday';

  @override
  String get notificationSecurityAppLabel => 'Security';

  @override
  String get notificationTaskAppLabel => 'Task';

  @override
  String get notificationWorkspaceAppLabel => 'Workspace';

  @override
  String get notificationsAcceptInvite => 'Accept';

  @override
  String get notificationsArchive => 'Archive';

  @override
  String get notificationsArchiveAll => 'Archive all';

  @override
  String get notificationsArchiveAllError => 'Couldn\'t archive notifications right now';

  @override
  String get notificationsArchiveEmptyMessage => 'Read notifications will move here after you\'ve cleared them.';

  @override
  String get notificationsArchiveEmptyTitle => 'No archived notifications';

  @override
  String notificationsDaysAgo(int count) {
    return '${count}d ago';
  }

  @override
  String get notificationsDeclineInvite => 'Decline';

  @override
  String get notificationsGroupEarlier => 'Earlier';

  @override
  String get notificationsGroupLastWeek => 'Last 7 days';

  @override
  String get notificationsGroupToday => 'Today';

  @override
  String get notificationsGroupYesterday => 'Yesterday';

  @override
  String notificationsHoursAgo(int count) {
    return '${count}h ago';
  }

  @override
  String get notificationsInbox => 'Inbox';

  @override
  String get notificationsInboxEmptyMessage => 'New activity, mentions, and invites will show up here.';

  @override
  String get notificationsInboxEmptyTitle => 'No unread notifications';

  @override
  String get notificationsInviteAccepted => 'Invite accepted';

  @override
  String get notificationsInviteActionError => 'Couldn\'t update this invite right now';

  @override
  String get notificationsInviteDeclined => 'Invite declined';

  @override
  String get notificationsJustNow => 'Just now';

  @override
  String get notificationsLoadErrorMessage => 'Try again in a moment.';

  @override
  String get notificationsLoadErrorTitle => 'Couldn\'t load notifications';

  @override
  String get notificationsLoadingMore => 'Loading more...';

  @override
  String get notificationsMarkRead => 'Mark as read';

  @override
  String get notificationsMarkUnread => 'Mark as unread';

  @override
  String notificationsMinutesAgo(int count) {
    return '${count}m ago';
  }

  @override
  String get notificationsOpenRequestAction => 'Open request';

  @override
  String get notificationsOpenTaskAction => 'Open task';

  @override
  String get notificationsOpenUnsupported => 'This notification can\'t be opened yet';

  @override
  String notificationsSubtitle(int count) {
    return '$count unread';
  }

  @override
  String get notificationsFilterAll => 'All';

  @override
  String get notificationsFilterUnread => 'Unread';

  @override
  String get notificationsFilterRead => 'Read';

  @override
  String get notificationsMarkAllRead => 'Mark all as read';

  @override
  String get notificationsMarkedRead => 'Marked as read';

  @override
  String get notificationsMarkedUnread => 'Marked as unread';

  @override
  String get notificationsUndo => 'Undo';

  @override
  String get notificationsAllEmptyTitle => 'No notifications yet';

  @override
  String get notificationsAllCaughtUp => 'You\'re all caught up';

  @override
  String get notificationsRetryFailedSync => 'Sync failed. Tap to retry';

  @override
  String get notificationsRetryPendingSync => 'Waiting to sync. Tap to retry';

  @override
  String get notificationsReadEmptyTitle => 'No read notifications';

  @override
  String get notificationsOfflineTitle => 'You\'re offline';

  @override
  String get notificationsOfflineMessage => 'Connect to the internet to load notifications.';

  @override
  String get notificationsOfflineBanner => 'Offline. Showing saved notifications.';

  @override
  String get notificationsRefreshFailed => 'Couldn\'t refresh notifications';

  @override
  String get notificationsRefreshing => 'Refreshing notifications';

  @override
  String get notificationsTargetUnavailable => 'This item is no longer available.';

  @override
  String get notificationsSettings => 'Notification settings';

  @override
  String get notificationsTitle => 'Notifications';

  @override
  String offlineAvailableItems(int items, int snapshots) {
    String _temp0 = intl.Intl.pluralLogic(
      items,
      locale: localeName,
      other: '$items unique indexed items',
      one: '$items unique indexed item',
    );
    String _temp1 = intl.Intl.pluralLogic(
      snapshots,
      locale: localeName,
      other: '$snapshots stored snapshots',
      one: '$snapshots stored snapshot',
    );
    return '$_temp0 across $_temp1';
  }

  @override
  String get offlineBrowseStoredItems => 'Browse stored items';

  @override
  String get offlineBytesExplanation => 'Sizes are logical persisted payload bytes, including snapshot and replica copies. Disk overhead, expected download size, and transferred network bytes are unknown.';

  @override
  String get offlineChangesDiscard => 'Discard local change';

  @override
  String get offlineChangesDiscardConfirm => 'This removes the queued change from this device. It does not undo anything the server may have received.';

  @override
  String get offlineChangesEmpty => 'Everything is synced';

  @override
  String get offlineChangesRetry => 'Retry';

  @override
  String get offlineChangesReview => 'Check this action on another device before retrying. It may have reached the server already.';

  @override
  String get offlineChangesTitle => 'Offline changes';

  @override
  String get offlineClearScopeDescription => 'Remove cached data only for this account and workspace. Queued writes remain. Storage limits apply to the whole device.';

  @override
  String get offlineCoverageUnknown => 'A normal fetch may contain only part of a collection. Query totals are shown only when stored pages agree. Explicit downloads cover supported collections, not every module resource.';

  @override
  String get offlineDependencyAmbiguous => 'More than one queued create uses the same local item. Review this change.';

  @override
  String get offlineDependencyContract => 'Waiting for server support. This change is saved and retries automatically.';

  @override
  String get offlineDependencyCycle => 'Related changes depend on each other. Review their references.';

  @override
  String get offlineDependencyInvalid => 'The saved change has invalid data. Review it before syncing.';

  @override
  String get offlineDependencyMissing => 'A related local item was discarded or deleted. Review this change.';

  @override
  String get offlineDependencyWaiting => 'Waiting for related changes. Sync will continue automatically.';

  @override
  String get offlineDownloadRetryHint => 'Retry downloads to refresh retained data.';

  @override
  String get offlineEditConflict => 'Needs review before syncing';

  @override
  String get offlineEditFailed => 'Sync failed';

  @override
  String get offlineEditQueued => 'Waiting to sync';

  @override
  String get offlineEditSyncing => 'Syncing…';

  @override
  String get offlineEvictDescription => 'Remove only this module’s snapshots in the selected account and workspace. Queued writes remain. Download again to restore offline data.';

  @override
  String get offlineEvictTitle => 'Remove stored module data';

  @override
  String offlineExpectedTotal(int count) {
    return 'Server-reported query total: $count. This does not establish complete coverage.';
  }

  @override
  String get offlineExpectedTotalUnknown => 'Server-reported query total: unknown.';

  @override
  String offlineFreshness(int stale, int expired) {
    String _temp0 = intl.Intl.pluralLogic(
      stale,
      locale: localeName,
      other: '$stale stale snapshots',
      one: '$stale stale snapshot',
    );
    String _temp1 = intl.Intl.pluralLogic(
      expired,
      locale: localeName,
      other: '$expired expired snapshots',
      one: '$expired expired snapshot',
    );
    return '$_temp0 · $_temp1 retained for offline use';
  }

  @override
  String get offlineInventoryError => 'Stored data could not be inspected or updated. Retry.';

  @override
  String offlineLastFetch(String time) {
    return 'Latest fetch: $time';
  }

  @override
  String offlineLogicalBytes(String bytes) {
    return '$bytes payload bytes';
  }

  @override
  String get offlineModuleDetails => 'Stored data and settings';

  @override
  String get offlineNoMatchingItems => 'No stored items match.';

  @override
  String get offlineNoStoredItems => 'No stored collections match.';

  @override
  String get offlinePauseDownloads => 'Pause downloads';

  @override
  String offlinePendingCoverage(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count queued changes. They are kept separately and are not counted as downloaded items.',
      one: '$count queued change. It is kept separately and is not counted as a downloaded item.',
    );
    return '$_temp0';
  }

  @override
  String get offlinePreferencesTitle => 'Offline preferences';

  @override
  String get offlinePreparationCacheAll => 'Download all';

  @override
  String get offlinePreparationDescription => 'Download workspace data for offline use. Cached data uses your storage limit; files and online services may still need connectivity.';

  @override
  String get offlinePreparationDownloading => 'Downloading';

  @override
  String get offlinePreparationFailed => 'Download failed';

  @override
  String offlinePreparationLastSuccess(String time) {
    return 'Last downloaded: $time';
  }

  @override
  String get offlinePreparationNeedsRefresh => 'Needs refresh';

  @override
  String offlinePreparationProgress(int completed, int total) {
    return '$completed of $total modules downloaded';
  }

  @override
  String get offlinePreparationQueued => 'Not downloaded';

  @override
  String get offlinePreparationReady => 'Downloaded';

  @override
  String get offlinePreparationTitle => 'Available offline';

  @override
  String get offlinePreparationUnavailable => 'Unavailable';

  @override
  String get offlinePreparationWaiting => 'Queued';

  @override
  String get offlineRefreshModule => 'Download / refresh';

  @override
  String get offlineResumeDownloads => 'Resume unfinished downloads';

  @override
  String get offlineSearchItems => 'Search stored items by name or ID';

  @override
  String get offlineSearchStored => 'Search stored collections';

  @override
  String get offlineSectionDescription => 'Downloads, stored data, and unsynchronized changes for the selected account and workspace.';

  @override
  String get offlineSectionTitle => 'Offline';

  @override
  String get offlineStorageNeedsWorkspace => 'Select a workspace to view or clear its cached data. The storage limit applies to this device.';

  @override
  String get offlineStorageScope => 'Storage limit applies to this device. Clearing cached data preserves queued changes.';

  @override
  String offlineStoredItemId(String id) {
    return 'Item ID: $id';
  }

  @override
  String get passwordLabel => 'Password';

  @override
  String get profileAccountStatus => 'Account status';

  @override
  String get profileAccountStatusDescription => 'Membership and verification details for this account.';

  @override
  String get profileActive => 'Active';

  @override
  String get profileAddBanner => 'Add banner';

  @override
  String get profileAvatar => 'Avatar';

  @override
  String get profileAvatarActionDescription => 'Choose a new photo or refresh the one already attached.';

  @override
  String get profileAvatarDescription => 'Upload your profile picture';

  @override
  String get profileAvatarPickerDescription => 'Choose where to pick your new avatar image from.';

  @override
  String get profileAvatarRemoveError => 'Failed to remove avatar';

  @override
  String get profileAvatarRemoveSuccess => 'Avatar removed';

  @override
  String get profileAvatarSectionTitle => 'Avatar';

  @override
  String get profileAvatarSet => 'Photo attached';

  @override
  String get profileAvatarUpdateError => 'Failed to update avatar';

  @override
  String get profileAvatarUpdateSuccess => 'Avatar updated';

  @override
  String get profileBanner => 'Profile banner';

  @override
  String get profileBannerDescription => 'Add a wide photo to personalize your profile.';

  @override
  String get profileCancel => 'Cancel';

  @override
  String get profileChangeAvatar => 'Change avatar';

  @override
  String get profileChangeBanner => 'Change banner';

  @override
  String get profileCurrentEmail => 'Current email';

  @override
  String get profileDangerAction => 'Danger';

  @override
  String get profileDisplayName => 'Display name';

  @override
  String get profileDisplayNameDescription => 'This name appears in collaborative surfaces across the app.';

  @override
  String get profileDisplayNameHint => 'Your display name';

  @override
  String get profileDisplayNameRequired => 'Display name cannot be empty';

  @override
  String profileDurationHours(int hours) {
    return '${hours}h';
  }

  @override
  String profileDurationHoursMinutes(int hours, int minutes) {
    return '${hours}h ${minutes}m';
  }

  @override
  String profileDurationMinutes(int minutes) {
    return '${minutes}m';
  }

  @override
  String get profileEmail => 'Email';

  @override
  String get profileEmailDescription => 'Updating your email sends confirmation to both the old and new addresses.';

  @override
  String get profileEmailHint => 'example@tuturuuu.com';

  @override
  String profileEmailPendingChange(String email) {
    return 'Pending change to $email';
  }

  @override
  String get profileEmailUpdateNote => 'Confirmation emails will be sent to both addresses';

  @override
  String get profileFocusTime => 'Focus Time';

  @override
  String get profileFocusTimeNone => 'No time tracked';

  @override
  String get profileFullName => 'Full name';

  @override
  String get profileFullNameDescription => 'Use your legal or preferred full name for account records.';

  @override
  String get profileFullNameHint => 'Your full name';

  @override
  String get profileFullNameRequired => 'Full name cannot be empty';

  @override
  String get profileIdentitySectionDescription => 'Keep the core details people see about your account up to date.';

  @override
  String get profileIdentitySectionTitle => 'Identity';

  @override
  String get profileInvalidEmail => 'Please enter a valid email address';

  @override
  String get profileLoading => 'Loading profile...';

  @override
  String get profileMemberSince => 'Member since';

  @override
  String get profileMissingValue => 'Not set';

  @override
  String get profileMoreActivity => 'Show more';

  @override
  String get profileNewEmail => 'New email';

  @override
  String get profileNoSharedActivity => 'No one has shared activity here yet.';

  @override
  String get profilePrivateByDefault => 'Only you can see your activity.';

  @override
  String get profileRemoveAvatar => 'Remove avatar';

  @override
  String get profileRemoveAvatarDescription => 'Delete the current photo from your account profile.';

  @override
  String get profileRemoveBanner => 'Remove banner';

  @override
  String get profileRemoveConfirm => 'Remove avatar?';

  @override
  String get profileSave => 'Save';

  @override
  String profileShareActivityConsent(String workspace) {
    return 'Share your tracked-time totals and daily activity in $workspace with its members. Personal activity and activity in other workspaces stay private. You can stop sharing at any time.';
  }

  @override
  String get profileShareActivityTitle => 'Share activity';

  @override
  String get profileSharedActivityUnavailable => 'This activity is no longer available.';

  @override
  String profileSharedWithWorkspace(String workspace) {
    return 'Shared with $workspace';
  }

  @override
  String get profileStatus => 'Status';

  @override
  String get profileStatusUnknown => 'Unknown';

  @override
  String get profileTimelineDescription => 'Creation activity in this workspace over the last 30 days. Calendar events are workspace activity.';

  @override
  String get profileTimelineEmpty => 'No recent activity in this workspace';

  @override
  String get profileTimelineKindNote => 'Note';

  @override
  String get profileTimelineKindTask => 'Task';

  @override
  String get profileTimelineKindTransaction => 'Transaction';

  @override
  String get profileTimelineKindWorkspaceEvent => 'Workspace event';

  @override
  String get profileTimelineLimited => 'Showing recent activity only. Some sources reached the display limit.';

  @override
  String get profileTimelineLoadedEnd => 'All loaded activity shown';

  @override
  String get profileTimelinePartial => 'Some activity is unavailable.';

  @override
  String get profileTimelineTab => 'Timeline';

  @override
  String get profileTimelineTitle => 'Timeline';

  @override
  String get profileTimelineToday => 'Today';

  @override
  String get profileTimelineUnavailable => 'Activity could not be refreshed.';

  @override
  String get profileTimelineYesterday => 'Yesterday';

  @override
  String get profileTitle => 'Profile';

  @override
  String get profileAbout => 'About';

  @override
  String get profileAddAnotherAccount => 'Add another account';

  @override
  String get profileHelpFeedback => 'Help and feedback';

  @override
  String get profileNotifications => 'Notifications';

  @override
  String get profileSecurityDevices => 'Security and devices';

  @override
  String get profileTimelineClearFilters => 'Clear filters';

  @override
  String get profileTimelineFilteredEmpty => 'No activity matches these filters';

  @override
  String get profileTimelineSearch => 'Search activity';

  @override
  String get profileTimelineSourceAll => 'All';

  @override
  String get profileTimelineSourceCalendar => 'Calendar';

  @override
  String get profileTimelineSourceFinance => 'Finance';

  @override
  String get profileTimelineSourceNotes => 'Notes';

  @override
  String get profileTimelineSourceTasks => 'Tasks';

  @override
  String profileTrackedMinutes(int minutes) {
    return '$minutes min tracked';
  }

  @override
  String get profileUpdateError => 'Failed to update profile';

  @override
  String get profileUpdateSuccess => 'Profile updated';

  @override
  String get profileUploadAvatar => 'Upload avatar';

  @override
  String get profileVerification => 'Verification';

  @override
  String get profileVerified => 'Verified';

  @override
  String get profileWorkspaceActivity => 'Workspace activity';

  @override
  String get qrLoginApproveAction => 'Approve';

  @override
  String qrLoginApproveDescription(Object origin, Object userEmail) {
    return 'Approve QR sign-in from $origin using $userEmail.';
  }

  @override
  String get qrLoginApproveFailed => 'Couldn\'t approve this QR login.';

  @override
  String get qrLoginApproveTitle => 'Approve QR sign-in';

  @override
  String get qrLoginApprovedDescription => 'The other device can now finish signing in.';

  @override
  String get qrLoginApprovedTitle => 'QR sign-in approved';

  @override
  String get qrLoginCameraUnavailable => 'Camera is unavailable.';

  @override
  String get qrLoginInvalidCode => 'Point the camera at a Tuturuuu login QR code.';

  @override
  String get qrLoginLocalAuthFailed => 'Local authentication was cancelled or failed.';

  @override
  String get qrLoginLocalAuthReason => 'Approve Tuturuuu QR sign-in.';

  @override
  String get qrLoginMobileApproved => 'QR approved. Signing you in...';

  @override
  String get qrLoginMobileButton => 'Sign in with mobile QR';

  @override
  String get qrLoginMobileDescription => 'Open Tuturuuu on a signed-in phone and scan this code.';

  @override
  String get qrLoginMobileExpired => 'QR code expired. Generate a new code.';

  @override
  String get qrLoginMobileLoading => 'Generating QR code...';

  @override
  String get qrLoginMobileRetry => 'Generate new QR code';

  @override
  String get qrLoginMobileTitle => 'Sign in with mobile QR';

  @override
  String get qrLoginMobileWaiting => 'Waiting for approval...';

  @override
  String get qrLoginRequiresAppLock => 'Turn on app lock before approving QR sign-ins.';

  @override
  String get qrLoginScanAgain => 'Scan again';

  @override
  String get qrLoginScannerDescription => 'Scan a QR code shown on another Tuturuuu sign-in screen.';

  @override
  String get qrLoginScannerTitle => 'Scan login QR';

  @override
  String get qrLoginSettingsDescription => 'Scan a QR code on another sign-in screen and approve it with app lock.';

  @override
  String get qrLoginSettingsDisabledDescription => 'Turn on app lock before scanning QR login codes.';

  @override
  String get qrLoginSettingsTitle => 'Scan login QR';

  @override
  String get qrLoginHubSubtitle => 'Sign in on another screen';

  @override
  String get qrLoginApproveSite => 'Website';

  @override
  String get qrLoginApproveAccount => 'Account';

  @override
  String get reminders12h => '12 hours before';

  @override
  String get reminders1d => '1 day before';

  @override
  String get reminders1h => '1 hour before';

  @override
  String get reminders3d => '3 days before';

  @override
  String get reminders3h => '3 hours before';

  @override
  String remindersAllDayEvent(String title) {
    return 'All-day event: $title';
  }

  @override
  String remindersCalendarTiming(String when) {
    return 'Calendar: $when';
  }

  @override
  String get remindersEnableNotifications => 'Enable notifications';

  @override
  String get remindersEventTitle => 'Calendar events';

  @override
  String get remindersIn12h => 'In 12 hours';

  @override
  String get remindersIn1d => 'Tomorrow';

  @override
  String get remindersIn1h => 'In 1 hour';

  @override
  String get remindersIn3d => 'In 3 days';

  @override
  String get remindersIn3h => 'In 3 hours';

  @override
  String remindersLastChecked(String time) {
    return 'Last checked: $time';
  }

  @override
  String get remindersNeverChecked => 'Waiting for the first refresh';

  @override
  String remindersNext(String time) {
    return 'Next reminder: $time';
  }

  @override
  String remindersOccurrenceDetails(String leadTime, String occurrence) {
    return '$leadTime · $occurrence';
  }

  @override
  String get remindersPermissionOff => 'Device notifications disabled';

  @override
  String get remindersPermissionOn => 'Device notifications enabled';

  @override
  String get remindersRefresh => 'Refresh now';

  @override
  String get remindersRefreshFailed => 'Could not refresh reminders. Scheduled reminders are retained.';

  @override
  String get remindersRefreshing => 'Checking tasks and events…';

  @override
  String remindersScheduledCount(int count) {
    return '$count scheduled';
  }

  @override
  String get remindersStatusTitle => 'Reminder status';

  @override
  String get remindersSystemNote => 'Scheduled alerts can arrive while the app is closed. New or changed items are checked when the app opens or resumes; background refresh timing depends on the device.';

  @override
  String remindersTaskDue(String occurrence) {
    return 'Due $occurrence';
  }

  @override
  String remindersTaskDueIn(String leadTime, String occurrence) {
    return 'Due $leadTime · $occurrence';
  }

  @override
  String get remindersTaskDueToday => 'Due today';

  @override
  String remindersTaskGroupMore(int count) {
    return '+$count more';
  }

  @override
  String remindersTaskGroupTitle(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tasks due soon',
      one: '1 task due soon',
    );
    return '$_temp0';
  }

  @override
  String remindersTaskOverdue(String occurrence) {
    return 'Overdue since $occurrence';
  }

  @override
  String remindersTaskOverdueGroupTitle(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count overdue tasks',
      one: '1 overdue task',
    );
    return '$_temp0';
  }

  @override
  String get remindersTaskTitle => 'Task deadlines';

  @override
  String get remindersTiming => 'Remind me';

  @override
  String get remindersTitle => 'Reminders';

  @override
  String remindersUpcomingEvent(String when, String title) {
    return '$when: $title';
  }

  @override
  String get requiredMfaEnrollDescription => 'Your administrator requires two-step verification. Add this account to an authenticator app to continue.';

  @override
  String get requiredMfaEnrollTitle => 'Secure your account';

  @override
  String get requiredMfaError => 'Unable to complete verification. Please try again.';

  @override
  String get requiredMfaRecoveryDescription => 'Your administrator reset account security. Sign in again before setting up or verifying an authenticator.';

  @override
  String get requiredMfaRecoveryTitle => 'Sign in again to secure your account';

  @override
  String get requiredMfaSecretLabel => 'Enter this setup key in your authenticator app. Keep it private.';

  @override
  String get requiredMfaSignInAgain => 'Sign in again';

  @override
  String get requiredMfaStart => 'Set up authenticator';

  @override
  String get requiredMfaVerify => 'Verify and continue';

  @override
  String get securityCheckDismiss => 'Not now';

  @override
  String get securityCheckPanelMessage => 'Cloudflare needs one tap to continue. This page stays open.';

  @override
  String get securityCheckPanelTitle => 'Quick security check';

  @override
  String get securityConnect => 'Connect';

  @override
  String get securityConnectionsDescription => 'Choose how you sign in. Keep at least one connected account.';

  @override
  String get securityConnectionsTitle => 'Connected accounts';

  @override
  String get securityConnectionsLoadFailedTitle => 'Couldn\'t load connected accounts';

  @override
  String get securityCurrentSession => 'This session';

  @override
  String get securityDisconnect => 'Disconnect';

  @override
  String get securityDisconnectDescription => 'You will no longer be able to sign in with this connected account.';

  @override
  String get securityRevokeDescription => 'The selected devices will need to sign in again.';

  @override
  String get securityRevokeOthers => 'Sign out other sessions';

  @override
  String get securityRevokeSession => 'Sign out this session';

  @override
  String get securitySessionsDescription => 'Review devices signed in to your account. Signing out another session keeps this device signed in.';

  @override
  String get securitySessionsTitle => 'Sessions and connections';

  @override
  String get securityUnknownDevice => 'Unknown device';

  @override
  String get securityHubSignInSection => 'Sign-in & devices';

  @override
  String get securityHubProtectionSection => 'App protection';

  @override
  String get securityHubOtherSection => 'Other';

  @override
  String get securitySessionsHubSubtitle => 'Signed-in devices and linked accounts';

  @override
  String get securitySessionsThisDevice => 'This device';

  @override
  String get securitySessionsRecent => 'Active recently';

  @override
  String get securitySessionsOlder => 'Older';

  @override
  String get securitySessionsNoOthersTitle => 'No other sessions';

  @override
  String get securitySessionsNoOthersMessage => 'Only this device is signed in.';

  @override
  String get securitySessionsLoadFailedTitle => 'Couldn\'t load sessions';

  @override
  String get securitySessionsLoadFailedMessage => 'Check your connection and try again.';

  @override
  String get securitySessionsRefreshFailed => 'Couldn\'t refresh sessions and connections.';

  @override
  String get securitySessionsActionFailed => 'Couldn\'t finish that change. Try again.';

  @override
  String get securitySessionActiveNow => 'Active now';

  @override
  String securitySessionMinutesAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count minutes ago',
      one: '$count minute ago',
    );
    return '$_temp0';
  }

  @override
  String securitySessionHoursAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count hours ago',
      one: '$count hour ago',
    );
    return '$_temp0';
  }

  @override
  String get securitySessionYesterday => 'Yesterday';

  @override
  String securitySessionDaysAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count days ago',
      one: '$count day ago',
    );
    return '$_temp0';
  }

  @override
  String securitySessionWeeksAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count weeks ago',
      one: '$count week ago',
    );
    return '$_temp0';
  }

  @override
  String get securitySessionShowDetails => 'Show details';

  @override
  String get securitySessionHideDetails => 'Hide details';

  @override
  String get securitySessionLastActive => 'Last active';

  @override
  String get securitySessionSignedIn => 'Signed in';

  @override
  String get securitySessionIpAddress => 'IP address';

  @override
  String get securitySessionUserAgent => 'User agent';

  @override
  String get securitySessionSignOut => 'Sign out';

  @override
  String securitySessionSignOutNamed(String device) {
    return 'Sign out $device';
  }

  @override
  String securitySessionSignOutConfirmTitle(String device) {
    return 'Sign out $device?';
  }

  @override
  String get securitySessionSignOutConfirmMessage => 'That device will need to sign in again.';

  @override
  String get securitySessionSignedOut => 'Session signed out';

  @override
  String get securitySessionsSignOutOthers => 'Sign out all other sessions';

  @override
  String get securitySessionsSignOutOthersConfirmTitle => 'Sign out all other sessions?';

  @override
  String get securitySessionsSignOutOthersConfirmMessage => 'Every other device and browser will need to sign in again. This device stays signed in.';

  @override
  String get securitySessionsSignOutOthersAction => 'Sign out all others';

  @override
  String get securitySessionsSignedOutOthers => 'Other sessions signed out';

  @override
  String get securitySessionsStaysSignedIn => 'This device stays signed in.';

  @override
  String securitySessionClientOn(String client, String platform) {
    return '$client on $platform';
  }

  @override
  String get securitySessionTuturuuuApp => 'Tuturuuu app';

  @override
  String get securitySessionDesktopApp => 'Desktop app';

  @override
  String securitySessionWithContext(String label, String context) {
    return '$label ($context)';
  }

  @override
  String securitySessionWithContextOrdinal(String label, String context, int ordinal) {
    return '$label ($context, #$ordinal)';
  }

  @override
  String securitySessionOrdinal(String label, int ordinal) {
    return '$label (#$ordinal)';
  }

  @override
  String securityConnectProvider(String provider) {
    return 'Connect $provider';
  }

  @override
  String securityDisconnectNamed(String provider) {
    return 'Disconnect $provider';
  }

  @override
  String get selectImageSource => 'Select image source';

  @override
  String get settingsAboutSectionDescription => 'Release details and product information for this build.';

  @override
  String get settingsAboutSectionTitle => 'About the app';

  @override
  String get settingsAboutSummary => 'Tuturuuu mobile keeps your workspace tools, assistant, and day-to-day workflows within quick reach.';

  @override
  String get settingsAboutTab => 'About';

  @override
  String get settingsAccountSectionDescription => 'Profile access and session controls.';

  @override
  String get settingsAccountSectionTitle => 'Account';

  @override
  String get settingsDeleteAccount => 'Delete account';

  @override
  String get settingsAccountTab => 'Account';

  @override
  String get settingsAppPreferences => 'App preferences';

  @override
  String get settingsDiagnostics => 'Diagnostics';

  @override
  String get settingsDiagnosticActionFailed => 'Could not complete this action. Try again.';

  @override
  String get settingsDiagnosticEnvironment => 'Environment';

  @override
  String get settingsDiagnosticUser => 'Signed-in user ID';

  @override
  String get settingsDiagnosticWorkspace => 'Workspace ID';

  @override
  String get settingsDiagnosticOrigins => 'API base addresses';

  @override
  String get settingsDiagnosticVerbose => 'Verbose logging';

  @override
  String get settingsDiagnosticSlowNetwork => 'Simulate slow network';

  @override
  String get settingsDiagnosticNetwork => 'Recent requests';

  @override
  String get settingsDiagnosticCalendarSession => 'Calendar sign-in verification unavailable';

  @override
  String get settingsDiagnosticCalendarCredential => 'Calendar gateway credential unavailable';

  @override
  String get settingsDiagnosticCalendarTimeout => 'Calendar took too long to respond';

  @override
  String get settingsDiagnosticCalendarUnreachable => 'Could not reach Calendar';

  @override
  String get settingsDiagnosticCalendarHttpFailure => 'Calendar returned an error';

  @override
  String get settingsDiagnosticCalendarResponse => 'Calendar returned an invalid response';

  @override
  String get settingsDiagnosticLogs => 'Logs';

  @override
  String get settingsDiagnosticExport => 'Export diagnostics';

  @override
  String get settingsDiagnosticSend => 'Send diagnostics';

  @override
  String get settingsDiagnosticQueued => 'Diagnostics queued for upload.';

  @override
  String get settingsDiagnosticOptInFirst => 'Enable stability reports in Settings first.';

  @override
  String get settingsDiagnosticSendUnavailable => 'Diagnostics are unavailable or were just queued. Try again shortly.';

  @override
  String get settingsDiagnosticEmpty => 'No recent entries.';

  @override
  String get settingsDiagnosticSync => 'Sync status';

  @override
  String get settingsDiagnosticSyncNever => 'never';

  @override
  String settingsDiagnosticSyncDomain(String domain, int resources, String lastSynced, int failures) {
    String _temp0 = intl.Intl.pluralLogic(
      failures,
      locale: localeName,
      other: '$failures failures',
      one: '1 failure',
    );
    return '$domain ($resources): last synced $lastSynced, $_temp0';
  }

  @override
  String settingsDiagnosticSyncRetry(String time) {
    return 'retry after $time';
  }

  @override
  String get settingsAppVersion => 'App version';

  @override
  String get appearanceAccentAmber => 'Amber';

  @override
  String get appearanceAccentBlue => 'Blue';

  @override
  String get appearanceAccentGreen => 'Green';

  @override
  String get appearanceAccentIndigo => 'Indigo';

  @override
  String get appearanceAccentNeutral => 'Neutral';

  @override
  String get appearanceAccentOrange => 'Orange';

  @override
  String get appearanceAccentRose => 'Rose';

  @override
  String get appearanceAccentTeal => 'Teal';

  @override
  String get appearanceAccentTheme => 'Match theme';

  @override
  String get appearanceAccentTitle => 'Accent color';

  @override
  String get appearanceAccentViolet => 'Violet';

  @override
  String get appearanceAnimate => 'Animate background';

  @override
  String get appearanceAnimateDescription => 'Blobs drift slowly. Uses a little more battery.';

  @override
  String get appearanceAnimateReducedMotion => 'Reduce Motion is on, so the background stays still.';

  @override
  String get appearanceBackgroundBlobs => 'Blobs';

  @override
  String get appearanceBackgroundGradient => 'Gradient';

  @override
  String get appearanceBackgroundSolid => 'Solid';

  @override
  String get appearanceBackgroundTitle => 'Background';

  @override
  String get appearanceCornersRounded => 'Rounded';

  @override
  String get appearanceCornersSoft => 'Soft';

  @override
  String get appearanceCornersSquare => 'Square';

  @override
  String get appearanceCornersTitle => 'Corners';

  @override
  String get appearanceDensityComfortable => 'Comfortable';

  @override
  String get appearanceDensityCompact => 'Compact';

  @override
  String get appearanceDensityTitle => 'Density';

  @override
  String get appearanceDeviceOverride => 'Use different appearance on this device';

  @override
  String get appearanceDeviceOverrideDescription => 'Changes here stay on this device and don\'t sync to your account.';

  @override
  String get appearanceExperimentalTitle => 'Experimental design';

  @override
  String get appearanceFeedbackTitle => 'Feedback and motion';

  @override
  String get appearanceHapticsDescription => 'Light vibrations when you choose, swipe or confirm.';

  @override
  String get appearanceIntensity => 'Intensity';

  @override
  String get appearanceModeTitle => 'Mode';

  @override
  String get appearanceNew => 'New';

  @override
  String get appearancePreviewTitle => 'Preview';

  @override
  String get appearanceReduceMotion => 'Reduce motion';

  @override
  String get appearanceReduceMotionDescription => 'Always reduce animations, even when the system setting is off.';

  @override
  String get appearanceReset => 'Reset to default';

  @override
  String get appearanceResetDone => 'Appearance reset to default';

  @override
  String get appearanceSidebarCollapsed => 'Collapsed';

  @override
  String get appearanceSidebarExpanded => 'Expanded';

  @override
  String get appearanceSidebarHover => 'Expand on hover';

  @override
  String get appearanceSidebarLocalOverride => 'Use a different sidebar on this device';

  @override
  String get appearanceSidebarMinimal => 'Minimal';

  @override
  String get appearanceSidebarOpen => 'Open sidebar';

  @override
  String get appearanceSidebarTitle => 'Sidebar';

  @override
  String get appearanceSoftness => 'Softness';

  @override
  String get appearanceSorbetPaletteTitle => 'Palette';

  @override
  String get appearanceSorbetPresetBlueberry => 'Blueberry';

  @override
  String get appearanceSorbetPresetGraphite => 'Graphite';

  @override
  String get appearanceSorbetPresetHighContrast => 'High contrast';

  @override
  String get appearanceSorbetPresetLagoon => 'Lagoon';

  @override
  String get appearanceSorbetPresetLavender => 'Lavender';

  @override
  String get appearanceSorbetPresetMango => 'Mango';

  @override
  String get appearanceSorbetPresetMatcha => 'Matcha';

  @override
  String get appearanceSorbetPresetMidnight => 'Midnight';

  @override
  String get appearanceSorbetPresetRose => 'Rosé';

  @override
  String get appearanceSorbetPresetSorbet => 'Sorbet';

  @override
  String get appearanceSorbetRadiusRound => 'Round';

  @override
  String get appearanceSorbetRadiusSharp => 'Sharp';

  @override
  String get appearanceSorbetRadiusSoft => 'Soft';

  @override
  String get appearanceSorbetToggle => 'Use Sorbet design';

  @override
  String get appearanceStyleDescription => 'Changes how pages slide and lists scroll. Colors and layout stay the same on every device.';

  @override
  String get appearanceStyleIos => 'iOS-like';

  @override
  String get appearanceStyleMaterial => 'Material-like';

  @override
  String get appearanceStyleTitle => 'Style';

  @override
  String get appearanceStyleTuturuuu => 'Tuturuuu';

  @override
  String get appearanceSurfaceOpacity => 'Card opacity';

  @override
  String get appearanceSurfacesTitle => 'Surfaces';

  @override
  String get appearanceTextFontInterfaceDefault => 'Match design';

  @override
  String get appearanceTextFontTitle => 'Font family';

  @override
  String get appearanceTextSample => 'Your tasks, notes, and calendar.';

  @override
  String get appearanceTextSizeDecrease => 'Decrease text size';

  @override
  String get appearanceTextSizeIncrease => 'Increase text size';

  @override
  String get appearanceTextSizeReset => 'Reset text size';

  @override
  String get appearanceTextSizeTitle => 'Text size';

  @override
  String get appearanceTextTitle => 'Text';

  @override
  String get appearanceThemeAurora => 'Aurora';

  @override
  String get appearanceThemeBlossom => 'Blossom';

  @override
  String get appearanceThemeClassic => 'Classic';

  @override
  String get appearanceThemeEmber => 'Ember';

  @override
  String get appearanceThemeForest => 'Forest';

  @override
  String get appearanceThemeMono => 'Mono';

  @override
  String get appearanceThemeOcean => 'Ocean';

  @override
  String get appearanceThemeSunset => 'Sunset';

  @override
  String get appearanceThemesTitle => 'Themes';

  @override
  String get settingsAppearance => 'Appearance';

  @override
  String get settingsProfileEdit => 'Edit profile';

  @override
  String get settingsProfileManageWorkspace => 'Workspace';

  @override
  String settingsProfileWorkspaceCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'workspaces',
      one: 'workspace',
    );
    return '$_temp0';
  }

  @override
  String get settingsAppearanceLanguage => 'Appearance & language';

  @override
  String get settingsBuildLabel => 'Build';

  @override
  String get settingsCalendar => 'Calendar';

  @override
  String get settingsCalendarTimezone => 'Calendar & timezone';

  @override
  String get settingsCurrentWorkspace => 'Current workspace';

  @override
  String get settingsCurrentWorkspaceDescription => 'Choose the workspace you are using right now.';

  @override
  String get settingsDangerSectionDescription => 'Sign out and end access on this device.';

  @override
  String get settingsDangerSectionTitle => 'Session';

  @override
  String get settingsDataStatusCached => 'Cached';

  @override
  String get settingsDataStatusLabel => 'Data';

  @override
  String get settingsDataStatusLive => 'Live';

  @override
  String get settingsDataStatusRefreshing => 'Refreshing';

  @override
  String get settingsDefaultWorkspace => 'Default workspace';

  @override
  String get settingsDefaultWorkspaceDescription => 'The app opens here by default on every launch.';

  @override
  String get settingsFinanceAmounts => 'Finance amounts';

  @override
  String get settingsFinanceAmountsDescription => 'Show or hide balances and transaction amounts across finance screens.';

  @override
  String get settingsFirstDayAuto => 'Auto';

  @override
  String get settingsFirstDayAutoDescription => 'Use your workspace or locale defaults when available.';

  @override
  String get settingsFirstDayMonday => 'Monday';

  @override
  String get settingsFirstDayOfWeek => 'First day of week';

  @override
  String get settingsFirstDayOfWeekDescription => 'Control how calendars and weekly summaries start.';

  @override
  String get settingsFirstDaySaturday => 'Saturday';

  @override
  String get settingsFirstDaySunday => 'Sunday';

  @override
  String get settingsGeneralGroup => 'General';

  @override
  String get settingsHaptics => 'Haptic feedback';

  @override
  String get settingsHeroDescription => 'Personal setup, workspace context, and release details in one place.';

  @override
  String get settingsInfrastructureSectionDescription => 'Platform-wide controls available in the internal workspace.';

  @override
  String get settingsInfrastructureSectionTitle => 'Infrastructure';

  @override
  String get settingsLanguage => 'Language';

  @override
  String get settingsLanguageDescription => 'Choose the language used throughout the app.';

  @override
  String get settingsLanguageEnglish => 'English';

  @override
  String get settingsLanguageSystem => 'System default';

  @override
  String get settingsLanguageSystemDescription => 'Follow your device language automatically.';

  @override
  String get settingsLanguageVietnamese => 'Vietnamese';

  @override
  String get settingsLicenseVersionDescription => 'Reference the installed version while reviewing notices.';

  @override
  String get settingsLicenseViewerDescription => 'Browse Flutter, plugin, and package licenses included in this build.';

  @override
  String get settingsLicenseViewerTitle => 'Open license viewer';

  @override
  String get settingsLicensesSectionDescription => 'Review the third-party software notices bundled with the app.';

  @override
  String get settingsLicensesSectionTitle => 'Open-source licenses';

  @override
  String get settingsLicensesTab => 'Licenses';

  @override
  String get settingsMinutesUnit => 'min';

  @override
  String get settingsMobileVersions => 'Mobile versions';

  @override
  String get settingsMobileVersionsAccessDeniedDescription => 'You need the workspace roles permission in the internal workspace to manage mobile version policies.';

  @override
  String get settingsMobileVersionsAccessDeniedTitle => 'Access required';

  @override
  String get settingsMobileVersionsAndroidDescription => 'Set the Play Store threshold and update prompt for Android users.';

  @override
  String get settingsMobileVersionsAndroidOtpDescription => 'Allow Android app logins to use email verification codes.';

  @override
  String get settingsMobileVersionsAndroidTitle => 'Android';

  @override
  String get settingsMobileVersionsEffectiveVersion => 'Effective version';

  @override
  String get settingsMobileVersionsEffectiveVersionDescription => 'Versions below this threshold see a recommended update prompt.';

  @override
  String get settingsMobileVersionsIosDescription => 'Set the App Store threshold and update prompt for iPhone and iPad users.';

  @override
  String get settingsMobileVersionsIosOtpDescription => 'Allow iOS app logins to use email verification codes.';

  @override
  String get settingsMobileVersionsIosTitle => 'iOS';

  @override
  String get settingsMobileVersionsLoadError => 'Failed to load mobile version policies.';

  @override
  String get settingsMobileVersionsMinimumVersion => 'Minimum version';

  @override
  String get settingsMobileVersionsMinimumVersionDescription => 'Versions below this threshold must update before continuing.';

  @override
  String get settingsMobileVersionsOtpEnabled => 'Enable OTP login';

  @override
  String get settingsMobileVersionsPageDescription => 'Manage the effective and minimum app versions enforced by the mobile app before users can continue, plus OTP rollout controls for mobile and web.';

  @override
  String get settingsMobileVersionsSave => 'Save changes';

  @override
  String get settingsMobileVersionsSaveError => 'Failed to save mobile version policy.';

  @override
  String get settingsMobileVersionsSaveSuccess => 'Mobile version policy saved.';

  @override
  String get settingsMobileVersionsSaving => 'Saving...';

  @override
  String get settingsMobileVersionsStoreUrl => 'Store URL';

  @override
  String get settingsMobileVersionsStoreUrlDescription => 'Required whenever either version threshold is set.';

  @override
  String get settingsMobileVersionsStoreUrlPlaceholder => 'https://apps.apple.com/app/id123456789';

  @override
  String get settingsMobileVersionsTileDescription => 'Manage the effective and minimum versions enforced by the mobile app and OTP rollout controls.';

  @override
  String get settingsMobileVersionsTitle => 'Mobile versions';

  @override
  String get settingsMobileVersionsValidationEffectiveAtLeastMinimum => 'Effective version must be greater than or equal to the minimum version.';

  @override
  String get settingsMobileVersionsValidationStoreUrlRequired => 'Store URL is required when a version is set.';

  @override
  String get settingsMobileVersionsValidationVersionFormat => 'Use semantic version format x.y.z.';

  @override
  String get settingsMobileVersionsVersionPlaceholder => '1.2.3';

  @override
  String get settingsMobileVersionsWebOtpDescription => 'Allow the marketing web login to use email verification-code sign-in.';

  @override
  String get settingsMobileVersionsWebOtpTitle => 'Web OTP';

  @override
  String get settingsMobileVersionsWorkspaceRequiredDescription => 'Switch to the internal workspace to manage platform mobile version policies.';

  @override
  String get settingsMobileVersionsWorkspaceRequiredTitle => 'Internal workspace required';

  @override
  String get settingsNavApp => 'App';

  @override
  String get settingsNavWorkspace => 'Workspace';

  @override
  String get settingsNavYou => 'You';

  @override
  String get settingsNoEmail => 'No email available';

  @override
  String get settingsNoWorkspaceSelected => 'No workspace selected';

  @override
  String get settingsNotificationsInteraction => 'Notifications & interaction';

  @override
  String get settingsPackageLabel => 'Package';

  @override
  String get settingsPreferencesSectionDescription => 'Language, appearance, and calendar defaults.';

  @override
  String get settingsPreferencesSectionTitle => 'Preferences';

  @override
  String get settingsPreferencesTab => 'Preferences';

  @override
  String get settingsProductSettings => 'App settings';

  @override
  String get settingsProfile => 'Profile';

  @override
  String get settingsProfileDescription => 'Manage your personal details and avatar.';

  @override
  String get settingsPullToRefreshAction => 'Refresh now';

  @override
  String get settingsQuickDefaultWorkspace => 'Default workspace';

  @override
  String get settingsQuickOpenProfile => 'Open profile';

  @override
  String get settingsQuickSwitchWorkspace => 'Switch current';

  @override
  String get settingsReleaseHistoryDescription => 'Explore the changes included in each published version, even when you\'re offline.';

  @override
  String get settingsReleaseHistoryUnavailable => 'Release history is unavailable right now.';

  @override
  String get settingsReleaseNoDetails => 'No detailed changes were recorded for this version.';

  @override
  String get settingsSignOut => 'Sign out';

  @override
  String get settingsSignOutConfirm => 'Are you sure you want to sign out?';

  @override
  String get settingsSignOutDescription => 'End your session on this device.';

  @override
  String get settingsSignedInAs => 'Signed in as';

  @override
  String get settingsSupportGroup => 'Help and account';

  @override
  String get settingsSwitchWorkspace => 'Switch workspace';

  @override
  String get settingsSwitchWorkspaceDescription => 'Move between personal and team contexts.';

  @override
  String get settingsTheme => 'Theme';

  @override
  String get settingsThemeDark => 'Dark';

  @override
  String get settingsThemeDescription => 'Adjust the app appearance for your device and preference.';

  @override
  String get settingsThemeLight => 'Light';

  @override
  String get settingsThemeSystem => 'System';

  @override
  String get settingsThemeSystemDescription => 'Match your device appearance automatically.';

  @override
  String get settingsTimezone => 'Personal timezone';

  @override
  String get settingsTimezoneAccountPending => 'Waiting for your account.';

  @override
  String get settingsTimezoneAuto => 'Automatic';

  @override
  String get settingsTimezoneDescription => 'Personal timezone overrides the workspace timezone. Automatic uses the workspace default, then your device.';

  @override
  String get settingsTimezoneAutoShort => 'Auto';

  @override
  String get settingsTimezoneCityHoChiMinh => 'Ho Chi Minh City';

  @override
  String get settingsTimezoneError => 'Could not load or save timezone. Retry or edit a loaded preference.';

  @override
  String get settingsTimezoneLoading => 'Resolving timezone…';

  @override
  String get settingsTimezoneRateLimited => 'Too many requests. Please wait before retrying.';

  @override
  String settingsTimezoneRateLimitedDetails(Object details) {
    return 'Limit details: $details';
  }

  @override
  String get settingsTimezoneRateLimitedChallenge => 'The response indicates a Vercel security challenge. Please contact support if this continues.';

  @override
  String get settingsTimezoneRateLimitedUpstream => 'This response did not identify an application limit. It may come from an upstream service or network edge; its exact source is unknown.';

  @override
  String settingsTimezoneRateLimitedRetryAfter(int seconds) {
    return 'The server asks you to wait $seconds seconds before retrying.';
  }

  @override
  String get settingsTimezoneRetry => 'Retry timezone';

  @override
  String get settingsTimezoneSearch => 'Search timezones';

  @override
  String get settingsTimezoneUnknown => 'Unknown';

  @override
  String get settingsTitle => 'Settings';

  @override
  String get settingsVersionLabel => 'Version';

  @override
  String get settingsVersionTileDescription => 'Installed release currently running on this device.';

  @override
  String get settingsWhatsNew => 'What\'s new';

  @override
  String get settingsWhatsNewDescription => 'Updates from every published app release.';

  @override
  String get settingsWorkspaceAccessTitle => 'Access';

  @override
  String get settingsWorkspaceActive => 'Active';

  @override
  String get settingsWorkspaceAvatar => 'Workspace avatar';

  @override
  String get settingsWorkspaceAvatarDescription => 'Upload a new image or remove the current avatar.';

  @override
  String get settingsWorkspaceAvatarRemovePending => 'The current avatar will be removed when you save.';

  @override
  String get settingsWorkspaceDefaultCurrencyDescription => 'Use one currency as the default for finance and invoice flows in this workspace.';

  @override
  String get settingsWorkspaceDefaultCurrencyField => 'Currency';

  @override
  String get settingsWorkspaceDefaultCurrencyTitle => 'Default currency';

  @override
  String get settingsWorkspaceMembersAccessDenied => 'You need member access to manage this workspace.';

  @override
  String settingsWorkspaceMembersActiveSection(int count) {
    return 'Members ($count)';
  }

  @override
  String get settingsWorkspaceMembersCreatorChip => 'Creator';

  @override
  String get settingsWorkspaceMembersCreatorRemovalRefused => 'The workspace creator cannot be removed.';

  @override
  String get settingsWorkspaceMembersEmailField => 'Email';

  @override
  String get settingsWorkspaceMembersEmailInvalid => 'Enter a valid email address.';

  @override
  String get settingsWorkspaceMembersEmailPlaceholder => 'name@example.com';

  @override
  String get settingsWorkspaceMembersEmpty => 'No members yet.';

  @override
  String get settingsWorkspaceMembersInviteAction => 'Invite';

  @override
  String get settingsWorkspaceMembersInviteSent => 'Invite sent.';

  @override
  String get settingsWorkspaceMembersLastManagerLeaveRefused => 'You are the only person who can manage members here. Give another member that access first.';

  @override
  String get settingsWorkspaceMembersLastManagerRemovalRefused => 'At least one member must be able to manage members. Give another member that access first.';

  @override
  String get settingsWorkspaceMembersLinkAction => 'New link';

  @override
  String get settingsWorkspaceMembersLinkActive => 'Active';

  @override
  String get settingsWorkspaceMembersLinkCopied => 'Invite link copied.';

  @override
  String get settingsWorkspaceMembersLinkCopy => 'Copy';

  @override
  String get settingsWorkspaceMembersLinkCreated => 'Invite link created.';

  @override
  String get settingsWorkspaceMembersLinkDeleteMessage => 'Delete this invite link?';

  @override
  String get settingsWorkspaceMembersLinkDeleteTitle => 'Delete link';

  @override
  String get settingsWorkspaceMembersLinkExpired => 'Expired';

  @override
  String get settingsWorkspaceMembersLinkFull => 'Full';

  @override
  String get settingsWorkspaceMembersLinkLimitField => 'Max uses';

  @override
  String get settingsWorkspaceMembersLinkLimitInvalid => 'Enter a positive whole number.';

  @override
  String get settingsWorkspaceMembersLinkLimitPlaceholder => 'Leave empty for unlimited';

  @override
  String get settingsWorkspaceMembersLinkNever => 'No expiry';

  @override
  String get settingsWorkspaceMembersLinksEmpty => 'No invite links yet.';

  @override
  String get settingsWorkspaceMembersLinksSection => 'Invite links';

  @override
  String get settingsWorkspaceMembersPendingChip => 'Pending';

  @override
  String get settingsWorkspaceMembersPendingEmpty => 'No pending invites.';

  @override
  String settingsWorkspaceMembersPendingSection(int count) {
    return 'Pending ($count)';
  }

  @override
  String settingsWorkspaceMembersRemoveMessage(String name) {
    return 'Remove $name from this workspace?';
  }

  @override
  String get settingsWorkspaceMembersRemoveTitle => 'Remove';

  @override
  String get settingsWorkspaceMembersSubtitle => 'Invite people, review access, and manage links.';

  @override
  String get settingsWorkspaceMembersTitle => 'Members';

  @override
  String get settingsWorkspaceNameHint => 'Workspace name';

  @override
  String get settingsWorkspacePropertiesDescription => 'Update the workspace name and avatar.';

  @override
  String get settingsWorkspacePropertiesNameRequired => 'Workspace name cannot be empty';

  @override
  String get settingsWorkspacePropertiesNoAccess => 'You need workspace settings permission to edit these properties.';

  @override
  String get settingsWorkspacePropertiesPermissionLoading => 'Checking your workspace permissions...';

  @override
  String get settingsWorkspacePropertiesTitle => 'Workspace information';

  @override
  String get settingsWorkspacePropertiesUpdated => 'Workspace information updated.';

  @override
  String get settingsWorkspaceRolesAccessDenied => 'You need role access to manage permissions.';

  @override
  String get settingsWorkspaceRolesCreate => 'Create role';

  @override
  String get settingsWorkspaceRolesDefaultTitle => 'Default access';

  @override
  String settingsWorkspaceRolesDeleteMessage(String name) {
    return 'Delete $name?';
  }

  @override
  String get settingsWorkspaceRolesDeleteTitle => 'Delete role';

  @override
  String get settingsWorkspaceRolesEdit => 'Edit role';

  @override
  String get settingsWorkspaceRolesEmpty => 'No custom roles yet.';

  @override
  String get settingsWorkspaceRolesListTitle => 'Roles';

  @override
  String get settingsWorkspaceRolesMembersEmpty => 'No active members available.';

  @override
  String get settingsWorkspaceRolesMembersSection => 'Assigned members';

  @override
  String get settingsWorkspaceRolesNameField => 'Name';

  @override
  String get settingsWorkspaceRolesNamePlaceholder => 'Role name';

  @override
  String get settingsWorkspaceRolesNameRequired => 'Enter a role name.';

  @override
  String settingsWorkspaceRolesPermissionCount(int count) {
    return '$count permissions enabled';
  }

  @override
  String get settingsWorkspaceRolesPermissionsSection => 'Permissions';

  @override
  String get settingsWorkspaceRolesSave => 'Save';

  @override
  String get settingsWorkspaceRolesSaved => 'Role saved.';

  @override
  String get settingsWorkspaceRolesSubtitle => 'Control default access and workspace roles.';

  @override
  String get settingsWorkspaceRolesTitle => 'Roles';

  @override
  String get settingsWorkspaceSecretsAccessDeniedDescription => 'You need the manage workspace secrets permission in the internal workspace to open this page.';

  @override
  String get settingsWorkspaceSecretsAccessDeniedTitle => 'Access required';

  @override
  String get settingsWorkspaceSecretsActiveBackend => 'Active backend';

  @override
  String get settingsWorkspaceSecretsAdd => 'Add';

  @override
  String get settingsWorkspaceSecretsAutoExtractBlocked => 'Needs proxy secrets';

  @override
  String get settingsWorkspaceSecretsAutoExtractDescription => 'Track whether automatic ZIP extraction is enabled and whether the proxy credentials are ready.';

  @override
  String get settingsWorkspaceSecretsAutoExtractProxyToken => 'Shared token';

  @override
  String get settingsWorkspaceSecretsAutoExtractProxyUrl => 'Proxy URL';

  @override
  String get settingsWorkspaceSecretsAutoExtractSwitch => 'Switch';

  @override
  String get settingsWorkspaceSecretsAutoExtractTitle => 'Auto extract';

  @override
  String get settingsWorkspaceSecretsConfigured => 'Configured';

  @override
  String settingsWorkspaceSecretsCopyInto(String provider) {
    return 'Copy into $provider';
  }

  @override
  String get settingsWorkspaceSecretsCreate => 'Create secret';

  @override
  String settingsWorkspaceSecretsDeleteMessage(String name) {
    return 'Delete $name?';
  }

  @override
  String get settingsWorkspaceSecretsDeleteSuccess => 'Secret deleted.';

  @override
  String get settingsWorkspaceSecretsDeleteTitle => 'Delete';

  @override
  String get settingsWorkspaceSecretsDriveAutoExtractProxyTokenDescription => 'Shared bearer token used to authenticate requests to the ZIP extraction proxy.';

  @override
  String get settingsWorkspaceSecretsDriveAutoExtractProxyUrlDescription => 'HTTPS URL for the self-hosted ZIP extraction proxy. Only used when auto extraction is enabled.';

  @override
  String get settingsWorkspaceSecretsDriveAutoExtractZipDescription => 'Enables automatic ZIP extraction after uploads. Disabled by default.';

  @override
  String get settingsWorkspaceSecretsDriveR2AccessKeyIdDescription => 'Access key ID for the Cloudflare R2 token used by the server-side Drive adapter.';

  @override
  String get settingsWorkspaceSecretsDriveR2BucketDescription => 'Cloudflare R2 bucket name used for Drive objects when the provider is set to \"r2\".';

  @override
  String get settingsWorkspaceSecretsDriveR2EndpointDescription => 'S3-compatible R2 endpoint, for example https://<account-id>.r2.cloudflarestorage.com.';

  @override
  String get settingsWorkspaceSecretsDriveR2SecretAccessKeyDescription => 'Secret access key for the Cloudflare R2 token used by the server-side Drive adapter.';

  @override
  String get settingsWorkspaceSecretsDriveStorageProviderDescription => 'Selects the Drive backend for this workspace. Use \"supabase\" for the current path or \"r2\" to route Drive through Cloudflare R2.';

  @override
  String get settingsWorkspaceSecretsEdit => 'Edit';

  @override
  String get settingsWorkspaceSecretsEditorDescription => 'Update the secret name and value used by this workspace.';

  @override
  String get settingsWorkspaceSecretsEmptyDescription => 'Create a secret or adjust the search query to see matching entries.';

  @override
  String get settingsWorkspaceSecretsEmptyTitle => 'No secrets found';

  @override
  String get settingsWorkspaceSecretsInventory => 'Inventory';

  @override
  String get settingsWorkspaceSecretsListDescription => 'Search, edit, and remove workspace secrets. Boolean values can be toggled inline.';

  @override
  String get settingsWorkspaceSecretsListTitle => 'Secrets list';

  @override
  String get settingsWorkspaceSecretsLoadError => 'Failed to load workspace secrets.';

  @override
  String get settingsWorkspaceSecretsMigrating => 'Migrating...';

  @override
  String get settingsWorkspaceSecretsMigrationError => 'Failed to migrate workspace storage.';

  @override
  String settingsWorkspaceSecretsMigrationSuccess(int filesCopied, String provider) {
    return 'Copied $filesCopied files into $provider.';
  }

  @override
  String get settingsWorkspaceSecretsMissing => 'Missing';

  @override
  String get settingsWorkspaceSecretsMissingMessage => 'Add the required secrets before routing Drive traffic here.';

  @override
  String get settingsWorkspaceSecretsNameField => 'Name';

  @override
  String get settingsWorkspaceSecretsNamePlaceholder => 'SECRET_NAME';

  @override
  String get settingsWorkspaceSecretsNameRequired => 'Enter a secret name.';

  @override
  String get settingsWorkspaceSecretsNoValue => 'No value';

  @override
  String get settingsWorkspaceSecretsObjects => 'Objects';

  @override
  String get settingsWorkspaceSecretsOptional => 'Optional';

  @override
  String settingsWorkspaceSecretsPageDescription(String workspaceName) {
    return 'Manage secrets and storage rollout for $workspaceName.';
  }

  @override
  String get settingsWorkspaceSecretsProviderR2Description => 'An S3-compatible backend for external Drive storage.';

  @override
  String get settingsWorkspaceSecretsProviderR2Title => 'Cloudflare R2';

  @override
  String get settingsWorkspaceSecretsProviderSecrets => 'Provider secrets';

  @override
  String get settingsWorkspaceSecretsProviderSecretsDescription => 'Edit the secrets that define which storage provider Drive uses for this workspace.';

  @override
  String get settingsWorkspaceSecretsProviderSecretsTitle => 'Provider secrets';

  @override
  String get settingsWorkspaceSecretsProviderSupabaseDescription => 'The current built-in Drive storage backend.';

  @override
  String get settingsWorkspaceSecretsProviderSupabaseTitle => 'Supabase';

  @override
  String get settingsWorkspaceSecretsProxySecretsDescription => 'Configure the optional secrets used by the ZIP extraction proxy.';

  @override
  String get settingsWorkspaceSecretsProxySecretsTitle => 'ZIP proxy secrets';

  @override
  String get settingsWorkspaceSecretsReadyMessage => 'This backend is ready to receive Drive files.';

  @override
  String get settingsWorkspaceSecretsRecommended => 'Recommended';

  @override
  String get settingsWorkspaceSecretsRequired => 'Required';

  @override
  String get settingsWorkspaceSecretsRolloutDescription => 'Inspect the current Drive backend, confirm required provider secrets, and migrate files between providers when needed.';

  @override
  String get settingsWorkspaceSecretsRolloutTitle => 'Storage rollout';

  @override
  String get settingsWorkspaceSecretsSave => 'Save secret';

  @override
  String get settingsWorkspaceSecretsSaveError => 'Failed to save secret.';

  @override
  String get settingsWorkspaceSecretsSaveSuccess => 'Secret saved.';

  @override
  String get settingsWorkspaceSecretsSaving => 'Saving...';

  @override
  String get settingsWorkspaceSecretsSearchPlaceholder => 'Search secrets';

  @override
  String get settingsWorkspaceSecretsSelected => 'Selected';

  @override
  String get settingsWorkspaceSecretsStateDisabled => 'Disabled';

  @override
  String get settingsWorkspaceSecretsStateEnabled => 'Enabled';

  @override
  String get settingsWorkspaceSecretsStateMissing => 'Missing';

  @override
  String get settingsWorkspaceSecretsStatePresent => 'Present';

  @override
  String get settingsWorkspaceSecretsSubtitle => 'Manage workspace secrets and storage rollout.';

  @override
  String get settingsWorkspaceSecretsTitle => 'Secrets';

  @override
  String get settingsWorkspaceSecretsTotalSecrets => 'All secrets';

  @override
  String get settingsWorkspaceSecretsUnavailable => 'Unavailable';

  @override
  String get settingsWorkspaceSecretsValueField => 'Value';

  @override
  String get settingsWorkspaceSecretsValueKeepPlaceholder => 'Leave blank to keep the stored value';

  @override
  String get settingsWorkspaceSecretsValuePlaceholder => 'Secret value';

  @override
  String get settingsWorkspaceSecretsValueRequired => 'Enter a secret value.';

  @override
  String get settingsWorkspaceSecretsVisibleSecrets => 'Visible';

  @override
  String get settingsWorkspaceSecretsWorkspaceRequiredDescription => 'Select a workspace before opening secrets management.';

  @override
  String get settingsWorkspaceSecretsWorkspaceRequiredTitle => 'Workspace required';

  @override
  String get settingsWorkspaceSecretsZipAutomation => 'ZIP automation';

  @override
  String get settingsWorkspaceSectionDescription => 'See your current context and switch when needed.';

  @override
  String get settingsWorkspaceSectionManageTitle => 'Workspace setup';

  @override
  String get settingsWorkspaceSectionTitle => 'Workspace';

  @override
  String get settingsWorkspaceTimezone => 'Workspace timezone';

  @override
  String get signUpAlreadyHaveAccountPrompt => 'Already have an account?';

  @override
  String get signUpBackToLogin => 'Back to login';

  @override
  String get signUpButton => 'Create account';

  @override
  String get signUpConfirmPassword => 'Confirm password';

  @override
  String get signUpPasswordLowercase => 'Password must contain a lowercase letter';

  @override
  String get signUpPasswordMinLength => 'Password must be at least 8 characters';

  @override
  String get signUpPasswordMismatch => 'Passwords do not match';

  @override
  String get signUpPasswordNumber => 'Password must contain a number';

  @override
  String get signUpPasswordUppercase => 'Password must contain an uppercase letter';

  @override
  String get signUpSignIn => 'Sign in';

  @override
  String get signUpSubtitle => 'Choose a provider to continue.';

  @override
  String get signUpSuccessMessage => 'We sent a confirmation link to your email. Please verify to continue.';

  @override
  String get signUpSuccessTitle => 'Check your email';

  @override
  String get signUpTitle => 'Create account';

  @override
  String get sort => 'Sort';

  @override
  String get sortBy => 'Sort by';

  @override
  String get storefrontAnalytics => 'Enable storefront analytics';

  @override
  String get storefrontCheckoutMode => 'Checkout';

  @override
  String get storefrontCompareAtPrice => 'Compare-at price';

  @override
  String get storefrontCorners => 'Corner style';

  @override
  String get storefrontCreate => 'New store';

  @override
  String get storefrontCurrency => 'Currency';

  @override
  String get storefrontDelete => 'Delete store';

  @override
  String get storefrontDeleteConfirm => 'Delete this storefront and all of its listings? This cannot be undone.';

  @override
  String get storefrontDeleted => 'Storefront deleted.';

  @override
  String get storefrontDescription => 'Description';

  @override
  String get storefrontEdit => 'Edit store';

  @override
  String get storefrontEditorSubtitle => 'Configure identity, checkout, visibility, and the visual presentation of this store.';

  @override
  String get storefrontEmptyBody => 'Turn inventory into a mobile-ready catalog and publish it when you are ready.';

  @override
  String get storefrontEmptyTitle => 'Create your first storefront';

  @override
  String get storefrontInventoryBadges => 'Show stock availability';

  @override
  String get storefrontLayout => 'Product layout';

  @override
  String storefrontListingCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count listings',
      one: '1 listing',
    );
    return '$_temp0';
  }

  @override
  String get storefrontListingCreate => 'Add listing';

  @override
  String get storefrontListingDelete => 'Delete listing';

  @override
  String get storefrontListingDeleteConfirm => 'Remove this product from the storefront? The inventory product is not deleted.';

  @override
  String get storefrontListingDeleted => 'Listing deleted.';

  @override
  String get storefrontListingEdit => 'Edit listing';

  @override
  String get storefrontListingEditorSubtitle => 'Choose a stocked product and set how it appears in this storefront.';

  @override
  String get storefrontListingSaved => 'Listing saved.';

  @override
  String get storefrontListingTitle => 'Listing title';

  @override
  String get storefrontListingValidationError => 'Choose a stocked product and enter a valid title, price, and order limit.';

  @override
  String get storefrontListings => 'Listings';

  @override
  String get storefrontListingsEmptyBody => 'Add products from Inventory to make this storefront useful to customers.';

  @override
  String get storefrontListingsEmptyTitle => 'No listings yet';

  @override
  String get storefrontMaxPerOrder => 'Max per order';

  @override
  String get storefrontName => 'Store name';

  @override
  String get storefrontPreview => 'Preview';

  @override
  String get storefrontPrice => 'Price';

  @override
  String get storefrontProduct => 'Product';

  @override
  String get storefrontProductsRequired => 'Create a stocked inventory product before adding a storefront listing.';

  @override
  String get storefrontPublished => 'Published';

  @override
  String get storefrontSaved => 'Storefront saved.';

  @override
  String get storefrontSearch => 'Search storefronts';

  @override
  String get storefrontSlug => 'Public address';

  @override
  String get storefrontStatus => 'Status';

  @override
  String get storefrontStatusAll => 'All';

  @override
  String get storefrontStatusArchived => 'Archived';

  @override
  String get storefrontStatusDraft => 'Draft';

  @override
  String get storefrontStatusPaused => 'Paused';

  @override
  String get storefrontStatusPublished => 'Published';

  @override
  String get storefrontStockRow => 'Warehouse and unit';

  @override
  String get storefrontStores => 'Stores';

  @override
  String get storefrontSubtitle => 'Publish products, control availability, and manage every customer-facing shop.';

  @override
  String get storefrontSurface => 'Surface style';

  @override
  String get storefrontTheme => 'Theme';

  @override
  String get storefrontTitle => 'Storefront';

  @override
  String get storefrontValidationError => 'Add a store name, a valid public address, and a three-letter currency code.';

  @override
  String get storefrontVisibility => 'Visibility';

  @override
  String get storefrontVisibilityPrivate => 'Private';

  @override
  String get storefrontVisibilityPublic => 'Public';

  @override
  String get taskBoardDetailAddBlockedByTask => 'Add blocker';

  @override
  String get taskBoardDetailAddBlockingTask => 'Add blocked task';

  @override
  String get taskBoardDetailAddChildTask => 'Add child task';

  @override
  String get taskBoardDetailAddNewList => 'Add new list';

  @override
  String get taskBoardDetailAddParentTask => 'Add parent task';

  @override
  String get taskBoardDetailAddRelatedTask => 'Add related task';

  @override
  String get taskBoardDetailApplyFilters => 'Apply filters';

  @override
  String get taskBoardDetailBlockedBy => 'Blocked by';

  @override
  String get taskBoardDetailBlocking => 'Blocking';

  @override
  String get taskBoardDetailBoardActions => 'Board actions';

  @override
  String get taskBoardDetailBoardRenamed => 'Board renamed.';

  @override
  String get taskBoardDetailBulkActions => 'Bulk actions';

  @override
  String taskBoardDetailBulkAllSuccess(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tasks',
      one: '$count task',
    );
    return 'Updated $_temp0.';
  }

  @override
  String get taskBoardDetailBulkClearAssignees => 'Clear assignees';

  @override
  String get taskBoardDetailBulkClearLabels => 'Clear labels';

  @override
  String get taskBoardDetailBulkClearProjects => 'Clear projects';

  @override
  String get taskBoardDetailBulkMarkClosed => 'Mark as closed';

  @override
  String get taskBoardDetailBulkMarkDone => 'Mark as done';

  @override
  String get taskBoardDetailBulkMoveToBoard => 'Move to board';

  @override
  String taskBoardDetailBulkPartialSuccess(int success, int failed) {
    return 'Updated $success tasks, $failed failed.';
  }

  @override
  String get taskBoardDetailCannotCreateMoreClosedLists => 'Only one closed list is allowed per board.';

  @override
  String get taskBoardDetailCannotMoveToClosedStatus => 'Cannot move lists to or from closed status';

  @override
  String get taskBoardDetailChangePriority => 'Change priority';

  @override
  String get taskBoardDetailChildTasks => 'Child tasks';

  @override
  String get taskBoardDetailClearFilters => 'Clear filters';

  @override
  String get taskBoardDetailClosedListCapacityHint => '1 closed list max';

  @override
  String get taskBoardDetailCollapseList => 'Collapse list';

  @override
  String get taskBoardDetailColorBlue => 'Blue';

  @override
  String get taskBoardDetailColorCyan => 'Cyan';

  @override
  String get taskBoardDetailColorGray => 'Gray';

  @override
  String get taskBoardDetailColorGreen => 'Green';

  @override
  String get taskBoardDetailColorIndigo => 'Indigo';

  @override
  String get taskBoardDetailColorLabel => 'Color';

  @override
  String get taskBoardDetailColorOrange => 'Orange';

  @override
  String get taskBoardDetailColorPink => 'Pink';

  @override
  String get taskBoardDetailColorPurple => 'Purple';

  @override
  String get taskBoardDetailColorRed => 'Red';

  @override
  String get taskBoardDetailColorYellow => 'Yellow';

  @override
  String get taskBoardDetailCompleteTask => 'Complete';

  @override
  String get taskBoardDetailCreateList => 'Create list';

  @override
  String get taskBoardDetailCreateTask => 'Create task';

  @override
  String get taskBoardListEmptyTitle => 'Nothing here yet';

  @override
  String get taskBoardListGroupNoDate => 'No date';

  @override
  String get taskBoardListGroupOverdue => 'Overdue';

  @override
  String get taskBoardListGroupUpcoming => 'Upcoming';

  @override
  String taskBoardDetailDaysAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count days ago',
      one: '$count day ago',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardDetailDefaultHiddenListsDescription => 'List mode hides Documents lists until you choose a list or status filter.';

  @override
  String get taskBoardDetailDefaultHiddenListsOverrideDescription => 'Your list or status filter is overriding the default Documents exclusion.';

  @override
  String get taskBoardDetailDefaultHiddenListsOverrideTitle => 'Default hidden lists are visible';

  @override
  String get taskBoardDetailDefaultHiddenListsTitle => 'Hidden by default';

  @override
  String get taskBoardDetailDeleteForever => 'Delete forever';

  @override
  String get taskBoardDetailDeleteList => 'Delete list';

  @override
  String get taskBoardDetailDeleteListDescription => 'Are you sure you want to delete this list? All tasks in this list will also be deleted. This action cannot be undone.';

  @override
  String get taskBoardDetailDeleteListTitle => 'Delete list?';

  @override
  String get taskBoardDetailDeleteTask => 'Delete task';

  @override
  String get taskBoardDetailDeleteTaskDescription => 'Move this task to the recycle bin?';

  @override
  String get taskBoardDetailDeleteTaskForever => 'Delete task forever';

  @override
  String get taskBoardDetailDeleteTaskForeverDescription => 'Permanently delete this task from the recycle bin? This action cannot be undone.';

  @override
  String get taskBoardDetailDeleteTaskTitle => 'Delete task?';

  @override
  String taskBoardDetailDeleteTasks(int count) {
    return 'Delete ($count)';
  }

  @override
  String taskBoardDetailDeletedAgo(String time) {
    return 'Deleted $time';
  }

  @override
  String taskBoardDetailDeletedTasksCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count deleted tasks',
      one: '$count deleted task',
    );
    return '$_temp0';
  }

  @override
  String taskBoardDetailDueAt(String date) {
    return 'Due $date';
  }

  @override
  String get taskBoardDetailDueDateUpdated => 'Due date updated.';

  @override
  String get taskBoardDetailEditList => 'Edit list';

  @override
  String get taskBoardDetailEditTask => 'Edit task';

  @override
  String get taskBoardDetailEditorDetailsTab => 'Details';

  @override
  String get taskBoardDetailEditorRelationshipsTab => 'Relationships';

  @override
  String get taskBoardDetailEnterBulkSelect => 'Select tasks';

  @override
  String get taskBoardDetailExitBulkSelect => 'Clear selection';

  @override
  String get taskBoardDetailExpandList => 'Expand list';

  @override
  String get taskBoardDetailFilterAssignees => 'Assignees';

  @override
  String get taskBoardDetailFilterLabels => 'Labels';

  @override
  String get taskBoardDetailFilterLists => 'Lists';

  @override
  String get taskBoardDetailFilterProjects => 'Projects';

  @override
  String get taskBoardDetailFilterUndated => 'Without dates';

  @override
  String get taskBoardDetailFilterStatuses => 'Statuses';

  @override
  String get taskBoardDetailFilters => 'Filters';

  @override
  String get taskBoardDetailFiltersActive => 'Filters active';

  @override
  String get taskBoardDetailFocusReplaceConfirm => 'Stop and start';

  @override
  String get taskBoardDetailFocusReplaceMessage => 'A timer is already running. Starting focus stops it and starts a new session for this task.';

  @override
  String get taskBoardDetailFocusReplacePausedMessage => 'A paused timer is waiting to resume. Starting focus ends it and starts a new session for this task.';

  @override
  String get taskBoardDetailFocusReplacePausedTitle => 'End the paused timer?';

  @override
  String get taskBoardDetailFocusReplaceTitle => 'Stop the running timer?';

  @override
  String get taskBoardDetailFocusStartFailedPausedEnded => 'Couldn\'t start focus, and your paused timer was ended. Open the timer to resume it.';

  @override
  String get taskBoardDetailFocusStartFailedRestored => 'Couldn\'t start focus. Your paused timer is back as it was.';

  @override
  String get taskBoardDetailFocusStartFailedRunning => 'Couldn\'t start focus. Your previous timer is running again.';

  @override
  String get taskBoardDetailFocusStartFailedUnknown => 'Couldn\'t start focus, and the previous timer\'s state couldn\'t be confirmed. Open the timer to check it.';

  @override
  String get taskBoardDetailFocusStarted => 'Timer started for this task.';

  @override
  String taskBoardDetailFromList(String list) {
    return 'from: $list';
  }

  @override
  String taskBoardDetailInDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'in $count days',
      one: 'in $count day',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardDetailInformation => 'Information';

  @override
  String get taskBoardDetailInvalidDateRange => 'End date must be on or after start date';

  @override
  String get taskBoardDetailKanbanView => 'Kanban';

  @override
  String get taskBoardDetailListActions => 'List actions';

  @override
  String get taskBoardDetailListCreated => 'List created.';

  @override
  String get taskBoardDetailListDeleted => 'List deleted.';

  @override
  String get taskBoardDetailListNameLabel => 'List name';

  @override
  String get taskBoardDetailListRenamed => 'List renamed.';

  @override
  String get taskBoardDetailListUpdated => 'List updated.';

  @override
  String get taskBoardDetailListView => 'List';

  @override
  String get taskBoardDetailListsReordered => 'Lists reordered.';

  @override
  String get taskBoardDetailLoadError => 'Couldn\'t load board details right now';

  @override
  String get taskBoardDetailManageBoardLayout => 'Manage board layout';

  @override
  String get taskBoardDetailManageBoardLayoutDescription => 'Manage board columns by status and reorder lists within each status.';

  @override
  String get taskBoardDetailMarkNotStarted => 'Move to Not started';

  @override
  String get taskBoardDetailMove => 'Move';

  @override
  String get taskBoardDetailMoveListDown => 'Move list down';

  @override
  String get taskBoardDetailMoveListToStatus => 'Move list to status';

  @override
  String get taskBoardDetailMoveListUp => 'Move list up';

  @override
  String get taskBoardDetailMoveTask => 'Move task';

  @override
  String taskBoardDetailMovedToStatus(String status) {
    return 'Moved to $status';
  }

  @override
  String taskBoardDetailNProjects(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count projects',
      one: '$count project',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardDetailNameRequired => 'Name is required';

  @override
  String get taskBoardDetailNextWeek => 'Next week';

  @override
  String get taskBoardDetailNoAvailableRelationshipTasks => 'No available tasks for this relationship.';

  @override
  String get taskBoardDetailNoDate => 'No date';

  @override
  String get taskBoardDetailNoFilterOptions => 'No options available';

  @override
  String get taskBoardDetailNoListsDescription => 'Create a list to start organizing tasks in this board.';

  @override
  String get taskBoardDetailNoListsInStatus => 'No lists in this status';

  @override
  String get taskBoardDetailNoListsTitle => 'No lists yet';

  @override
  String get taskBoardDetailNoMatchingTasks => 'No tasks match your search.';

  @override
  String get taskBoardDetailNoMoveTargets => 'No other lists available for moving this task.';

  @override
  String get taskBoardDetailNoTasksInList => 'No tasks in this list';

  @override
  String get taskBoardDetailNoTasksSelected => 'No tasks selected';

  @override
  String get taskBoardDetailNone => 'None';

  @override
  String get taskBoardDetailOpenFullDetails => 'Open full details';

  @override
  String get taskBoardDetailOpenRelatedTask => 'Open related task';

  @override
  String get taskBoardDetailOpenTimer => 'Open timer';

  @override
  String get taskBoardDetailOverdue => 'Overdue';

  @override
  String get taskBoardDetailParentTask => 'Parent task';

  @override
  String taskBoardDetailPoints(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count pts',
      one: '$count pt',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardDetailPriority => 'Priority';

  @override
  String get taskBoardDetailPriorityNone => 'No priority';

  @override
  String get taskBoardDetailPriorityUpdated => 'Priority updated.';

  @override
  String get taskBoardDetailProperties => 'Properties';

  @override
  String get taskBoardDetailRecycleBin => 'Recycle Bin';

  @override
  String get taskBoardDetailRecycleBinDescription => 'Deleted tasks from this board. Select tasks to restore or permanently delete them.';

  @override
  String get taskBoardDetailRecycleBinEmpty => 'No deleted tasks';

  @override
  String get taskBoardDetailRecycleBinEmptyHint => 'Deleted tasks will appear here.';

  @override
  String get taskBoardDetailRefresh => 'Refresh board';

  @override
  String get taskBoardDetailRelatedTasks => 'Related tasks';

  @override
  String get taskBoardDetailRelationshipAdded => 'Relationship added.';

  @override
  String get taskBoardDetailRelationshipRemoved => 'Relationship removed.';

  @override
  String get taskBoardDetailRemoveDueDate => 'Remove due date';

  @override
  String get taskBoardDetailRemoveRelationship => 'Remove relationship';

  @override
  String get taskBoardDetailRenameBoard => 'Rename board';

  @override
  String get taskBoardDetailRenameList => 'Rename list';

  @override
  String get taskBoardDetailReopenTask => 'Reopen';

  @override
  String taskBoardDetailRestoreTasks(int count) {
    return 'Restore ($count)';
  }

  @override
  String get taskBoardDetailScheduleTask => 'Schedule';

  @override
  String get taskBoardDetailSearchDone => 'Done';

  @override
  String get taskBoardDetailSearchPlaceholder => 'Search tasks';

  @override
  String get taskBoardDetailSearchTasks => 'Search tasks';

  @override
  String get taskBoardDetailSearchTitle => 'Search tasks';

  @override
  String get taskBoardDetailSelectAllFiltered => 'Select visible';

  @override
  String get taskBoardDetailSelectAllTasks => 'Select all tasks';

  @override
  String get taskBoardDetailSelectTask => 'Select task';

  @override
  String taskBoardDetailSelectedCount(int selected, int total) {
    return '$selected of $total selected';
  }

  @override
  String get taskBoardDetailSetCustomDate => 'Set custom date';

  @override
  String get taskBoardDetailSetDueDate => 'Set due date';

  @override
  String get taskBoardDetailSetEstimation => 'Set estimation';

  @override
  String get taskBoardDetailStartFocus => 'Start focus';

  @override
  String taskBoardDetailStartsAt(String date) {
    return 'Starts $date';
  }

  @override
  String get taskBoardDetailStatusActive => 'Active';

  @override
  String get taskBoardDetailStatusCategoryLabel => 'Status category';

  @override
  String get taskBoardDetailStatusClosed => 'Closed';

  @override
  String get taskBoardDetailStatusDocuments => 'Documents';

  @override
  String get taskBoardDetailStatusDone => 'Done';

  @override
  String get taskBoardDetailStatusNotStarted => 'Not started';

  @override
  String get taskBoardDetailStatusReview => 'Review';

  @override
  String get taskBoardDetailTaskActions => 'Task actions';

  @override
  String taskBoardDetailTaskAssigneeCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count assignees',
      one: '$count assignee',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardDetailTaskAssignees => 'Assignees';

  @override
  String get taskBoardDetailTaskCreated => 'Task created.';

  @override
  String get taskBoardDetailTaskDates => 'Dates';

  @override
  String get taskBoardDetailTaskDeleted => 'Task deleted.';

  @override
  String get taskBoardDetailTaskDeletedForever => 'Task permanently deleted.';

  @override
  String get taskBoardDetailTaskDescriptionComingSoon => 'Description editing is coming soon on mobile.';

  @override
  String get taskBoardDetailTaskDescriptionDone => 'Done';

  @override
  String get taskBoardDetailTaskDescriptionHint => 'Add description';

  @override
  String get taskBoardDetailTaskDescriptionImageSourceCamera => 'Camera';

  @override
  String get taskBoardDetailTaskDescriptionImageSourceGallery => 'Gallery';

  @override
  String get taskBoardDetailTaskDescriptionImageSourceTitle => 'Add image';

  @override
  String get taskBoardDetailTaskDescriptionLabel => 'Description';

  @override
  String get taskBoardDetailTaskDescriptionPersonalOnly => 'Description editing is currently available only in personal workspaces.';

  @override
  String get taskBoardDetailTaskDescriptionTableAddColumn => 'Add column';

  @override
  String get taskBoardDetailTaskDescriptionTableAddRow => 'Add row';

  @override
  String get taskBoardDetailTaskDescriptionTableRemoveColumn => 'Remove column';

  @override
  String get taskBoardDetailTaskDescriptionTableRemoveRow => 'Remove row';

  @override
  String get taskBoardDetailTaskDescriptionToolbarBlockquote => 'Block quote';

  @override
  String get taskBoardDetailTaskDescriptionToolbarBold => 'Bold';

  @override
  String get taskBoardDetailTaskDescriptionToolbarBulletList => 'Bullet list';

  @override
  String get taskBoardDetailTaskDescriptionToolbarCodeBlock => 'Code block';

  @override
  String get taskBoardDetailTaskDescriptionToolbarHeading1 => 'Heading 1';

  @override
  String get taskBoardDetailTaskDescriptionToolbarHeading2 => 'Heading 2';

  @override
  String get taskBoardDetailTaskDescriptionToolbarHeading3 => 'Heading 3';

  @override
  String get taskBoardDetailTaskDescriptionToolbarHighlight => 'Highlight';

  @override
  String get taskBoardDetailTaskDescriptionToolbarInlineCode => 'Inline code';

  @override
  String get taskBoardDetailTaskDescriptionToolbarInsertImage => 'Insert image';

  @override
  String get taskBoardDetailTaskDescriptionToolbarItalic => 'Italic';

  @override
  String get taskBoardDetailTaskDescriptionToolbarOrderedList => 'Ordered list';

  @override
  String get taskBoardDetailTaskDescriptionToolbarStrikethrough => 'Strikethrough';

  @override
  String get taskBoardDetailTaskDescriptionToolbarSubscript => 'Subscript';

  @override
  String get taskBoardDetailTaskDescriptionToolbarSuperscript => 'Superscript';

  @override
  String get taskBoardDetailTaskDescriptionToolbarTaskList => 'Task list';

  @override
  String get taskBoardDetailTaskDescriptionToolbarUnderline => 'Underline';

  @override
  String get taskBoardDetailTaskEditDescription => 'Edit description';

  @override
  String get taskBoardDetailTaskEndDate => 'End date';

  @override
  String get taskBoardDetailTaskEstimation => 'Estimation';

  @override
  String get taskBoardDetailTaskEstimationNone => 'No estimate';

  @override
  String get taskBoardDetailTaskLabels => 'Labels';

  @override
  String get taskBoardDetailTaskList => 'List';

  @override
  String get taskBoardDetailTaskListLabel => 'List';

  @override
  String get taskBoardDetailTaskListSelect => 'Choose list';

  @override
  String get taskBoardDetailTaskMoved => 'Task moved.';

  @override
  String get taskBoardDetailTaskNoDescription => 'No description yet';

  @override
  String get taskBoardDetailTaskProjects => 'Projects';

  @override
  String get taskBoardDetailTaskRestored => 'Task restored.';

  @override
  String get taskBoardDetailTaskSaved => 'Task updated.';

  @override
  String get taskBoardDetailTaskSelectAssignees => 'Select assignees';

  @override
  String get taskBoardDetailTaskSelectLabels => 'Select labels';

  @override
  String get taskBoardDetailTaskSelectProjects => 'Select projects';

  @override
  String get taskBoardDetailTaskStartDate => 'Start date';

  @override
  String get taskBoardDetailTaskTitleHint => 'Untitled task';

  @override
  String get taskBoardDetailTaskTitleLabel => 'Title';

  @override
  String get taskBoardDetailTaskTitleRequired => 'Task title is required';

  @override
  String get taskBoardDetailThisWeek => 'This week';

  @override
  String get taskBoardDetailTimelineView => 'Timeline';

  @override
  String get taskBoardDetailToday => 'Today';

  @override
  String get taskBoardDetailTomorrow => 'Tomorrow';

  @override
  String get taskBoardDetailUnableToOpenLinkedTask => 'This linked task can\'t be opened from here.';

  @override
  String get taskBoardDetailUntitledBoard => 'Untitled board';

  @override
  String get taskBoardDetailUntitledList => 'Untitled list';

  @override
  String get taskBoardDetailUntitledTask => 'Untitled task';

  @override
  String get taskBoardActiveFiltersActiveOnly => 'Active tasks only';

  @override
  String get taskBoardViewSettingsTitle => 'Display';

  @override
  String get taskBoardViewSettingsShowCompleted => 'Show completed and closed';

  @override
  String get taskBoardViewSettingsShowCompletedDescription => 'Include done and closed lists and finished tasks in the list view.';

  @override
  String get taskBoardViewSettingsHideEmptyLists => 'Hide empty lists';

  @override
  String get taskBoardViewSettingsHideEmptyListsDescription => 'Hide Kanban columns without tasks.';

  @override
  String get taskBoardViewSettingsCompactCards => 'Compact cards';

  @override
  String get taskBoardViewSettingsCompactCardsDescription => 'Show only task titles in the list view.';

  @override
  String get taskBoardDetailYesterday => 'yesterday';

  @override
  String get taskBoardsAccessDeniedDescription => 'You need project management permission in this workspace to manage task boards.';

  @override
  String get taskBoardsAccessDeniedTitle => 'Access restricted';

  @override
  String get taskBoardsArchive => 'Archive board';

  @override
  String get taskBoardsArchived => 'Board archived.';

  @override
  String get taskBoardsCreate => 'Create board';

  @override
  String get taskBoardsCreated => 'Board created.';

  @override
  String get taskBoardsCreatedAt => 'Created';

  @override
  String get taskBoardsDelete => 'Delete board';

  @override
  String get taskBoardsDeleteConfirm => 'Move this board to recently deleted?';

  @override
  String get taskBoardsDeleteForever => 'Delete forever';

  @override
  String get taskBoardsDeleteForeverConfirm => 'Permanently delete this board? This action cannot be undone.';

  @override
  String get taskBoardsDeleted => 'Board moved to recently deleted.';

  @override
  String get taskBoardsDeletedForever => 'Board permanently deleted.';

  @override
  String get taskBoardsDuplicate => 'Duplicate board';

  @override
  String get taskBoardsDuplicated => 'Board duplicated.';

  @override
  String get taskBoardsEdit => 'Edit board';

  @override
  String get taskBoardsEmptyArchivedDescription => 'Archived boards will appear here.';

  @override
  String get taskBoardsEmptyArchivedTitle => 'No archived boards';

  @override
  String get taskBoardsEmptyDeletedDescription => 'Deleted boards will appear here before permanent removal.';

  @override
  String get taskBoardsEmptyDeletedTitle => 'No recently deleted boards';

  @override
  String get taskBoardsEmptyDescription => 'Create your first board to organize tasks.';

  @override
  String get taskBoardsEmptyTitle => 'No boards yet';

  @override
  String get taskBoardsFilterActive => 'Active';

  @override
  String get taskBoardsFilterAll => 'All';

  @override
  String get taskBoardsFilterArchived => 'Archived';

  @override
  String get taskBoardsFilterRecentlyDeleted => 'Recently deleted';

  @override
  String get taskBoardsIconLabel => 'Board icon';

  @override
  String get taskBoardsIconPickerEmpty => 'No icons found';

  @override
  String get taskBoardsIconPickerSearch => 'Search icons';

  @override
  String get taskBoardsIconPickerTitle => 'Select board icon';

  @override
  String get taskBoardsIconPlaceholder => 'Select icon';

  @override
  String taskBoardsListsCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count lists',
      one: '$count list',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardsLoadError => 'Couldn\'t load boards right now';

  @override
  String get taskBoardsNameLabel => 'Board name';

  @override
  String get taskBoardsNamePlaceholder => 'Untitled board';

  @override
  String get taskBoardsNameRequired => 'Board name is required';

  @override
  String taskBoardsPageInfo(int current, int total) {
    return 'Page $current of $total';
  }

  @override
  String get taskBoardsPageSize => 'Page size';

  @override
  String taskBoardsPageSizeOption(int count) {
    return '$count items';
  }

  @override
  String get taskBoardsRecentlyDeleted => 'Recently deleted';

  @override
  String get taskBoardsRestore => 'Restore board';

  @override
  String get taskBoardsRestored => 'Board restored.';

  @override
  String taskBoardsTasksCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tasks',
      one: '$count task',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardsTitle => 'Boards';

  @override
  String get taskBoardsUnarchive => 'Unarchive board';

  @override
  String get taskBoardsUnarchived => 'Board unarchived.';

  @override
  String get taskBoardsUpdated => 'Board updated.';

  @override
  String get taskDescriptionImageUnavailable => 'Image unavailable';

  @override
  String get taskDetailAllProperties => 'All properties';

  @override
  String get taskDetailCreateMore => 'Create more';

  @override
  String get taskDetailDiscardAction => 'Discard';

  @override
  String get taskDetailDiscardDescription => 'Your changes to this task have not been saved.';

  @override
  String get taskDetailDiscardTitle => 'Discard changes?';

  @override
  String get taskDetailEditTitle => 'Edit title';

  @override
  String get taskDetailKeepEditing => 'Keep editing';

  @override
  String get taskDetailNoEstimate => 'No estimate';

  @override
  String get taskDetailNoProjects => 'No projects';

  @override
  String get taskDetailNoRelationships => 'No linked tasks yet';

  @override
  String get taskEstimatesAccessDeniedDescription => 'You need project management permission in this workspace to change task board estimation settings.';

  @override
  String get taskEstimatesAccessDeniedTitle => 'Access restricted';

  @override
  String get taskEstimatesAllowZeroEstimates => 'Allow zero estimates';

  @override
  String get taskEstimatesAllowZeroEstimatesDescription => 'When enabled, tasks can be estimated as 0 and contribute 0 to totals.';

  @override
  String get taskEstimatesBoardConfigTitle => 'Board estimation configuration';

  @override
  String get taskEstimatesConfiguredBoards => 'Configured';

  @override
  String get taskEstimatesCountUnestimatedIssues => 'Count unestimated issues';

  @override
  String get taskEstimatesCountUnestimatedIssuesDescription => 'When enabled, unestimated tasks contribute 1 estimate unit to totals. When disabled, they contribute 0.';

  @override
  String get taskEstimatesDescription => 'Configure estimation methods for your task boards and review their current coverage.';

  @override
  String get taskEstimatesDialogEstimationMethod => 'Estimation method';

  @override
  String get taskEstimatesDialogEstimationOptions => 'Estimation options';

  @override
  String taskEstimatesDialogRangeTitle(String label) {
    return '$label range';
  }

  @override
  String get taskEstimatesDialogSave => 'Update estimation';

  @override
  String get taskEstimatesDialogSelectedConfiguration => 'Selected configuration';

  @override
  String taskEstimatesDialogTitle(String boardName) {
    return 'Edit $boardName';
  }

  @override
  String get taskEstimatesDistributionTitle => 'Estimation methods';

  @override
  String get taskEstimatesExtendedBadge => 'Extended';

  @override
  String get taskEstimatesExtendedRangeBoards => 'Extended range';

  @override
  String get taskEstimatesNoBoardsDescription => 'Create a task board first, then come back here to configure its estimation method.';

  @override
  String get taskEstimatesNoBoardsTitle => 'No boards found';

  @override
  String get taskEstimatesRangeExtended => 'Extended range';

  @override
  String get taskEstimatesRangeStandard => 'Standard range';

  @override
  String get taskEstimatesTitle => 'Estimations';

  @override
  String get taskEstimatesTotalBoards => 'Total boards';

  @override
  String get taskEstimatesTypeExponentialExtendedZeroDisabled => 'Extended exponential sequence: 1, 2, 4, 8, 16, 32, 64.';

  @override
  String get taskEstimatesTypeExponentialExtendedZeroEnabled => 'Extended exponential sequence: 0, 1, 2, 4, 8, 16, 32, 64.';

  @override
  String get taskEstimatesTypeExponentialLabel => 'Exponential';

  @override
  String get taskEstimatesTypeExponentialStandardZeroDisabled => 'Exponential sequence: 1, 2, 4, 8, 16.';

  @override
  String get taskEstimatesTypeExponentialStandardZeroEnabled => 'Exponential sequence: 0, 1, 2, 4, 8, 16.';

  @override
  String get taskEstimatesTypeFibonacciExtendedZeroDisabled => 'Extended Fibonacci sequence: 1, 2, 3, 5, 8, 13, 21.';

  @override
  String get taskEstimatesTypeFibonacciExtendedZeroEnabled => 'Extended Fibonacci sequence: 0, 1, 2, 3, 5, 8, 13, 21.';

  @override
  String get taskEstimatesTypeFibonacciLabel => 'Fibonacci';

  @override
  String get taskEstimatesTypeFibonacciStandardZeroDisabled => 'Fibonacci sequence: 1, 2, 3, 5, 8.';

  @override
  String get taskEstimatesTypeFibonacciStandardZeroEnabled => 'Fibonacci sequence: 0, 1, 2, 3, 5, 8.';

  @override
  String get taskEstimatesTypeLinearExtendedZeroDisabled => 'Extended linear sequence: 1, 2, 3, 4, 5, 6, 7.';

  @override
  String get taskEstimatesTypeLinearExtendedZeroEnabled => 'Extended linear sequence: 0, 1, 2, 3, 4, 5, 6, 7.';

  @override
  String get taskEstimatesTypeLinearLabel => 'Linear';

  @override
  String get taskEstimatesTypeLinearStandardZeroDisabled => 'Linear sequence: 1, 2, 3, 4, 5.';

  @override
  String get taskEstimatesTypeLinearStandardZeroEnabled => 'Linear sequence: 0, 1, 2, 3, 4, 5.';

  @override
  String get taskEstimatesTypeNoneDescription => 'No estimation is configured for this board.';

  @override
  String get taskEstimatesTypeNoneLabel => 'None';

  @override
  String get taskEstimatesTypeTshirtExtended => 'Extended T-shirt sizes: -, XS, S, M, L, XL, XXL, XXXL.';

  @override
  String get taskEstimatesTypeTshirtExtendedZeroDisabled => 'Extended T-shirt sizes: XS, S, M, L, XL, XXL, XXXL.';

  @override
  String get taskEstimatesTypeTshirtExtendedZeroEnabled => 'Extended T-shirt sizes: -, XS, S, M, L, XL, XXL, XXXL.';

  @override
  String get taskEstimatesTypeTshirtLabel => 'T-shirt';

  @override
  String get taskEstimatesTypeTshirtStandard => 'T-shirt sizes: -, XS, S, M, L, XL.';

  @override
  String get taskEstimatesTypeTshirtStandardZeroDisabled => 'T-shirt sizes: XS, S, M, L, XL.';

  @override
  String get taskEstimatesTypeTshirtStandardZeroEnabled => 'T-shirt sizes: -, XS, S, M, L, XL.';

  @override
  String get taskEstimatesUnnamedBoard => 'Untitled board';

  @override
  String get taskEstimatesUpdateSuccess => 'Estimation updated successfully.';

  @override
  String get taskLabelsColorInvalid => 'Enter a valid hex color';

  @override
  String get taskLabelsCreate => 'Create label';

  @override
  String get taskLabelsCreated => 'Label created.';

  @override
  String get taskLabelsDelete => 'Delete label';

  @override
  String get taskLabelsDeleteConfirm => 'Delete this label?';

  @override
  String get taskLabelsDeleted => 'Label deleted.';

  @override
  String get taskLabelsEdit => 'Edit label';

  @override
  String get taskLabelsEmptyDescription => 'Create labels to tag and organize task work.';

  @override
  String get taskLabelsEmptyTitle => 'No labels yet';

  @override
  String get taskLabelsName => 'Label name';

  @override
  String get taskLabelsNameRequired => 'Label name is required';

  @override
  String get taskLabelsTab => 'Labels';

  @override
  String get taskLabelsUpdated => 'Label updated.';

  @override
  String get taskPortfolioAccessDeniedDescription => 'You need project management permission in this workspace to manage projects and initiatives.';

  @override
  String get taskPortfolioAccessDeniedTitle => 'Access restricted';

  @override
  String get taskPortfolioAllProjectsLinked => 'All workspace projects are already linked.';

  @override
  String get taskPortfolioClearSelection => 'Clear';

  @override
  String get taskPortfolioCreateInitiative => 'Create initiative';

  @override
  String get taskPortfolioCreateProject => 'Create project';

  @override
  String get taskPortfolioDeleteInitiative => 'Delete initiative';

  @override
  String get taskPortfolioDeleteInitiativeConfirm => 'Delete this initiative?';

  @override
  String get taskPortfolioDeleteProject => 'Delete project';

  @override
  String get taskPortfolioDeleteProjectConfirm => 'Delete this project?';

  @override
  String get taskPortfolioDeleteUpdate => 'Delete update';

  @override
  String get taskPortfolioDeleteUpdateConfirm => 'Delete this update?';

  @override
  String get taskPortfolioEditInitiative => 'Edit initiative';

  @override
  String get taskPortfolioEditProject => 'Edit project';

  @override
  String get taskPortfolioEditUpdate => 'Edit update';

  @override
  String get taskPortfolioInitiativeCreated => 'Initiative created.';

  @override
  String get taskPortfolioInitiativeDeleted => 'Initiative deleted.';

  @override
  String get taskPortfolioInitiativeDescriptionHint => 'Describe the initiative outcome';

  @override
  String get taskPortfolioInitiativeName => 'Initiative name';

  @override
  String get taskPortfolioInitiativeNameRequired => 'Initiative name is required';

  @override
  String get taskPortfolioInitiativeProjectsLinked => 'projects linked';

  @override
  String get taskPortfolioInitiativeStatus => 'Initiative status';

  @override
  String get taskPortfolioInitiativeStatusActive => 'Active';

  @override
  String get taskPortfolioInitiativeStatusCancelled => 'Cancelled';

  @override
  String get taskPortfolioInitiativeStatusCompleted => 'Completed';

  @override
  String get taskPortfolioInitiativeStatusOnHold => 'On hold';

  @override
  String get taskPortfolioInitiativeUpdated => 'Initiative updated.';

  @override
  String get taskPortfolioInitiativesEmptyDescription => 'Create an initiative to group related projects under a shared outcome.';

  @override
  String get taskPortfolioInitiativesEmptyTitle => 'No initiatives yet';

  @override
  String get taskPortfolioInitiativesTab => 'Initiatives';

  @override
  String get taskPortfolioLinkProject => 'Link project';

  @override
  String get taskPortfolioLinkTask => 'Link task';

  @override
  String get taskPortfolioLinkedProjects => 'Linked projects';

  @override
  String get taskPortfolioLinkedTasks => 'Linked tasks';

  @override
  String get taskPortfolioManageProjects => 'Manage projects';

  @override
  String get taskPortfolioNoAvailableProjects => 'Select project';

  @override
  String get taskPortfolioNoAvailableTasks => 'All available tasks are already linked to this project.';

  @override
  String get taskPortfolioNoDescription => 'No description yet';

  @override
  String get taskPortfolioNoLinkedProjects => 'No linked projects yet';

  @override
  String get taskPortfolioNoLinkedTasks => 'No linked tasks yet';

  @override
  String get taskPortfolioNoMatchingTasks => 'No tasks match your search.';

  @override
  String get taskPortfolioNoProjectUpdates => 'No updates yet';

  @override
  String get taskPortfolioPickDate => 'Pick date';

  @override
  String get taskPortfolioPostUpdate => 'Post update';

  @override
  String get taskPortfolioPostingUpdate => 'Posting...';

  @override
  String get taskPortfolioProjectArchived => 'Archived';

  @override
  String get taskPortfolioProjectArchivedHint => 'Hide this project from active planning views.';

  @override
  String get taskPortfolioProjectCompletedTasks => 'completed';

  @override
  String get taskPortfolioProjectCompletion => 'Completion';

  @override
  String get taskPortfolioProjectCreated => 'Project created.';

  @override
  String get taskPortfolioProjectDeleted => 'Project deleted.';

  @override
  String get taskPortfolioProjectDescriptionHint => 'Describe the project goals';

  @override
  String get taskPortfolioProjectDetailsTitle => 'Project details';

  @override
  String get taskPortfolioProjectEndDate => 'End date';

  @override
  String get taskPortfolioProjectHealth => 'Health status';

  @override
  String get taskPortfolioProjectHealthAtRisk => 'At risk';

  @override
  String get taskPortfolioProjectHealthOffTrack => 'Off track';

  @override
  String get taskPortfolioProjectHealthOnTrack => 'On track';

  @override
  String get taskPortfolioProjectLead => 'Project lead';

  @override
  String get taskPortfolioProjectLinked => 'Project linked.';

  @override
  String get taskPortfolioProjectName => 'Project name';

  @override
  String get taskPortfolioProjectNameRequired => 'Project name is required';

  @override
  String get taskPortfolioProjectNoHealth => 'No health status';

  @override
  String get taskPortfolioProjectNoLead => 'No lead assigned';

  @override
  String get taskPortfolioProjectNotFoundDescription => 'This project is no longer available in the current workspace.';

  @override
  String get taskPortfolioProjectNotFoundTitle => 'Project not found';

  @override
  String get taskPortfolioProjectPriority => 'Priority';

  @override
  String get taskPortfolioProjectPriorityCritical => 'Critical';

  @override
  String get taskPortfolioProjectPriorityHigh => 'High';

  @override
  String get taskPortfolioProjectPriorityLow => 'Low';

  @override
  String get taskPortfolioProjectPriorityNormal => 'Normal';

  @override
  String get taskPortfolioProjectStartDate => 'Start date';

  @override
  String get taskPortfolioProjectStats => 'Project stats';

  @override
  String get taskPortfolioProjectStatus => 'Project status';

  @override
  String get taskPortfolioProjectStatusActive => 'Active';

  @override
  String get taskPortfolioProjectStatusBacklog => 'Backlog';

  @override
  String get taskPortfolioProjectStatusCancelled => 'Cancelled';

  @override
  String get taskPortfolioProjectStatusCompleted => 'Completed';

  @override
  String get taskPortfolioProjectStatusInProgress => 'In progress';

  @override
  String get taskPortfolioProjectStatusInReview => 'In review';

  @override
  String get taskPortfolioProjectStatusInTesting => 'In testing';

  @override
  String get taskPortfolioProjectStatusOnHold => 'On hold';

  @override
  String get taskPortfolioProjectStatusPlanned => 'Planned';

  @override
  String get taskPortfolioProjectTasks => 'Tasks';

  @override
  String get taskPortfolioProjectTasksLinked => 'tasks linked';

  @override
  String taskPortfolioProjectTasksProgress(int completed, int total) {
    return '$completed of $total tasks';
  }

  @override
  String get taskPortfolioProjectTimeline => 'Timeline';

  @override
  String get taskPortfolioProjectUnlinked => 'Project unlinked.';

  @override
  String get taskPortfolioProjectUpdated => 'Project updated.';

  @override
  String get taskPortfolioProjectUpdates => 'Project updates';

  @override
  String get taskPortfolioProjectsEmptyDescription => 'Create your first project to organize work beyond individual tasks.';

  @override
  String get taskPortfolioProjectsEmptyTitle => 'No projects yet';

  @override
  String get taskPortfolioProjectsTab => 'Projects';

  @override
  String get taskPortfolioSearchTasksHint => 'Search tasks';

  @override
  String get taskPortfolioSelectTask => 'Select task';

  @override
  String get taskPortfolioSelectTaskHint => 'Choose a task';

  @override
  String get taskPortfolioTaskLinked => 'Task linked.';

  @override
  String get taskPortfolioTaskUnlinked => 'Task unlinked.';

  @override
  String get taskPortfolioTitle => 'Portfolio';

  @override
  String get taskPortfolioUnknownUser => 'Unknown user';

  @override
  String get taskPortfolioUnlinkTask => 'Unlink task';

  @override
  String get taskPortfolioUpdateCannotBeEmpty => 'Update content cannot be empty';

  @override
  String get taskPortfolioUpdateDeleted => 'Update deleted.';

  @override
  String get taskPortfolioUpdateEdited => 'Edited';

  @override
  String get taskPortfolioUpdatePlaceholder => 'Share the latest progress, blockers, or wins...';

  @override
  String get taskPortfolioUpdatePosted => 'Update posted.';

  @override
  String get taskPortfolioUpdateSaved => 'Update saved.';

  @override
  String get taskQuickActionsDueDate => 'Due date';

  @override
  String get taskQuickActionsNoDate => 'None';

  @override
  String get taskQuickActionsNoLabels => 'No labels';

  @override
  String get taskQuickActionsRemoveStartDate => 'Remove start date';

  @override
  String get taskQuickActionsStatus => 'Status';

  @override
  String get taskQuickActionsUnassigned => 'Unassigned';

  @override
  String get taskSettingsDockLabel => 'Settings';

  @override
  String get taskSettingsEstimateNotSet => 'Not set';

  @override
  String get taskSettingsOrganiseSection => 'Organise';

  @override
  String get taskSettingsTitle => 'Task settings';

  @override
  String get taskTimelineRangeMonth => 'Month';

  @override
  String get taskTimelineRangeTitle => 'Range';

  @override
  String get taskTimelineRangeTwoWeeks => '2 weeks';

  @override
  String get taskTimelineRangeWeek => 'Week';

  @override
  String taskTimelineDaysLate(int days) {
    return '${days}d';
  }

  @override
  String taskTimelineDaysLateLong(int days) {
    return '${days}d late';
  }

  @override
  String get taskTimelineEmptyMonth => 'Nothing scheduled this month';

  @override
  String get taskTimelineEmptyTwoWeeks => 'Nothing scheduled these two weeks';

  @override
  String get taskTimelineEmptyWeek => 'Nothing scheduled this week';

  @override
  String get taskTimelineRescheduleFailed => 'Couldn\'t move the task. Try again.';

  @override
  String get taskTimelineRescheduleHint => 'Press and hold, then drag to change dates';

  @override
  String get taskTimelineScheduleTask => 'Schedule a task';

  @override
  String taskTimelineOverdueCount(int count) {
    return 'Overdue $count';
  }

  @override
  String get taskTimelineTodayButton => 'Today';

  @override
  String taskTimelineUndatedCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tasks without dates',
      one: '1 task without dates',
    );
    return '$_temp0';
  }

  @override
  String get tasksBoardFilter => 'Board';

  @override
  String get tasksChooseBoard => 'Choose board';

  @override
  String get tasksMarkedComplete => 'Task completed';

  @override
  String get tasksMyTasks => 'My Tasks';

  @override
  String get tasksNoBoardsToChoose => 'No active boards';

  @override
  String get tasksNoDateSection => 'No date';

  @override
  String get tasksNoFilterMatches => 'No tasks match these filters';

  @override
  String get tasksNoListsToChoose => 'No lists for new tasks';

  @override
  String get tasksSnooze => 'Snooze';

  @override
  String get tasksSubtasks => 'Subtasks';

  @override
  String get tasksTodaySection => 'Today';

  @override
  String get tasksUndo => 'Undo';

  @override
  String get tasksAllCaughtUp => 'You\'re all caught up!';

  @override
  String get tasksAllCaughtUpSubtitle => 'No pending tasks right now';

  @override
  String get tasksCompleteByEndOfDay => 'Complete by end of day';

  @override
  String get tasksCompleted => 'Completed';

  @override
  String tasksCompletedCount(int count) {
    return '$count completed';
  }

  @override
  String get tasksCreate => 'Create task';

  @override
  String get tasksDueToday => 'Due today';

  @override
  String get tasksEmpty => 'No tasks yet';

  @override
  String get tasksGoodAfternoon => 'Good afternoon';

  @override
  String get tasksGoodEvening => 'Good evening';

  @override
  String get tasksGoodMorning => 'Good morning';

  @override
  String get tasksGoodNight => 'Good night';

  @override
  String get tasksLoadError => 'Couldn\'t load tasks right now';

  @override
  String get tasksOverdue => 'Overdue';

  @override
  String get tasksPlanAhead => 'Plan ahead';

  @override
  String get tasksPriorityHigh => 'High';

  @override
  String get tasksPriorityLow => 'Low';

  @override
  String get tasksPriorityMedium => 'Medium';

  @override
  String get tasksPriorityNone => 'None';

  @override
  String get tasksPriorityUrgent => 'Urgent';

  @override
  String get tasksRequiresAttention => 'Requires attention';

  @override
  String get tasksTitle => 'Tasks';

  @override
  String get tasksUntitled => 'Untitled task';

  @override
  String get tasksUpcoming => 'Upcoming';

  @override
  String get timerActiveUsers => 'Active users';

  @override
  String get timerActivityHeatmap => 'Activity';

  @override
  String get timerAddCategory => 'Add category';

  @override
  String get timerAddMissedEntry => 'Add missed entry';

  @override
  String get timerAdvanced => 'Advanced';

  @override
  String timerAllEditsRequireApproval(String date) {
    return 'All time edits must be submitted as requests for approval. This session is from $date.';
  }

  @override
  String get timerApprove => 'Approve';

  @override
  String timerAttachmentCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count attachments',
      one: '1 attachment',
      zero: 'No attachments',
    );
    return '$_temp0';
  }

  @override
  String get timerAutoStartBreaks => 'Auto-start breaks';

  @override
  String get timerAutoStartFocus => 'Auto-start focus';

  @override
  String get timerCategory => 'Category';

  @override
  String get timerCategoryColor => 'Color';

  @override
  String get timerCategoryColorLime => 'Lime';

  @override
  String get timerCategoryColorNone => 'None';

  @override
  String get timerCategoryColorRose => 'Rose';

  @override
  String get timerCategoryColorSky => 'Sky';

  @override
  String get timerCategoryColorTeal => 'Teal';

  @override
  String get timerCategoryCreateInProgress => 'Creating category...';

  @override
  String get timerCategoryCreateSuccess => 'Category created';

  @override
  String get timerCategoryDescription => 'Description';

  @override
  String get timerCategoryName => 'Category name';

  @override
  String get timerCreateCategory => 'Create category';

  @override
  String timerDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count days',
      one: '$count day',
    );
    return '$_temp0';
  }

  @override
  String get timerDeleteConfirm => 'Delete this session?';

  @override
  String get timerDeleteSession => 'Delete session';

  @override
  String get timerDescription => 'Description';

  @override
  String get timerDiscardSession => 'Discard session';

  @override
  String get timerDuration => 'Duration';

  @override
  String get timerEditSession => 'Edit session';

  @override
  String get timerEndTime => 'End time';

  @override
  String get timerFocusTime => 'Focus time';

  @override
  String get timerGoalsActive => 'Active';

  @override
  String timerGoalsActiveCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '# active goals',
      one: '# active goal',
    );
    return '$_temp0';
  }

  @override
  String get timerGoalsActiveLabel => 'Goal is active';

  @override
  String get timerGoalsAdd => 'Add goal';

  @override
  String get timerGoalsCategory => 'Category';

  @override
  String get timerGoalsCreate => 'Create goal';

  @override
  String get timerGoalsCreateSuccess => 'Goal created';

  @override
  String get timerGoalsCreateTitle => 'Create goal';

  @override
  String get timerGoalsDailyMinutes => 'Daily target (minutes)';

  @override
  String get timerGoalsDailyProgress => 'Daily progress';

  @override
  String get timerGoalsDailyTarget => 'Daily target';

  @override
  String get timerGoalsDailyValidation => 'Daily target must be greater than 0.';

  @override
  String get timerGoalsDelete => 'Delete';

  @override
  String get timerGoalsDeleteDescription => 'This action cannot be undone.';

  @override
  String get timerGoalsDeleteSuccess => 'Goal deleted';

  @override
  String get timerGoalsDeleteTitle => 'Delete goal?';

  @override
  String get timerGoalsEdit => 'Edit';

  @override
  String get timerGoalsEditTitle => 'Edit goal';

  @override
  String get timerGoalsEmptyDescription => 'Create your first goal to measure daily and weekly progress.';

  @override
  String get timerGoalsEmptyTitle => 'No goals yet';

  @override
  String get timerGoalsGeneral => 'General';

  @override
  String get timerGoalsInactive => 'Inactive';

  @override
  String get timerGoalsOperationFailed => 'Could not save your goal changes.';

  @override
  String get timerGoalsSave => 'Save goal';

  @override
  String get timerGoalsSubtitle => 'Track your daily and weekly focus targets';

  @override
  String get timerGoalsTitle => 'Goals';

  @override
  String get timerGoalsUpdateSuccess => 'Goal updated';

  @override
  String get timerGoalsWeeklyMinutesOptional => 'Weekly target (minutes, optional)';

  @override
  String get timerGoalsWeeklyProgress => 'Weekly progress';

  @override
  String get timerGoalsWeeklyTarget => 'Weekly target';

  @override
  String get timerGoalsWeeklyValidation => 'Weekly target must be greater than 0.';

  @override
  String timerHeatmapActiveDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count active days',
      one: '$count active day',
    );
    return '$_temp0';
  }

  @override
  String get timerHeatmapActiveDaysLabel => 'Active days';

  @override
  String get timerHeatmapFri => 'Fr';

  @override
  String get timerHeatmapLegendLess => 'Less';

  @override
  String get timerHeatmapLegendMore => 'More';

  @override
  String get timerHeatmapLessThanMinute => '<1m';

  @override
  String get timerHeatmapMon => 'Mo';

  @override
  String timerHeatmapMonthCompact(int month) {
    return '$month';
  }

  @override
  String timerHeatmapMonthNarrowColumn(int month) {
    return '$month';
  }

  @override
  String get timerHeatmapNoActivityYet => 'No activity yet';

  @override
  String get timerHeatmapSat => 'Sa';

  @override
  String timerHeatmapSessions(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count sessions',
      one: '$count session',
    );
    return '$_temp0';
  }

  @override
  String get timerHeatmapSessionsLabel => 'Sessions';

  @override
  String get timerHeatmapStartTracking => 'Start tracking to build your activity pattern';

  @override
  String get timerHeatmapSun => 'Su';

  @override
  String get timerHeatmapThu => 'Th';

  @override
  String get timerHeatmapTotal => 'Total';

  @override
  String timerHeatmapTrackedThisYear(String duration) {
    return 'Tracked $duration this year';
  }

  @override
  String get timerHeatmapTue => 'Tu';

  @override
  String get timerHeatmapViewCalendarOnly => 'Calendar';

  @override
  String get timerHeatmapViewCompactCards => 'Cards';

  @override
  String get timerHeatmapViewHybrid => 'Hybrid';

  @override
  String get timerHeatmapViewOriginal => 'Original';

  @override
  String get timerHeatmapViewTitle => 'View';

  @override
  String get timerHeatmapWed => 'We';

  @override
  String get timerHeatmapYearPattern => 'Activity Pattern';

  @override
  String get timerHistory => 'History';

  @override
  String get timerHistoryEndOfList => 'You reached the end of the list';

  @override
  String get timerHistoryLoadMore => 'Load more';

  @override
  String get timerHistoryNoSessionsForPeriod => 'No sessions for this period';

  @override
  String get timerHistoryOverview => 'Period overview';

  @override
  String get timerHistoryPickerCurrent => 'Current';

  @override
  String get timerHistoryPickerYearTitle => 'Year';

  @override
  String get timerHistoryTotalTime => 'Total time';

  @override
  String get timerHourUnitShort => 'h';

  @override
  String get timerInfoRequired => 'Info (required)';

  @override
  String get timerInvalidDuration => 'Invalid duration';

  @override
  String get timerLinkTask => 'Task';

  @override
  String get timerLongBreak => 'Long break';

  @override
  String get timerManagementTitle => 'Manage';

  @override
  String get timerMinuteUnitShort => 'm';

  @override
  String get timerMissedEntrySavedContent => 'Your missed time entry was added successfully.';

  @override
  String get timerMissedEntrySavedTitle => 'Entry saved';

  @override
  String get timerNoCategory => 'No category';

  @override
  String get timerNoSessions => 'No sessions yet';

  @override
  String get timerPause => 'Pause';

  @override
  String get timerPaused => 'Paused';

  @override
  String get timerPomodoro => 'Pomodoro';

  @override
  String get timerPomodoroBreakDoneBody => 'Ready for the next focus?';

  @override
  String get timerPomodoroBreakDoneTitle => 'Break over';

  @override
  String timerPomodoroCycle(int current, int total) {
    return 'Focus $current of $total';
  }

  @override
  String get timerPomodoroFocusDoneBody => 'Time for a break.';

  @override
  String get timerPomodoroFocusDoneTitle => 'Focus done';

  @override
  String get timerPomodoroOrphanedSession => 'Focus couldn\'t start, and a timer it created may still be running. Check the Timer page.';

  @override
  String get timerPomodoroOtherRunning => 'Another timer is running. Stop it on the Timer page to continue this focus.';

  @override
  String timerPomodoroRemaining(String minutes, String seconds) {
    return '$minutes:$seconds left';
  }

  @override
  String get timerPomodoroSettings => 'Pomodoro settings';

  @override
  String get timerPomodoroSettingsDescription => 'Tune focus sessions, breaks, and the automation between them.';

  @override
  String get timerPomodoroSkip => 'Skip';

  @override
  String get timerPomodoroStart => 'Start focus';

  @override
  String timerPomodoroSummary(int focus, int rest) {
    return '$focus min focus · $rest min break';
  }

  @override
  String get timerProofOfWorkRequired => 'At least one proof image is required.';

  @override
  String get timerReasonOptional => 'Reason (optional)';

  @override
  String get timerRecentSessions => 'Recent sessions';

  @override
  String get timerReject => 'Reject';

  @override
  String get timerRequestActivity => 'Activity';

  @override
  String get timerRequestActivityActionCommentAdded => 'added comment';

  @override
  String get timerRequestActivityActionCommentDeleted => 'deleted comment';

  @override
  String get timerRequestActivityActionCommentUpdated => 'updated comment';

  @override
  String get timerRequestActivityActionContentUpdated => 'updated content';

  @override
  String get timerRequestActivityActionCreated => 'created';

  @override
  String get timerRequestActivityActionStatusChanged => 'changed status';

  @override
  String get timerRequestActivityCommentAdded => 'added a comment';

  @override
  String get timerRequestActivityCommentDeleted => 'deleted a comment';

  @override
  String get timerRequestActivityCommentUpdated => 'updated a comment';

  @override
  String get timerRequestActivityContentUpdated => 'updated request content';

  @override
  String get timerRequestActivityCreated => 'created this request';

  @override
  String get timerRequestActivityFeedbackLabel => 'Feedback';

  @override
  String get timerRequestActivityFieldDescription => 'Description';

  @override
  String get timerRequestActivityFieldEndTime => 'End time';

  @override
  String get timerRequestActivityFieldStartTime => 'Start time';

  @override
  String get timerRequestActivityFieldTitle => 'Title';

  @override
  String get timerRequestActivityItemsPerPage => 'Items per page';

  @override
  String timerRequestActivityPageInfo(int current, int total) {
    return 'Page $current of $total';
  }

  @override
  String get timerRequestActivityStatusChanged => 'changed the request status';

  @override
  String get timerRequestActivityTitleLabel => 'Title';

  @override
  String get timerRequestActivityUnknownUser => 'Unknown user';

  @override
  String get timerRequestActivityUpdated => 'updated this request';

  @override
  String get timerRequestAddComment => 'Add a comment...';

  @override
  String get timerRequestAddImage => 'Add image';

  @override
  String get timerRequestApproved => 'Approved';

  @override
  String timerRequestApprovedByAt(String name, String date) {
    return 'Approved by $name on $date';
  }

  @override
  String get timerRequestCancelEditComment => 'Cancel';

  @override
  String get timerRequestComments => 'Comments';

  @override
  String get timerRequestDeleteComment => 'Delete comment';

  @override
  String get timerRequestDeleteCommentConfirm => 'Delete this comment?';

  @override
  String get timerRequestDescription => 'Description';

  @override
  String get timerRequestDescriptionOptional => 'Description (optional)';

  @override
  String get timerRequestEdit => 'Edit';

  @override
  String get timerRequestEditRequest => 'Edit request';

  @override
  String get timerRequestInfo => 'Request info';

  @override
  String timerRequestInfoRequestedBy(String name) {
    return 'Info requested by $name';
  }

  @override
  String get timerRequestLastModifiedBy => 'Last modified by';

  @override
  String get timerRequestNeedsInfo => 'Needs info';

  @override
  String get timerRequestNeedsInfoReason => 'Requested Information';

  @override
  String get timerRequestNoActivity => 'No activity yet';

  @override
  String get timerRequestNoComments => 'No comments yet';

  @override
  String get timerRequestPending => 'Pending';

  @override
  String get timerRequestPostComment => 'Post';

  @override
  String timerRequestProofImagesCount(int current, int max) {
    return 'Images: $current/$max';
  }

  @override
  String get timerRequestRejected => 'Rejected';

  @override
  String timerRequestRejectedByAt(String name, String date) {
    return 'Rejected by $name on $date';
  }

  @override
  String get timerRequestRejectionReason => 'Rejection reason';

  @override
  String get timerRequestResubmit => 'Resubmit request';

  @override
  String get timerRequestRevertToApproved => 'Revert to Approved';

  @override
  String get timerRequestRevertToRejected => 'Revert to Rejected';

  @override
  String get timerRequestSubmittedContent => 'Your time entry has been submitted for approval.';

  @override
  String get timerRequestSubmittedTitle => 'Request sent';

  @override
  String get timerRequestUpdated => 'Request updated';

  @override
  String get timerRequestsFilterAllStatuses => 'All';

  @override
  String get timerRequestsFilterAllUsers => 'All users';

  @override
  String get timerRequestsFilterApply => 'Apply filters';

  @override
  String get timerRequestsFilterClear => 'Clear filters';

  @override
  String get timerRequestsFilterStatusLabel => 'Status';

  @override
  String get timerRequestsFilterTitle => 'Filter requests';

  @override
  String get timerRequestsFilterUserLabel => 'User';

  @override
  String get timerRequestsOpenFailed => 'Couldn\'t open this request right now.';

  @override
  String get timerRequestsStatusChangeGracePeriodHelp => 'Set how many minutes approvers can revert a request between Approved and Rejected in either direction. Set to 0 to disable both actions.';

  @override
  String get timerRequestsStatusChangeGracePeriodInvalid => 'Enter a whole number greater than or equal to 0 for status revert grace period.';

  @override
  String get timerRequestsStatusChangeGracePeriodLabel => 'Approved/rejected status change grace period (minutes)';

  @override
  String get timerRequestsThresholdDescription => 'Choose when missed entries should require approval.';

  @override
  String get timerRequestsThresholdHelp => 'Entries older than this number of days must be submitted for approval.';

  @override
  String get timerRequestsThresholdInvalid => 'Enter a whole number greater than or equal to 0.';

  @override
  String get timerRequestsThresholdLabel => 'Threshold (days)';

  @override
  String get timerRequestsThresholdNoApproval => 'No approval needed';

  @override
  String get timerRequestsThresholdNoApprovalHint => 'Missed entries can be added directly without sending a request.';

  @override
  String get timerRequestsThresholdTitle => 'Request threshold settings';

  @override
  String get timerRequestsThresholdUpdated => 'Request threshold updated.';

  @override
  String get timerRequestsTitle => 'Requests';

  @override
  String get timerResume => 'Resume';

  @override
  String get timerRunning => 'Running';

  @override
  String get timerRunningSessionNoDetails => 'No category or task linked';

  @override
  String get timerRunningSessionNoTitle => 'Untitled session';

  @override
  String get timerSave => 'Save';

  @override
  String get timerSearchSessions => 'Search sessions...';

  @override
  String get timerSeeAll => 'See all';

  @override
  String get timerSelectCategory => 'Select category';

  @override
  String get timerSessionDeleted => 'Session deleted';

  @override
  String get timerSessionDescription => 'Description';

  @override
  String get timerSessionExceeded => 'Session exceeds threshold';

  @override
  String get timerSessionExceededDescription => 'This session is older than your workspace threshold. You can discard it or submit it as a request for approval.';

  @override
  String get timerSessionPauseSuccess => 'Session paused successfully.';

  @override
  String get timerSessionResumeSuccess => 'Session resumed successfully.';

  @override
  String get timerSessionStopSuccess => 'Session stopped successfully.';

  @override
  String get timerSessionTitle => 'Session title';

  @override
  String get timerSessionUpdated => 'Session updated';

  @override
  String get timerSessionsUntilLong => 'Sessions until long break';

  @override
  String get timerShortBreak => 'Short break';

  @override
  String get timerStart => 'Start';

  @override
  String get timerStartTime => 'Start time';

  @override
  String get timerStatsPersonal => 'Personal';

  @override
  String get timerStatsTitle => 'Statistics';

  @override
  String get timerStatsWorkspace => 'Workspace';

  @override
  String get timerStop => 'Stop';

  @override
  String get timerStopped => 'Stopped';

  @override
  String get timerStreak => 'Streak';

  @override
  String get timerSubmitAsRequest => 'Submit as request';

  @override
  String get timerSubmitForApproval => 'Submit for approval';

  @override
  String get timerSubmitInfo => 'Submit info';

  @override
  String get timerTaskIdPlaceholder => 'Select a task';

  @override
  String get timerTaskPickerAllTasks => 'All tasks';

  @override
  String get timerTaskPickerAssignedToMe => 'Assigned to me';

  @override
  String timerTaskPickerAssignees(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count assignees',
      one: '$count assignee',
      zero: 'No assignees',
    );
    return '$_temp0';
  }

  @override
  String get timerTaskPickerNoMatchingTasks => 'No matching tasks';

  @override
  String get timerTaskPickerNoTask => 'No linked task';

  @override
  String timerTaskPickerResultCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tasks',
      one: '$count task',
      zero: 'No tasks',
    );
    return '$_temp0';
  }

  @override
  String get timerTaskPickerSearch => 'Search tasks';

  @override
  String get timerThisMonth => 'This month';

  @override
  String get timerThisWeek => 'This week';

  @override
  String timerThresholdWarning(int days) {
    String _temp0 = intl.Intl.pluralLogic(
      days,
      locale: localeName,
      other: '$days days',
      one: '1 day',
    );
    return 'Entries older than $_temp0 require approval. Add at least one proof image before submitting.';
  }

  @override
  String get timerThresholdWarningAll => 'All missed entries in this workspace require approval. Add at least one proof image before submitting.';

  @override
  String get timerTimeEditingRestricted => 'Time Editing Restricted';

  @override
  String get timerTitle => 'Timer';

  @override
  String get timerOfflineUnavailable => 'Not available offline';

  @override
  String get timerToday => 'Today';

  @override
  String get timerTotalSessions => 'Total sessions';

  @override
  String get timerUnknownDate => 'Unknown date';

  @override
  String get timerViewSessionDetails => 'Session details';

  @override
  String get timerWorkSession => 'Work session';

  @override
  String get voiceAttach => 'Attach recording';

  @override
  String get voiceMessage => 'Voice message';

  @override
  String get voicePause => 'Pause recording';

  @override
  String get voicePaused => 'Recording paused';

  @override
  String get voicePermission => 'Allow microphone access to record.';

  @override
  String get voicePreview => 'Preview recording';

  @override
  String get voiceRecord => 'Record';

  @override
  String get voiceRecording => 'Recording audio';

  @override
  String get voiceRecordingError => 'Could not record audio. Please try again.';

  @override
  String get voiceResume => 'Resume recording';

  @override
  String get voiceRetake => 'Record again';

  @override
  String get voiceSendNow => 'Send now';

  @override
  String get voiceStop => 'Stop';

  @override
  String get workspaceAllHidden => 'Your workspaces are hidden. Restore one to continue.';

  @override
  String get workspaceAvatarPickerDescription => 'Choose where to pick your new workspace avatar image from.';

  @override
  String get workspaceCreateCancel => 'Cancel';

  @override
  String get workspaceCreateDescription => 'Create a fresh space for projects, habits, finance, and more.';

  @override
  String get workspaceCreateError => 'Failed to create workspace';

  @override
  String workspaceCreateLimitInfo(int current, int limit) {
    return '$current of $limit workspaces used';
  }

  @override
  String get workspaceCreateLimitReached => 'You have reached the workspace limit';

  @override
  String get workspaceCreateNameHint => 'Workspace name';

  @override
  String get workspaceCreateNameRequired => 'Workspace name is required';

  @override
  String get workspaceCreateNew => 'New';

  @override
  String get workspaceCreatePrompt => 'Create your first workspace to get started';

  @override
  String get workspaceCreateSubmit => 'Create workspace';

  @override
  String get workspaceCreateSuccess => 'Workspace created.';

  @override
  String get workspaceCreateSuccessAvatarWarning => 'Workspace created, but profile picture failed to upload.';

  @override
  String get workspaceCreateTitle => 'Create workspace';

  @override
  String get workspaceCurrentBadge => 'Current';

  @override
  String get workspaceDefaultBadge => 'Default';

  @override
  String get workspaceDefaultPickerTitle => 'Default workspace';

  @override
  String get workspaceHiddenDescription => 'Only you can see this list. Hiding does not change membership or notifications.';

  @override
  String get workspaceHiddenEmpty => 'No Hidden workspaces';

  @override
  String get workspaceHiddenLoadError => 'Workspace visibility preferences are unavailable. Saved hidden choices are kept.';

  @override
  String get workspaceManageTitle => 'Manage workspaces';

  @override
  String get workspaceVisibleTitle => 'Visible workspaces';

  @override
  String get workspaceHiddenCurrentToast => 'Workspace hidden. Switched to another visible workspace.';

  @override
  String get workspaceHiddenLastToast => 'All workspaces are hidden. Show a workspace to continue.';

  @override
  String get workspaceHiddenTitle => 'Hidden workspaces';

  @override
  String get workspaceHiddenUpdateError => 'Unable to save this change. Try again when connected.';

  @override
  String get workspaceHideAction => 'Hide';

  @override
  String get workspacePersonalBadge => 'Personal';

  @override
  String get workspacePersonalSection => 'Personal';

  @override
  String get workspacePickerClose => 'Close workspace picker';

  @override
  String get workspacePickerSearchHint => 'Search workspaces';

  @override
  String get workspacePickerTitle => 'Workspaces';

  @override
  String get workspaceRestoreAction => 'Restore';

  @override
  String get workspaceSelectEmpty => 'No workspaces found';

  @override
  String get workspaceSelectError => 'Failed to switch workspace';

  @override
  String get workspaceSelectTitle => 'Select workspace';

  @override
  String get workspaceSystemBadge => 'System';

  @override
  String get workspaceSystemSection => 'Internal';

  @override
  String get workspaceTeamSection => 'Team workspaces';

  @override
  String get commonCopyDiagnostics => 'Copy debug information';

  @override
  String get profileMediaInvalidImage => 'Choose a valid JPEG, PNG, WebP or GIF within the image limits.';

  @override
  String get profileMediaImageTooLarge => 'The image is too large. Choose a smaller image.';

  @override
  String get profileMediaNotAuthorized => 'This upload is not authorized. Check your account and permissions before trying again.';

  @override
  String get profileMediaConflict => 'Your profile changed during the upload. Select the image again.';

  @override
  String get profileMediaRateLimit => 'The upload limit was reached. Wait before selecting the image again.';

  @override
  String profileMediaRateLimitWait(int seconds) {
    return 'The upload limit was reached. Wait $seconds seconds before trying again.';
  }

  @override
  String get profileMediaUnavailable => 'Uploading is temporarily unavailable. Try a fresh selection later.';

  @override
  String get profileMediaInvalidReceipt => 'The upload could not be confirmed. Select the image again; it has not been accepted as complete.';

  @override
  String get profileMediaFileUnavailable => 'The selected image is no longer available. Select another image.';

  @override
  String get profileMediaRecoveryTitle => 'Profile image could not be updated';

  @override
  String get profileMediaSelectAgain => 'Select image again';

  @override
  String get profileMediaDismiss => 'Dismiss';

  @override
  String get calendarTimelineZoom => 'Timeline zoom';

  @override
  String get calendarZoomIn => 'Zoom in';

  @override
  String get calendarZoomOut => 'Zoom out';

  @override
  String get calendarZoomReset => 'Reset';

  @override
  String get settingsLinkBrowser => 'Open links in';

  @override
  String get settingsLinkBrowserDescription => 'Choose a browser for web links. Sign-in and app update links keep their required behavior.';

  @override
  String get settingsLinkBrowserBuiltIn => 'Built-in browser';

  @override
  String get settingsLinkBrowserExternal => 'Default browser';

  @override
  String get settingsLinkBrowserError => 'Could not load or save browser preference. Tap to retry.';

  @override
  String get settingsLinkOpenError => 'Could not open this link. Please try again.';

  @override
  String get assistantPersonalityTitle => 'Personality';

  @override
  String get assistantPersonalityName => 'Assistant name';

  @override
  String get assistantPersonalityNameRequired => 'Enter an assistant name';

  @override
  String get assistantPersonalityTone => 'Tone';

  @override
  String get assistantPersonalityVerbosity => 'Response length';

  @override
  String get assistantPersonalityDescription => 'Personality';

  @override
  String get assistantPersonalityBoundaries => 'Boundaries';

  @override
  String get assistantPersonalityBalanced => 'Balanced';

  @override
  String get assistantPersonalityWarm => 'Warm';

  @override
  String get assistantPersonalityFriendly => 'Friendly';

  @override
  String get assistantPersonalityCasual => 'Casual';

  @override
  String get assistantPersonalityFormal => 'Formal';

  @override
  String get assistantPersonalityPlayful => 'Playful';

  @override
  String get assistantPersonalityProfessional => 'Professional';

  @override
  String get assistantPersonalityThorough => 'Thorough';

  @override
  String get assistantPersonalityConcise => 'Concise';

  @override
  String get assistantPersonalityBrief => 'Brief';

  @override
  String get assistantPersonalityDetailed => 'Detailed';

  @override
  String get assistantMemoryTitle => 'Memory';

  @override
  String get assistantMemoryCollection => 'Collect memories';

  @override
  String get assistantMemoryWorkspaceScope => 'Your memory in this workspace';

  @override
  String get assistantMemoryProductDisabled => 'Mira collection is disabled in product settings.';

  @override
  String get assistantMemoryEmpty => 'No saved memories';

  @override
  String get assistantMemoryDeleteTitle => 'Delete memory?';

  @override
  String get assistantMemoryDeleteDescription => 'Remove this saved memory from your workspace memory.';

  @override
  String get assistantMemoryExport => 'Export memories';

  @override
  String get assistantPersonalSettingsError => 'Could not complete this change. Try again.';

  @override
  String get assistantRenameLabel => 'Assistant name';

  @override
  String get assistantRenameError => 'Could not update the name. Your draft is kept; try again.';

  @override
  String get assistantSettingsRefreshFailed => 'Settings were saved, but could not be refreshed here. Reopen assistant settings to try again.';

  @override
  String get assistantMemoryEditTitle => 'Edit memory';

  @override
  String get assistantMemoryEditText => 'Memory';

  @override
  String get assistantMemoryLatest => 'Current saved version';

  @override
  String get assistantMemoryEditConflict => 'This memory changed. Review the latest version before saving your changes.';

  @override
  String get assistantMemoryEditDenied => 'You no longer have access to this memory.';

  @override
  String get assistantMemoryEditMissing => 'This memory is no longer available.';

  @override
  String get assistantMemoryEditAuditWarning => 'Your changes are saved, but the activity record could not be confirmed. Do not save them again.';

  @override
  String get assistantMemoryReviewLatest => 'Review latest version';

  @override
  String get assistantMemorySaveChanges => 'Save my changes';

  @override
  String get notificationsReadCleanupUnavailable => 'Marked as read. Some system alerts couldn\'t be cleared.';

  @override
  String get notificationsReadRefreshUnavailable => 'Couldn\'t refresh. Pull to retry.';

  @override
  String get notificationsReadError => 'Couldn\'t mark as read. Try again.';

  @override
  String get notesLocalAiTitle => 'Summarize on device';

  @override
  String get notesLocalAiDescription => 'Use an installed model for a short local summary. Review before adding to your note. No note text is sent to an AI service.';

  @override
  String get notesLocalAiModel => 'Installed model';

  @override
  String get notesLocalAiMissingModel => 'Install or import this model in Mira settings first.';

  @override
  String get notesLocalAiUnsupported => 'Local inference is unavailable on this device.';

  @override
  String get notesLocalAiInput => 'Choose a nonempty note with at most 5,000 characters.';

  @override
  String get notesLocalAiEngine => 'Could not generate a local summary. No remote service was used.';

  @override
  String get notesLocalAiSaveError => 'Could not confirm adding the summary. Check your note before saving again.';

  @override
  String get notesLocalAiStop => 'Stop';

  @override
  String get notesLocalAiGenerate => 'Generate locally';

  @override
  String get notesLocalAiAppend => 'Append summary';

  @override
  String get notesLocalAiDiscard => 'Discard preview';

  @override
  String get assistantNewChatConfirmationTitle => 'Check your chat history';

  @override
  String get assistantNewChatConfirmationDescription => 'The earlier conversation may already have been saved, but this app could not confirm it. Check your chat history before starting a new chat. Starting a new chat does not retry the earlier request and may create a separate conversation.';

  @override
  String get assistantNewChatInspectHistory => 'Check history';

  @override
  String get assistantNewChatConfirmCreation => 'Start a new chat';

  @override
  String get assistantCreationHoldBannerMessage => 'Your last chat may not have been saved. Starting a new chat does not retry it and may create a separate conversation.';

  @override
  String get assistantCreationHoldDismiss => 'Dismiss';

  @override
  String get assistantNewChatResetDenied => 'A new chat was not started. Your draft is retained. Check your chat history before choosing another action.';

  @override
  String get assistantNewChatResetUncertain => 'The reset could not be confirmed. Your draft is retained. Check your chat history; the app will not retry automatically.';

  @override
  String get assistantNewChatResetStale => 'The conversation or draft changed. Your draft is retained. Check your chat history before starting another chat.';

  @override
  String get assistantNewChatResetCleanupFailed => 'The new chat reset was saved, but finishing this screen failed. Check your chat history; the reset will not be retried automatically.';

  @override
  String get assistantNewChatResetCommittedStale => 'The reset was saved for the earlier context, but this screen changed. Your draft is retained. Check your chat history; the app will not retry automatically.';

  @override
  String get assistantSettingsSelectionDenied => 'You cannot change these chat settings. Your previous settings and draft are retained.';

  @override
  String get assistantSettingsSelectionUnconfirmed => 'The chat settings could not be confirmed. Your draft is retained. Check the conversation settings before choosing again.';

  @override
  String assistantSettingInfo(String setting) {
    return 'About $setting';
  }

  @override
  String get assistantPreviewPlay => 'Play preview';

  @override
  String get assistantPreviewPause => 'Pause preview';

  @override
  String get feedbackTitle => 'Send feedback';

  @override
  String get feedbackSubject => 'Subject';

  @override
  String get feedbackDetails => 'Details';

  @override
  String get feedbackAttach => 'Attach screenshot';

  @override
  String get feedbackMediaSelected => 'Screenshot attached';

  @override
  String get feedbackRemoveMedia => 'Remove screenshot';

  @override
  String get feedbackMediaLimit => 'Choose one PNG, JPEG or WebP image up to 2 MB.';

  @override
  String get feedbackSend => 'Send feedback';

  @override
  String get feedbackSending => 'Sending…';

  @override
  String get feedbackSent => 'Feedback received. Your receipt:';

  @override
  String get feedbackFailure => 'Feedback could not be confirmed. Keep this screen and check your original receipt before trying again.';

  @override
  String get feedbackVerification => 'Complete the security check to send feedback.';

  @override
  String get feedbackLimited => 'The feedback limit has been reached. Try again later.';

  @override
  String get feedbackPending => 'An earlier submission is unconfirmed. Check its original receipt; a missing receipt does not confirm failure.';

  @override
  String get feedbackCheckReceipt => 'Check original receipt';

  @override
  String get feedbackRetry => 'Retry same submission';

  @override
  String get feedbackEditRejected => 'Edit rejected submission';

  @override
  String get feedbackSubjectRequired => 'Enter a subject of 1–160 characters.';

  @override
  String get feedbackDetailsRequired => 'Enter details of 1–8000 characters.';

  @override
  String get profileMediaNetworkError => 'Could not connect. Check your connection and try again.';

  @override
  String get profileMediaUploadExpired => 'The upload link expired or is invalid. Select the image again.';

  @override
  String get settingsNativeVerificationFailed => 'Could not verify this device. Check your connection and try again.';

  @override
  String get settingsTimezonePickerAll => 'All timezones';

  @override
  String get settingsTimezonePickerAutoPersonal => 'Uses the workspace timezone, or this device\'s when the workspace has none.';

  @override
  String get settingsTimezonePickerAutoWorkspace => 'Members without a personal timezone use their own device\'s.';

  @override
  String settingsTimezonePickerAutoResolved(String timezone) {
    return 'Currently $timezone.';
  }

  @override
  String get settingsTimezonePickerCurrent => 'Current';

  @override
  String settingsTimezonePickerEmpty(String query) {
    return 'No timezones match “$query”.';
  }

  @override
  String get settingsTimezonePickerSearchHint => 'Search city, region or GMT offset';

  @override
  String get settingsAppsGroup => 'Apps';

  @override
  String get settingsSearchPlaceholder => 'Search settings';

  @override
  String settingsSearchNoResults(String query) {
    return 'No settings match “$query”.';
  }

  @override
  String settingsSearchResults(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count results',
      one: '1 result',
    );
    return '$_temp0';
  }

  @override
  String get settingsAppOfflineData => 'Offline data';

  @override
  String get settingsAppOfflineDataDescription => 'Prepare and review what this device keeps offline';

  @override
  String get settingsAppWeekGroup => 'Week';

  @override
  String get settingsAppConnectionsGroup => 'Connected calendars';

  @override
  String get settingsAppPrivacyGroup => 'Privacy';

  @override
  String get settingsAppFocusGroup => 'Focus';

  @override
  String get settingsAppRequestsGroup => 'Requests';

  @override
  String settingsPomodoroSummary(int focus, int shortBreak) {
    return '$focus min focus · $shortBreak min break';
  }

  @override
  String settingsRequestThresholdSummary(int days) {
    String _temp0 = intl.Intl.pluralLogic(
      days,
      locale: localeName,
      other: 'Entries older than $days days need approval',
      one: 'Entries older than 1 day need approval',
      zero: 'Every missed entry needs approval',
    );
    return '$_temp0';
  }

  @override
  String settingsFirstDaySummary(String day) {
    return 'First day: $day';
  }

  @override
  String get settingsMailSummary => 'Mailboxes, reading and swipe actions';

  @override
  String get settingsAssistantSummary => 'Personality, memory and on-device models';

  @override
  String get settingsTimeZoneGroup => 'Time zone';

  @override
  String settingsAppSettingsFor(String app) {
    return '$app settings';
  }

  @override
  String get settingsApprovalThreshold => 'Approval threshold';

  @override
  String get settingsPomodoroTitle => 'Pomodoro';

  @override
  String get settingsRequireApproval => 'Require approval';

  @override
  String get settingsApprovalOlderThan => 'For entries older than';

  @override
  String get settingsDaysUnit => 'days';

  @override
  String get settingsStatusChangeWindow => 'Status change window';

  @override
  String get settingsFooterDevice => 'Saved on this device.';

  @override
  String get settingsFooterFirstDay => 'Saved to your account on every device. Auto uses the workspace default.';

  @override
  String get settingsFooterWorkspace => 'Applies to everyone in this workspace.';

  @override
  String get settingsFooterCalendarAccounts => 'Calendar accounts connected to this workspace.';

  @override
  String get settingsFooterOffline => 'Data kept on this device for offline use.';

  @override
  String get settingsFinanceAmountsShown => 'Amounts shown';

  @override
  String get settingsFinanceAmountsHidden => 'Amounts hidden';

  @override
  String get settingsSearchBrowserTerm => 'browser';

  @override
  String get profilePhoto => 'Photo';

  @override
  String get profileCoverBanner => 'Cover banner';

  @override
  String get profileMediaSet => 'Set';

  @override
  String get assistantSubmitSuccess => 'Submitted successfully';

  @override
  String get offlineDownloadsPaused => 'Downloads paused. Saved data is still available. We will retry in the background.';

  @override
  String get offlineDownloadsRetryLimit => 'Downloads are still unavailable. Try again later; saved data is still available.';

  @override
  String get mailSettingsReadOnly => 'Saved settings are read-only until access can be verified.';

  @override
  String get calendarSettingsError => 'Could not load or save calendar preferences. Retry when online.';

  @override
  String get assistantReactionCelebrate => 'Celebrate';

  @override
  String get assistantReactionInsightful => 'Insightful';

  @override
  String get assistantReactionLabel => 'Reaction';

  @override
  String get assistantReactionLike => 'Like';

  @override
  String get assistantReactionLove => 'Love';

  @override
  String get assistantReactionUnconfirmed => 'The reaction could not be confirmed. Refresh reactions to reconcile it safely.';

  @override
  String get assistantReactionUnavailable => 'Reactions are unavailable right now. Try again.';

  @override
  String get assistantRefreshReactions => 'Refresh reactions';

  @override
  String get assistantReplyMessageAction => 'Reply';

  @override
  String get assistantReplyUnavailable => 'Original message unavailable';

  @override
  String get assistantThemeAdvanced => 'Advanced';

  @override
  String get assistantThemeBackground => 'Background colors';

  @override
  String get assistantThemeBackgroundStyle => 'Background style';

  @override
  String get assistantThemeCustom => 'Custom';

  @override
  String get assistantThemeDeviceScope => 'For your Assistant chats on this device, across workspaces.';

  @override
  String get assistantThemeIntensity => 'Background intensity';

  @override
  String get assistantThemeLoading => 'Loading appearance…';

  @override
  String get assistantThemeMessages => 'Message colors';

  @override
  String get assistantThemeOmbre => 'Ombre';

  @override
  String get assistantThemePreset => 'Preset';

  @override
  String get assistantThemePreview => 'Chat appearance preview';

  @override
  String get assistantThemePreviewAssistant => 'Let’s make room for what matters.';

  @override
  String get assistantThemePreviewUser => 'Help me plan a focused day.';

  @override
  String get assistantThemeReset => 'Reset appearance';

  @override
  String get assistantThemeRetry => 'Retry';

  @override
  String get assistantThemeSaving => 'Saving appearance…';

  @override
  String get assistantThemeStorageError => 'Appearance could not be saved or loaded on this device.';

  @override
  String get assistantThemeText => 'Text colors';

  @override
  String get assistantThemeTitle => 'Chat appearance';

  @override
  String get assistantReplyPending => 'The earlier message is still unconfirmed. Clear this reply and retry the earlier message first.';

  @override
  String get assistantReplyLiveUnavailable => 'Replies are unavailable while Live is connected. End the call or cancel the reply before sending.';

  @override
  String get assistantReplyChangedBeforeSend => 'The reply changed before sending. Your draft was kept. Review it and send again.';

  @override
  String get assistantLiveSendRefused => 'Live did not accept this message. Your draft was kept. Check the connection before trying again.';

  @override
  String get assistantLiveSendUnknown => 'Live delivery is uncertain. Your draft was kept. Check the conversation before resending to avoid duplicates.';

  @override
  String get inputPlaceholderAddress => 'e.g. 12 Nguyen Hue, District 1';

  @override
  String get inputPlaceholderAssistantBoundaries => 'e.g. Ask before changing or deleting my data';

  @override
  String get inputPlaceholderAssistantMemory => 'e.g. Brief answers';

  @override
  String get inputPlaceholderAssistantName => 'e.g. Mira';

  @override
  String get inputPlaceholderAssistantPersonality => 'e.g. Patient, curious, and practical';

  @override
  String get inputPlaceholderAssistantTone => 'e.g. Warm and professional';

  @override
  String get inputPlaceholderAssistantVerbosity => 'e.g. Brief answers with key details';

  @override
  String get inputPlaceholderCmsCollectionDescription => 'Describe what this collection contains';

  @override
  String get inputPlaceholderCmsCollectionTitle => 'e.g. Product guides';

  @override
  String get inputPlaceholderCmsCollectionType => 'e.g. article';

  @override
  String get inputPlaceholderCmsEntryTitle => 'e.g. Getting started with your workspace';

  @override
  String get inputPlaceholderCmsSlug => 'e.g. getting-started';

  @override
  String get inputPlaceholderCmsSubtitle => 'Add a short line introducing this entry';

  @override
  String get inputPlaceholderCmsSummary => 'Summarize the main points for readers';

  @override
  String get inputPlaceholderComment => 'Write your comment here';

  @override
  String get inputPlaceholderCourseDescription => 'Describe what learners will achieve';

  @override
  String get inputPlaceholderCourseName => 'e.g. Everyday English';

  @override
  String get inputPlaceholderDate => 'Tap to choose a date';

  @override
  String get inputPlaceholderDays => 'e.g. 2';

  @override
  String get inputPlaceholderDisplayName => 'e.g. Linh';

  @override
  String get inputPlaceholderDocumentName => 'e.g. Weekly planning';

  @override
  String get inputPlaceholderEmailConfirmation => 'Enter the account email to confirm';

  @override
  String get inputPlaceholderFeedback => 'Describe what happened and what could improve';

  @override
  String get inputPlaceholderFieldKey => 'e.g. water_intake';

  @override
  String get inputPlaceholderFieldLabel => 'e.g. Water intake';

  @override
  String get inputPlaceholderFieldUnit => 'e.g. ml, km, or minutes';

  @override
  String get inputPlaceholderFlashcardBack => 'e.g. Paris';

  @override
  String get inputPlaceholderFlashcardFront => 'e.g. What is the capital of France?';

  @override
  String get inputPlaceholderFullName => 'e.g. Nguyen Minh Linh';

  @override
  String get inputPlaceholderHabitDescription => 'Describe how you will practice this habit';

  @override
  String get inputPlaceholderHabitName => 'e.g. Drink water';

  @override
  String get inputPlaceholderInventoryManufacturer => 'e.g. Acme';

  @override
  String get inputPlaceholderInventoryName => 'e.g. Office supplies';

  @override
  String get inputPlaceholderLinkText => 'e.g. Project handbook';

  @override
  String get inputPlaceholderLinkUrl => 'https://example.com';

  @override
  String get inputPlaceholderListingTitle => 'e.g. Handmade notebook';

  @override
  String get inputPlaceholderMailCalendarUrl => 'Paste a Google Calendar event link';

  @override
  String get inputPlaceholderMailDescription => 'Describe which messages belong here';

  @override
  String get inputPlaceholderMailDraftInstructions => 'e.g. Write a friendly follow-up about our meeting';

  @override
  String get inputPlaceholderMailLabelInstructions => 'e.g. Apply to invoices and payment receipts';

  @override
  String get inputPlaceholderMailName => 'e.g. Customer support';

  @override
  String get inputPlaceholderMailSubject => 'e.g. Follow-up on our meeting';

  @override
  String get inputPlaceholderMeetingName => 'e.g. Weekly team check-in';

  @override
  String get inputPlaceholderNote => 'Add details you want to remember';

  @override
  String get inputPlaceholderPassphrase => 'Enter at least 8 characters';

  @override
  String get inputPlaceholderPassphraseConfirmation => 'Enter the same passphrase again';

  @override
  String get inputPlaceholderPassphraseUnlock => 'Enter the passphrase for this note';

  @override
  String get inputPlaceholderPassword => 'Use 12–72 characters';

  @override
  String get inputPlaceholderPhone => 'e.g. +84 912 345 678';

  @override
  String get inputPlaceholderPin => 'Enter a 6-digit PIN';

  @override
  String get inputPlaceholderPinConfirmation => 'Enter the same 6-digit PIN again';

  @override
  String get inputPlaceholderPrice => 'e.g. 150000';

  @override
  String get inputPlaceholderQuantity => 'e.g. 10';

  @override
  String get inputPlaceholderQuizExplanation => 'Explain why this answer is correct or incorrect';

  @override
  String get inputPlaceholderQuizOption => 'e.g. Paris';

  @override
  String get inputPlaceholderQuizQuestion => 'e.g. What is the capital of France?';

  @override
  String get inputPlaceholderQuizSetName => 'e.g. World capitals';

  @override
  String get inputPlaceholderRejectionReason => 'Explain what needs to change';

  @override
  String get inputPlaceholderSaleTitle => 'e.g. Office supplies order';

  @override
  String get inputPlaceholderSharedMessage => 'Edit the message you want to share';

  @override
  String get inputPlaceholderStorefrontCurrency => 'e.g. VND';

  @override
  String get inputPlaceholderStorefrontDescription => 'Describe what customers can find here';

  @override
  String get inputPlaceholderStorefrontName => 'e.g. Linh’s stationery';

  @override
  String get inputPlaceholderStorefrontSearch => 'Search by storefront name';

  @override
  String get inputPlaceholderStorefrontSlug => 'e.g. linh-stationery';

  @override
  String get inputPlaceholderTableCell => 'Enter cell content';

  @override
  String get inputPlaceholderTargetValue => 'e.g. 2000';

  @override
  String get inputPlaceholderTimeDescription => 'Describe what you worked on';

  @override
  String get inputPlaceholderTimeTitle => 'e.g. Prepare project proposal';

  @override
  String get inputPlaceholderUpdate => 'Share progress, decisions, or next steps';

  @override
  String get inputPlaceholderUserId => 'Paste the user ID';

  @override
  String get inputPlaceholderUsername => 'e.g. minh_linh';

  @override
  String get inputPlaceholderWorkoutExercise => 'e.g. Squats';

  @override
  String get inputPlaceholderWorkoutReps => 'e.g. 12';

  @override
  String get inputPlaceholderWorkoutSets => 'e.g. 3';

  @override
  String get inputPlaceholderWorkoutWeight => 'e.g. 20';

  @override
  String get mailSenderNamePlaceholder => 'e.g. Alex Nguyen';

  @override
  String get mailSignaturePlaceholder => 'e.g. Best regards,\nAlex Nguyen\nProduct team';

  @override
  String get mailDraftInstructionsPlaceholder => 'e.g. Keep replies short and friendly. Sign off with my first name.';

  @override
  String get mailForwardToPlaceholder => 'name@example.com';

  @override
  String get feedbackSubjectPlaceholder => 'e.g. Calendar doesn\'t sync on Wi-Fi';

  @override
  String get feedbackDetailsPlaceholder => 'What happened, what you expected, and the steps to get there.';

  @override
  String settingsWorkspaceCountValue(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count workspaces',
      one: '1 workspace',
    );
    return '$_temp0';
  }

  @override
  String get offlineStoredOnDevice => 'Stored on this device';

  @override
  String get offlineStorageUsed => 'Storage used';

  @override
  String offlineQueuedChanges(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count changes waiting to sync',
      one: '1 change waiting to sync',
      zero: 'No changes waiting to sync',
    );
    return '$_temp0';
  }

  @override
  String offlineCollectionSummary(int items, String size, String time) {
    String _temp0 = intl.Intl.pluralLogic(
      items,
      locale: localeName,
      other: '$items items',
      one: '1 item',
    );
    return '$_temp0 · $size · Updated $time';
  }

  @override
  String get offlineManageData => 'Manage data';

  @override
  String get offlineEvictRowDescription => 'Frees space. Data downloads again when you are online.';

  @override
  String get offlineTechnicalDetails => 'Technical details';

  @override
  String get offlineWaitingWifi => 'Waiting for Wi-Fi';

  @override
  String offlineWaitingRetry(String time) {
    return 'Waiting to retry at $time';
  }

  @override
  String get offlineStatusPreparing => 'Preparing';

  @override
  String get offlineStatusReady => 'Ready offline';

  @override
  String get offlineStatusNeverSynced => 'Never synced';

  @override
  String offlineStatusLastSynced(String time) {
    return 'Last synced: $time';
  }

  @override
  String offlineStatusSummary(int ready, int total) {
    return '$ready of $total apps ready offline';
  }

  @override
  String get mailSettingsReadingGroup => 'Reading';

  @override
  String get mailSettingsComposeGroup => 'Sender and signature';

  @override
  String get mailSettingsAiGroup => 'AI drafts';

  @override
  String get mailSettingsDeliveryGroup => 'Delivery and routing';

  @override
  String get mailSettingsGroupPermissions => 'Group permissions';

  @override
  String get mailSettingsOrganizeGroup => 'Organize';

  @override
  String get mailSenderNameHelper => 'Recipients see this name next to your address.';

  @override
  String get mailSignatureHelper => 'Added to the end of new messages and replies.';

  @override
  String get mailAutoDraftDescription => 'Prepare reply drafts for you to review before sending.';

  @override
  String get mailDraftInstructions => 'Draft instructions';

  @override
  String get mailDraftInstructionsHelper => 'Tells the assistant how to write your reply drafts.';

  @override
  String get feedbackIntro => 'Tell us what works and what doesn\'t. Only the Tuturuuu team reads your feedback.';

  @override
  String get feedbackYourFeedback => 'Your feedback';

  @override
  String get feedbackDetailsHelper => 'Do not include passwords or other secrets.';

  @override
  String get feedbackScreenshotGroup => 'Screenshot (optional)';

  @override
  String get feedbackAttachDescription => 'PNG, JPEG or WebP, up to 2 MB';

  @override
  String workspacePickerCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count workspaces',
      one: '1 workspace',
    );
    return '$_temp0';
  }

  @override
  String get workspacePickerCreateDescription => 'Start a new space for a team or project';

  @override
  String get workspacePickerCurrentLabel => 'Current workspace';

  @override
  String get workspacePickerDefaultDescription => 'Opens first when you launch the app';

  @override
  String get workspacePickerEmptyMessage => 'Workspaces you create or are invited to appear here.';

  @override
  String get workspacePickerNoResultsMessage => 'Try another name or plan, or clear the search.';

  @override
  String get workspacePickerRootSection => 'Root workspace';

  @override
  String get workspacePickerTeamBadge => 'Team';

  @override
  String get workspacePickerTeamsSection => 'Teams';

  @override
  String get mastermindAccountFilter => 'Account';

  @override
  String get mastermindActivityEmpty => 'No recent activity';

  @override
  String get mastermindActivityFailed => 'Failed';

  @override
  String get mastermindActivityIdle => 'Idle';

  @override
  String get mastermindActivityRunning => 'Running';

  @override
  String get mastermindActivityTitle => 'Activity';

  @override
  String get mastermindActivityWaiting => 'Waiting';

  @override
  String get mastermindAgeBasis => 'Age basis';

  @override
  String mastermindAgeDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count days ago',
      one: '1 day ago',
    );
    return '$_temp0';
  }

  @override
  String mastermindAgeHours(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count h ago',
      one: '1 h ago',
    );
    return '$_temp0';
  }

  @override
  String mastermindAgeMinutes(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count min ago',
      one: '1 min ago',
      zero: 'just now',
    );
    return '$_temp0';
  }

  @override
  String get mastermindAllCaughtUp => 'You\'re all caught up';

  @override
  String get mastermindAllFilter => 'All';

  @override
  String get mastermindAppName => 'Mastermind';

  @override
  String get mastermindAreaCi => 'CI';

  @override
  String get mastermindAreaCost => 'Cost';

  @override
  String get mastermindAreaEducation => 'Education';

  @override
  String get mastermindAreaFinance => 'Finance';

  @override
  String get mastermindAreaHub => 'Hub';

  @override
  String get mastermindAreaInfra => 'Infrastructure';

  @override
  String get mastermindAreaLabel => 'Area';

  @override
  String get mastermindAreaMemory => 'Memory';

  @override
  String get mastermindAreaOrg => 'Organization';

  @override
  String get mastermindAreaPerf => 'Performance';

  @override
  String get mastermindAreaProduct => 'Product';

  @override
  String get mastermindAreaQuota => 'Quota';

  @override
  String get mastermindAreaRelease => 'Release';

  @override
  String get mastermindAreaTasks => 'Tasks';

  @override
  String get mastermindAreaUsers => 'Users';

  @override
  String get mastermindAreaUx => 'UX';

  @override
  String get mastermindBackToDecisions => 'Back to Decisions';

  @override
  String get mastermindBackToInbox => 'Back to Inbox';

  @override
  String get mastermindBackToInsights => 'Back to Insights';

  @override
  String get mastermindBacklogEmptyTitle => 'Backlog is clear';

  @override
  String get mastermindBacklogLabel => 'Backlog';

  @override
  String get mastermindBacklogNoMatches => 'No matching backlog items';

  @override
  String get mastermindBacklogSearchPlaceholder => 'Search backlog';

  @override
  String get mastermindBackToWork => 'Back to Work';

  @override
  String get mastermindBasisCheckinWorkflow => 'Check-in workflow';

  @override
  String get mastermindBasisGithubDeployment => 'GitHub deployment';

  @override
  String get mastermindBasisVercelDeployment => 'Vercel deployment';

  @override
  String get mastermindCategoryAuto => 'Automatic';

  @override
  String get mastermindCategoryDelegated => 'Delegated';

  @override
  String get mastermindCategoryLabel => 'Category';

  @override
  String get mastermindCategoryUser => 'You';

  @override
  String get mastermindChartBurn => 'Burn rate';

  @override
  String get mastermindChartCiJobs => 'CI jobs';

  @override
  String get mastermindChartCreditsBalance => 'Credit balance';

  @override
  String get mastermindChartCreditsBurn => 'Daily burn and target';

  @override
  String get mastermindChartCreditsVsTarget => 'Burn vs target';

  @override
  String get mastermindChartDeliveryModes => 'Delivery modes';

  @override
  String get mastermindChartFailures => 'Run failures';

  @override
  String get mastermindChartFleetCounts => 'Threads by role';

  @override
  String get mastermindChartFleetStates => 'Thread states';

  @override
  String get mastermindChartFleetTree => 'Fleet structure';

  @override
  String get mastermindChartGoneTitle => 'This chart is no longer in Mastermind';

  @override
  String get mastermindChartLatency => 'Result pickup time';

  @override
  String get mastermindChartMergeToLive => 'Merge to live';

  @override
  String get mastermindChartMessageFlow => 'Message flow';

  @override
  String get mastermindChartMessageHeatmap => 'Messages by hour';

  @override
  String get mastermindChartModelDuration => 'Median duration';

  @override
  String get mastermindChartModelRuns => 'Runs by model';

  @override
  String get mastermindChartModelSuccess => 'Success and rework';

  @override
  String get mastermindChartOpenPrs => 'Open pull requests';

  @override
  String get mastermindChartPendingRuns => 'Pending runs';

  @override
  String get mastermindChartProjection => 'Projected at reset';

  @override
  String get mastermindChartQueueDepth => 'Queue depth';

  @override
  String get mastermindChartSessionPerSuccess => 'Session use per success';

  @override
  String get mastermindChartSessionRemaining => 'Session budget left';

  @override
  String get mastermindChartShips => 'Production releases';

  @override
  String get mastermindChartTokensPerSuccess => 'Tokens per success';

  @override
  String get mastermindChartWeeklyRemaining => 'Weekly budget left';

  @override
  String get mastermindCi => 'CI';

  @override
  String get mastermindColumnChange7d => 'Change 7 d';

  @override
  String get mastermindColumnChildrenPerRoot => 'Children per root';

  @override
  String get mastermindColumnDay => 'Day';

  @override
  String get mastermindColumnDeeperPerRoot => 'Deeper per root';

  @override
  String get mastermindColumnDepth1 => 'Depth 1';

  @override
  String get mastermindColumnDepth2Plus => 'Depth 2+';

  @override
  String get mastermindColumnFindings => 'Findings';

  @override
  String get mastermindColumnHour => 'Hour';

  @override
  String get mastermindColumnMedian => 'Median';

  @override
  String get mastermindColumnMessages => 'Messages';

  @override
  String get mastermindColumnReceiver => 'Receiver';

  @override
  String get mastermindColumnRoots => 'Roots';

  @override
  String get mastermindColumnSender => 'Sender';

  @override
  String get mastermindColumnStatus => 'Status';

  @override
  String get mastermindColumnTime => 'Time';

  @override
  String get mastermindColumnTopLevel => 'Top level';

  @override
  String get mastermindColumnTotal => 'Total';

  @override
  String get mastermindCommit => 'Commit';

  @override
  String mastermindCouldntReadShowing(String time) {
    return 'Couldn\'t read the latest update · showing $time';
  }

  @override
  String mastermindCouldntRefreshShowing(String time) {
    return 'Couldn\'t refresh · showing $time';
  }

  @override
  String mastermindCountState(int count, String state) {
    return '$count $state';
  }

  @override
  String get mastermindCoverageComplete => 'Complete';

  @override
  String get mastermindCoverageMissing => 'No source';

  @override
  String get mastermindCoveragePartial => 'Partial data';

  @override
  String get mastermindCoverageStale => 'Stale';

  @override
  String get mastermindDataSourcesAction => 'Data sources';

  @override
  String get mastermindDecidedBy => 'Decided by';

  @override
  String get mastermindDecidedByMastermind => 'Mastermind';

  @override
  String mastermindDecidedByRole(String role) {
    return 'Role: $role';
  }

  @override
  String get mastermindDecidedByUser => 'You';

  @override
  String get mastermindDecidedOnLabel => 'Decided on';

  @override
  String get mastermindDecisionGoneTitle => 'This decision is no longer in Mastermind';

  @override
  String get mastermindDecisionUpdated => 'This decision was updated';

  @override
  String get mastermindDecisionsEmpty => 'No recent decisions';

  @override
  String get mastermindDecisionsJournalEmpty => 'No decisions recorded yet.';

  @override
  String get mastermindDecisionsNoMatches => 'No matching decisions';

  @override
  String get mastermindDecisionsSeeAll => 'See all decisions';

  @override
  String get mastermindDecisionsSegment => 'Decisions';

  @override
  String mastermindDecisionsSkipped(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count older decisions aren\'t included in this snapshot.',
      one: '1 older decision isn\'t included in this snapshot.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindDeploy => 'Deploy';

  @override
  String mastermindDeployCiLine(String deploy, String ci) {
    return 'Deploy $deploy · CI $ci';
  }

  @override
  String get mastermindDeployError => 'error';

  @override
  String get mastermindDeployFailedFact => 'Deploy failed';

  @override
  String get mastermindDeployFailure => 'failure';

  @override
  String get mastermindDeployInProgress => 'in progress';

  @override
  String get mastermindDeployInactive => 'inactive';

  @override
  String get mastermindDeployPending => 'pending';

  @override
  String get mastermindDeployQueued => 'queued';

  @override
  String get mastermindDeploySuccess => 'success';

  @override
  String mastermindDurationDays(int count) {
    return '$count d';
  }

  @override
  String mastermindDurationHours(int count) {
    return '$count h';
  }

  @override
  String mastermindDurationMinutes(int count) {
    return '$count min';
  }

  @override
  String get mastermindEffortFilter => 'Effort';

  @override
  String get mastermindEnvProduction => 'Production';

  @override
  String get mastermindEnvStaging => 'Staging';

  @override
  String get mastermindEnvironmentsTitle => 'Environments';

  @override
  String get mastermindEventBacklog => 'Backlog';

  @override
  String get mastermindEventDecision => 'Decision';

  @override
  String get mastermindEventEnvironment => 'Environment';

  @override
  String get mastermindEventLane => 'Lane';

  @override
  String get mastermindEventNeedsYou => 'Needs you';

  @override
  String get mastermindEventProduct => 'Release';

  @override
  String get mastermindEventQuota => 'Quota';

  @override
  String get mastermindEventReceipt => 'Receipt';

  @override
  String get mastermindEvidence => 'Evidence';

  @override
  String get mastermindFilterAll => 'All';

  @override
  String get mastermindFilterButton => 'Filter';

  @override
  String get mastermindFilterOther => 'Other';

  @override
  String get mastermindFilterRunning => 'Running';

  @override
  String get mastermindFilterWaiting => 'Waiting';

  @override
  String mastermindFloor(String value) {
    return 'Floor $value';
  }

  @override
  String get mastermindForbiddenMessage => 'Ask a Mastermind owner for access.';

  @override
  String get mastermindForbiddenTitle => 'This account isn\'t allowed to view Mastermind';

  @override
  String mastermindForecastEmptyAt(String dateTime) {
    return 'Projected empty $dateTime';
  }

  @override
  String get mastermindForecastNone => 'Not projected to run out before reset';

  @override
  String get mastermindFreshCached => 'cached';

  @override
  String get mastermindFreshFresh => 'fresh';

  @override
  String get mastermindFromFleet => 'From fleet reports';

  @override
  String get mastermindFromLanes => 'From lane reports';

  @override
  String get mastermindGroupActions => 'Actions';

  @override
  String get mastermindGroupDecisions => 'Decisions for you';

  @override
  String get mastermindGroupFyi => 'For your information';

  @override
  String get mastermindInboxNoMatches => 'No matching items';

  @override
  String get mastermindInboxSearchPlaceholder => 'Search asks';

  @override
  String get mastermindInsightsLabel => 'Insights';

  @override
  String get mastermindItemAnsweredTitle => 'This was answered or withdrawn';

  @override
  String mastermindItemFor(String kind, String subject) {
    return '$kind for $subject';
  }

  @override
  String get mastermindItemGoneTitle => 'This item is no longer in Mastermind';

  @override
  String get mastermindItemUpdated => 'This question was updated';

  @override
  String get mastermindKindAction => 'Action';

  @override
  String get mastermindKindBacklog => 'Backlog';

  @override
  String get mastermindKindDecision => 'Decision';

  @override
  String get mastermindKindDesign => 'Design';

  @override
  String get mastermindKindFyi => 'FYI';

  @override
  String get mastermindKindImplementation => 'Implementation';

  @override
  String get mastermindKindLane => 'Lane';

  @override
  String get mastermindKindResearch => 'Research';

  @override
  String get mastermindKindReview => 'Review';

  @override
  String get mastermindKindStaff => 'Staff';

  @override
  String get mastermindKindTest => 'Test';

  @override
  String get mastermindLaneAge => 'Age';

  @override
  String mastermindLaneAgeLine(String state, String duration) {
    return '$state for $duration';
  }

  @override
  String mastermindLaneAgeUnknown(String state) {
    return '$state · age not published';
  }

  @override
  String get mastermindLaneArea => 'Area';

  @override
  String mastermindLaneEta(String duration) {
    return 'ETA $duration';
  }

  @override
  String mastermindLaneEtaAbout(String duration) {
    return 'About $duration left';
  }

  @override
  String get mastermindLaneEtaLabel => 'Estimated time left';

  @override
  String get mastermindLaneFinishedTitle => 'This lane finished or was removed';

  @override
  String get mastermindLaneGoneTitle => 'This lane is no longer in Mastermind';

  @override
  String get mastermindLaneKind => 'Kind';

  @override
  String get mastermindLaneModel => 'Model';

  @override
  String get mastermindLaneProduct => 'Product';

  @override
  String get mastermindLaneRole => 'Role';

  @override
  String get mastermindLaneState => 'State';

  @override
  String get mastermindLanesAtAGlance => 'Lanes at a glance';

  @override
  String get mastermindLanesEmpty => 'No lanes in this view';

  @override
  String get mastermindLanesLabel => 'Lanes';

  @override
  String get mastermindLaneUpdated => 'This lane was updated';

  @override
  String mastermindLastPublished(String age, String time) {
    return 'Mastermind last published $age · $time';
  }

  @override
  String get mastermindLess => 'Less';

  @override
  String mastermindListShowAll(int count) {
    return 'Show all $count';
  }

  @override
  String get mastermindListShowFewer => 'Show fewer';

  @override
  String mastermindLiveAgo(String age) {
    return 'Live $age';
  }

  @override
  String mastermindLiveFor(String duration) {
    return 'live $duration';
  }

  @override
  String mastermindMeasuredRuns(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count measured runs',
      one: '1 measured run',
    );
    return '$_temp0';
  }

  @override
  String get mastermindModelNotReported => 'Model not reported';

  @override
  String get mastermindMore => 'More';

  @override
  String mastermindNameProductArea(String product, String area) {
    return '$product $area';
  }

  @override
  String get mastermindNeedsAttention => 'Needs attention';

  @override
  String get mastermindNeedsYouHint => 'Answer in the Inbox on your Mac.';

  @override
  String mastermindNeedsYouSeeAll(int count) {
    return 'See all ($count)';
  }

  @override
  String get mastermindNeedsYouTitle => 'Needs you';

  @override
  String get mastermindNoDataInPeriod => 'No data in this period';

  @override
  String get mastermindNoProduct => 'No product';

  @override
  String get mastermindNoSnapshotTitle => 'Mastermind hasn\'t published yet';

  @override
  String get mastermindNotConfiguredMessage => 'Mastermind isn\'t connected on this build.';

  @override
  String get mastermindNotConnectedTitle => 'Not connected';

  @override
  String get mastermindNotReported => 'Not reported';

  @override
  String mastermindNotReportingCount(int count) {
    return '$count not reporting';
  }

  @override
  String get mastermindNotReversible => 'Not reversible';

  @override
  String get mastermindNothingNeedsReply => 'Nothing needs a reply';

  @override
  String get mastermindNothingNeedsYou => 'Nothing needs you';

  @override
  String get mastermindNowLabel => 'Now';

  @override
  String get mastermindObservedAt => 'Observed';

  @override
  String mastermindOfflineShowing(String time) {
    return 'Offline · showing $time';
  }

  @override
  String get mastermindOpensLanes => 'Opens the lane list';

  @override
  String mastermindOptionRecommended(String option) {
    return '$option · Recommended';
  }

  @override
  String get mastermindOriginLabel => 'Origin';

  @override
  String get mastermindPartialBucket => 'partial bucket';

  @override
  String get mastermindProductFilter => 'Product';

  @override
  String get mastermindProductsLabel => 'Products';

  @override
  String mastermindPublishedAgo(String age) {
    return 'Published $age';
  }

  @override
  String mastermindQueuedCount(int count) {
    return '$count queued';
  }

  @override
  String get mastermindQuotaEmpty => 'Quota not reported';

  @override
  String get mastermindQuotaTitle => 'Quota';

  @override
  String get mastermindRange24h => '24 h';

  @override
  String get mastermindRange7d => '7 days';

  @override
  String get mastermindReceiptRecorded => 'Receipt recorded';

  @override
  String get mastermindRecentDecisionsTitle => 'Recent decisions';

  @override
  String get mastermindRecentEmpty => 'Nothing new.';

  @override
  String get mastermindRecommended => 'Recommended';

  @override
  String get mastermindRejectedMessage => 'It uses a format this app version doesn\'t read. Update the app.';

  @override
  String get mastermindRejectedOtherMessage => 'The latest update couldn\'t be read.';

  @override
  String get mastermindRejectedTitle => 'This snapshot can\'t be shown';

  @override
  String get mastermindReleasesTitle => 'Releases';

  @override
  String mastermindRepliesWaiting(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count replies waiting to send',
      one: '1 reply waiting to send',
    );
    return '$_temp0';
  }

  @override
  String get mastermindReplyCheckFailed => 'Couldn\'t check whether replies are available.';

  @override
  String get mastermindReplyChecking => 'Checking whether replies are available…';

  @override
  String get mastermindReplyChooseOrWrite => 'Choose an option or write your own reply (up to 500 characters and 10 lines).';

  @override
  String mastermindReplyConfirmMessage(String title, String reply) {
    return 'Reply to: $title\nYour reply: $reply';
  }

  @override
  String get mastermindReplyConfirmTitle => 'Send this reply?';

  @override
  String get mastermindReplyConflict => 'Something went wrong with this reply. Review it and send it again.';

  @override
  String mastermindReplyCounter(int count, int limit) {
    return '$count/$limit';
  }

  @override
  String mastermindReplyCounterSemantics(int count, int limit) {
    return '$count of $limit characters used';
  }

  @override
  String get mastermindReplyDiscard => 'Discard';

  @override
  String get mastermindReplyForbidden => 'This account can\'t send replies.';

  @override
  String get mastermindReplyNotSaved => 'Couldn\'t save the reply on this device, so it wasn\'t sent. Try again.';

  @override
  String get mastermindReplyOnMac => 'Reply on your Mac';

  @override
  String get mastermindReplyOptionsTitle => 'Your reply';

  @override
  String get mastermindReplyQueued => 'Saved on this device. It will be sent when Mastermind is reachable.';

  @override
  String mastermindReplyRateLimited(int minutes) {
    String _temp0 = intl.Intl.pluralLogic(
      minutes,
      locale: localeName,
      other: 'Too many replies. Try again in $minutes min.',
      one: 'Too many replies. Try again in 1 min.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindReplyRejected => 'Mastermind could not accept this reply. Check it and try again.';

  @override
  String get mastermindReplySend => 'Send reply';

  @override
  String get mastermindReplySending => 'Sending…';

  @override
  String get mastermindReplySent => 'Sent · waiting for Mastermind';

  @override
  String get mastermindReplyStale => 'This question changed or was already answered. Review it again.';

  @override
  String get mastermindReplyTextPlaceholder => 'Write a reply for Mastermind';

  @override
  String get mastermindReplyTooLarge => 'That reply is too long. Keep it to 500 characters and 10 lines, then try again.';

  @override
  String get mastermindReplyUnauthorized => 'We couldn\'t confirm your session. Try again.';

  @override
  String get mastermindReplyUnauthorizedAgain => 'Your session can\'t reach Mastermind. Try again, or sign out and sign in again.';

  @override
  String get mastermindReplyUnsafeText => 'That text can\'t be sent. Use plain words and punctuation only, without links, long numbers or personal details, in 10 lines or fewer.';

  @override
  String get mastermindReplyUseRecommended => 'Use recommended';

  @override
  String mastermindReplyYourReply(String reply) {
    return 'Your reply: $reply';
  }

  @override
  String get mastermindReservePacing => 'Reserve pacing (chart rule)';

  @override
  String get mastermindReservePacingInfo => 'This is the chart reserve check, not the routing decision.';

  @override
  String mastermindResetsAt(String dateTime) {
    return 'Resets $dateTime';
  }

  @override
  String get mastermindReversibilityLabel => 'Reversibility';

  @override
  String get mastermindReversible => 'Reversible';

  @override
  String get mastermindReversibleNo => 'Not reversible';

  @override
  String get mastermindReversibleYes => 'Can be reversed';

  @override
  String get mastermindRiskHigh => 'high';

  @override
  String get mastermindRiskLabel => 'Risk';

  @override
  String mastermindRiskLine(String level) {
    return 'Risk: $level';
  }

  @override
  String get mastermindRiskLow => 'low';

  @override
  String get mastermindRiskMed => 'medium';

  @override
  String get mastermindRoleFilter => 'Role';

  @override
  String get mastermindSampleData => 'Sample data';

  @override
  String mastermindSamples(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count samples',
      one: '1 sample',
    );
    return '$_temp0';
  }

  @override
  String get mastermindScopeCoordination => 'Coordination';

  @override
  String get mastermindScopeDelivery => 'Delivery';

  @override
  String get mastermindScopeFleet => 'Fleet';

  @override
  String get mastermindScopeModels => 'Models';

  @override
  String get mastermindScopeUsage => 'Usage';

  @override
  String mastermindSectionWithBasis(String section, String basis) {
    return '$section · $basis';
  }

  @override
  String get mastermindSecurityGroup => 'Security';

  @override
  String get mastermindSecurityIssue => 'Security issue';

  @override
  String mastermindSecurityLine(String product) {
    return '$product · security fix';
  }

  @override
  String mastermindSelectedReadout(String date, String series, String value) {
    return '$date · $series · $value';
  }

  @override
  String get mastermindSeriesActive => 'Active';

  @override
  String get mastermindSeriesBalance => 'Balance';

  @override
  String get mastermindSeriesBurn => 'Burn';

  @override
  String get mastermindSeriesCapacity => 'Capacity';

  @override
  String get mastermindSeriesCompleted => 'Completed';

  @override
  String get mastermindSeriesIdle => 'idle';

  @override
  String get mastermindSeriesOtherError => 'Other error';

  @override
  String get mastermindSeriesOtherTerminal => 'Other finished';

  @override
  String get mastermindSeriesQueue => 'Queue';

  @override
  String get mastermindSeriesQueued => 'Queued';

  @override
  String get mastermindSeriesRework => 'Rework';

  @override
  String get mastermindSeriesRunning => 'running';

  @override
  String get mastermindSeriesStart => 'Start';

  @override
  String get mastermindSeriesSteer => 'Steer';

  @override
  String get mastermindSeriesSuccess => 'Success';

  @override
  String get mastermindSeriesTarget => 'Target';

  @override
  String get mastermindSeriesUnknown => 'Not published yet';

  @override
  String get mastermindSeriesUsageLimit => 'Usage limit';

  @override
  String get mastermindSeriesWaiting => 'waiting';

  @override
  String get mastermindSession => 'Session';

  @override
  String mastermindSessionLeft(String value) {
    return 'Session $value left';
  }

  @override
  String get mastermindSessionRejectedMessage => 'Try again. If it keeps happening, sign out and sign in again.';

  @override
  String get mastermindSessionRejectedTitle => 'Mastermind couldn\'t verify your session';

  @override
  String get mastermindShipAllProducts => 'All';

  @override
  String get mastermindShipCadenceTitle => 'Release cadence';

  @override
  String mastermindShipChecked(String dateTime) {
    return 'Checked $dateTime';
  }

  @override
  String mastermindShipCheckedAgo(String age) {
    return 'Checked $age';
  }

  @override
  String mastermindShipCiBadge(String status) {
    return 'CI $status';
  }

  @override
  String get mastermindShipCiNow => 'CI now';

  @override
  String mastermindShipCiQueued(String value) {
    return 'Queued $value';
  }

  @override
  String mastermindShipCiRunning(String value) {
    return 'Running $value';
  }

  @override
  String get mastermindShipCopySha => 'Copy commit id';

  @override
  String mastermindShipDeployBadge(String status) {
    return 'Deploy $status';
  }

  @override
  String get mastermindShipEmpty => 'No releases reported';

  @override
  String get mastermindShipFailing => 'Failing';

  @override
  String get mastermindShipNoCadence => 'No release cadence reported';

  @override
  String get mastermindShipNoDeployments => 'No deployments observed';

  @override
  String get mastermindShipNoEnvironments => 'No environments reported.';

  @override
  String get mastermindShipNoProdRelease => 'No production release observed';

  @override
  String get mastermindShipNoPullRequests => 'No pull request data reported.';

  @override
  String mastermindShipOpenCount(int count) {
    return '$count open';
  }

  @override
  String get mastermindShipPullRequestsTitle => 'Pull requests and merges';

  @override
  String mastermindShipReleased(String dateTime) {
    return 'Released $dateTime';
  }

  @override
  String mastermindShipReleasedAgo(String age) {
    return 'Released $age';
  }

  @override
  String get mastermindShipShaCopied => 'Commit id copied';

  @override
  String get mastermindShipUntracked => 'Not tracked yet';

  @override
  String get mastermindShipWithheld => 'Withheld, open on Mac';

  @override
  String get mastermindShipWithheldTooltip => 'Details stay on the Mac';

  @override
  String mastermindShowAll(int count) {
    return 'Show all $count';
  }

  @override
  String get mastermindSignOutAction => 'Sign out and sign in again';

  @override
  String get mastermindSignOutConfirmAction => 'Sign out';

  @override
  String get mastermindSignOutConfirmMessage => 'This signs you out of Tuturuuu on this device, including every saved account. You\'ll need to sign in again.';

  @override
  String get mastermindSignOutConfirmTitle => 'Sign out of Tuturuuu?';

  @override
  String mastermindSnapshotAt(String time) {
    return 'Snapshot $time';
  }

  @override
  String get mastermindSnapshotOutOfDate => 'Snapshot out of date';

  @override
  String get mastermindSnapshotSectionsTitle => 'Sections';

  @override
  String get mastermindSourceCheckin => 'Check-in';

  @override
  String get mastermindSourceCi => 'CI';

  @override
  String get mastermindSourceDecisions => 'Decisions';

  @override
  String get mastermindSourceDirectory => 'Directory';

  @override
  String get mastermindSourceGithub => 'GitHub';

  @override
  String get mastermindSourceInbox => 'Inbox';

  @override
  String get mastermindSourceLedger => 'Ledger';

  @override
  String get mastermindSourceOpenItems => 'Open items';

  @override
  String get mastermindSourceQuotaCache => 'Quota cache';

  @override
  String get mastermindSourceQuotaWatcher => 'Quota watcher';

  @override
  String get mastermindSourceSpeed => 'Speed';

  @override
  String get mastermindSourceStateOk => 'OK';

  @override
  String get mastermindSourceT3 => 'T3';

  @override
  String get mastermindSourceWorkforce => 'Workforce';

  @override
  String mastermindSourcesDegraded(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count sources degraded',
      one: '1 source degraded',
    );
    return '$_temp0';
  }

  @override
  String get mastermindSourcesTitle => 'Sources';

  @override
  String get mastermindStaffEmpty => 'No staff roles reported.';

  @override
  String get mastermindStaffGroup => 'Staff';

  @override
  String mastermindStaffSummary(int count, int running) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count roles',
      one: '1 role',
    );
    return '$_temp0 · $running running';
  }

  @override
  String get mastermindStaffUnknownModel => 'Not published yet';

  @override
  String get mastermindStateAnswered => 'answered';

  @override
  String get mastermindStateCancelled => 'cancelled';

  @override
  String get mastermindStateCompleted => 'completed';

  @override
  String get mastermindStateFailed => 'failed';

  @override
  String get mastermindStateIdle => 'idle';

  @override
  String get mastermindStateOpen => 'open';

  @override
  String get mastermindStateQueued => 'queued';

  @override
  String get mastermindStateRunning => 'running';

  @override
  String get mastermindStateStale => 'stale';

  @override
  String get mastermindStateUnknown => 'Not published yet';

  @override
  String get mastermindStateWaiting => 'waiting';

  @override
  String get mastermindStateWithdrawn => 'withdrawn';

  @override
  String mastermindSummaryAsOf(String time) {
    return 'as of $time';
  }

  @override
  String mastermindSummaryAtLeast(int count) {
    return 'at least $count';
  }

  @override
  String get mastermindSummaryCreditsNeedsTarget => 'Needs a daily target.';

  @override
  String get mastermindSummaryCreditsNote => 'Credits are not money or tokens.';

  @override
  String get mastermindSummaryCreditsTargetMissing => 'Daily target unavailable.';

  @override
  String get mastermindSummaryDeliveryModesUnavailable => 'Delivery mode counts unavailable.';

  @override
  String get mastermindSummaryEstimateNotCost => 'Estimate, not a cost.';

  @override
  String mastermindSummaryFleetNow(String running, String waiting, String idle) {
    return 'Now: $running running, $waiting waiting, $idle idle.';
  }

  @override
  String get mastermindSummaryLatencyCaveat => 'Measures recorded parent starts.';

  @override
  String mastermindSummaryModelsTop(String model, int count, String success) {
    return '$model ran most: $count runs, $success success.';
  }

  @override
  String get mastermindSummaryNoMessageStream => 'Unavailable: no message stream recorded.';

  @override
  String mastermindSummaryShipsLowerBound(int count) {
    return 'At least $count production releases observed.';
  }

  @override
  String mastermindSummaryUsageLowest(String account, String percent) {
    return '$account has the least left: $percent.';
  }

  @override
  String mastermindSummaryUsageShort(String time) {
    return 'Projected SHORT at reset $time.';
  }

  @override
  String get mastermindSummaryWeeklyNotReported => 'Weekly window not reported.';

  @override
  String get mastermindTabHome => 'Today';

  @override
  String get mastermindTabInbox => 'Inbox';

  @override
  String get mastermindTabInsights => 'Usage';

  @override
  String get mastermindTabShip => 'Ship';

  @override
  String get mastermindTabWork => 'Work';

  @override
  String get mastermindTableLink => 'Table';

  @override
  String get mastermindTentative => 'tentative';

  @override
  String get mastermindTimeZoneCaption => 'GMT+7';

  @override
  String get mastermindTitle => 'Mastermind';

  @override
  String get mastermindTryAgain => 'Try again';

  @override
  String mastermindTimeDaysShort(int count) {
    return '${count}d';
  }

  @override
  String mastermindTimeHoursShort(int count) {
    return '${count}h';
  }

  @override
  String mastermindTimeMinutesShort(int count) {
    return '${count}m';
  }

  @override
  String get mastermindTimeNow => 'now';

  @override
  String mastermindAskedTime(String time) {
    return 'Asked $time';
  }

  @override
  String mastermindTimeSpoken(String relative, String absolute) {
    return '$relative, $absolute';
  }

  @override
  String mastermindTimeSpokenDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count days ago',
      one: '1 day ago',
    );
    return '$_temp0';
  }

  @override
  String mastermindTimeSpokenHours(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count hours ago',
      one: '1 hour ago',
    );
    return '$_temp0';
  }

  @override
  String mastermindTimeSpokenMinutes(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count minutes ago',
      one: '1 minute ago',
    );
    return '$_temp0';
  }

  @override
  String get mastermindTimeSpokenNow => 'just now';

  @override
  String get mastermindQuotaUnreadable => 'Out of service / unreadable';

  @override
  String get mastermindUnavailable => 'Unavailable';

  @override
  String mastermindUnitCredits(String value) {
    return '$value credits';
  }

  @override
  String mastermindUnitCreditsPerDay(String value) {
    return '$value credits/day';
  }

  @override
  String mastermindUnitHours(String value) {
    return '$value h';
  }

  @override
  String mastermindUnitMinutes(String value) {
    return '$value min';
  }

  @override
  String mastermindUnitPercent(String value) {
    return '$value%';
  }

  @override
  String mastermindUnitPp(String value) {
    return '$value pp';
  }

  @override
  String mastermindUnitPpPerHour(String value) {
    return '$value pp/h';
  }

  @override
  String mastermindUnitSeconds(String value) {
    return '$value s';
  }

  @override
  String mastermindUnitTokens(String value) {
    return '$value tokens';
  }

  @override
  String get mastermindUnknown => 'Not published yet';

  @override
  String get mastermindUnreachableMessage => 'Retries wait a little longer after each failure.';

  @override
  String get mastermindUnreachableTitle => 'Can\'t reach Mastermind';

  @override
  String mastermindUpdateAppShowing(String time) {
    return 'Update the app to read the latest Mastermind data · showing $time';
  }

  @override
  String mastermindUpdatedAt(String time) {
    return 'Updated $time';
  }

  @override
  String get mastermindUsageBudgetLeft => 'Budget left';

  @override
  String get mastermindUsageBurnNotMeasured => 'Burn not measured yet';

  @override
  String get mastermindUsageCreditsTitle => 'Codex credits';

  @override
  String get mastermindUsageEmpty => 'No usage data reported.';

  @override
  String get mastermindUsageForecastsTitle => 'Forecasts';

  @override
  String get mastermindUsageLink => 'Usage';

  @override
  String get mastermindUsagePacing => 'Pacing';

  @override
  String get mastermindUsageSessionLeft => 'Session left';

  @override
  String mastermindUsageTableFor(String chart) {
    return '$chart table';
  }

  @override
  String get mastermindUsageTargetUnavailable => 'Target unavailable';

  @override
  String get mastermindUsageVerdictNone => 'No pacing data';

  @override
  String get mastermindUsageVerdictOk => 'On pace';

  @override
  String get mastermindUsageVerdictShort => 'Running short';

  @override
  String get mastermindUsageVerdictSurplus => 'Surplus';

  @override
  String get mastermindUsageWeeklyLeft => 'Weekly left';

  @override
  String get mastermindVersion => 'Version';

  @override
  String mastermindWaitingOnYou(int count) {
    return '$count on you';
  }

  @override
  String get mastermindWeekly => 'Weekly';

  @override
  String mastermindWeeklyLeft(String value) {
    return 'Weekly $value left';
  }

  @override
  String get mastermindWhy => 'Why';

  @override
  String get mastermindWhyMissing => 'No reason recorded';

  @override
  String get mastermindWorkClearFilters => 'Clear filters';

  @override
  String get mastermindWorkEmpty => 'No lanes right now';

  @override
  String get mastermindWorkNoMatches => 'No matching lanes';

  @override
  String get mastermindWorkSearchPlaceholder => 'Search lanes';

  @override
  String get audienceModeGeneral => 'General';

  @override
  String get audienceModeEducation => 'Education';

  @override
  String get audienceModeGeneralDescription => 'Tasks, calendar and money first';

  @override
  String get audienceModeEducationDescription => 'Classes, attendance and reports first';

  @override
  String get settingsModeTitle => 'Mode';

  @override
  String get settingsModeDescription => 'Changes what the app shows first. It never changes what you can access.';

  @override
  String get settingsModeMine => 'Your mode here';

  @override
  String settingsModeWorkspaceDefault(String mode) {
    return 'Workspace default ($mode)';
  }

  @override
  String settingsModeAccountDefault(String mode) {
    return 'Your default ($mode)';
  }

  @override
  String get settingsModeWorkspaceDefaultTitle => 'Default for members';

  @override
  String get settingsModeWorkspaceDefaultSubtitle => 'Members can still choose their own';

  @override
  String get settingsModeNotSet => 'Not set';

  @override
  String get settingsModeSaveFailed => 'Couldn\'t save the mode. Try again.';

  @override
  String get classesTodayTitle => 'Today\'s classes';

  @override
  String get classesTodayAllTitle => 'All classes today';

  @override
  String get classesTodayShowAll => 'Show all';

  @override
  String get classesTodayShowMine => 'My classes';

  @override
  String get classesTodayEmpty => 'No classes today';

  @override
  String get classesUntitled => 'Untitled class';

  @override
  String get classesInProgress => 'In progress';

  @override
  String get classesDone => 'Done';

  @override
  String settingsModeFallbackDefault(String mode) {
    return 'Default ($mode)';
  }

  @override
  String get classesTodayStale => 'Couldn\'t refresh. Showing the last saved classes.';

  @override
  String get mastermindNotPublished => 'Not published yet';

  @override
  String get mastermindNotConnected => 'Not connected';

  @override
  String get mastermindSourceDown => 'Source down';

  @override
  String get mastermindGapNoSamples => 'No samples published';

  @override
  String get mastermindGapAccountSwitch => 'Account switched';

  @override
  String get mastermindGapReset => 'Quota reset';

  @override
  String get mastermindRecentlyResolved => 'Recently resolved';

  @override
  String get mastermindReplyPendingShort => 'Waiting to send';

  @override
  String get mastermindAskTitle => 'Ask';

  @override
  String get mastermindOpensItem => 'Opens the ask';

  @override
  String get mastermindItemOpenOnMacReason => 'Mastermind didn\'t publish the full ask for this item. Read it in the Inbox on your Mac.';

  @override
  String get mastermindItemOpenOnMac => 'Full details are on the Mac';

  @override
  String get mastermindResolvedOutcome => 'Outcome';

  @override
  String get mastermindResolvedNoAnswer => 'Mastermind closed this ask without recording an answer.';

  @override
  String mastermindResolvedAnswer(String answer) {
    return 'Answer: $answer';
  }

  @override
  String mastermindResolvedWith(String answer) {
    return 'Resolved · $answer';
  }

  @override
  String get mastermindResolvedState => 'Resolved';

  @override
  String get mastermindNothingResolvedReason => 'Asks appear here once Mastermind records an answer.';

  @override
  String get mastermindNothingResolved => 'Nothing resolved recently';

  @override
  String get mastermindNothingNeedsYouReason => 'Mastermind lists an ask here when a lane needs your answer.';

  @override
  String get mastermindInboxNoMatchesReason => 'Nothing in this view matches your search or filter.';

  @override
  String get mastermindInboxClearFilters => 'Clear search and filters';

  @override
  String get mastermindInboxSearchAction => 'Search Inbox';

  @override
  String get mastermindInboxLoadingMore => 'Loading more';

  @override
  String get mastermindInboxLoadMoreFailed => 'Couldn\'t load more asks.';

  @override
  String get mastermindInboxEndOfList => 'That\'s every ask';

  @override
  String get mastermindInboxResolvedSegment => 'Resolved';

  @override
  String mastermindLastChecked(String time) {
    return 'Last checked $time';
  }

  @override
  String mastermindGapSummary(String start, String end, String reason) {
    return 'Gap $start–$end: $reason';
  }

  @override
  String get mastermindThreadsTitle => 'Threads';

  @override
  String get mastermindBackToThreads => 'Back to Threads';

  @override
  String get mastermindAnsweredOnPhone => 'Answered on phone';

  @override
  String get mastermindAnsweredOnMac => 'Answered on Mac';

  @override
  String get mastermindAnsweredInChat => 'Answered in chat';

  @override
  String get mastermindAnsweredAutomatically => 'Answered automatically';

  @override
  String get mastermindAnsweredElsewhere => 'Answered elsewhere';

  @override
  String get mastermindAlreadyAnsweredOnPhone => 'Already answered on phone';

  @override
  String get mastermindAlreadyAnsweredOnMac => 'Already answered on Mac';

  @override
  String get mastermindAlreadyAnsweredInChat => 'Already answered in chat';

  @override
  String get mastermindAlreadyAnsweredAutomatically => 'Already answered automatically';

  @override
  String get mastermindAlreadyAnsweredElsewhere => 'Already answered elsewhere';

  @override
  String get mastermindWithdrawnNoLongerNeeded => 'Withdrawn · no longer needed';

  @override
  String get mastermindAnsweredByYou => 'you';

  @override
  String get mastermindViaPhone => 'on phone';

  @override
  String get mastermindViaMac => 'on Mac';

  @override
  String get mastermindViaChat => 'in chat';

  @override
  String get mastermindViaAuto => 'automatically';

  @override
  String get mastermindAnsweredInBatch => 'Answered in batch';

  @override
  String get mastermindAlreadyAnsweredInBatch => 'Already answered in batch';

  @override
  String get mastermindViaBatch => 'in batch';

  @override
  String get mastermindAskDeadlineWithinHours => 'Answer within hours';

  @override
  String get mastermindAskDeadlineToday => 'Answer today';

  @override
  String get mastermindAskDeadlineTonight => 'Answer tonight';

  @override
  String get mastermindAskDeadlineThisWeek => 'Answer this week';

  @override
  String get mastermindAskUrgencyHigh => 'High priority';

  @override
  String get mastermindAskUrgencyUrgent => 'Urgent';

  @override
  String get mastermindAskWhyRecommended => 'Why recommended';

  @override
  String get mastermindAskIfNoAnswerTitle => 'If you don\'t answer';

  @override
  String mastermindAskIfNoAnswer(String option) {
    return 'If no answer: $option';
  }

  @override
  String mastermindAskRisk(String risk) {
    return 'Risk: $risk';
  }

  @override
  String get mastermindAskReversible => 'Can be undone later';

  @override
  String get mastermindAskNotReversible => 'Can\'t be undone';

  @override
  String mastermindAskBlocks(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Blocks $count lanes',
      one: 'Blocks 1 lane',
    );
    return '$_temp0';
  }

  @override
  String mastermindAskDueAt(String time) {
    return 'Due $time';
  }

  @override
  String get mastermindAskAnsweredPhone => 'Answered on the phone';

  @override
  String get mastermindAskAnsweredMac => 'Answered on the Mac';

  @override
  String get mastermindAskAnsweredChat => 'Answered in chat';

  @override
  String get mastermindAskAnsweredAuto => 'Answered automatically';

  @override
  String get mastermindAskAnsweredBatch => 'Answered in a batch';

  @override
  String get mastermindAskAnsweredElsewhere => 'Answered elsewhere';

  @override
  String get mastermindAskLinksTitle => 'Links';

  @override
  String get mastermindAskLaneLink => 'Lane ⟶';

  @override
  String get mastermindAskActionAnswer => 'Answer here';

  @override
  String get mastermindAskActionRunOnMac => 'Run at your Mac';

  @override
  String get mastermindAskActionPhysical => 'Needs a physical step';

  @override
  String get mastermindAskActionFyi => 'For your information';

  @override
  String get mastermindAskRemindAtMac => 'Remind me at Mac';

  @override
  String get mastermindAskRemindAtMacSoon => 'Coming soon';

  @override
  String get settingsShareTelemetry => 'Share analytics and crash reports';

  @override
  String get settingsPrivacy => 'Privacy';

  @override
  String get settingsTelemetryError => 'Could not update sharing. Tap to retry.';

  @override
  String mastermindMachineUpdated(String time) {
    return 'As of $time';
  }

  @override
  String mastermindMachineLastSeen(String time) {
    return 'Last seen $time';
  }

  @override
  String mastermindMachineSummary(int total, int online, int attention) {
    return '$total machines · $online online · $attention need attention';
  }

  @override
  String get machineTextMachines => 'Machines';

  @override
  String get machineTextAttention => 'Needs attention';

  @override
  String get machineTextOnline => 'Online';

  @override
  String get machineTextAsleep => 'Asleep';

  @override
  String get machineTextOffline => 'Offline';

  @override
  String get machineTextUnknown => 'Unknown';

  @override
  String get machineTextOfflineGroup => 'Asleep or offline';

  @override
  String get machineTextNotPublished => 'Machine data is not published yet';

  @override
  String get machineTextEmpty => 'No machines reported';

  @override
  String get machineTextGone => 'This machine is no longer reported';

  @override
  String get machineTextUnavailable => 'Unavailable';

  @override
  String get machineTextStale => 'Collector data is stale; values are last known';

  @override
  String get machineTextPartial => 'Collector coverage is partial';

  @override
  String get machineTextNow => 'Now';

  @override
  String get machineTextRunning => 'Running';

  @override
  String get machineTextRules => 'Rules';

  @override
  String get machineTextAlerts => 'Alerts';

  @override
  String get machineTextHistory => 'History';

  @override
  String get machineTextKeepAwake => 'Keep awake';

  @override
  String get machineTextSample => 'SAMPLE data';

  @override
  String get machineTextSampleToggle => 'Use sample machine data';

  @override
  String get machineTextStatus => 'Status and specs';

  @override
  String get machineTextCpu => 'CPU';

  @override
  String get machineTextRam => 'Memory';

  @override
  String get machineTextDisk => 'Disk free';

  @override
  String get machineTextSwap => 'Swap';

  @override
  String get machineTextTemperature => 'Temperature';

  @override
  String get machineTextBuild => 'Build';

  @override
  String get machineTextStudio => 'Studio';

  @override
  String get machineTextLaptop => 'Laptop';

  @override
  String get machineTextDevbox => 'Devbox';

  @override
  String get machineTextLane => 'Lanes';

  @override
  String get machineTextTest => 'Tests';

  @override
  String get machineTextActive => 'Scheduling active';

  @override
  String get machineTextDraining => 'Draining';

  @override
  String get machineTextPaused => 'Scheduling paused';

  @override
  String get machineTextThermal => 'Thermal alert';

  @override
  String get machineTextWarning => 'Warning';

  @override
  String get machineTextCritical => 'Critical';

  @override
  String get machineTextNominal => 'Nominal';

  @override
  String get machineTextFair => 'Fair';

  @override
  String get machineTextSerious => 'Serious';

  @override
  String get machineTextMacos => 'macOS';

  @override
  String get machineTextLinux => 'Linux';

  @override
  String get machineTextWindows => 'Windows';

  @override
  String get machineTextNone => 'None reported';

  @override
  String get machineTextLastKnown => 'Last-known values';

  @override
  String get machineTextDay => '24 h';

  @override
  String get machineTextWeek => '7 d';

  @override
  String get machineTextTable => 'Table';

  @override
  String get machineTextTime => 'Time';

  @override
  String get machineTextCores => 'Cores';

  @override
  String get machineTextLoad => 'Load (1 min)';

  @override
  String get machineTextMacGuide => 'In System Settings, open Energy and prevent automatic sleeping on power. Plug in and keep the lid open. Mastermind does not control this machine.';

  @override
  String get machineTextLinuxGuide => 'Use your desktop Power settings to prevent automatic suspend while plugged in. Mastermind does not control this machine.';

  @override
  String get machineTextWindowsGuide => 'In Settings, open System > Power and battery > Screen and sleep. Choose the plugged-in sleep setting. Mastermind does not control this machine.';

  @override
  String get machineTextUnknownGuide => 'Use the operating system power settings to keep the machine awake while plugged in. Mastermind does not control this machine.';

  @override
  String get machineTextOther => 'Other';

  @override
  String get machineTextProdHost => 'Production host';

  @override
  String get machineTextMergeTrain => 'Merge train';

  @override
  String get machineTextFindingsOnly => 'Findings only';

  @override
  String get machineTextProdReadsHereOnly => 'Production reads only here';

  @override
  String get machineTextNeverBuilds => 'Never builds';

  @override
  String get machineTextNoHeavyWork => 'No heavy work';

  @override
  String get machineTextLightWorkOnly => 'Light work only';

  @override
  String get machineTextProdHostReadOnly => 'Production host: read-only';

  @override
  String get machineTextDiskLow => 'Low disk space';

  @override
  String get machineTextLoadHigh => 'Load above cores';

  @override
  String get machineTextSwapHigh => 'High swap use';

  @override
  String get machineTextRamGb => 'RAM (GB)';

  @override
  String get machineTextDiskGb => 'Disk (GB)';

  @override
  String get mastermindCatchupTitle => 'Since you last looked';

  @override
  String get mastermindCatchupWindowSince => 'Since your last visit';

  @override
  String get mastermindCatchupWindowDay => 'Last 24 hours';

  @override
  String get mastermindCatchupWelcome => 'Welcome to Mastermind. Here\'s what happened in the last day.';

  @override
  String get mastermindCatchupQuiet => 'Quiet since you last looked';

  @override
  String get mastermindCatchupQuietFirstRun => 'Nothing has happened in the last day.';

  @override
  String get mastermindCatchupPartial => 'Some updates may be missing';

  @override
  String get mastermindCatchupSectionShipped => 'Shipped';

  @override
  String get mastermindCatchupSectionBlocked => 'Blocked';

  @override
  String get mastermindCatchupSectionChanged => 'Changed';

  @override
  String get mastermindCatchupSectionUsage => 'Usage & health';

  @override
  String get mastermindCatchupSectionOther => 'Other updates';

  @override
  String mastermindCatchupCountNeedsYou(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count need you',
      one: '1 needs you',
    );
    return '$_temp0';
  }

  @override
  String mastermindCatchupCountShipped(int count) {
    return '$count shipped';
  }

  @override
  String mastermindCatchupCountBlocked(int count) {
    return '$count blocked';
  }

  @override
  String mastermindCatchupCountChanged(int count) {
    return '$count changed';
  }

  @override
  String get mastermindCatchupNewDivider => 'New since your last visit';

  @override
  String mastermindCatchupShowEarlier(int count) {
    return 'Show $count earlier';
  }

  @override
  String get mastermindCatchupSecurityUpdate => 'Security update';

  @override
  String mastermindCatchupOnIt(String name) {
    return '$name is on it';
  }

  @override
  String get mastermindCatchupButton => 'Catch me up';

  @override
  String get mastermindCatchupRefreshing => 'Catching up…';

  @override
  String get mastermindCatchupUpToDate => 'You\'re up to date';

  @override
  String get mastermindCatchupFailed => 'Couldn\'t catch up. Try again.';

  @override
  String get mastermindCatchupOpensLink => 'Opens in your browser';

  @override
  String mastermindCatchupGroupLabel(String product, int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count updates',
      one: '1 update',
    );
    return '$product, $_temp0';
  }

  @override
  String get mastermindRelNow => 'now';

  @override
  String mastermindRelMinutes(int count) {
    return '${count}m';
  }

  @override
  String mastermindRelHours(int count) {
    return '${count}h';
  }

  @override
  String mastermindRelHoursMinutes(int hours, int minutes) {
    return '${hours}h ${minutes}m';
  }

  @override
  String mastermindRelDays(int count) {
    return '${count}d';
  }

  @override
  String get mastermindRelShowExact => 'Show exact time';

  @override
  String get mastermindCatchupSettingsAction => 'Catch-up settings';

  @override
  String get mastermindMorningCatchup => 'Morning catch-up';

  @override
  String get mastermindMorningCatchupSubtitle => 'A notification that says your catch-up is ready. Saved on this device; sent once the hub supports it.';

  @override
  String get mastermindMorningCatchupTime => 'Time';

  @override
  String get mastermindCatchupPushBody => 'Your catch-up is ready';

  @override
  String get mastermindSecurityFix => 'Security fix';

  @override
  String get telemetryConsentTitle => 'Help improve Tuturuuu?';

  @override
  String get telemetryConsentBody => 'Share usage data and crash reports with Google Firebase Analytics and Crashlytics so we can fix problems and improve the app. This includes app and device identifiers, usage events, crash reports, app startup timing, and failed API request details (host, route pattern, status, and duration). It also includes device and operating-system information. You can change your choice any time in Settings > Preferences > Privacy.';

  @override
  String get telemetryFirebaseInstallationDisclosure => 'Allowing analytics and crash reports also creates a Firebase Installation ID on this device (iOS and Android), which Google uses to tell app installs apart. We do not send your account details to Google with it.';

  @override
  String get telemetryConsentAllow => 'Allow';

  @override
  String get telemetryConsentDeny => 'Don\'t allow';

  @override
  String get telemetryConsentLearnMore => 'Privacy details';

  @override
  String get telemetryConsentLead => 'Share crash reports and usage data with Google Firebase Analytics and Crashlytics so we can fix problems faster.';

  @override
  String get telemetryConsentCrashTitle => 'Crash reports';

  @override
  String get telemetryConsentCrashBody => 'What went wrong when the app crashed or hit an error.';

  @override
  String get telemetryConsentUsageTitle => 'Usage & performance';

  @override
  String get telemetryConsentUsageBody => 'Features you use, app startup time and failed requests.';

  @override
  String get telemetryConsentAccountTitle => 'No account details sent to Google';

  @override
  String get telemetryConsentAccountBody => 'Reports use app and device identifiers, never your name, email or account ID.';

  @override
  String get telemetryConsentSettingsTitle => 'Change anytime in Settings';

  @override
  String get telemetryConsentSettingsBody => 'Preferences > Privacy';

  @override
  String get telemetryConsentDetails => 'What\'s shared';

  @override
  String get settingsShareTelemetryDescription => 'Send usage data and crash reports to Google Firebase Analytics and Crashlytics to help us fix problems and improve the app. Turning this off stops collection and deletes crash reports that have not been sent.';

  @override
  String get settingsMastermindPushTitle => 'Mastermind Inbox alerts';

  @override
  String get settingsMastermindPushUrgent => 'Mastermind urgent alerts';

  @override
  String get settingsMastermindPushDecision => 'Mastermind decisions';

  @override
  String get settingsMastermindPushFyi => 'Mastermind FYIs';

  @override
  String get settingsMastermindPushLoadError => 'Could not load Mastermind alert preferences.';

  @override
  String get settingsMastermindPushSaveError => 'Could not save the Mastermind alert preference.';

  @override
  String get settingsPushNotifications => 'Push notifications';

  @override
  String get settingsPushFirebaseDisclosure => 'Push notifications are delivered through Google Firebase Cloud Messaging, which registers this device with Firebase Installations. This creates a Firebase Installation ID and a push token for this device; we link the push token to your account so we can send you notifications. This is separate from your analytics choice. Turn push off and this device is no longer registered for notifications.';

  @override
  String get mastermindIrisChatSegment => 'Chat';

  @override
  String get mastermindIrisChatEmpty => 'No messages yet';

  @override
  String get mastermindIrisComposerPlaceholder => 'Message Atlas';

  @override
  String get mastermindIrisSend => 'Send';

  @override
  String get mastermindIrisReceiptSending => 'Sending';

  @override
  String get mastermindIrisReceiptQueued => 'Queued';

  @override
  String get mastermindIrisReceiptSent => 'Sent';

  @override
  String get mastermindIrisReceiptSeen => 'Seen';

  @override
  String get mastermindIrisReceiptFailed => 'Not sent';

  @override
  String get mastermindIrisRetry => 'Retry';

  @override
  String get mastermindIrisHidden => 'Hidden message';

  @override
  String get mastermindIrisTruncated => 'Open on Mac for the rest.';

  @override
  String get mastermindIrisLoadEarlier => 'Load earlier messages';

  @override
  String get mastermindIrisKilledTitle => 'Iris is paused';

  @override
  String get mastermindIrisKilledBody => 'Sending is off until the kill switch is lifted. You can still read the chat.';

  @override
  String get mastermindIrisOffline => 'Can\'t reach Iris. Retrying.';

  @override
  String get mastermindIrisRateLimited => 'Iris is busy. Retrying shortly.';

  @override
  String get mastermindIrisAccessLost => 'This device can\'t use Iris. Check its enrolment.';

  @override
  String get mastermindIrisAuthorOwner => 'Owner';

  @override
  String get mastermindIrisAuthorAgent => 'Atlas';

  @override
  String get mastermindIrisAuthorSystem => 'System';

  @override
  String get mastermindIrisRedactedPath => 'path';

  @override
  String get mastermindIrisRedactedLink => 'link';

  @override
  String mastermindIrisRedactedLinkHost(String host) {
    return 'link: $host';
  }

  @override
  String get mastermindIrisRedactedSecret => 'secret withheld';

  @override
  String get mastermindIrisRedactedId => 'id';

  @override
  String get mastermindIrisRedactedEmail => 'email';

  @override
  String get mastermindIrisRedactedNumber => 'number';

  @override
  String get mastermindIrisRedactedOther => 'withheld';

  @override
  String mastermindIrisActivityCommands(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Ran $count commands',
      one: 'Ran 1 command',
    );
    return '$_temp0';
  }

  @override
  String mastermindIrisActivityEdits(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Edited $count files',
      one: 'Edited 1 file',
    );
    return '$_temp0';
  }

  @override
  String mastermindIrisActivitySearches(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Searched $count times',
      one: 'Searched once',
    );
    return '$_temp0';
  }

  @override
  String mastermindIrisActivitySubagents(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Ran $count subagents',
      one: 'Ran 1 subagent',
    );
    return '$_temp0';
  }

  @override
  String get mastermindIrisWhatNeedsMe => 'What needs me';

  @override
  String mastermindIrisCountUrgent(int count) {
    return '$count urgent';
  }

  @override
  String mastermindIrisCountSoon(int count) {
    return '$count soon';
  }

  @override
  String mastermindIrisCountFyi(int count) {
    return '$count FYI';
  }

  @override
  String mastermindIrisCountOther(int count) {
    return '$count other';
  }

  @override
  String get mastermindIrisNothingNeedsYou => 'Nothing needs you right now';

  @override
  String mastermindIrisRoleLine(String role, String status) {
    return '$role: $status';
  }

  @override
  String get mastermindIrisRoleArmed => 'armed';

  @override
  String get mastermindIrisRoleRunning => 'running';

  @override
  String get mastermindIrisRoleStalled => 'stalled';

  @override
  String get mastermindIrisRoleIdle => 'idle';

  @override
  String get mastermindIrisUseRecommendations => 'Use recommendations';

  @override
  String get mastermindIrisUseRecommendationsDescription => 'Sends the recommended answer to each ask below. Each one can be undone on its card for a few seconds.';

  @override
  String mastermindIrisUseRecommendationsConfirm(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Send $count answers',
      one: 'Send 1 answer',
    );
    return '$_temp0';
  }

  @override
  String get mastermindIrisRecommendationQueued => 'Sending. Undo on its card.';

  @override
  String get mastermindIrisRecommendationSkipped => 'Skipped: already answered, or replies are off';

  @override
  String mastermindIrisRecommendationsResult(int sent, int total) {
    return '$sent of $total sent';
  }

  @override
  String get mastermindIrisDone => 'Done';

  @override
  String mastermindIrisUseRecommendationsOthers(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '+$count other options',
      one: '+1 other option',
    );
    return '$_temp0';
  }

  @override
  String get mastermindIrisNotIncludedTitle => 'Not included: answer these one by one';

  @override
  String get mastermindIrisNotIncludedRisky => 'Needs approval on a trusted device';

  @override
  String get mastermindIrisNotIncludedIncomplete => 'Incomplete: open it to read the full ask';

  @override
  String get mastermindRiskyComingSoon => 'Approve on a trusted device: coming soon';

  @override
  String get mastermindRiskyComingSoonHint => 'This ask touches deploy, spend, credentials or security. It can\'t be answered from the phone yet.';

  @override
  String get mastermindIrisDevicesTitle => 'Iris devices';

  @override
  String get mastermindIrisDevicesAction => 'Iris devices';

  @override
  String get mastermindIrisDevicesEmpty => 'No devices enrolled yet';

  @override
  String get mastermindIrisDevicesLoadFailed => 'Couldn\'t load devices. Try again.';

  @override
  String get mastermindIrisDeviceStatusPending => 'Waiting for confirmation';

  @override
  String get mastermindIrisDeviceStatusConfirmed => 'Enrolled';

  @override
  String get mastermindIrisDeviceStatusExpired => 'Expired';

  @override
  String get mastermindIrisDeviceStatusRevoked => 'Revoked';

  @override
  String get mastermindIrisDeviceQa => 'QA';

  @override
  String mastermindIrisDeviceFingerprint(String prefix) {
    return 'Key $prefix';
  }

  @override
  String get mastermindIrisRevoke => 'Revoke';

  @override
  String get mastermindIrisRevokeConfirm => 'Tap again to revoke';

  @override
  String get mastermindIrisEnrol => 'Enrol this device';

  @override
  String get mastermindIrisEnrolUnavailable => 'This build can\'t create a device key yet.';

  @override
  String get mastermindIrisEnrolCode => 'Enrolment code';

  @override
  String mastermindIrisEnrolInstructions(String prefix) {
    return 'Open the Iris enrol page and confirm with your passkey. Check that the key starts with $prefix.';
  }

  @override
  String get mastermindIrisEnrolWaiting => 'Waiting for you to confirm. The code expires in 15 minutes.';

  @override
  String get mastermindIrisEnrolConfirmed => 'This device is enrolled.';

  @override
  String get mastermindIrisEnrolExpired => 'The code expired. Start again for a new one.';

  @override
  String get mastermindIrisEnrolFailed => 'Couldn\'t start enrolment. Try again.';

  @override
  String get mastermindIrisEnrolLimit => 'Too many enrolment attempts or pending devices. Try again later.';

  @override
  String get mastermindIrisEnrolAgain => 'Enrol again with a new key';

  @override
  String get mastermindIrisUnlockReason => 'Unlock Iris to read your inbox';

  @override
  String get mastermindIrisConfirmReason => 'Confirm this Iris action';

  @override
  String get mastermindIrisDeviceLocked => 'Iris is locked on this device. It will ask you to unlock again in a few minutes.';

  @override
  String get mastermindIrisDeviceLockedEnrol => 'If this keeps happening, enrol again with a new key.';

  @override
  String get mastermindIrisDeviceRevoked => 'This device was removed from Iris. Enrol again to keep using it.';

  @override
  String get mastermindIrisEnrolAgainAction => 'Enrol again';

  @override
  String get mastermindIrisClockSkew => 'Check your device clock. It doesn\'t match Iris.';

  @override
  String get mastermindIrisEnrolCodeConflict => 'That code is already in use. Try again.';

  @override
  String get mastermindIrisEnrolDeviceConflict => 'This key is already registered. Enrol again with a new key.';

  @override
  String get mastermindIrisRelayStopped => 'Relay stopped. Ask the owner to restore it.';

  @override
  String get mastermindIrisDevicesUnavailable => 'The device list isn\'t available yet. You can still enrol this device.';

  @override
  String get mastermindIrisDeviceCurrent => 'This device';

  @override
  String get mastermindIrisSendDisabled => 'Sending to Iris isn\'t available yet';

  @override
  String get mastermindIrisWritesOff => 'Sending to Iris is coming soon';

  @override
  String get mastermindIrisWritesNeedEnrol => 'Enrol this device to send messages.';

  @override
  String get mastermindAskCardTierDecision => 'Needs decision';

  @override
  String get mastermindAskCardTierFyi => 'FYI';

  @override
  String mastermindAskCardDue(String when) {
    return 'Due $when';
  }

  @override
  String get mastermindAskCardOverdue => 'Overdue';

  @override
  String get mastermindAskCardReversible => 'Reversible';

  @override
  String get mastermindAskCardOneWay => 'One-way';

  @override
  String get mastermindAskCardNeedsBiometric => 'Needs Face ID or fingerprint';

  @override
  String get mastermindAskCardExpired => 'Expired';

  @override
  String get mastermindAskCardAnsweredDiscord => 'Answered on Discord';

  @override
  String get mastermindAskCardAnsweredAgent => 'Answered by an agent';

  @override
  String get mastermindAskCardIncomplete => 'Incomplete card';

  @override
  String get mastermindAskCardIncompleteMessage => 'The publisher sent only part of this ask. One-tap answers are off. Open the full question, or reply in your own words.';

  @override
  String get mastermindAskCardExpiredMessage => 'This ask expired, so answering is closed.';

  @override
  String get mastermindAskCardOpenFull => 'Open full question';

  @override
  String get mastermindAskCardReplyInWords => 'Reply in your own words';

  @override
  String get mastermindAskCardAnswerWithBiometric => 'Open to answer with Face ID';

  @override
  String get mastermindAskCardShowFullText => 'Show full text';

  @override
  String get mastermindAskCardHideFullText => 'Show less';

  @override
  String mastermindAskCardMoreOptions(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '+$count more options',
      one: '+1 more option',
    );
    return '$_temp0';
  }

  @override
  String get mastermindAskCardFewerOptions => 'Show fewer options';

  @override
  String mastermindAskCardOptionCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count options',
      one: '1 option',
    );
    return '$_temp0';
  }

  @override
  String mastermindAskCardRecommendedOption(String option) {
    return 'Recommended: $option';
  }

  @override
  String mastermindAskCardRecommendedWhy(String option, String why) {
    return 'Recommended: $option. $why';
  }

  @override
  String get mastermindInboxTierUrgent => 'Urgent';

  @override
  String get mastermindInboxTierDecision => 'Needs a decision';

  @override
  String get mastermindInboxTierFyi => 'For your information';

  @override
  String mastermindInboxTierHeading(String tier, int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$tier, $count asks',
      one: '$tier, 1 ask',
    );
    return '$_temp0';
  }

  @override
  String mastermindInboxTierShowAll(int count) {
    return 'Show all ($count)';
  }

  @override
  String get mastermindInboxTierShowLess => 'Show less';

  @override
  String get mastermindInboxTierJump => 'Scrolls to this section';

  @override
  String get mastermindUndoWindow => 'Undo window';

  @override
  String get mastermindUndoOff => 'Off';

  @override
  String mastermindUndoSeconds(int seconds) {
    return '$seconds s';
  }

  @override
  String get mastermindReplySendNow => 'Send now';

  @override
  String get settingsPushSummary => 'Get alerts on this device';

  @override
  String get settingsTelemetrySummary => 'Help improve the app';

  @override
  String get settingsStorageSummary => 'Manage data on this device';

  @override
  String get settingsLearnMore => 'Learn more';

  @override
  String get assistantVoiceMessagePrompt => 'Listen to this voice message and respond.';

  @override
  String get notificationsUnreadLabel => 'Unread';

  @override
  String get mailAttachments => 'Attachments';

  @override
  String mailAttachmentsTab(int count) {
    return 'Attachments ($count)';
  }

  @override
  String get mailConversation => 'Conversation';

  @override
  String get mailThreadActions => 'Conversation actions';

  @override
  String get mailPaneResize => 'Resize the list and reader';

  @override
  String get mailNoAttachments => 'No attachments';

  @override
  String get mailMember => 'Member';

  @override
  String get mailReceived => 'Received';

  @override
  String get mailReplyToMessage => 'Reply to this message';

  @override
  String get mailReplyTo => 'Reply-to';

  @override
  String get mailMessageId => 'Message ID';

  @override
  String get mailInReplyTo => 'In-reply-to';

  @override
  String get mailOriginalRecipient => 'Original recipient';

  @override
  String get mailTechnicalHeaders => 'Technical headers';

  @override
  String get mailDateUnavailable => 'Date unavailable';

  @override
  String get mailMarkRead => 'Mark as read';

  @override
  String get mailFrom => 'From';

  @override
  String mailThreadMessageCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count messages',
      one: '1 message',
    );
    return '$_temp0';
  }

  @override
  String mailAttachmentCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count attachments',
      one: '1 attachment',
    );
    return '$_temp0';
  }

  @override
  String get mailProfilesRetry => 'Names unavailable · Retry';

  @override
  String get mailToMe => 'to me';

  @override
  String mailToRecipient(String name) {
    return 'to $name';
  }

  @override
  String get mailTimeJustNow => 'Just now';

  @override
  String mailTimeMinutesAgo(int count) {
    return '${count}m ago';
  }

  @override
  String mailTimeHoursAgo(int count) {
    return '${count}h ago';
  }

  @override
  String get mailFeedbackArchived => 'Archived';

  @override
  String get mailFeedbackTrashed => 'Moved to Trash';

  @override
  String get mailFeedbackKeptNewMessage => 'Kept: a new message arrived';

  @override
  String get mailFilterUnread => 'Unread';

  @override
  String get mailQuickFilter => 'Quick filter';

  @override
  String get mailMessageActions => 'Message actions';

  @override
  String get mailMarkInboxRead => 'Mark all inbox emails as read';

  @override
  String get mailMarkArchiveRead => 'Mark all archived emails as read';

  @override
  String get mailSynced => 'Up to date';

  @override
  String get mailSyncing => 'Syncing changes';

  @override
  String get mailSyncFailed => 'Sync needs attention';

  @override
  String mailTagCount(int count) {
    return '$count tags';
  }

  @override
  String mailMessageCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count messages',
      one: '1 message',
    );
    return '$_temp0';
  }

  @override
  String get mailUnknownSender => 'Unknown sender';

  @override
  String get mailBlocked => 'Blocked';

  @override
  String get mailNoCustomLabels => 'No custom labels';

  @override
  String get fleetStatusNeedsUser => 'Needs you';

  @override
  String get fleetStatusRunning => 'Running';

  @override
  String get fleetStatusWaitingReview => 'In review';

  @override
  String get fleetStatusWaitingCi => 'CI';

  @override
  String get fleetStatusBlocked => 'Blocked';

  @override
  String get fleetStatusQueued => 'Queued';

  @override
  String get fleetStatusDone => 'Done';

  @override
  String get fleetStatusUnknown => 'No status';

  @override
  String get fleetOwnerUnowned => 'Unowned';

  @override
  String get fleetEtaNone => 'No ETA';

  @override
  String get fleetUpdateNone => 'No update';

  @override
  String get fleetNeedsYouFallback => 'Waiting on your decision';

  @override
  String get fleetBlockedBy => 'Blocked by';

  @override
  String get fleetFieldStatus => 'Status';

  @override
  String get fleetFieldOwner => 'Owner';

  @override
  String get fleetFieldEta => 'ETA';

  @override
  String get fleetFieldUpdated => 'Updated';

  @override
  String get fleetLinksTitle => 'Links';

  @override
  String get fleetLinkPr => 'PR';

  @override
  String get fleetLinkCommit => 'Commit';

  @override
  String get fleetLinkThread => 'Thread';

  @override
  String get fleetLinkCopied => 'Copied';

  @override
  String get fleetStale => 'Stale';

  @override
  String get fleetJustNow => 'Just now';

  @override
  String fleetSpanMinutes(int count) {
    return '${count}m';
  }

  @override
  String fleetSpanHours(int count) {
    return '${count}h';
  }

  @override
  String fleetSpanDays(int count) {
    return '${count}d';
  }

  @override
  String fleetUpdatedAgo(String span) {
    return '$span ago';
  }

  @override
  String fleetEtaIn(String span) {
    return 'in $span';
  }

  @override
  String fleetEtaOverdueBy(String span) {
    return '$span overdue';
  }

  @override
  String fleetBlockedByTasks(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count blocking tasks',
      one: '1 blocking task',
    );
    return '$_temp0';
  }

  @override
  String financeSearchNoResults(String query) {
    return 'No results for “$query”';
  }

  @override
  String get financeFiltersHideResults => 'Your filters hide every transaction in this period.';

  @override
  String get financeGroupTransactionsBy => 'Group transactions by';

  @override
  String get financeClearFilters => 'Clear filters';

  @override
  String financeNoTransactionsInPeriod(String period) {
    return 'No transactions in $period';
  }

  @override
  String get financePeriodWeek => 'Week';

  @override
  String get financePeriodYear => 'Year';

  @override
  String get financePreviousPeriod => 'Previous period';

  @override
  String get financeNextPeriod => 'Next period';

  @override
  String get financePeriodChart => 'Daily money in and out';

  @override
  String financeBudgetPerDay(String amount) {
    return '$amount/day';
  }

  @override
  String get financeBudgetPerDayLabel => 'Per day';

  @override
  String get financeBudgetSpent => 'Spent';

  @override
  String get financeBudgetRemaining => 'Remaining';

  @override
  String get financeBudgetOnTrack => 'On track';

  @override
  String get financeBudgetNearLimit => 'Near limit';

  @override
  String get financeBudgetOverLabel => 'Over budget';

  @override
  String get financeBudgetPeriod => 'Period';

  @override
  String get financeInvoices => 'Invoices';

  @override
  String get financeInvoice => 'Invoice';

  @override
  String get financeInvoiceSubscriptions => 'Subscriptions';

  @override
  String get financeInvoiceNew => 'New invoice';

  @override
  String get financeInvoiceSubscriptionNew => 'Collect subscription payment';

  @override
  String get financeInvoiceCurrencyRefused => 'An invoice keeps its currency. Choose a wallet in the same currency.';

  @override
  String get financeInvoiceEmpty => 'No invoices found';

  @override
  String get financeInvoiceNoPending => 'No outstanding subscriptions found';

  @override
  String get financeInvoiceContent => 'Invoice description';

  @override
  String get financeInvoiceNotes => 'Notes';

  @override
  String get financeInvoiceCreator => 'Created by';

  @override
  String get financeInvoiceCustomer => 'Customer';

  @override
  String get financeInvoiceNoCustomers => 'No customers found';

  @override
  String get financeInvoiceNoStockRows => 'This product has no available stock variants';

  @override
  String get financeInvoiceCoverage => 'Coverage month';

  @override
  String get financeInvoicePrepaidMonths => 'Prepaid months';

  @override
  String get financeInvoiceTuitionOwedTitle => 'This customer still owes tuition';

  @override
  String get financeInvoiceTuitionOwedDescription => 'A standard invoice is not linked to a class or tuition months, so it will not settle this tuition. Use a class invoice instead.';

  @override
  String get financeInvoiceTuitionOwedAction => 'Class invoice';

  @override
  String financeInvoiceMonths(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count months',
      one: '1 month',
    );
    return '$_temp0';
  }

  @override
  String get financeInvoiceAddProduct => 'Add product';

  @override
  String get financeInvoiceDelete => 'Delete invoice';

  @override
  String get financeInvoiceUnconfirmed => 'Save could not be confirmed. Check the invoice list before trying again.';

  @override
  String get financeReports => 'Reports';

  @override
  String get financeReportNetMovement => 'Cumulative net movement';

  @override
  String get financeReportUncategorized => 'Uncategorized';

  @override
  String get financeReportUnavailable => 'Could not load report. Try a shorter period.';

  @override
  String financeReportByCategory(String kind) {
    return '$kind by category';
  }

  @override
  String get financeExportReady => 'Your CSV is ready.';

  @override
  String get financeExportTransactions => 'Export transactions';

  @override
  String get financeExportTransactionsDescription => 'Create a CSV with the current search and filters.';

  @override
  String get financeShareCsv => 'Share CSV';

  @override
  String get financeImportMoneyLover => 'Import from Money Lover';

  @override
  String get financeImportConfirm => 'Import transactions';

  @override
  String get financeImportHelp => 'Choose a Money Lover export up to 5 MB and 10,000 transactions.';

  @override
  String get financeImportDelimiter => 'Delimiter';

  @override
  String get financeImportTab => 'Tab';

  @override
  String get financeImportComma => 'Comma';

  @override
  String get financeImportSemicolon => 'Semicolon';

  @override
  String get financeImportPickFile => 'Choose file';

  @override
  String financeImportPreview(int count) {
    return '$count transactions ready';
  }

  @override
  String get financeImportInvalid => 'Check the file format, delimiter, and row limit.';

  @override
  String get financeImportWalletMismatch => 'Create or rename wallets so each file wallet matches one workspace wallet with the same currency.';

  @override
  String get financeImportUnconfirmed => 'Check the ledger before trying the import again.';

  @override
  String financeImportResult(int imported, int total) {
    return '$imported of $total transactions imported';
  }

  @override
  String get financeCreator => 'Creator';

  @override
  String get financeNoCreators => 'No transaction creators';

  @override
  String get financeUnknownCreator => 'Unknown creator';

  @override
  String get financeCustomDateRange => 'Custom date range';

  @override
  String get financeStartDate => 'Start date';

  @override
  String get financeEndDate => 'End date';

  @override
  String get financeWalletInterest => 'Interest tracking';

  @override
  String get financeInterestEnable => 'Enable interest tracking';

  @override
  String get financeInterestSettings => 'Interest settings';

  @override
  String get financeInterestOff => 'Interest tracking is off';

  @override
  String get financeInterestProvider => 'Provider';

  @override
  String get financeInterestTier => 'ZaloPay tier';

  @override
  String get financeInterestStandard => 'Standard';

  @override
  String get financeInterestGold => 'Gold';

  @override
  String get financeInterestDiamond => 'Diamond';

  @override
  String get financeInterestWalletCreation => 'Wallet creation date';

  @override
  String get financeInterestOngoing => 'Ongoing';

  @override
  String get financeInterestClearStart => 'Clear start date';

  @override
  String get financeInterestClearEnd => 'Clear end date';

  @override
  String get financeInterestAddRate => 'Add interest rate';

  @override
  String get financeInterestAnnualRate => 'Annual interest rate (%)';

  @override
  String get financeInterestEffectiveDate => 'Effective date';

  @override
  String get financeInterestRemove => 'Remove interest tracking';

  @override
  String get financeInterestRemoveDescription => 'This removes the tracking settings and rate history for this wallet.';

  @override
  String get financeInterestPaused => 'Tracking paused';

  @override
  String get financeInterestPause => 'Pause tracking';

  @override
  String get financeInterestResume => 'Resume tracking';

  @override
  String get financeInterestUnconfirmed => 'Refresh interest settings to check whether the change saved.';

  @override
  String get financeInterestMonthToDate => 'Month to date';

  @override
  String get financeInterestYearToDate => 'Year to date';

  @override
  String get financeInterestTotal => 'Interest earned';

  @override
  String get financeInterestProjection => 'Projected interest';

  @override
  String get financeInterestHistorical => 'Calculate historical interest';

  @override
  String get financeInterestRateHistory => 'Rate history';

  @override
  String financeInterestPercent(num rate) {
    return '$rate%';
  }

  @override
  String financeInterestDays(int count) {
    return '$count days';
  }

  @override
  String get financeCheckpointReviewed => 'Reviewed';

  @override
  String get financeCheckpointNeedsReview => 'Needs review';

  @override
  String get financeCheckpointMarkReviewed => 'Mark reviewed';

  @override
  String get financeCheckpointReopen => 'Reopen';

  @override
  String get financeCheckpointReviewChanged => 'Checkpoint changed. Review the latest balance.';

  @override
  String get financeInvoiceReports => 'Invoice reports';

  @override
  String financeInvoiceReportCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count invoices',
      one: '1 invoice',
    );
    return '$_temp0';
  }

  @override
  String get financeInvoiceByWallet => 'By wallet';

  @override
  String get financeInvoiceByCreator => 'By creator';

  @override
  String get financeReportRatesMissing => 'Exchange rates are unavailable for this report.';

  @override
  String get financeReportConverted => 'Estimated. Some amounts were converted from another currency.';

  @override
  String get financeExportInvoices => 'Export invoices';

  @override
  String get financeInvoiceShareFile => 'Share file';

  @override
  String get financeInvoiceExportFormat => 'File format';

  @override
  String get financeInvoiceExportError => 'Could not export all invoices. Narrow the search and try again.';

  @override
  String get financeCreditSummary => 'Credit summary';

  @override
  String get financeCreditLimit => 'Credit limit';

  @override
  String get financeCreditAvailable => 'Available credit';

  @override
  String get financeCreditOutstanding => 'Total outstanding';

  @override
  String get financeCreditStatementBalance => 'Statement balance';

  @override
  String get financeCreditCurrentActivity => 'Current cycle activity';

  @override
  String financeCreditUtilization(int percent) {
    return '$percent% of limit used';
  }

  @override
  String get financeCreditNextStatement => 'Next statement';

  @override
  String get financeCreditPaymentDue => 'Next payment due';

  @override
  String get financeCreditCharge => 'Record purchase';

  @override
  String get financeCreditPayment => 'Record card payment';

  @override
  String get financeCreditRefund => 'Record refund';

  @override
  String get financeInvoiceManualSubscription => 'New subscription';

  @override
  String get financeInvoiceNoEligibleGroups => 'No eligible groups for this month';

  @override
  String get financeInvoiceMoveWallet => 'Change invoice wallet';

  @override
  String financeInvoiceMoveCurrency(String currency) {
    return 'The invoice amount will keep its numeric value and use $currency.';
  }

  @override
  String get financeInvoiceHistory => 'Invoice history';

  @override
  String get financeInvoiceNoHistory => 'No invoice history';

  @override
  String get financeInvoiceRestore => 'Restore invoice';

  @override
  String get financeInvoiceRestoreHelp => 'Restore the invoice and its linked records from the recovery snapshot.';

  @override
  String get financeInvoiceRestoreError => 'Could not restore the invoice. Check the latest history.';

  @override
  String get financeInvoiceDeletedOnly => 'Deleted';

  @override
  String get financeInvoiceCreatedEvent => 'Created';

  @override
  String get financeInvoiceUpdatedEvent => 'Updated';

  @override
  String get financeInvoiceRestoredEvent => 'Restored';

  @override
  String get financeFeeLocks => 'Fee locks';

  @override
  String get financeFeeLocksEmpty => 'No tuition records for this month';

  @override
  String get financeFeeLockDraft => 'Draft';

  @override
  String get financeFeeLockLocked => 'Locked';

  @override
  String get financeFeeLockNone => 'No draft';

  @override
  String get financeFeeLockConfirm => 'Lock fees';

  @override
  String get financeFeeLockConfirmHelp => 'Save an immutable snapshot of the current draft.';

  @override
  String get financeFeeLockChanged => 'Refresh the fee lock before trying again.';

  @override
  String get financeFeeLockNotesPlaceholder => 'Add an optional note';

  @override
  String get financeFeeLockReasonPlaceholder => 'Explain why you are making this change';

  @override
  String get financeFeeLockReason => 'Reason';

  @override
  String get financeFeeLockSessions => 'Billable sessions';

  @override
  String get financeFeeLockNoLines => 'No configured tuition lines for this student';

  @override
  String get financePeriodDay => 'Day';

  @override
  String get financePeriodCustom => 'Custom';

  @override
  String get financeCheckpointsMismatched => 'Mismatched';

  @override
  String get financeCheckpointsUnchecked => 'Unchecked';

  @override
  String get financeCheckpointsArchived => 'Archived';

  @override
  String get financeCheckpointsBalanced => 'Balanced';

  @override
  String financeCheckpointsCheckedOn(String date) {
    return 'Checked $date';
  }

  @override
  String get financeCheckpointsSort => 'Sort wallets';

  @override
  String get financeCheckpointsSortName => 'Name';

  @override
  String get financeCheckpointsSortVariance => 'Largest variance';

  @override
  String get financeCheckpointsSortLastChecked => 'Least recently checked';

  @override
  String get financeCheckpointsNoMatches => 'No wallets match this filter';

  @override
  String financeCheckpointsLedgerPreview(String ledger, String variance) {
    return 'Ledger $ledger · Variance $variance';
  }

  @override
  String get financeWalletArchive => 'Archive';

  @override
  String get financeWalletRestore => 'Restore';

  @override
  String financeWalletArchivedToast(String wallet) {
    return '$wallet archived';
  }

  @override
  String financeWalletRestoredToast(String wallet) {
    return '$wallet restored';
  }

  @override
  String get financeUndo => 'Undo';

  @override
  String get settingsWorkspaceMembersSearchPlaceholder => 'Search members';

  @override
  String get settingsWorkspaceMembersRolesSection => 'Roles';

  @override
  String get settingsWorkspaceMembersRolesSaved => 'Roles updated';

  @override
  String get settingsWorkspaceMembersNoRoles => 'No roles assigned';

  @override
  String get settingsWorkspaceMembersRevokeTitle => 'Revoke invitation';

  @override
  String settingsWorkspaceMembersRevokeMessage(String email) {
    return '$email will no longer be able to join with this invitation.';
  }

  @override
  String settingsWorkspaceMembersLinkUsage(String uses, String expiry) {
    return '$uses uses · $expiry';
  }

  @override
  String settingsWorkspaceMembersLinkExpires(String date) {
    return 'Expires $date';
  }

  @override
  String get settingsWorkspaceRolesSearchPlaceholder => 'Search roles';

  @override
  String get settingsWorkspaceRolesSelectGroup => 'Select all';

  @override
  String get settingsWorkspaceRolesClearGroup => 'Clear all';

  @override
  String get settingsWorkspaceRolesAdminNote => 'Administrators have every permission in this workspace.';

  @override
  String settingsWorkspaceRolesMembersIncomplete(int added, int total) {
    return '$added of $total new members were added before an error stopped the rest. Save again to finish.';
  }

  @override
  String get settingsWorkspaceSecretsReveal => 'Show value';

  @override
  String get settingsWorkspaceSecretsHide => 'Hide value';

  @override
  String get settingsWorkspaceSecretsCopied => 'Secret value copied';

  @override
  String get settingsWorkspaceDangerZone => 'Danger zone';

  @override
  String get settingsWorkspaceDeleteTitle => 'Delete workspace';

  @override
  String get settingsWorkspaceDeleteAction => 'Delete permanently';

  @override
  String get settingsWorkspaceDeleteWarningTitle => 'This can\'t be undone';

  @override
  String settingsWorkspaceDeleteConsequenceData(String name) {
    return '$name and all of its tasks, documents, finance records, files and settings are permanently deleted.';
  }

  @override
  String get settingsWorkspaceDeleteConsequenceMembers => 'Every member loses access, and pending invitations and invite links stop working.';

  @override
  String get settingsWorkspaceDeleteConsequenceFinal => 'Deleted workspaces can\'t be restored.';

  @override
  String settingsWorkspaceDeleteConfirmLabel(String name) {
    return 'Type $name to confirm';
  }

  @override
  String get settingsWorkspaceDeleteMismatch => 'The name doesn\'t match this workspace.';

  @override
  String get settingsWorkspaceDeleteProtected => 'Deletion is locked for this workspace.';

  @override
  String get settingsWorkspaceDeleteSubscription => 'Resolve paid or unverified billing before deleting this workspace.';

  @override
  String get settingsWorkspaceDeleteOwnerOnly => 'Only the workspace owner can delete it.';

  @override
  String get settingsWorkspaceDeleteNotFound => 'This workspace no longer exists.';

  @override
  String get settingsWorkspaceDeleteUnavailable => 'Workspace deletion isn\'t available right now. Please try again later.';

  @override
  String settingsWorkspaceDeleted(String name) {
    return '$name was deleted';
  }

  @override
  String get assistantLiveFailurePaused => 'Live voice is paused right now. Text chat with Mira still works.';

  @override
  String get assistantLiveFailureDailyLimit => 'You\'ve used today\'s free Live time. It resets tomorrow.';

  @override
  String get assistantLiveFailureBusy => 'Another Live call is still open. End it, then try again.';

  @override
  String get assistantLiveFailureCredits => 'Not enough AI credits for Live. Top up or switch the credit source.';

  @override
  String get assistantLiveFailureCreditsNoTopUp => 'Not enough AI credits for Live. Switch the credit source.';

  @override
  String get assistantLiveFailureNotAllowed => 'Live isn\'t included in this workspace\'s plan.';

  @override
  String get assistantLiveFailureSignedOut => 'Your session expired. Sign in again to use Live.';

  @override
  String get assistantLiveFailureOffline => 'You\'re offline. Check your connection, then retry.';

  @override
  String get assistantLiveFailureTimeout => 'Mira took too long to pick up. Retry in a moment.';

  @override
  String get assistantLiveFailureServer => 'Mira\'s voice service hit a problem. Retry in a moment.';

  @override
  String get assistantLiveFailureDropped => 'The connection dropped. Mira is reconnecting.';

  @override
  String get assistantLiveFailureMicrophone => 'Microphone access is off. Allow it in Settings to talk with Mira.';

  @override
  String get assistantLiveFailureCamera => 'Camera access is off. Allow it in Settings to share video.';

  @override
  String get assistantLiveFailureNoWorkspace => 'Choose a workspace to start Live.';

  @override
  String get assistantLiveFailureUnknown => 'Mira couldn\'t start the call. Retry in a moment.';

  @override
  String get assistantLiveOpenSettings => 'Settings';

  @override
  String get assistantLiveCallListening => 'Listening';

  @override
  String get assistantLiveCallSpeaking => 'Speaking';

  @override
  String get assistantReplyFailedOffline => 'You\'re offline. Your message is saved; retry when you\'re back online.';

  @override
  String get assistantReplyFailedTimeout => 'Mira took too long to reply. Your message is saved.';

  @override
  String get assistantReplyFailedSignedOut => 'Your session expired. Sign in again to keep chatting.';

  @override
  String get assistantReplyFailedAccess => 'Mira can\'t reply here. Check AI credits or workspace access.';

  @override
  String get assistantReplyFailedPlan => 'This model or feature requires a higher plan. Your message is kept so you can switch models or upgrade.';

  @override
  String get assistantReplyFailedPlanApple => 'This model or feature isn\'t included with your current access. Your message is kept so you can switch models.';

  @override
  String get assistantReplyFailedCredits => 'You\'ve used all available AI credits for this workspace. Your message is kept so you can retry after topping up or upgrading.';

  @override
  String get assistantReplyFailedCreditsApple => 'You\'ve used all available AI credits for this workspace. Your message is kept so you can retry once more credits are available.';

  @override
  String get assistantReplyFailedDailyLimit => 'You\'ve reached today\'s AI usage limit on your current plan. Your message is kept—try again later or upgrade for higher limits.';

  @override
  String get assistantReplyFailedDailyLimitApple => 'You\'ve reached today\'s AI usage limit with your current access. Your message is kept so you can try again later.';

  @override
  String get assistantReplyDeniedUpgradeAction => 'Upgrade';

  @override
  String get assistantReplyDeniedLearnMoreAction => 'Learn more';

  @override
  String get assistantReplyDeniedInfoTitle => 'Why this request was blocked';

  @override
  String get assistantReplyFailedBusy => 'Mira is busy. Wait a moment, then retry.';

  @override
  String get assistantReplyFailedInterrupted => 'Mira couldn\'t finish this reply. Your message is saved.';

  @override
  String get assistantReplyFailedServer => 'Mira hit a server problem. Your message is saved.';

  @override
  String get assistantReplyFailedReload => 'Reload this chat to check Mira\'s reply.';

  @override
  String get financeDebts => 'Debts & loans';

  @override
  String get financeDebtNew => 'New debt or loan';

  @override
  String get financeDebtEditTitle => 'Edit debt or loan';

  @override
  String get financeDebtTypeDebt => 'Debt';

  @override
  String get financeDebtTypeLoan => 'Loan';

  @override
  String get financeDebtTypesDebt => 'Debts';

  @override
  String get financeDebtTypesLoan => 'Loans';

  @override
  String get financeDebtsNetPosition => 'Net position';

  @override
  String get financeDebtsYouOwe => 'You owe';

  @override
  String get financeDebtsOwedToYou => 'Owed to you';

  @override
  String get financeDebtsEmpty => 'No debts or loans';

  @override
  String get financeDebtsEmptyBody => 'Track money you owe and money you lent, with repayment progress.';

  @override
  String get financeDebtsNoMatches => 'Nothing matches these filters';

  @override
  String get financeDebtStatus => 'Status';

  @override
  String get financeDebtStatusAll => 'All statuses';

  @override
  String get financeDebtStatusActive => 'Active';

  @override
  String get financeDebtStatusPaid => 'Paid off';

  @override
  String get financeDebtStatusDefaulted => 'Defaulted';

  @override
  String get financeDebtStatusCancelled => 'Cancelled';

  @override
  String get financeDebtPrincipal => 'Principal';

  @override
  String get financeDebtAmountPaid => 'Amount paid';

  @override
  String get financeDebtInterestPaid => 'Interest paid';

  @override
  String get financeDebtRemaining => 'Remaining';

  @override
  String get financeDebtName => 'Name';

  @override
  String get financeDebtNamePlaceholder => 'Car loan';

  @override
  String get financeDebtNameRequired => 'Enter a name';

  @override
  String get financeDebtCounterparty => 'Counterparty';

  @override
  String get financeDebtCounterpartyPlaceholder => 'Person or organisation';

  @override
  String get financeDebtAmountPlaceholder => '0';

  @override
  String get financeDebtAmountRequired => 'Enter an amount above zero';

  @override
  String get financeDebtInterestRate => 'Interest rate (% a year)';

  @override
  String get financeDebtInterestType => 'Interest type';

  @override
  String get financeDebtInterestSimple => 'Simple';

  @override
  String get financeDebtInterestCompound => 'Compound';

  @override
  String financeDebtInterestValue(String rate, String type) {
    return '$rate% a year · $type';
  }

  @override
  String get financeDebtDueDate => 'Due date';

  @override
  String get financeDebtNoDueDate => 'No due date';

  @override
  String financeDebtDueOn(String date) {
    return 'Due $date';
  }

  @override
  String get financeDebtOverdue => 'Overdue';

  @override
  String get financeDebtNoWallet => 'No wallet';

  @override
  String get financeDebtDescriptionPlaceholder => 'Terms or reminders';

  @override
  String financeDebtRepaid(String percent) {
    return '$percent% repaid';
  }

  @override
  String get financeDebtSaved => 'Saved';

  @override
  String get financeDebtDeleted => 'Deleted';

  @override
  String financeDebtDeleteTitle(String name) {
    return 'Delete $name?';
  }

  @override
  String get financeDebtDeleteBody => 'This cannot be undone.';

  @override
  String get financeDebtStatusChanged => 'Status updated';

  @override
  String get financeDebtMarkPaid => 'Mark as paid';

  @override
  String get financeAnalytics => 'Analytics';

  @override
  String get financeAnalyticsClosing => 'Closing balance';

  @override
  String get financeAnalyticsOpening => 'Opening balance';

  @override
  String get financeAnalyticsNetChange => 'Net change';

  @override
  String get financeAnalyticsBalanceTrend => 'Balance trend';

  @override
  String get financeAnalyticsByCategory => 'By category';

  @override
  String financeAnalyticsShare(String percent) {
    return '$percent% of total';
  }

  @override
  String get financeAnalyticsNoCategories => 'No categorised activity in this period';

  @override
  String get financeAnalyticsErrorRequest => 'Analytics couldn\'t read this period. Update the app, then try again.';

  @override
  String get financeAnalyticsErrorSession => 'Your session expired. Sign out and back in to see analytics.';

  @override
  String get financeAnalyticsErrorServer => 'Analytics isn\'t responding right now. Try again in a moment.';

  @override
  String get financeAnalyticsErrorUnknown => 'Analytics didn\'t load. Try again.';

  @override
  String get financeMoreLoadFailed => 'Couldn\'t load your finance data. Check your connection and try again.';

  @override
  String get financeReportsNeedWallet => 'Add a wallet to see reports.';

  @override
  String financeBudgetAlertOver(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count budgets are over their limit',
      one: '1 budget is over its limit',
    );
    return '$_temp0';
  }

  @override
  String financeBudgetAlertNear(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count budgets are close to their limit',
      one: '1 budget is close to its limit',
    );
    return '$_temp0';
  }

  @override
  String financeBudgetAlertUsed(String name, String percent) {
    return '$name · $percent% used';
  }

  @override
  String get financeBudgetAlertView => 'View budgets';

  @override
  String get financeRecurringUpcoming => 'Next 30 days';

  @override
  String get financeRecurringAllRules => 'All rules';

  @override
  String get financeRecurringExpectedIn => 'Expected in';

  @override
  String get financeRecurringExpectedOut => 'Expected out';

  @override
  String get financeRecurringNoneUpcoming => 'Nothing due in the next 30 days';

  @override
  String get financePromotions => 'Promotions';

  @override
  String get financePromotion => 'Promotion';

  @override
  String get financePromotionNew => 'New promotion';

  @override
  String get financePromotionEdit => 'Edit promotion';

  @override
  String get financePromotionsEmpty => 'No promotions';

  @override
  String get financePromotionsEmptyBody => 'Create discount codes to apply to invoices.';

  @override
  String get financePromotionName => 'Name';

  @override
  String get financePromotionNamePlaceholder => 'Spring sale';

  @override
  String get financePromotionNameRequired => 'Enter a name';

  @override
  String get financePromotionCode => 'Code';

  @override
  String get financePromotionCodePlaceholder => 'SPRING10';

  @override
  String get financePromotionCodeRequired => 'Enter a code';

  @override
  String get financePromotionDescriptionPlaceholder => 'Who it is for and when it applies';

  @override
  String get financePromotionPercent => 'Percent';

  @override
  String get financePromotionAmount => 'Fixed amount';

  @override
  String get financePromotionValue => 'Discount';

  @override
  String get financePromotionValueInvalid => 'Enter a discount from 0 to 100%';

  @override
  String get financePromotionAmountInvalid => 'Enter an amount of 0 or more';

  @override
  String get financePromotionMaxUses => 'Usage limit';

  @override
  String get financePromotionMaxUsesPlaceholder => 'Unlimited';

  @override
  String get financePromotionMaxUsesInvalid => 'Enter a whole number above zero';

  @override
  String financePromotionUses(int used, int max) {
    return '$used of $max used';
  }

  @override
  String financePromotionUsesUnlimited(int used) {
    return '$used used';
  }

  @override
  String get financePromotionUsedUp => 'Used up';

  @override
  String get financePromotionSaved => 'Promotion saved';

  @override
  String get financePromotionDeleted => 'Promotion deleted';

  @override
  String financePromotionDeleteTitle(String name) {
    return 'Delete $name?';
  }

  @override
  String get financePromotionDeleteBody => 'This cannot be undone.';

  @override
  String get financePromotionNone => 'No promotion';

  @override
  String get mastermindFleetAgeNow => 'just now';

  @override
  String mastermindFleetAgeMinutes(int count) {
    return '$count min ago';
  }

  @override
  String mastermindFleetAgeHours(int count) {
    return '$count h ago';
  }

  @override
  String mastermindFleetAgeDays(int count) {
    return '$count d ago';
  }

  @override
  String mastermindFleetUpdated(String age) {
    return 'Updated $age';
  }

  @override
  String mastermindFleetStale(String age) {
    return 'Last fleet update $age.';
  }

  @override
  String mastermindFleetRefreshFailed(String age) {
    return 'Couldn\'t refresh · showing $age';
  }

  @override
  String mastermindFleetHeadlineNeedsYou(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count decisions need you',
      one: '1 decision needs you',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetHeadlineFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count lanes failed today',
      one: '1 lane failed today',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetHeadlineRunning(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count lanes running',
      one: '1 lane running',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetHeadlineQuiet => 'The fleet is quiet';

  @override
  String get mastermindFleetMachinesOnline => 'Machines online';

  @override
  String mastermindFleetMachinesValue(String online, String total) {
    return '$online of $total';
  }

  @override
  String get mastermindFleetOrchestratorWorking => 'Working';

  @override
  String get mastermindFleetOrchestratorWaiting => 'Waiting';

  @override
  String get mastermindFleetOrchestratorIdle => 'Idle';

  @override
  String get mastermindFleetOrchestratorOffline => 'Offline';

  @override
  String get mastermindFleetStateRunning => 'Running';

  @override
  String get mastermindFleetStateWaiting => 'Waiting';

  @override
  String get mastermindFleetStateQueued => 'Queued';

  @override
  String get mastermindFleetStateIdle => 'Idle';

  @override
  String get mastermindFleetStateFailed => 'Failed';

  @override
  String get mastermindFleetNeedsYouTitle => 'Needs you';

  @override
  String get mastermindFleetSeeAll => 'See all';

  @override
  String get mastermindFleetMachinesTitle => 'Machines';

  @override
  String mastermindFleetMachineActive(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count active lanes',
      one: '1 active lane',
      zero: 'No active lanes',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetMachineOnline => 'Online';

  @override
  String get mastermindFleetMachineStale => 'Not seen recently';

  @override
  String get mastermindFleetMachineOffline => 'Offline';

  @override
  String get mastermindFleetInboxEmpty => 'Nothing needs you';

  @override
  String get mastermindFleetAnsweredTitle => 'Answered';

  @override
  String get mastermindFleetUrgent => 'Urgent';

  @override
  String get mastermindFleetHigh => 'High priority';

  @override
  String get mastermindFleetFyi => 'FYI';

  @override
  String get mastermindFleetRecommended => 'Recommended';

  @override
  String mastermindFleetDue(String time) {
    return 'Due $time';
  }

  @override
  String get mastermindFleetApprove => 'Approve';

  @override
  String get mastermindFleetHold => 'Hold';

  @override
  String get mastermindFleetReply => 'Reply';

  @override
  String mastermindFleetReplyTitle(String name) {
    return 'Reply to $name';
  }

  @override
  String get mastermindFleetReplyPlaceholder => 'Your answer';

  @override
  String get mastermindFleetReplySend => 'Send';

  @override
  String get mastermindFleetAnswerApproved => 'Approved';

  @override
  String get mastermindFleetAnswerHeld => 'On hold';

  @override
  String get mastermindFleetAnswerReplied => 'Replied';

  @override
  String mastermindFleetAnswerWaiting(String name) {
    return 'Waiting for $name';
  }

  @override
  String mastermindFleetAnswerReceived(String name) {
    return 'Received by $name';
  }

  @override
  String get mastermindFleetAnswerSending => 'Sending';

  @override
  String get mastermindFleetAnswerNotSent => 'Not sent';

  @override
  String get mastermindFleetByMachine => 'By machine';

  @override
  String get mastermindFleetByProvider => 'By provider';

  @override
  String get mastermindFleetLanesEmpty => 'No lanes here';

  @override
  String get mastermindFleetOtherProvider => 'Other';

  @override
  String get mastermindFleetNotPublishedTitle => 'The fleet hasn\'t synced yet';

  @override
  String get mastermindFleetUnavailableTitle => 'Can\'t reach the fleet';

  @override
  String get mastermindFleetUnreadableTitle => 'Update the app to read the latest fleet data';

  @override
  String get assistantLiveBlockedPlanShort => 'Included with paid plans';

  @override
  String get assistantLiveBlockedCreditsShort => 'Not enough AI credits';

  @override
  String get assistantLiveBlockedLimitShort => 'Live limit reached';

  @override
  String get assistantLiveBlockedRoleShort => 'Ask an admin for access';

  @override
  String get assistantLiveBlockedPausedShort => 'Temporarily unavailable';

  @override
  String get assistantLiveBlockedPlanTitle => 'Live is included with paid plans';

  @override
  String get assistantLiveBlockedCreditsTitle => 'Top up to use Live';

  @override
  String get assistantLiveBlockedLimitTitle => 'You\'ve reached the Live limit';

  @override
  String get assistantLiveBlockedRoleTitle => 'You don\'t have Live access here';

  @override
  String get assistantLiveBlockedPausedTitle => 'Live is temporarily unavailable';

  @override
  String assistantLiveBlockedPlanBody(String plans) {
    return 'Upgrade to $plans to talk with Mira by voice.';
  }

  @override
  String assistantLiveBlockedCreditsBody(String balance, String minimum) {
    return 'You have $balance credits. Live needs at least $minimum.';
  }

  @override
  String assistantLiveBlockedLimitBodyToday(String time) {
    return 'You can start again at $time.';
  }

  @override
  String assistantLiveBlockedLimitBodyOn(String date, String time) {
    return 'You can start again on $date at $time.';
  }

  @override
  String get assistantLiveBlockedLimitBodyLater => 'Try again a little later.';

  @override
  String get assistantLiveBlockedRoleBody => 'A workspace owner or admin can give you access.';

  @override
  String get assistantLiveBlockedPausedBody => 'We\'re on it. Text chat with Mira still works.';

  @override
  String assistantLiveBlockedBilledTo(String workspace) {
    return 'Billed to: $workspace';
  }

  @override
  String get assistantLiveBlockedPersonalWorkspace => 'Personal workspace';

  @override
  String get assistantLiveBlockedOpenBilling => 'Open billing';

  @override
  String get assistantLiveBlockedManageOnWeb => 'Manage your plan on the web at tuturuuu.com.';

  @override
  String get assistantLiveBlockedIosPlanTitle => 'Live is unavailable with your current access';

  @override
  String get assistantLiveBlockedIosPlanBody => 'You can still chat with Mira by text.';

  @override
  String get assistantLiveBlockedIosCreditsTitle => 'Insufficient credits for Live';

  @override
  String get assistantLiveBlockedIosPlanShort => 'Unavailable with your current access';

  @override
  String get financeInterestAnnualRatePlaceholder => 'e.g. 4.5';

  @override
  String get assistantLiveBlockedGotIt => 'Got it';

  @override
  String get assistantLiveBlockedNotNow => 'Not now';

  @override
  String get assistantLiveBlockedSeeWhy => 'See why';

  @override
  String assistantLiveBlockedLockedLabel(String reason) {
    return 'Live is locked. $reason';
  }

  @override
  String get financeInvoiceItems => 'Items';

  @override
  String get financeInvoiceSubtotal => 'Subtotal';

  @override
  String get financeInvoiceAdjustment => 'Discount';

  @override
  String get financeInvoiceTotal => 'Total';

  @override
  String get financeInvoiceShare => 'Share invoice';

  @override
  String financeInvoiceLineDetail(String quantity, String unit, String price) {
    return '$quantity $unit × $price';
  }

  @override
  String get financeInvoiceLinesUnavailable => 'Could not load the invoice items';

  @override
  String get financeInvoiceSurcharge => 'Adjustment';

  @override
  String get financeWalletRoleAccess => 'Role access';

  @override
  String get financeWalletRoleGrant => 'Grant role';

  @override
  String get financeWalletRoleEmpty => 'No roles have access';

  @override
  String get financeWalletRoleEmptyBody => 'Members see this wallet through the roles granted here.';

  @override
  String get financeWalletRoleAllGranted => 'Every role already has access';

  @override
  String get financeWalletRoleWindow => 'History window';

  @override
  String get financeWalletRoleWindow1Day => 'Last day';

  @override
  String get financeWalletRoleWindow3Days => 'Last 3 days';

  @override
  String get financeWalletRoleWindow7Days => 'Last 7 days';

  @override
  String get financeWalletRoleWindow2Weeks => 'Last 2 weeks';

  @override
  String get financeWalletRoleWindow1Month => 'Last month';

  @override
  String get financeWalletRoleWindow1Quarter => 'Last quarter';

  @override
  String get financeWalletRoleWindow1Year => 'Last year';

  @override
  String get financeWalletRoleWindowCustom => 'Custom';

  @override
  String financeWalletRoleWindowDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Last $count days',
      one: 'Last day',
    );
    return '$_temp0';
  }

  @override
  String get financeWalletRoleCustomDays => 'Days of history';

  @override
  String get financeWalletRoleCustomDaysInvalid => 'Enter 1 to 365 days';

  @override
  String get financeWalletRoleRevoke => 'Revoke access';

  @override
  String financeWalletRoleRevokeTitle(String role) {
    return 'Revoke $role?';
  }

  @override
  String get financeWalletRoleRevokeBody => 'Members with only this role stop seeing the wallet.';

  @override
  String get financeWalletRoleSaved => 'Role access saved';

  @override
  String get financeWalletRoleRevoked => 'Role access revoked';

  @override
  String get financeInterestPendingDeposits => 'Waiting to earn interest';

  @override
  String financeInterestDepositedOn(String date) {
    return 'Deposited $date';
  }

  @override
  String financeInterestStartsIn(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Earns in $count days',
      one: 'Earns from tomorrow',
      zero: 'Earns from today',
    );
    return '$_temp0';
  }

  @override
  String get financeInterestProjectionChart => 'Projected interest';

  @override
  String get mastermindFleetNowEyebrow => 'What\'s happening now';

  @override
  String mastermindFleetDigestLanes(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count lanes are running.',
      one: '1 lane is running.',
      zero: 'No lanes are running.',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetDigestFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count lanes failed.',
      one: '1 lane failed.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetDigestFrozen => 'Main is frozen.';

  @override
  String mastermindFleetDigestFrozenReason(String reason) {
    return 'Main is frozen: $reason.';
  }

  @override
  String mastermindFleetDigestQueued(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count commits are queued behind it.',
      one: '1 commit is queued behind it.',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetDigestLogins(int count, String list) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count logins are blocking work: $list.',
      one: 'One login is blocking work: $list.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetDigestProductionDown => 'Production is down.';

  @override
  String get mastermindFleetDigestProductionDegraded => 'Production is degraded.';

  @override
  String mastermindFleetDigestIncidents(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count incidents are open.',
      one: '1 incident is open.',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetLoginOn(String service, String machine) {
    return '$service on $machine';
  }

  @override
  String get mastermindFleetKpiRunning => 'Running lanes';

  @override
  String get mastermindFleetKpiNeedsYou => 'Need you';

  @override
  String get mastermindFleetKpiLogins => 'Blocked on login';

  @override
  String get mastermindFleetReleaseMain => 'Main';

  @override
  String get mastermindFleetReleaseProduction => 'Production';

  @override
  String get mastermindFleetReleaseMigrations => 'Migrations';

  @override
  String get mastermindFleetReleaseIncidents => 'Incidents';

  @override
  String get mastermindFleetAlertsTitle => 'SLO burn alerts';

  @override
  String get mastermindFleetAlertPage => 'Page';

  @override
  String get mastermindFleetAlertTicket => 'Ticket';

  @override
  String get mastermindFleetAlertAvailability => 'Availability';

  @override
  String get mastermindFleetAlertLatency => 'Latency';

  @override
  String mastermindFleetAlertBurn(String indicator, String long, String short) {
    return '$indicator · burn $long× long, $short× short';
  }

  @override
  String mastermindFleetHeadlinePaging(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count SLOs are paging',
      one: '1 SLO is paging',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetDigestAlerts(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count SLO alerts are firing.',
      one: '1 SLO alert is firing.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetMainOpen => 'Open';

  @override
  String get mastermindFleetMainFrozen => 'Frozen';

  @override
  String mastermindFleetQueued(int count) {
    return '$count queued';
  }

  @override
  String get mastermindFleetProductionHealthy => 'Healthy';

  @override
  String get mastermindFleetProductionDegraded => 'Degraded';

  @override
  String get mastermindFleetProductionDown => 'Down';

  @override
  String get mastermindFleetProductionUnknown => 'Unknown';

  @override
  String mastermindFleetMigrationsPending(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count pending',
      zero: 'None pending',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetMigrationIdle => 'Idle';

  @override
  String get mastermindFleetMigrationStaging => 'On staging';

  @override
  String get mastermindFleetMigrationGated => 'Production gated';

  @override
  String get mastermindFleetMigrationApplying => 'Applying';

  @override
  String get mastermindFleetMigrationFailed => 'Failed';

  @override
  String mastermindFleetIncidentsOpen(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count open',
      zero: 'None open',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetTierUrgent => 'Urgent';

  @override
  String get mastermindFleetTierAccess => 'Access requests';

  @override
  String get mastermindFleetTierDecide => 'Needs a decision';

  @override
  String get mastermindFleetTierFyi => 'For your information';

  @override
  String mastermindFleetDueIn(String time) {
    return 'Due in $time';
  }

  @override
  String get mastermindFleetPastDeadline => 'Past deadline';

  @override
  String mastermindFleetCountdownHours(int hours, int minutes) {
    return '$hours h $minutes min';
  }

  @override
  String get mastermindFleetWhy => 'Why';

  @override
  String get mastermindFleetIfNoAnswer => 'If no answer';

  @override
  String get mastermindFleetFrom => 'From';

  @override
  String get mastermindFleetMore => 'More';

  @override
  String get mastermindFleetFewer => 'Fewer';

  @override
  String get mastermindFleetSnooze => 'Snooze';

  @override
  String get mastermindFleetSnooze15 => '15 minutes';

  @override
  String get mastermindFleetSnooze60 => '1 hour';

  @override
  String get mastermindFleetSnoozeMorning => 'Tomorrow 08:00';

  @override
  String get mastermindFleetSnoozeDeadline => 'Until 5 min before deadline';

  @override
  String get mastermindFleetSnoozedTitle => 'Snoozed';

  @override
  String mastermindFleetSnoozedUntil(String time) {
    return 'Back at $time';
  }

  @override
  String mastermindFleetSnoozedToast(String time) {
    return 'Snoozed until $time';
  }

  @override
  String get mastermindFleetUnsnooze => 'Show now';

  @override
  String get mastermindFleetUndo => 'Undo';

  @override
  String get mastermindFleetAnswerQueued => 'About to send';

  @override
  String get mastermindFleetAnswerClosed => 'This request has already closed';

  @override
  String get mastermindFleetAnswerSignedIn => 'Signed in';

  @override
  String get mastermindFleetAnsweredOnMastermind => 'Answered on Mastermind';

  @override
  String get mastermindFleetAnsweredOnMobile => 'Answered on mobile';

  @override
  String get mastermindFleetAnsweredOnWhatsapp => 'Answered on WhatsApp';

  @override
  String get mastermindFleetAnsweredOnCli => 'Answered in the CLI';

  @override
  String get mastermindFleetResolvedClosed => 'Closed';

  @override
  String get mastermindFleetLoginWaiting => 'Waiting for you';

  @override
  String get mastermindFleetLoginApproved => 'Checking sign-in';

  @override
  String get mastermindFleetLoginVerified => 'Verified by agent';

  @override
  String get mastermindFleetLoginExpired => 'Expired';

  @override
  String get mastermindFleetLoginFailed => 'Sign-in not detected';

  @override
  String mastermindFleetExpiresIn(String time) {
    return 'Expires in $time';
  }

  @override
  String get mastermindFleetCopyCode => 'Copy code';

  @override
  String get mastermindFleetCodeCopied => 'Code copied';

  @override
  String mastermindFleetDeviceCode(String code) {
    return 'Device code $code';
  }

  @override
  String mastermindFleetOpenHost(String host) {
    return 'Open $host';
  }

  @override
  String mastermindFleetFinishOn(String machine) {
    return 'Finish on $machine';
  }

  @override
  String get mastermindFleetSignedIn => 'I signed in';

  @override
  String get mastermindFleetSnoozeFailed => 'Couldn\'t snooze on this device';

  @override
  String get mastermindFleetAccessTitle => 'Fleet access';

  @override
  String get mastermindFleetAccessViewStatus => 'Status';

  @override
  String get mastermindFleetAccessViewRequests => 'Requests';

  @override
  String get mastermindFleetAccessViewLink => 'Chat link';

  @override
  String get mastermindFleetAccessViewApprovals => 'Approvals';

  @override
  String get mastermindFleetAccessKpiLanes => 'Lanes';

  @override
  String get mastermindFleetAccessKpiRunning => 'Running';

  @override
  String get mastermindFleetAccessKpiBlocked => 'Blocked';

  @override
  String get mastermindFleetAccessKpiReady => 'Ready';

  @override
  String mastermindFleetAccessGenerated(String time) {
    return 'Generated $time';
  }

  @override
  String mastermindFleetAccessReceived(String time) {
    return 'Received $time';
  }

  @override
  String get mastermindFleetAccessStale => 'Stale';

  @override
  String mastermindFleetAccessEta(String time) {
    return 'ETA $time';
  }

  @override
  String get mastermindFleetAccessNoDigest => 'Nothing published for your projects yet';

  @override
  String get mastermindFleetAccessNoLanes => 'No lanes';

  @override
  String get mastermindFleetAccessLanePlanned => 'Planned';

  @override
  String get mastermindFleetAccessLaneRunning => 'Running';

  @override
  String get mastermindFleetAccessLaneBlocked => 'Blocked';

  @override
  String get mastermindFleetAccessLaneReady => 'Ready';

  @override
  String get mastermindFleetAccessLaneDone => 'Done';

  @override
  String get mastermindFleetAccessLanePaused => 'Paused';

  @override
  String get mastermindFleetAccessBlockerDependency => 'Dependency';

  @override
  String get mastermindFleetAccessBlockerReview => 'Review';

  @override
  String get mastermindFleetAccessBlockerCi => 'CI';

  @override
  String get mastermindFleetAccessBlockerApproval => 'Approval';

  @override
  String get mastermindFleetAccessBlockerReleaseHold => 'Release hold';

  @override
  String get mastermindFleetAccessBlockerCapacity => 'Capacity';

  @override
  String get mastermindFleetAccessBlockerIncident => 'Incident';

  @override
  String get mastermindFleetAccessNewRequest => 'New request';

  @override
  String get mastermindFleetAccessNoRequests => 'No requests yet';

  @override
  String get mastermindFleetAccessShowOlder => 'Show older';

  @override
  String get mastermindFleetAccessKindStatusQuestion => 'Status question';

  @override
  String get mastermindFleetAccessKindComment => 'Comment';

  @override
  String get mastermindFleetAccessKindPrioritySet => 'Set priority';

  @override
  String get mastermindFleetAccessKindApproveItem => 'Approve readiness item';

  @override
  String get mastermindFleetAccessKindWorkCreate => 'Create work';

  @override
  String get mastermindFleetAccessKindWorkRedirect => 'Redirect work';

  @override
  String get mastermindFleetAccessKindLanePause => 'Pause lane';

  @override
  String get mastermindFleetAccessKindApproveDeploy => 'Approve deploy';

  @override
  String get mastermindFleetAccessKindApproveProductionChange => 'Approve production change';

  @override
  String get mastermindFleetAccessStatePendingApproval => 'Waiting for approval';

  @override
  String get mastermindFleetAccessStateApproved => 'Approved';

  @override
  String get mastermindFleetAccessStateRejected => 'Rejected';

  @override
  String get mastermindFleetAccessStateClaimed => 'Picked up';

  @override
  String get mastermindFleetAccessStateDispatched => 'Dispatched';

  @override
  String get mastermindFleetAccessStateDone => 'Done';

  @override
  String get mastermindFleetAccessStateFailed => 'Failed';

  @override
  String get mastermindFleetAccessStateExpired => 'Expired';

  @override
  String get mastermindFleetAccessStateCancelled => 'Cancelled';

  @override
  String get mastermindFleetAccessSubmit => 'Send request';

  @override
  String get mastermindFleetAccessSubmitted => 'Request sent';

  @override
  String get mastermindFleetAccessChoose => 'Choose';

  @override
  String get mastermindFleetAccessFieldKind => 'Request type';

  @override
  String get mastermindFleetAccessFieldProject => 'Project';

  @override
  String get mastermindFleetAccessFieldTopic => 'Topic';

  @override
  String get mastermindFleetAccessFieldTarget => 'Target';

  @override
  String get mastermindFleetAccessFieldTargetPlaceholder => 'Catalog key';

  @override
  String get mastermindFleetAccessFieldPriority => 'Priority';

  @override
  String get mastermindFleetAccessFieldTemplate => 'Template';

  @override
  String get mastermindFleetAccessFieldObjective => 'Objective';

  @override
  String get mastermindFleetAccessFieldEnvironment => 'Environment';

  @override
  String get mastermindFleetAccessFieldCommit => 'Commit SHA';

  @override
  String get mastermindFleetAccessFieldCommitPlaceholder => '40-character SHA';

  @override
  String get mastermindFleetAccessFieldQuote => 'Note';

  @override
  String get mastermindFleetAccessFieldQuotePlaceholder => 'Add a note';

  @override
  String get mastermindFleetAccessTopicStatus => 'Status';

  @override
  String get mastermindFleetAccessTopicReadiness => 'Readiness';

  @override
  String get mastermindFleetAccessTopicTimeline => 'Timeline';

  @override
  String get mastermindFleetAccessPriorityLow => 'Low';

  @override
  String get mastermindFleetAccessPriorityNormal => 'Normal';

  @override
  String get mastermindFleetAccessPriorityHigh => 'High';

  @override
  String get mastermindFleetAccessPriorityUrgent => 'Urgent';

  @override
  String get mastermindFleetAccessTemplateInvestigation => 'Investigation';

  @override
  String get mastermindFleetAccessTemplateMaintenance => 'Maintenance';

  @override
  String get mastermindFleetAccessTemplateRegressionFix => 'Regression fix';

  @override
  String get mastermindFleetAccessObjectiveInvestigate => 'Investigate';

  @override
  String get mastermindFleetAccessObjectiveVerify => 'Verify';

  @override
  String get mastermindFleetAccessObjectivePrepareReview => 'Prepare review';

  @override
  String get mastermindFleetAccessEnvironmentStaging => 'Staging';

  @override
  String get mastermindFleetAccessEnvironmentProduction => 'Production';

  @override
  String get mastermindFleetAccessErrorRequired => 'Required';

  @override
  String get mastermindFleetAccessErrorTarget => 'Use lowercase letters, digits, - or _';

  @override
  String get mastermindFleetAccessErrorCommit => 'Enter the full 40-character SHA';

  @override
  String get mastermindFleetAccessErrorQuoteTooLong => 'Keep it under 1,000 characters';

  @override
  String get mastermindFleetAccessFailureSession => 'Fleet couldn\'t verify your session';

  @override
  String get mastermindFleetAccessFailureForbidden => 'This account no longer has Fleet access';

  @override
  String get mastermindFleetAccessFailureQuota => 'Request limit reached. Try again later';

  @override
  String get mastermindFleetAccessFailureStale => 'The project catalog changed. Check the target and try again';

  @override
  String get mastermindFleetAccessFailureInvalid => 'Fleet didn\'t accept this request';

  @override
  String get mastermindFleetAccessFailureUnavailable => 'Can\'t reach Fleet';

  @override
  String get mastermindFleetAccessFailureUnreadable => 'Couldn\'t read Fleet\'s answer';

  @override
  String get mastermindFleetAccessFailureInvalidConfirmation => 'The link ID or code is wrong or expired';

  @override
  String get mastermindFleetAccessFailureAlreadyLinked => 'This chat account is already linked';

  @override
  String get mastermindFleetAccessLinkStart => 'Get a link code';

  @override
  String get mastermindFleetAccessLinkSendCode => 'Send this code to Mira in a private chat';

  @override
  String mastermindFleetAccessLinkExpiresIn(String time) {
    return 'Expires in $time';
  }

  @override
  String get mastermindFleetAccessLinkExpired => 'Code expired';

  @override
  String get mastermindFleetAccessLinkNewCode => 'New code';

  @override
  String get mastermindFleetAccessLinkCopy => 'Copy';

  @override
  String get mastermindFleetAccessLinkCopied => 'Code copied';

  @override
  String mastermindFleetAccessLinkCodeLabel(String code) {
    return 'Link code $code';
  }

  @override
  String get mastermindFleetAccessLinkIdField => 'Link ID';

  @override
  String get mastermindFleetAccessLinkConfirmationField => 'Confirmation code';

  @override
  String get mastermindFleetAccessLinkFromReply => 'From Mira\'s reply';

  @override
  String get mastermindFleetAccessLinkIdInvalid => 'Paste the ID exactly as Mira sent it';

  @override
  String get mastermindFleetAccessLinkConfirmationInvalid => 'Paste the 43-character code exactly';

  @override
  String get mastermindFleetAccessLinkCheck => 'Check link';

  @override
  String get mastermindFleetAccessLinkChannel => 'Channel';

  @override
  String get mastermindFleetAccessLinkAccount => 'Account';

  @override
  String get mastermindFleetAccessLinkConfirm => 'Confirm link';

  @override
  String get mastermindFleetAccessLinkStartOver => 'Start over';

  @override
  String mastermindFleetAccessLinkLinked(String account, String channel) {
    return 'Linked to $account on $channel';
  }

  @override
  String get mastermindFleetAccessApprovalsUnavailable => 'Approvals aren\'t available in the app yet';

  @override
  String get mastermindFleetAccessNeedsOwnerApproval => 'Needs Owner approval';

  @override
  String get mastermindFleetAccessSentForOwnerApproval => 'Sent for Owner approval.';

  @override
  String get mastermindFleetAccessDiscardTitle => 'Discard this request?';

  @override
  String get mastermindFleetAccessDiscard => 'Discard';

  @override
  String get mastermindFleetAccessKeepEditing => 'Keep editing';

  @override
  String get mastermindFleetAccessAppDescription => 'Fleet status, requests and chat links';

  @override
  String mastermindFleetAgeSeconds(int count) {
    return '$count s ago';
  }

  @override
  String mastermindFleetAnswerRetrying(int seconds) {
    return 'Not sent yet · retrying in $seconds s';
  }

  @override
  String get mastermindFleetAnswerRetryNow => 'Retry now';

  @override
  String get mastermindFleetAnswerClosedBeforeSent => 'This request closed before your answer arrived';

  @override
  String mastermindFleetAnswerRejected(String reason) {
    return 'Not delivered · $reason';
  }

  @override
  String get mastermindFleetRejectUnknownOption => 'That option is no longer offered';

  @override
  String get mastermindFleetRejectInvalid => 'The fleet refused this answer';

  @override
  String get mastermindFleetRejectForbidden => 'Your fleet access changed';

  @override
  String get mastermindFleetDismiss => 'Dismiss';

  @override
  String get mastermindFleetUndeliveredTitle => 'Not delivered';

  @override
  String mastermindFleetSendToIris(String name) {
    return 'Send to $name as a note';
  }

  @override
  String mastermindFleetIrisSendFailed(String name) {
    return 'Couldn\'t reach $name';
  }

  @override
  String mastermindFleetIrisNote(String title, String text) {
    return 'About \"$title\": $text';
  }

  @override
  String mastermindFleetAnswerChallenged(int seconds) {
    return 'Couldn\'t deliver: the server asked for a browser check · retrying in $seconds s';
  }

  @override
  String get mastermindFleetRejectChallenge => 'the server asked for a browser check. Reply on WhatsApp';

  @override
  String get mastermindUsageAllMachines => 'All machines';

  @override
  String get mastermindUsageAllProviders => 'All providers';

  @override
  String get mastermindUsageAvailable => 'Available';

  @override
  String get mastermindUsageAwaitingRefresh => 'Awaiting quota refresh';

  @override
  String get mastermindUsageCacheRead => 'Cache read';

  @override
  String get mastermindUsageCacheWrite => 'Cache write';

  @override
  String get mastermindUsageCostByAccount => 'Cost by account (USD)';

  @override
  String get mastermindUsageCostByDay => 'Cost by day (USD, ICT)';

  @override
  String get mastermindUsageCostByModel => 'Cost by model (USD)';

  @override
  String get mastermindUsageDay => 'Day';

  @override
  String get mastermindUsageDisabled => 'Provider is disabled or unavailable on this machine.';

  @override
  String get mastermindUsageEmailMissing => 'Account email unavailable';

  @override
  String get mastermindUsageInput => 'Uncached input';

  @override
  String mastermindUsageLastReceived(String age) {
    return 'Last received $age';
  }

  @override
  String get mastermindUsageLimited => 'Limited';

  @override
  String get mastermindUsageMachine => 'Machine';

  @override
  String get mastermindUsageMissing => 'Unavailable';

  @override
  String get mastermindUsageModel => 'Model';

  @override
  String get mastermindUsageNoConfirmedQuota => 'No current quota confirmed';

  @override
  String get mastermindUsageOutput => 'Output';

  @override
  String get mastermindUsagePartial => 'Some usage or prices are missing. Totals include the priced records available.';

  @override
  String get mastermindUsageProvider => 'Provider';

  @override
  String get mastermindUsageReadiness => 'What can run now';

  @override
  String get mastermindUsageSession => 'Session used';

  @override
  String get mastermindUsageSessionLimited => 'Session limit reached.';

  @override
  String get mastermindUsageSignInRequired => 'Sign-in required.';

  @override
  String get mastermindUsageSpendLimited => 'Provider spend cap reached.';

  @override
  String get mastermindUsageStale => 'Stale';

  @override
  String get mastermindUsageTokens => 'Token usage';

  @override
  String get mastermindUsageUnattributed => 'Account unavailable';

  @override
  String get mastermindUsageUnsupported => 'This provider does not report quota here.';

  @override
  String get mastermindUsageWeekly => 'Weekly used';

  @override
  String get mastermindUsageWeeklyLimited => 'Weekly limit reached.';

  @override
  String get mastermindUsageNext => 'Next';

  @override
  String get mastermindUsagePrevious => 'Previous';

  @override
  String get mastermindUsageMonthly => 'Monthly used';

  @override
  String get mastermindUsageMonthlyLimited => 'Monthly limit reached.';

  @override
  String get mastermindUsageNotReported => 'Signed in, but the provider has not reported a quota window.';

  @override
  String get mastermindUsageProviderUnavailable => 'The provider reported its quota as unavailable.';

  @override
  String get mastermindUsageNoAccountAvailable => 'No account can run now. Each one is limited, signed out or disabled.';

  @override
  String get mastermindUsageReaderNotConfigured => 'No usage reader is set up for this machine, so its quota is not read.';

  @override
  String get mastermindUsageReaderMissing => 'This machine\'s usage reader credential is missing on the publisher.';

  @override
  String get mastermindUsageReaderRefused => 'This machine refused the usage reader credential. Issue a new reader token.';

  @override
  String get mastermindUsageEnvironmentMismatch => 'The machine answered as a different T3 environment, so usage was not read.';

  @override
  String get mastermindUsageConfigInvalid => 'The usage reader settings for this machine are invalid.';

  @override
  String get mastermindUsageUnreachable => 'The machine did not answer the usage read.';

  @override
  String get mastermindUsageQuotaNotReported => 'The machine answered without a quota reading.';

  @override
  String get mastermindUsageReadFailed => 'The usage read failed on this machine.';

  @override
  String mastermindUsagePartialUnread(String machines) {
    return 'No usage records from $machines.';
  }

  @override
  String mastermindUsagePartialSources(String machines) {
    return 'Some usage sources are incomplete on $machines.';
  }

  @override
  String mastermindUsagePartialStale(String machines) {
    return 'Usage records from $machines are older than 2 minutes.';
  }

  @override
  String get mastermindUsageUnpricedUncounted => 'Some usage has no price, so cost totals leave it out.';

  @override
  String get mastermindFleetOutcomesUnread => 'Lanes not read yet. Outcomes are not shown.';

  @override
  String mastermindUsageUnpricedRecords(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count usage records have no price, so cost totals leave them out.',
      one: '1 usage record has no price, so cost totals leave it out.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetStopped => 'Stopped lanes';

  @override
  String get mastermindFleetOutcomesTitle => 'Today’s outcomes by machine';

  @override
  String get mastermindFleetOutcomesPartial => 'Partial coverage';

  @override
  String mastermindFleetOutcomesLanes(int failed, int retried) {
    return '$failed failed · $retried retried today. Counted from lanes: this linked machine does not share failure kinds.';
  }

  @override
  String get mastermindFleetOutcomesOffline => 'Offline. Outcomes are not collected.';

  @override
  String mastermindFleetOutcomesSummary(int real, int quotaRecovered, int quotaUnrecovered, int unclassified) {
    return '$real failures · $quotaRecovered quota stops auto-recovered · $quotaUnrecovered quota stops with no automatic recovery · $unclassified unclassified';
  }

  @override
  String get mastermindTabProjects => 'Projects';

  @override
  String get mastermindProjectsThisMachine => 'This machine';

  @override
  String get mastermindTranscriptIdle => 'Idle';

  @override
  String get mastermindTranscriptPending => 'Pending';

  @override
  String get mastermindTranscriptRunning => 'Running';

  @override
  String get mastermindTranscriptWaiting => 'Waiting';

  @override
  String get mastermindTranscriptCompleted => 'Completed';

  @override
  String get mastermindTranscriptFailed => 'Failed';

  @override
  String get mastermindTranscriptCancelled => 'Cancelled';

  @override
  String get mastermindTranscriptInterrupted => 'Interrupted';

  @override
  String get mastermindTranscriptInterAgent => 'Agent message';

  @override
  String get mastermindTranscriptDelegated => 'Delegated task';

  @override
  String get mastermindTranscriptOperation => 'Operational event';

  @override
  String get mastermindTranscriptAttachmentsUnavailable => 'This machine cannot accept attachments right now.';

  @override
  String get mastermindTranscriptAttachmentLimit => 'Use up to 6 files, 10 MB per file and 25 MB total.';

  @override
  String get mastermindTranscriptAttachmentUnsupported => 'Choose a PNG, JPEG, WebP, GIF or UTF-8 text file.';

  @override
  String get mastermindTranscriptAttachmentUnreadable => 'Could not read the selected file.';

  @override
  String get mastermindTranscriptRemoveAttachment => 'Remove attachment';

  @override
  String get mastermindProjectsSearch => 'Search threads';

  @override
  String get mastermindProjectsUnassigned => 'Unassigned';

  @override
  String mastermindProjectsLoadMore(int count) {
    return 'Load $count more';
  }

  @override
  String get mastermindProjectsLoadingThreads => 'Loading threads';

  @override
  String get mastermindProjectsNew => 'new';

  @override
  String mastermindProjectsUnread(int count) {
    return '$count unread';
  }

  @override
  String get mastermindProjectsEmpty => 'No threads match';

  @override
  String mastermindProjectsStaleList(String time) {
    return 'Showing the list from $time';
  }

  @override
  String mastermindProjectsMachineUnreachable(String machine) {
    return '$machine, unreachable';
  }

  @override
  String get mastermindProjectsErrorOffline => 'The machine is offline';

  @override
  String get mastermindProjectsErrorTimeout => 'The machine did not answer in time';

  @override
  String get mastermindProjectsErrorNotFound => 'This thread is no longer on the machine';

  @override
  String get mastermindProjectsErrorMfa => 'Verify this device with MFA to reply';

  @override
  String get mastermindProjectsErrorRateLimited => 'Too many requests. Try again shortly';

  @override
  String get mastermindProjectsErrorUnsupported => 'This machine lists threads without projects';

  @override
  String get mastermindProjectsErrorUnavailable => 'Threads are unavailable right now';

  @override
  String get mastermindProjectsStateRunning => 'Agent working';

  @override
  String get mastermindProjectsStateWaiting => 'Waiting for you';

  @override
  String get mastermindProjectsStateIdle => 'Finished';

  @override
  String get mastermindProjectsStateFailed => 'Failed';

  @override
  String get mastermindProjectsLoadEarlier => 'Load earlier';

  @override
  String get mastermindProjectsTruncated => 'Truncated';

  @override
  String get mastermindProjectsReplyHint => 'Reply, steered';

  @override
  String get mastermindProjectsSend => 'Send';

  @override
  String get mastermindProjectsReplyTooLong => 'Up to 4,000 characters';

  @override
  String get mastermindProjectsReceiptSending => 'Sending';

  @override
  String get mastermindProjectsReceiptSent => 'Sent';

  @override
  String get mastermindProjectsReceiptSteered => 'Steered into the running turn';

  @override
  String get mastermindProjectsReceiptStarted => 'Started';

  @override
  String get mastermindProjectsReceiptQueued => 'Queued';

  @override
  String get mastermindProjectsReceiptDelivered => 'Delivered';

  @override
  String get mastermindProjectsReceiptNotDelivered => 'Not delivered';

  @override
  String get mastermindProjectsErrorInvalid => 'This search can\'t be used. Try fewer words';

  @override
  String mastermindProjectsReadingMachine(String machine) {
    return 'Reading $machine. This takes a few seconds.';
  }

  @override
  String mastermindFleetAnswerRetryingAttempt(int attempt, int seconds) {
    return 'Not sent yet · attempt $attempt · retrying in $seconds s';
  }

  @override
  String get mastermindFleetAnswerChangesRequested => 'Changes requested';

  @override
  String get mastermindFleetUrgencyHigh => 'High';

  @override
  String get mastermindFleetUrgencyNormal => 'Normal';

  @override
  String mastermindFleetInboxNeedsYouTab(int count) {
    return 'Needs you $count';
  }

  @override
  String mastermindFleetInboxFyiTab(int count) {
    return 'FYI $count';
  }

  @override
  String get mastermindFleetUpdatesTitle => 'Updates';

  @override
  String get mastermindFleetMoreOptions => 'More options';

  @override
  String get mastermindFleetInlineReplyPlaceholder => 'Reply…';

  @override
  String get mastermindFleetSendAndNext => 'Send and next';

  @override
  String get mastermindFleetResolvedClosedHere => 'closed here too';

  @override
  String get mastermindFleetReviewBadge => 'Design review';

  @override
  String get mastermindFleetReviewOpenMockup => 'Open full mockup';

  @override
  String get mastermindFleetReviewRequestChanges => 'Request changes';

  @override
  String get mastermindFleetReviewChangesPlaceholder => 'What should change?';

  @override
  String get mastermindFleetReviewPreview => 'Mockup preview. Opens the full mockup.';

  @override
  String get mastermindFleetReviewPreviewUnavailable => 'Preview unavailable';

  @override
  String mastermindFleetLive(String age) {
    return 'Live · published $age';
  }

  @override
  String get mastermindFleetPublisherPausedTitle => 'Publisher paused';

  @override
  String mastermindFleetPublisherPausedBody(String time, String age) {
    return 'Last published $time ($age). Your phone is online.';
  }

  @override
  String get mastermindFleetPhoneOfflineTitle => 'Phone offline';

  @override
  String mastermindFleetPhoneOfflineBody(String time) {
    return 'Showing $time. The fleet may have moved on.';
  }

  @override
  String mastermindFleetLastReached(String time) {
    return 'Last reached the fleet $time';
  }

  @override
  String mastermindFleetHeadlineRunningFailed(int running, int failed) {
    return '$running running, $failed failed';
  }

  @override
  String get mastermindFleetKpiFailed => 'Failed';

  @override
  String get mastermindFleetRecoveredTitle => 'Recovered or cancelled';

  @override
  String mastermindFleetRecoveredBreakdown(int cancelled, int quota, int recovered) {
    return '$cancelled duplicates · $quota after quota · $recovered retried OK';
  }

  @override
  String get mastermindProjectsWriteAnother => 'Write another';

  @override
  String get mastermindProjectsStillDelivers => 'This reply still delivers when the machine takes it';

  @override
  String get mastermindProjectsAllThreads => 'All threads';

  @override
  String get mastermindProjectsCheckAgain => 'Check again';

  @override
  String get mastermindShipLiveCheckNow => 'Check now';

  @override
  String get mastermindShipLiveChecking => 'Checking sources';

  @override
  String mastermindShipLiveCheckedAgo(String age) {
    return 'Checked $age ago';
  }

  @override
  String mastermindShipLiveSources(String count) {
    return '$count sources';
  }

  @override
  String get mastermindShipLiveFilterAll => 'All';

  @override
  String mastermindShipLiveFilterWaiting(String count) {
    return 'Waiting $count';
  }

  @override
  String mastermindShipLiveFilterFailing(String count) {
    return 'Failing $count';
  }

  @override
  String mastermindShipLiveFilterDoubtful(String count) {
    return 'Stale $count';
  }

  @override
  String get mastermindShipLiveGroupPlatform => 'Tuturuuu platform';

  @override
  String get mastermindShipLiveGroupMobile => 'Mobile';

  @override
  String get mastermindShipLiveGroupUpskii => 'Upskii';

  @override
  String get mastermindShipLiveGroupMasteryAi => 'Mastery AI';

  @override
  String get mastermindShipLiveGroupPktm => 'PKTM';

  @override
  String get mastermindShipLiveProduction => 'Prod';

  @override
  String get mastermindShipLiveStaging => 'Staging';

  @override
  String get mastermindShipLiveNotLive => 'Not live yet';

  @override
  String get mastermindShipLiveUnknown => 'Unknown';

  @override
  String get mastermindShipLiveNoStaging => 'None';

  @override
  String get mastermindShipLiveDeployOk => 'Deployed';

  @override
  String get mastermindShipLiveDeployFailed => 'Deploy failed';

  @override
  String get mastermindShipLiveDeployRunning => 'Deploying';

  @override
  String get mastermindShipLiveCiSuccess => 'CI passed';

  @override
  String get mastermindShipLiveCiFailure => 'CI failed';

  @override
  String get mastermindShipLiveCiPending => 'CI running';

  @override
  String get mastermindShipLiveCiNone => 'CI unknown';

  @override
  String mastermindShipLiveIct(String time) {
    return '$time ICT';
  }

  @override
  String mastermindShipLiveWorkerRuns(String sha) {
    return 'Worker runs $sha';
  }

  @override
  String get mastermindShipLivePendingUnknown => 'Waiting: unknown';

  @override
  String get mastermindShipLiveUpToDate => 'Up to date';

  @override
  String mastermindShipLivePendingCommits(String count, String age) {
    return '$count commits waiting, oldest $age';
  }

  @override
  String mastermindShipLivePendingCount(String count) {
    return '$count commits waiting';
  }

  @override
  String get mastermindShipLiveFreshNever => 'never';

  @override
  String mastermindShipLiveFreshStale(String age) {
    return '$age, stale';
  }

  @override
  String get mastermindShipLiveFreshPartial => 'partial';

  @override
  String get mastermindShipLiveChipsGithub => 'Deploys · CI';

  @override
  String get mastermindShipLiveChipsCloudflare => 'Workers';

  @override
  String get mastermindShipLiveNotConfigured => 'Source not configured';

  @override
  String mastermindShipLivePartial(String sources) {
    return '$sources unavailable. Affected rows say Partial.';
  }

  @override
  String get mastermindShipLiveErrorTitle => 'No source reachable';

  @override
  String mastermindShipLiveErrorBody(String time) {
    return 'Last good check $time ICT. Rows are hidden, not shown as current.';
  }

  @override
  String get mastermindShipLiveErrorNever => 'No source has answered yet. Rows are hidden, not shown as current.';

  @override
  String get mastermindShipLiveTryAgain => 'Try again';

  @override
  String mastermindShipLiveViewStale(String time) {
    return 'View the $time snapshot, marked stale';
  }

  @override
  String get mastermindShipLiveEmptyTitle => 'No ship check has run yet';

  @override
  String get mastermindShipLiveEmptyBody => 'The collector writes the first snapshot within two minutes of being enabled. Check now runs it immediately.';

  @override
  String get mastermindShipLiveCheckDone => 'Checked just now';

  @override
  String mastermindShipLiveCheckLimited(String seconds) {
    return 'Checked moments ago. Try again in $seconds s.';
  }

  @override
  String get mastermindShipLiveCheckStopped => 'The collector is stopped.';

  @override
  String get mastermindShipLiveCheckUnconfigured => 'Check now is not configured.';

  @override
  String get mastermindShipLiveCheckFailed => 'The check did not finish. Rows keep their last stamps.';

  @override
  String get mastermindShipLiveCheckDisabled => 'The collector is not enabled yet.';

  @override
  String get mastermindShipLiveLoadTitle => 'Ship data is unavailable';

  @override
  String get mastermindShipLiveLoadBody => 'The last read failed. Rows are hidden rather than shown as current.';

  @override
  String get mastermindShipLiveViewLast => 'View the last snapshot, marked stale';

  @override
  String mastermindShipLiveSplit(String percent) {
    return '$percent% of traffic';
  }

  @override
  String get mastermindShipLiveLoadStaleBody => 'The last read failed. The last snapshot is shown, marked stale.';

  @override
  String get mastermindProjectsVerifyDevice => 'Verify with this device';

  @override
  String get mastermindProjectsStepUpReason => 'Verify to send your reply';

  @override
  String get mastermindProjectsStepUpCode => 'Six-digit code';

  @override
  String get mastermindProjectsStepUpVerify => 'Verify';

  @override
  String get mastermindProjectsStepUpFailed => 'That did not verify. Try again.';

  @override
  String get mastermindSecretRequestTitle => 'Secret request';

  @override
  String get mastermindSecretPairTitle => 'Pair machine';

  @override
  String get mastermindSecretProvide => 'Provide';

  @override
  String get mastermindSecretPairAction => 'Pair';

  @override
  String get mastermindSecretMachine => 'Machine';

  @override
  String get mastermindSecretPurpose => 'Purpose';

  @override
  String get mastermindSecretCommand => 'Command';

  @override
  String get mastermindSecretRemote => 'Remote command, one argument per line';

  @override
  String get mastermindSecretOutput => 'Output';

  @override
  String get mastermindSecretOutputWithheld => 'Discarded. The agent never sees it.';

  @override
  String get mastermindSecretOutputAgent => 'Passed to the agent';

  @override
  String get mastermindSecretRequester => 'Requester';

  @override
  String mastermindSecretReported(String id) {
    return '$id, reported by the machine';
  }

  @override
  String mastermindSecretLaneFleetData(String title) {
    return 'Lane $title, from fleet data';
  }

  @override
  String get mastermindSecretRequestCode => 'Request code';

  @override
  String get mastermindSecretMachineKey => 'Machine key';

  @override
  String get mastermindSecretValuePlaceholder => 'Secret value';

  @override
  String get mastermindSecretSend => 'Seal and send';

  @override
  String get mastermindSecretDecline => 'Decline';

  @override
  String get mastermindSecretTooLong => 'At most 4096 bytes.';

  @override
  String get mastermindSecretStepUpReason => 'Verify to answer a secret request';

  @override
  String get mastermindSecretCodeLabel => 'Pairing code from the machine';

  @override
  String get mastermindSecretCodePlaceholder => 'XXXX-XXXX-XXXX-XXXX';

  @override
  String get mastermindSecretCodeMalformed => 'Enter all 16 characters.';

  @override
  String mastermindSecretCodeWrong(int count) {
    return 'That code does not match. $count tries left.';
  }

  @override
  String get mastermindSecretBlockUnsupported => 'Secret entry needs iOS 17 or later.';

  @override
  String get mastermindSecretBlockSignedOut => 'Sign in again to answer.';

  @override
  String get mastermindSecretBlockIdMismatch => 'The signed request id does not match this card.';

  @override
  String get mastermindSecretBlockPendingPin => 'This machine has not confirmed the pairing yet.';

  @override
  String get mastermindSecretBlockKeyChanged => 'This machine\'s key changed. Pair it again.';

  @override
  String get mastermindSecretBlockBadSignature => 'The machine\'s signature does not verify.';

  @override
  String get mastermindSecretBlockNotInAudience => 'This machine does not accept this phone\'s key. Pair it again.';

  @override
  String get mastermindSecretBlockQuoting => 'The remote command does not match what SSH would run.';

  @override
  String get mastermindSecretBlockExpiring => 'Too little time is left to answer.';

  @override
  String get mastermindSecretBlockLocked => 'Too many wrong codes. Start a new pairing on the machine.';

  @override
  String get mastermindSecretBlockNotDelivered => 'The answer was refused. Nothing reached the machine.';

  @override
  String get mastermindSecretBlockForbidden => 'This account cannot answer fleet requests.';

  @override
  String get mastermindSecretBlockFailed => 'The answer could not be sealed or sent.';

  @override
  String get mastermindSecretNeedsPairing => 'Pair this machine before it can ask for secrets.';

  @override
  String get mastermindSecretRetrying => 'Reconnecting';

  @override
  String get mastermindSecretSent => 'Sent';

  @override
  String get mastermindSecretPairSent => 'Waiting for the machine to confirm';

  @override
  String get mastermindSecretPickedUp => 'Picked up by the machine';

  @override
  String get mastermindSecretOutcomeDelivered => 'Written to the command\'s input';

  @override
  String get mastermindSecretOutcomeFailed => 'The command did not receive it';

  @override
  String get mastermindSecretOutcomeDeclined => 'Declined';

  @override
  String get mastermindSecretOutcomeExpired => 'Expired';

  @override
  String get mastermindSecretOutcomeCancelled => 'Cancelled on the machine';

  @override
  String get mastermindSecretOutcomePaired => 'Paired';

  @override
  String get mastermindSecretOutcomeNotMine => 'Settled without this phone\'s answer';

  @override
  String get mastermindSecretOutcomeUnverified => 'The machine\'s outcome could not be verified';

  @override
  String get mastermindSecretClosed => 'This request has closed';

  @override
  String get mastermindSecretForget => 'Forget this machine';

  @override
  String get mastermindSecretClose => 'Close';

  @override
  String get mastermindFleetInboxHistoryTab => 'History';

  @override
  String get mastermindFleetHistoryEmpty => 'No answers in the last day';

  @override
  String get mastermindFleetHistoryToday => 'Today';

  @override
  String get mastermindFleetHistoryYesterday => 'Yesterday';

  @override
  String mastermindFleetHistoryByYou(String channel) {
    return 'You · $channel';
  }

  @override
  String get mastermindFleetChannelMastermind => 'Mastermind';

  @override
  String get mastermindFleetChannelWhatsapp => 'WhatsApp';

  @override
  String get mastermindFleetChannelCli => 'CLI';

  @override
  String get mastermindFleetHistoryRetrying => 'Retrying';

  @override
  String mastermindFleetHistoryDelivered(String name) {
    return 'Delivered to $name';
  }

  @override
  String get mastermindFleetHistoryWithdrawn => 'Withdrawn';

  @override
  String get mastermindFleetHistoryWithdrawnStatus => 'Closed, no answer needed';

  @override
  String get mastermindFleetHistoryResolved => 'Resolved';

  @override
  String get mastermindFleetHistoryResolvedStatus => 'Settled outside the Inbox';

  @override
  String get mastermindFleetHistoryAnswer => 'Answer';

  @override
  String get mastermindFleetHistoryVia => 'How';

  @override
  String get mastermindFleetHistoryWhen => 'When';

  @override
  String get mastermindFleetHistoryStatus => 'Status';

  @override
  String mastermindFleetHistoryTimeIct(String time) {
    return '$time ICT';
  }

  @override
  String mastermindFleetOptionsCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count options',
      one: '1 option',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetFreeTextHint => 'Answer in your own words';

  @override
  String get mastermindFleetReviewHint => 'Approve or request changes';

  @override
  String get mastermindFleetLoginHint => 'Sign-in needed';

  @override
  String mastermindFleetNotDelivered(String answer) {
    return 'Not delivered: $answer';
  }

  @override
  String mastermindFleetNotDeliveredYet(String answer) {
    return 'Not delivered yet: $answer';
  }

  @override
  String get mastermindFleetRetry => 'Retry';

  @override
  String get mastermindFleetMockupBadge => 'Mockup';

  @override
  String get mastermindFleetOpenDecision => 'Open decision';

  @override
  String get mastermindFleetDecisionTitle => 'Decision';

  @override
  String mastermindFleetPosition(int index, int total) {
    return '$index of $total';
  }

  @override
  String get mastermindFleetPreviousDecision => 'Previous decision';

  @override
  String get mastermindFleetNextDecision => 'Next decision';

  @override
  String mastermindFleetUpNext(String title) {
    return 'Next: $title';
  }

  @override
  String get mastermindFleetYourOptions => 'Your options';

  @override
  String get mastermindFleetChooseOption => 'Choose this option';

  @override
  String mastermindFleetConfirmSend(String name) {
    return 'Send to $name';
  }

  @override
  String get mastermindFleetCancel => 'Cancel';

  @override
  String mastermindFleetAnsweredToast(String answer) {
    return 'Answered: $answer';
  }

  @override
  String get mastermindFleetDecisionGone => 'This decision is closed';

  @override
  String get mastermindFleetBackToInbox => 'Back to Inbox';

  @override
  String get mastermindFleetAsked => 'Asked';

  @override
  String get mastermindFleetYourAnswer => 'Your answer';

  @override
  String get mastermindFleetApproveOption => 'Approve';

  @override
  String mastermindFleetApproveDescription(String name) {
    return 'Tell $name to go ahead as described.';
  }

  @override
  String mastermindFleetChangesDescription(String name) {
    return 'Write what should change. $name revises it and asks again.';
  }

  @override
  String get mastermindFleetMockupPrivate => 'Mockup · private to you';

  @override
  String get mastermindFleetMockupOpenFullScreen => 'Open full screen';

  @override
  String get mastermindFleetMockupClose => 'Close preview';

  @override
  String get mastermindFleetMockupReload => 'Reload';

  @override
  String get mastermindFleetMockupFooter => 'Loaded with your account from a private link. Links inside stay here.';

  @override
  String get mastermindFleetMockupLabel => 'Mockup preview. Opens full screen.';

  @override
  String get mastermindFleetNotSentAnswered => 'Not sent: this was answered while you wrote';

  @override
  String get mastermindFleetNotSentClosed => 'Not sent: this decision closed';

  @override
  String get mastermindFleetCopyText => 'Copy text';

  @override
  String get mastermindMobileIssueNew => 'New mobile issue';

  @override
  String get mastermindMobileIssueRegression => 'Mobile issue regression';

  @override
  String get mastermindMobileIssueSpike => 'Mobile issue spike';

  @override
  String get mastermindMobileIssueTest => 'Mobile diagnostics test';

  @override
  String mastermindMobileIssueDetail(String platform, int build, int count, String issueId) {
    return '$platform build $build · $count reports · $issueId';
  }

  @override
  String get mastermindSecretSectionTitle => 'Secret requests';

  @override
  String get mastermindSecretDecisionsSectionTitle => 'Decisions';

  @override
  String get mastermindSecretCardHint => 'End-to-end encrypted · opens secure entry';

  @override
  String get mastermindSecretPairCardHint => 'Enter the pairing code shown on this machine';

  @override
  String authLegalFooter(String terms, String privacy) {
    return 'By continuing you agree to the $terms and $privacy.';
  }

  @override
  String get authTermsLink => 'Terms';

  @override
  String get authPrivacyLink => 'Privacy Policy';

  @override
  String get accountCurrentPlan => 'Current plan';

  @override
  String get accountFreePlan => 'Free';

  @override
  String get accountFeedback => 'Feedback';

  @override
  String get authAccountsTitle => 'Accounts';

  @override
  String get authManageShort => 'Manage';

  @override
  String get authSessionExpired => 'Session expired';

  @override
  String get authSwitchReloadNote => 'Switching reloads the app as that account. Nothing carries over.';

  @override
  String get loginWelcomeTitle => 'Welcome to Tuturuuu';

  @override
  String get loginWelcomeSubtitle => 'Sign in or create an account. It\'s the same step.';

  @override
  String get loginContinue => 'Continue';

  @override
  String get loginEmailPlaceholder => 'Email address';

  @override
  String get loginOtherWays => 'Other ways to sign in';

  @override
  String get loginCheckEmailTitle => 'Check your email';

  @override
  String loginCodeSentTo(String email) {
    return 'Code sent to $email';
  }

  @override
  String loginResendIn(String time) {
    return 'Resend in $time';
  }

  @override
  String get loginUsePassword => 'Use password';

  @override
  String get loginUseEmailCode => 'Use email code';

  @override
  String get loginPasswordTitle => 'Enter your password';

  @override
  String get loginContinueWithEmailTitle => 'Continue with email';

  @override
  String get mfaTwoStepTitle => 'Two-step verification';

  @override
  String get requiredMfaOpenAuthenticator => 'Open in authenticator app';

  @override
  String get requiredMfaCopySecret => 'Copy setup key';

  @override
  String get requiredMfaSecretCopied => 'Setup key copied';

  @override
  String get requiredMfaOpenFailed => 'No authenticator app opened this link. Copy the setup key instead.';

  @override
  String get requiredMfaCodeHint => 'Then enter the 6-digit code your app shows.';

  @override
  String get authShowPassword => 'Show password';

  @override
  String get authHidePassword => 'Hide password';

  @override
  String get onboardingSkip => 'Skip';

  @override
  String get onboardingContinue => 'Continue';

  @override
  String get onboardingFinish => 'Finish';

  @override
  String get onboardingProfileTitle => 'Make it yours';

  @override
  String get onboardingProfileSubtitle => 'This is how teammates will see you.';

  @override
  String get onboardingChangePhoto => 'Change photo';

  @override
  String get onboardingPhotoFailed => 'Your photo wasn\'t changed. You can try again from your profile.';

  @override
  String get onboardingDisplayName => 'Display name';

  @override
  String get onboardingDisplayNamePlaceholder => 'Your name';

  @override
  String get onboardingDisplayNameFailed => 'Your name wasn\'t saved. You can change it later in your profile.';

  @override
  String get onboardingLanguage => 'Language';

  @override
  String get onboardingAppearance => 'Appearance';

  @override
  String get onboardingThemeLight => 'Light';

  @override
  String get onboardingThemeDark => 'Dark';

  @override
  String get onboardingThemeAuto => 'Auto';

  @override
  String get onboardingProductNews => 'Product news by email';

  @override
  String get onboardingProductNewsOff => 'Off unless you turn it on';

  @override
  String get onboardingProductNewsSoon => 'Coming soon. It stays off until you can choose it.';

  @override
  String get onboardingSpaceTitle => 'Set up your space';

  @override
  String get onboardingSpaceSubtitle => 'Personal workspace is ready.';

  @override
  String onboardingInvitedBy(String name) {
    return 'Invited by $name';
  }

  @override
  String get onboardingInvitePending => 'Pending invite';

  @override
  String get onboardingJoin => 'Join';

  @override
  String get onboardingJoined => 'Joined';

  @override
  String get onboardingJoinFailed => 'You couldn\'t join yet. Try again from Notifications.';

  @override
  String get onboardingJustMe => 'Just me';

  @override
  String get onboardingJustMeSubtitle => 'Keep my personal workspace';

  @override
  String get onboardingWithTeam => 'With my team';

  @override
  String get onboardingWithTeamSubtitle => 'Create a shared workspace';

  @override
  String get onboardingWorkspaceName => 'Workspace name';

  @override
  String get onboardingWorkspaceNamePlaceholder => 'For example, Lotus Design Lab';

  @override
  String get onboardingSpaceHelp => 'Invite people later from the workspace.';

  @override
  String get onboardingInterestsTitle => 'What brings you here?';

  @override
  String get onboardingInterestsSubtitle => 'Pick any. We\'ll put these apps first.';

  @override
  String get onboardingInterestsGroup => 'Interests';

  @override
  String get onboardingInterestCalendar => 'Plan my days';

  @override
  String get onboardingInterestTasks => 'Get work done';

  @override
  String get onboardingInterestChat => 'Work with a team';

  @override
  String get onboardingInterestEducation => 'Teach or learn';

  @override
  String get onboardingInterestFinance => 'Track money';

  @override
  String get onboardingInterestMira => 'Ask an assistant';

  @override
  String get onboardingAppCalendar => 'Calendar';

  @override
  String get onboardingAppTasks => 'Tasks';

  @override
  String get onboardingAppChat => 'Chat';

  @override
  String get onboardingAppEducation => 'Education';

  @override
  String get onboardingAppFinance => 'Finance';

  @override
  String get onboardingAppMira => 'Mira';

  @override
  String onboardingDoneTitle(String name) {
    return 'You\'re all set, $name';
  }

  @override
  String get onboardingDoneTitleNoName => 'You\'re all set';

  @override
  String onboardingDoneSubtitle(String workspace) {
    return '$workspace is ready.';
  }

  @override
  String get onboardingNextTask => 'Add your first task';

  @override
  String get onboardingNextCalendar => 'Connect your calendar';

  @override
  String get onboardingNextNotifications => 'Turn on notifications';

  @override
  String get onboardingOpenApp => 'Open Tuturuuu';

  @override
  String get inventoryStockOut => 'Out of stock';

  @override
  String get inventoryStockIn => 'In stock';

  @override
  String inventoryStockLowQuantity(Object quantity) {
    return '$quantity · Low';
  }

  @override
  String inventoryItemLocations(num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count locations',
      one: '1 location',
    );
    return '$_temp0';
  }

  @override
  String inventoryPriceFrom(Object price) {
    return 'From $price';
  }

  @override
  String get inventoryFilterCategory => 'Category';

  @override
  String get inventoryFilterWarehouse => 'Warehouse';

  @override
  String get inventoryFilterStock => 'Stock';

  @override
  String get inventoryFilterAllCategories => 'All categories';

  @override
  String get inventoryFilterAllWarehouses => 'All warehouses';

  @override
  String get inventoryFilterAnyStock => 'Any stock';

  @override
  String get inventoryFilterLowStock => 'Low stock';

  @override
  String get inventoryFiltersClear => 'Clear filters';

  @override
  String get inventoryFiltersNoMatch => 'No products match these filters';

  @override
  String get inventoryFilterOptionsFailed => 'Couldn\'t load filter options';

  @override
  String get inventorySortTitle => 'Sort by';

  @override
  String get inventorySortNewest => 'Newest';

  @override
  String get inventorySortOldest => 'Oldest';

  @override
  String get inventorySortNameAsc => 'Name A–Z';

  @override
  String get inventorySortNameDesc => 'Name Z–A';

  @override
  String get inventoryDetailEmpty => 'Select a product';

  @override
  String get inventoryDetailStock => 'Stock by location';

  @override
  String get inventoryDetailHistory => 'Stock history';

  @override
  String get inventoryDetailHistoryEmpty => 'No stock changes yet';

  @override
  String get inventoryDetailHistoryFailed => 'Couldn\'t load stock history';

  @override
  String get inventoryDetailLoadMore => 'Load more';

  @override
  String get inventoryDetailInfo => 'Details';

  @override
  String get inventoryDetailNotFound => 'This product is no longer available';

  @override
  String get inventoryDetailLoadFailed => 'Couldn\'t load this product';

  @override
  String get inventoryDetailOnHand => 'On hand';

  @override
  String get inventoryDetailLocations => 'Locations';

  @override
  String get inventoryDetailPrice => 'Price';

  @override
  String get inventoryDetailCreated => 'Created';

  @override
  String inventoryDetailMinimum(Object amount) {
    return 'Min $amount';
  }

  @override
  String inventoryHistoryBy(Object name) {
    return 'by $name';
  }

  @override
  String inventoryHistoryFor(Object name) {
    return 'for $name';
  }

  @override
  String get inventoryImageAdd => 'Add photo';

  @override
  String get inventoryImageReplace => 'Replace photo';

  @override
  String get inventoryImageRemove => 'Remove photo';

  @override
  String get inventoryImageCamera => 'Take photo';

  @override
  String get inventoryImageLibrary => 'Choose from library';

  @override
  String get inventoryImageUploading => 'Uploading photo';

  @override
  String get inventoryImageFailed => 'Couldn\'t upload the photo';

  @override
  String get inventoryImageUnsupported => 'Choose a JPEG, PNG, WebP or GIF under 8 MB';

  @override
  String get inventoryStockNeedsOnline => 'Adjusting stock needs a connection. Your changes are still here; save again when you\'re online.';

  @override
  String get inventoryStockChanged => 'Stock changed since you opened this. The latest amounts are shown; review them and save again.';

  @override
  String inventoryFilterNoLoadedMatch(Object count) {
    return 'No matches in the first $count products';
  }

  @override
  String get inventoryFilterSearchMore => 'Search more products';

  @override
  String get inventoryFilterSearching => 'Searching more products…';

  @override
  String inventoryFilterShowingFrom(Object count) {
    return 'Showing matches from the first $count products';
  }

  @override
  String get inventoryProductWholeNumber => 'Enter a whole number';

  @override
  String get taskCollabComments => 'Comments';

  @override
  String get taskCollabNoComments => 'No comments yet';

  @override
  String get taskCollabCommentsLoadFailed => 'Failed to load comments';

  @override
  String get taskCollabCommentPlaceholder => 'Write a comment in Markdown';

  @override
  String get taskCollabComment => 'Comment';

  @override
  String get taskCollabCommentFailed => 'Could not save the comment';

  @override
  String get taskCollabEdited => 'edited';

  @override
  String get taskCollabDeleteCommentTitle => 'Delete this comment?';

  @override
  String get taskCollabDeleteCommentDescription => 'This comment will be removed from the task. This cannot be undone.';

  @override
  String get taskCollabUnknownUser => 'Unknown user';

  @override
  String get taskCollabLinkedResources => 'Linked resources';

  @override
  String get taskCollabAddLink => 'Add link';

  @override
  String get taskCollabLinkUrlPlaceholder => 'Paste a link';

  @override
  String get taskCollabLinkUrlInvalid => 'Enter a valid https link';

  @override
  String get taskCollabAdd => 'Add';

  @override
  String get taskCollabNoLinks => 'No linked resources';

  @override
  String get taskCollabLinksLoadFailed => 'Failed to load linked resources';

  @override
  String get taskCollabLinkFailed => 'Could not update the linked resource';

  @override
  String get taskCollabRemoveLink => 'Remove link';

  @override
  String get taskCollabLegacyLinkHint => 'Edited through the task links field';

  @override
  String taskCollabLinkKind(String kind) {
    String _temp0 = intl.Intl.selectLogic(
      kind,
      {
        'pullRequest': 'Pull requests',
        'commit': 'Commits',
        'ciRun': 'CI runs',
        'issue': 'Issues',
        'doc': 'Docs',
        'other': 'Links',
      },
    );
    return '$_temp0';
  }

  @override
  String taskCollabLinkState(String state) {
    String _temp0 = intl.Intl.selectLogic(
      state,
      {
        'open': 'Open',
        'closed': 'Closed',
        'merged': 'Merged',
        'draft': 'Draft',
        'success': 'Success',
        'failure': 'Failure',
        'pending': 'Pending',
        'cancelled': 'Cancelled',
        'other': '',
      },
    );
    return '$_temp0';
  }

  @override
  String get taskCollabActivity => 'Activity';

  @override
  String get taskCollabNoActivity => 'No activity yet';

  @override
  String get taskCollabActivityLoadFailed => 'Failed to load activity';

  @override
  String taskCollabEvent(String type) {
    String _temp0 = intl.Intl.selectLogic(
      type,
      {
        'comment_added': 'commented',
        'comment_updated': 'edited a comment',
        'comment_deleted': 'deleted a comment',
        'link_added': 'linked',
        'link_removed': 'removed the link',
        'external_imported': 'imported from',
        'external_event': 'updated the issue',
        'task_created': 'created task',
        'assignee_added': 'assigned',
        'assignee_removed': 'unassigned',
        'label_added': 'added label',
        'label_removed': 'removed label',
        'project_linked': 'linked to project',
        'project_unlinked': 'unlinked from project',
        'other': 'made an unknown change',
      },
    );
    return '$_temp0';
  }

  @override
  String taskCollabFieldUpdated(String field) {
    String _temp0 = intl.Intl.selectLogic(
      field,
      {
        'name': 'updated the name',
        'description': 'updated the description',
        'priority': 'changed priority',
        'end_date': 'updated due date',
        'start_date': 'set start date',
        'estimation_points': 'updated estimation',
        'list_id': 'moved task',
        'completed': 'changed status',
        'other': 'updated a field',
      },
    );
    return '$_temp0';
  }

  @override
  String get taskCollabViewSnapshot => 'View snapshot & revert';

  @override
  String get taskCollabSnapshotTitle => 'Task Snapshot';

  @override
  String get taskCollabSnapshotLoadFailed => 'Failed to load snapshot';

  @override
  String get taskCollabNoChanges => 'No changes from current';

  @override
  String taskCollabFieldsChanged(int count) {
    return '$count fields different';
  }

  @override
  String get taskCollabSelectAll => 'Select all';

  @override
  String get taskCollabDeselectAll => 'Deselect all';

  @override
  String get taskCollabRevertWarning => 'This action will create a new history entry recording the revert.';

  @override
  String taskCollabRevertSelected(int count) {
    return 'Revert $count fields';
  }

  @override
  String get taskCollabReverting => 'Reverting...';

  @override
  String get taskCollabRevertSuccess => 'Successfully reverted selected fields';

  @override
  String get taskCollabRevertFailed => 'Revert failed';

  @override
  String taskCollabField(String field) {
    String _temp0 = intl.Intl.selectLogic(
      field,
      {
        'name': 'Name',
        'description': 'Description',
        'priority': 'Priority',
        'startDate': 'Start Date',
        'endDate': 'Due Date',
        'estimationPoints': 'Estimation',
        'listId': 'List',
        'completed': 'Completed',
        'assignees': 'Assignees',
        'labels': 'Labels',
        'projects': 'Projects',
        'other': 'Field',
      },
    );
    return '$_temp0';
  }

  @override
  String get taskCollabCompleted => 'Completed';

  @override
  String get taskCollabIncomplete => 'Incomplete';

  @override
  String get taskCollabContentChanged => 'Content changed';

  @override
  String get taskCollabNone => 'None';

  @override
  String get taskCollabOffline => 'You\'re offline. Try again when you\'re connected.';

  @override
  String get taskCollabForbidden => 'You don\'t have permission to do this.';

  @override
  String get taskCollabNotFound => 'This is no longer available.';

  @override
  String get taskShareTitle => 'Share task';

  @override
  String get taskShareAddPeople => 'Add people';

  @override
  String get taskShareEmailHint => 'Email or name';

  @override
  String get taskSharePeopleWithAccess => 'People with access';

  @override
  String get taskShareViewer => 'Viewer';

  @override
  String get taskShareEditor => 'Editor';

  @override
  String get taskShareGuest => 'Guest';

  @override
  String get taskShareRemove => 'Remove';

  @override
  String get taskShareCopyLink => 'Copy link';

  @override
  String get taskShareShareLink => 'Share link';

  @override
  String get taskShareAnyoneCanView => 'Anyone with the link can view';

  @override
  String get taskShareOnlyInvited => 'Only invited people';

  @override
  String get taskSharePublicAccess => 'Public access';

  @override
  String get taskShareInviteOnly => 'Invite-only';

  @override
  String get taskSharePublicAccessInternalOnly => 'Public access for tasks is currently only available to internal teams.';

  @override
  String get taskShareRevokeLink => 'Revoke link';

  @override
  String get taskShareRevokeLinkTitle => 'Revoke this link?';

  @override
  String get taskShareRevokeLinkDescription => 'The current link stops working. Sharing again creates a new link.';

  @override
  String get taskShareLinkCopied => 'Link copied to clipboard';

  @override
  String get taskShareCreated => 'Share created successfully';

  @override
  String get taskShareRemoved => 'Share removed';

  @override
  String get taskSharePermissionUpdated => 'Permission updated';

  @override
  String get taskShareLinkUpdated => 'Share link updated';

  @override
  String get taskShareLinkDeleted => 'Share link deleted';

  @override
  String get taskShareInvalidEmail => 'Please enter a valid email address';

  @override
  String get taskShareFailed => 'Failed to update sharing';

  @override
  String get taskShareLoadFailed => 'This section could not be loaded. Check your connection and try again.';

  @override
  String get boardShareAction => 'Share board';

  @override
  String boardShareTitle(Object name) {
    return 'Share $name';
  }

  @override
  String get boardSharePublicTitle => 'Public link';

  @override
  String get boardSharePublicDescription => 'Anyone with this link can view a sanitized read-only board without signing in.';

  @override
  String get boardSharePublicEnable => 'Enable public link';

  @override
  String get boardSharePublicDisable => 'Disable';

  @override
  String get boardSharePublicEnabled => 'Public board link enabled';

  @override
  String get boardSharePublicDisabled => 'Public board link disabled';

  @override
  String get boardSharePublicCopied => 'Public board link copied';

  @override
  String get boardShareGuestsTitle => 'Direct board guests';

  @override
  String get boardShareGuestsDescription => 'Invite specific people by email to this board without making them workspace members.';

  @override
  String get boardShareEmailPlaceholder => 'guest@example.com';

  @override
  String get boardShareCanView => 'Can view';

  @override
  String get boardShareCanEdit => 'Can edit';

  @override
  String get boardShareEmpty => 'This board has not been shared directly with anyone yet.';

  @override
  String get boardShareSaved => 'Board share saved';

  @override
  String get boardShareRemoved => 'Board share removed';

  @override
  String get boardSharePermissionError => 'You don\'t have permission to view this. Ask a workspace admin for project management access.';

  @override
  String get taskCollabOpenDiscussion => 'Comments, links and activity';

  @override
  String get calendarRecurrenceRepeat => 'Repeat';

  @override
  String get calendarRecurrenceNone => 'Does not repeat';

  @override
  String get calendarRecurrenceDaily => 'Daily';

  @override
  String get calendarRecurrenceWeekly => 'Weekly';

  @override
  String get calendarRecurrenceMonthly => 'Monthly';

  @override
  String get calendarRecurrenceYearly => 'Yearly';

  @override
  String get calendarRecurrenceInterval => 'Every';

  @override
  String calendarRecurrenceSummaryInterval(String frequency, int interval) {
    return '$frequency, every $interval';
  }

  @override
  String get calendarRecurrenceWeekdays => 'Days of the week';

  @override
  String get calendarRecurrenceMonthPattern => 'Repeat by';

  @override
  String get calendarRecurrenceMonthDayPattern => 'Day of month';

  @override
  String get calendarRecurrenceMonthWeekdayPattern => 'Weekday in month';

  @override
  String get calendarRecurrenceMonthDayOverflow => 'When the day is missing';

  @override
  String get calendarRecurrenceMonthDaySkip => 'Skip that month';

  @override
  String get calendarRecurrenceMonthDayLast => 'Use the last day';

  @override
  String get calendarRecurrenceWeekIndex => 'Which week';

  @override
  String get calendarRecurrenceOrdinal1 => 'First';

  @override
  String get calendarRecurrenceOrdinal2 => 'Second';

  @override
  String get calendarRecurrenceOrdinal3 => 'Third';

  @override
  String get calendarRecurrenceOrdinal4 => 'Fourth';

  @override
  String get calendarRecurrenceOrdinalLast => 'Last';

  @override
  String get calendarRecurrenceMonth => 'Month';

  @override
  String get calendarRecurrenceEnding => 'Repeat until';

  @override
  String get calendarRecurrenceEndNever => 'No end date';

  @override
  String get calendarRecurrenceEndCount => 'Number of occurrences';

  @override
  String get calendarRecurrenceEndUntil => 'End date';

  @override
  String get calendarRecurrenceRelativeWeekdayHelp => 'With several weekdays selected, each month uses the earliest matching date in the selected week. The start date must match this pattern.';

  @override
  String get calendarRecurrenceTimezone => 'Time zone';

  @override
  String get calendarRecurrenceScope => 'Apply changes to';

  @override
  String get calendarRecurrenceScopeThis => 'Only this occurrence';

  @override
  String get calendarRecurrenceScopeFuture => 'This and following occurrences';

  @override
  String get calendarRecurrenceScopeAll => 'Entire series';

  @override
  String get calendarRecurrenceDelete => 'Delete recurring event';

  @override
  String get calendarRecurrenceFutureReset => 'Edits and cancellations for this and following occurrences will be reset when you save.';

  @override
  String get calendarRecurrenceEdit => 'Edit recurring event';

  @override
  String get calendarRecurrenceConflict => 'This series changed elsewhere. Reload it before saving.';

  @override
  String get calendarRecurrenceReload => 'Reload series';

  @override
  String get calendarRecurrenceFailed => 'Could not save this change. Your draft is retained; try again.';

  @override
  String get calendarRecurrenceInvalid => 'Check the title, dates, time zone and recurrence settings.';

  @override
  String get calendarRecurrenceUnavailable => 'This recurring event is unavailable.';

  @override
  String get calendarRecurrenceOffline => 'Connect to the internet to change recurring events. Your draft is retained.';

  @override
  String get calendarRecurrenceDenied => 'You don\'t have permission to change events in this calendar.';

  @override
  String get calendarRecurrenceLoadFailed => 'Couldn\'t load recurring events.';

  @override
  String get calendarRecurrenceProviderReadOnly => 'This provider recurrence rule cannot be safely edited here. Manage the series in its original calendar.';

  @override
  String get calendarRecurrenceSaving => 'Saving…';

  @override
  String get tasksProgress => 'Progress';

  @override
  String get tasksProgressGoals => 'Goals';

  @override
  String get tasksProgressLeaderboard => 'Leaderboard';

  @override
  String get tasksProgressQuickLog => 'Quick log';

  @override
  String get tasksProgressMember => 'Workspace member';

  @override
  String get tasksProgressEmpty => 'No results yet';

  @override
  String get tasksProgressUnavailable => 'Task progress is unavailable in this workspace';

  @override
  String get tasksProgressLoadFailed => 'Could not load task progress';

  @override
  String get tasksProgressMetric => 'Metric';

  @override
  String get tasksProgressAmountHint => 'For example, 1.5';

  @override
  String get tasksProgressAmount => 'Amount';

  @override
  String get tasksProgressInvalidAmount => 'Enter a valid number';

  @override
  String get tasksProgressNoteHint => 'Optional';

  @override
  String get tasksProgressNote => 'Note';

  @override
  String get tasksProgressSaveFailed => 'Could not confirm the entry. Refresh before recording it again.';

  @override
  String get calendarGuests => 'Guests';

  @override
  String get calendarGuestInvite => 'Invite guest';

  @override
  String get calendarGuestRemove => 'Remove guest';

  @override
  String get calendarGuestSearch => 'Search people or enter email';

  @override
  String get calendarGuestGoing => 'Going';

  @override
  String get calendarGuestMaybe => 'Maybe';

  @override
  String get calendarGuestDeclined => 'Declined';

  @override
  String get calendarGuestPending => 'Awaiting reply';

  @override
  String get calendarGuestEmpty => 'No results';

  @override
  String get calendarGuestOffline => 'Connect to the internet to manage invitations';

  @override
  String get calendarGuestLimit => 'The invitation limit was reached';

  @override
  String get calendarGuestUnavailable => 'Guest information is unavailable';

  @override
  String get calendarGuestFailed => 'Could not complete the request';

  @override
  String get officeSlidesTitle => 'Slides';

  @override
  String get officeSheetsTitle => 'Sheets';

  @override
  String get officeSlidesNew => 'New deck';

  @override
  String get officeSheetsNew => 'New workbook';

  @override
  String get officeSlidesAll => 'All decks';

  @override
  String get officeSheetsAll => 'All workbooks';

  @override
  String get officeSlidesEmptyTitle => 'No decks yet';

  @override
  String get officeSlidesEmptyDescription => 'Create a deck to get started.';

  @override
  String get officeSheetsEmptyTitle => 'No workbooks yet';

  @override
  String get officeSheetsEmptyDescription => 'Create a workbook to get started.';

  @override
  String get officeSlidesMore => 'More decks';

  @override
  String get officeSheetsMore => 'More workbooks';

  @override
  String get officeSlidesSearchHint => 'Search decks';

  @override
  String get officeSheetsSearchHint => 'Search workbooks';

  @override
  String get officeSearchEmpty => 'Nothing matches your search.';

  @override
  String get officeUnavailableTitle => 'Not available in this workspace';

  @override
  String get officeUnavailableDescription => 'A workspace admin can turn this app on.';

  @override
  String get officeTitleLabel => 'Title';

  @override
  String get officeSlidesTitlePlaceholder => 'Enter a deck title';

  @override
  String get officeSheetsTitlePlaceholder => 'Enter a workbook title';

  @override
  String get officeCreate => 'Create';

  @override
  String get officeRename => 'Rename';

  @override
  String get officeArchive => 'Archive';

  @override
  String officeArchiveTitle(String title) {
    return 'Archive \"$title\"?';
  }

  @override
  String get officeArchiveMessage => 'It leaves this list for everyone in the workspace.';

  @override
  String get officeItemActions => 'More actions';

  @override
  String get officeReadOnly => 'Read only';

  @override
  String get officeSave => 'Save';

  @override
  String get officeSaved => 'Saved';

  @override
  String get officeSaving => 'Saving…';

  @override
  String get officeUnsaved => 'Unsaved changes';

  @override
  String get officeSaveFailed => 'Could not save';

  @override
  String get officeConflictTitle => 'A newer version is available';

  @override
  String get officeConflictDescription => 'Your draft is still here. Open the latest version before saving again.';

  @override
  String get officeConflictOpenLatest => 'Open latest version';

  @override
  String get officeDiscardTitle => 'Discard unsaved changes?';

  @override
  String get officeDiscardMessage => 'Your edits since the last save will be lost.';

  @override
  String get officeDiscard => 'Discard';

  @override
  String get officeUnsupportedTitle => 'This file cannot be opened';

  @override
  String get officeUnsupportedDescription => 'The editor does not support this content version.';

  @override
  String get officeLoadErrorTitle => 'Couldn\'t load this page';

  @override
  String get slidesSlides => 'Slides';

  @override
  String get slidesSlidesEmptyTitle => 'No slides yet';

  @override
  String get slidesSlidesEmptyDescription => 'Add Markdown to create a slide.';

  @override
  String get slidesSource => 'Markdown source';

  @override
  String get slidesSourcePlaceholder => 'Write your slides in Markdown';

  @override
  String get slidesPreview => 'Preview';

  @override
  String get slidesPreviewEmpty => 'No slide to preview';

  @override
  String get slidesNotes => 'Speaker notes';

  @override
  String get slidesNotesEmpty => 'No speaker notes';

  @override
  String slidesNewHeading(int position) {
    return 'Slide $position';
  }

  @override
  String slidesPosition(int position, int total) {
    return 'Slide $position of $total';
  }

  @override
  String get slidesPresent => 'Present';

  @override
  String get slidesPresentEmptyTitle => 'No slides to present';

  @override
  String get slidesPresentEmptyDescription => 'Add slides to the deck to present it.';

  @override
  String get slidesPresentExit => 'Exit presentation';

  @override
  String get slidesPrevious => 'Previous slide';

  @override
  String get slidesNext => 'Next slide';

  @override
  String get slidesAddSlide => 'Add slide';

  @override
  String get slidesEditTab => 'Edit';

  @override
  String slidesCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count slides',
      one: '1 slide',
    );
    return '$_temp0';
  }

  @override
  String get sheetsFormula => 'Cell contents';

  @override
  String get sheetsFormulaPlaceholder => 'Enter a value or formula';

  @override
  String get sheetsNameBox => 'Cell reference';

  @override
  String get sheetsAddSheet => 'Add sheet';

  @override
  String get sheetsTabList => 'Sheets';

  @override
  String sheetsNewSheetName(int position) {
    return 'Sheet $position';
  }

  @override
  String get sheetsCellEditor => 'Edit cell';

  @override
  String get sheetsFormulaWebOnly => 'Calculated on the web';

  @override
  String get officeGroupToday => 'Today';

  @override
  String get officeGroupYesterday => 'Yesterday';

  @override
  String get officeGroupWeek => 'Previous 7 days';

  @override
  String get officeGroupEarlier => 'Earlier';

  @override
  String get officeSortEdited => 'Last edited';

  @override
  String get officeSortTitle => 'Title';

  @override
  String get officeSort => 'Sort';

  @override
  String get documentsFilterMine => 'Mine';

  @override
  String get documentsFilterShared => 'From others';

  @override
  String get documentsFilterMeetings => 'Meetings';

  @override
  String get documentsEmptyMine => 'You don\'t own any docs yet';

  @override
  String get documentsEmptyShared => 'No docs from other members yet';

  @override
  String get documentsEmptyMeetings => 'No meeting docs yet';

  @override
  String get appsHubSlidesDescription => 'Write Markdown decks and present them.';

  @override
  String get appsHubSheetsDescription => 'Build spreadsheets with formulas and multiple sheets.';

  @override
  String get settingsAboutSupportDescription => 'Feedback, release notes, licenses, and version';

  @override
  String get settingsAboutSupportTitle => 'About & Support';

  @override
  String get settingsAccountsDescription => 'Manage multiple accounts and switch between them';

  @override
  String get settingsAccountsTitle => 'Accounts';

  @override
  String get settingsAppearanceThemeDescription => 'Customize the look and feel of your interface';

  @override
  String get settingsAppearanceThemeTitle => 'Appearance & Theme';

  @override
  String get settingsAppsDescription => 'Default app, calendar, finance, and mail settings';

  @override
  String get settingsCurrentWorkspaceGroupTitle => 'Current workspace';

  @override
  String get settingsExperimentsDescription => 'Try upcoming features and prototypes before general release';

  @override
  String get settingsExperimentsEmptyDescription => 'No experiments are available in this build yet.';

  @override
  String get settingsExperimentsEmptyTitle => 'No experiments yet';

  @override
  String get settingsExperimentsTitle => 'Experiments';

  @override
  String get settingsGeneralPreferencesDescription => 'Language, time zones, interaction, and app behavior';

  @override
  String get settingsInfrastructureDescription => 'Admin accounts and mobile version policies';

  @override
  String get settingsInfrastructureTitle => 'Infrastructure';

  @override
  String get settingsMiraDescription => 'Customize how Mira communicates and behaves';

  @override
  String get settingsMiraGroupTitle => 'Mira AI';

  @override
  String get settingsNotificationsDescription => 'Manage your notification preferences';

  @override
  String get settingsNotificationsTitle => 'Notifications';

  @override
  String get settingsPrivacyOfflineDescription => 'Offline mode, saved data, telemetry, and safety';

  @override
  String get settingsPrivacyOfflineTitle => 'Privacy & Offline';

  @override
  String get settingsProfileSectionDescription => 'Manage your profile information';

  @override
  String get settingsSecurityDescription => 'Manage your security settings and linked accounts';

  @override
  String get settingsSecurityTitle => 'Security';

  @override
  String get settingsSessionsDescription => 'Manage your active sessions and devices';

  @override
  String get settingsSessionsTitle => 'Sessions & Devices';

  @override
  String get settingsSystemGroupTitle => 'System';

  @override
  String get settingsUserGroupTitle => 'Profile';

  @override
  String get settingsWorkspaceGeneralDescription => 'Manage basic workspace information and settings';

  @override
  String get settingsWorkspaceGeneralTitle => 'General';

  @override
  String get appsHubLumenDescription => 'Local-first structured data, knowledge graph, and BYOK AI research workspace';

  @override
  String get commonClose => 'Close';

  @override
  String get commonRemove => 'Remove';

  @override
  String get settingsExperimentsSubtitle => 'Try early features before general release. All experiments start off by default.';

  @override
  String get settingsExperimentsBadge => 'Experiment';

  @override
  String get settingsExperimentsEmpty => 'No experiments are available yet.';

  @override
  String get lumenTitle => 'Lumen';

  @override
  String get lumenExperimentDescription => 'Enable Lumen as a dedicated local-first structured data, graph, and AI research app.';

  @override
  String get lumenNavData => 'Data';

  @override
  String get lumenNavChat => 'Chat';

  @override
  String get lumenNavStudio => 'Studio';

  @override
  String get lumenNavGraph => 'Graph';

  @override
  String get lumenNavInsights => 'Insights';

  @override
  String get lumenNavLogs => 'Logs';

  @override
  String get lumenNavGuide => 'Guide';

  @override
  String get lumenNavSettings => 'Lumen settings';

  @override
  String get lumenProjectsTitle => 'Lumen projects';

  @override
  String get lumenProjectNew => 'New project';

  @override
  String get lumenProjectWorkspaceLabel => 'Workspace group';

  @override
  String get lumenProjectWorkspacePlaceholder => 'Personal';

  @override
  String get lumenProjectNameLabel => 'Project name';

  @override
  String get lumenProjectNamePlaceholder => 'Enter project name';

  @override
  String get lumenAllData => 'All data';

  @override
  String get lumenNewDatasetAction => 'New dataset';

  @override
  String get lumenNewDatasetTitle => 'New custom dataset';

  @override
  String get lumenDatasetNameLabel => 'Dataset name';

  @override
  String get lumenDatasetNamePlaceholder => 'e.g. Research papers';

  @override
  String get lumenFieldsTitle => 'Fields';

  @override
  String get lumenAddFieldPlaceholder => 'Field label';

  @override
  String get lumenFieldTypePlaceholder => 'Type';

  @override
  String get lumenAddFieldAction => 'Add field';

  @override
  String get lumenSearchRecordsPlaceholder => 'Search records...';

  @override
  String get lumenAddAction => 'Add';

  @override
  String get lumenGenerateAction => 'Generate';

  @override
  String get lumenAnalyzeAction => 'Analyze';

  @override
  String get lumenImportExportAction => 'Import / Export';

  @override
  String get lumenAskAction => 'Ask';

  @override
  String lumenClearTagFilter(String tag) {
    return 'Tag: #$tag ×';
  }

  @override
  String get lumenRecordDeletedNotice => 'Record deleted.';

  @override
  String get lumenUndoAction => 'Undo';

  @override
  String get lumenEmptyDataTitle => 'No records yet';

  @override
  String get lumenEmptyDataBody => 'Create a record, generate structured data offline or with your own AI keys, or load a starter scenario.';

  @override
  String get lumenLoadStarterScenario => 'Load starter scenario';

  @override
  String get lumenSyntheticBadge => 'Synthetic';

  @override
  String lumenAddRecordTitle(String collection) {
    return 'New $collection';
  }

  @override
  String get lumenCopyMarkdown => 'Copy MD';

  @override
  String get lumenCopiedMarkdown => 'Copied record as Markdown.';

  @override
  String get lumenDuplicate => 'Duplicate';

  @override
  String get lumenConnectionsTitle => 'Connections';

  @override
  String get lumenLinkAction => 'Link';

  @override
  String get lumenNoConnections => 'No direct links yet.';

  @override
  String get lumenLinkRecordTitle => 'Link another record';

  @override
  String get lumenLinkTargetPlaceholder => 'Select target record';

  @override
  String get lumenLinkLabel => 'Relationship label';

  @override
  String get lumenLinkLabelPlaceholder => 'e.g. depends on, references';

  @override
  String lumenHistoryTitle(int count) {
    return 'Revision history ($count)';
  }

  @override
  String lumenFieldSelectPlaceholder(String field) {
    return 'Select $field';
  }

  @override
  String lumenFieldTextPlaceholder(String field) {
    return 'Enter $field';
  }

  @override
  String lumenFieldNumberPlaceholder(String field) {
    return 'Enter number for $field';
  }

  @override
  String get lumenWikilinkHint => 'Use [[Record title]] to link records across collections.';

  @override
  String lumenGenerateTitle(String collection) {
    return 'Generate $collection';
  }

  @override
  String get lumenProviderPlaceholder => 'Select provider';

  @override
  String get lumenProviderOfflineSample => 'Offline sample';

  @override
  String get lumenGeneratePromptLabel => 'Instruction';

  @override
  String get lumenGeneratePromptPlaceholder => 'Describe the structured records to generate...';

  @override
  String get lumenGenerateCountLabel => 'Record count (1–50)';

  @override
  String get lumenReviewBeforeAdding => 'Review before adding';

  @override
  String lumenPreviewCount(int count) {
    return 'Preview ($count generated)';
  }

  @override
  String lumenKeepSelected(int count) {
    return 'Keep $count';
  }

  @override
  String lumenAnalyzeTitle(String collection) {
    return 'Analyze $collection';
  }

  @override
  String lumenAnalyzeSummary(int total, int synthetic) {
    return '$total records ($synthetic synthetic)';
  }

  @override
  String lumenAnalyzeFieldStats(int filled, int missing, int unique) {
    return '$filled filled · $missing missing · $unique unique';
  }

  @override
  String get lumenImportExportTitle => 'Import & Export';

  @override
  String get lumenExportJson => 'Export JSON';

  @override
  String get lumenExportCsv => 'Export CSV';

  @override
  String get lumenExportCopiedJson => 'Copied lumen-export v1 JSON to clipboard.';

  @override
  String get lumenExportCopiedCsv => 'Copied CSV to clipboard.';

  @override
  String get lumenImportPasteLabel => 'Paste lumen-export JSON or CSV';

  @override
  String get lumenImportPastePlaceholder => 'Paste JSON or CSV content here...';

  @override
  String get lumenImportAction => 'Import';

  @override
  String lumenImportSuccess(int records, int collections) {
    return 'Imported $records record(s) across $collections collection(s).';
  }

  @override
  String get lumenChatNew => 'New chat';

  @override
  String get lumenChatScopeTitle => 'Conversation scope';

  @override
  String get lumenStudioContextHint => 'Select Studio memories or skills to share with this chat:';

  @override
  String get lumenScopeAll => 'Scope: All data';

  @override
  String get lumenModeResearch => 'Research';

  @override
  String get lumenModeThinking => 'Thinking';

  @override
  String get lumenModeActionPlan => 'Action plan';

  @override
  String get lumenChatEmptyTitle => 'Ask your local records';

  @override
  String get lumenChatEmptyBody => 'Start a conversation scoped to your collections, linked records, and Studio memories.';

  @override
  String get lumenChatInputPlaceholder => 'Ask about your records...';

  @override
  String get lumenSendAction => 'Send';

  @override
  String get lumenActionPlanTitle => 'Proposed record actions';

  @override
  String get lumenConfirmPlanAction => 'Confirm & apply';

  @override
  String get lumenAcceptAction => 'Accept';

  @override
  String get lumenSkipAction => 'Skip';

  @override
  String get lumenStudioSubtitle => 'Project-local memories, skills, and Dreaming link discovery.';

  @override
  String get lumenStudioMemoriesTitle => 'Memories';

  @override
  String get lumenStudioSkillsTitle => 'Skills';

  @override
  String get lumenStudioNewMemory => 'New memory';

  @override
  String get lumenStudioNewSkill => 'New skill';

  @override
  String get lumenStudioNoMemories => 'No memories yet. Add reusable context to share with specific chats.';

  @override
  String get lumenStudioNoSkills => 'No skills yet. Add reusable instructions for specific chats.';

  @override
  String get lumenStudioEntryTitleLabel => 'Title';

  @override
  String get lumenStudioEntryTitlePlaceholder => 'Short descriptive title';

  @override
  String get lumenStudioEntryBodyLabel => 'Content';

  @override
  String get lumenStudioEntryBodyPlaceholder => 'Enter memory or skill instructions...';

  @override
  String get lumenDreamingTitle => 'Dreaming';

  @override
  String get lumenDreamingSubtitle => 'Scan recent records on demand for suggested connections. Review before linking.';

  @override
  String get lumenDreamingRunAction => 'Find links';

  @override
  String get lumenDreamingNone => 'No new link suggestions right now.';

  @override
  String get lumenDismissAction => 'Dismiss';

  @override
  String get lumenGraphSearchPlaceholder => 'Find node by title...';

  @override
  String lumenGraphReviewCount(int count) {
    return 'Review ($count)';
  }

  @override
  String get lumenGraphEmpty => 'Add or generate records to explore your knowledge graph.';

  @override
  String lumenGraphReviewSummary(int count) {
    return '$count review item(s) found';
  }

  @override
  String lumenReviewQuickApply(int count) {
    return 'Quick apply ($count)';
  }

  @override
  String get lumenGraphReviewEmpty => 'No pending suggestions, duplicates, or gaps.';

  @override
  String get lumenReviewCompareAction => 'Compare';

  @override
  String get lumenReviewCompareTitle => 'Compare duplicate records';

  @override
  String get lumenReviewCompareHint => 'Copy missing fields into the first record. Originals are never deleted automatically.';

  @override
  String get lumenReviewCopyMissingAction => 'Copy missing fields';

  @override
  String get lumenInsightsUsageTab => 'Usage';

  @override
  String get lumenInsightsAuditTab => 'Audit';

  @override
  String get lumenInsightsRetentionTab => 'Retention';

  @override
  String get lumenInsightsMonthlySpend => 'Current month spend';

  @override
  String lumenBudgetAlertLabel(String amount, String currency) {
    return 'Monthly alert threshold: $amount $currency';
  }

  @override
  String get lumenInsightsNoUsage => 'No AI model usage recorded yet.';

  @override
  String get lumenInsightsNoAudit => 'No audit events recorded yet.';

  @override
  String get lumenRetentionTitle => 'Log retention';

  @override
  String lumenRetentionDescription(int days) {
    return 'Keep redacted operational logs for $days days before pruning.';
  }

  @override
  String get lumenRetentionPruneAction => 'Prune old logs';

  @override
  String lumenRetentionPruned(int count) {
    return 'Pruned $count expired log entries.';
  }

  @override
  String get lumenLogsSearchPlaceholder => 'Search logs...';

  @override
  String get lumenLogsCopied => 'Copied redacted logs as JSONL.';

  @override
  String get lumenLogsClearAction => 'Clear';

  @override
  String get lumenLogsEmpty => 'No operational logs recorded yet.';

  @override
  String get lumenGuideWelcomeTitle => 'Welcome to Lumen';

  @override
  String get lumenGuideWelcomeBody => 'Create structured records locally, connect them with [[wikilinks]] and Graph Review, ask scoped questions, and keep full control of your own AI keys in the OS keychain.';

  @override
  String get lumenGuideConfigureModels => 'Configure models & keys';

  @override
  String get lumenChangelogTitle => 'Changelog';

  @override
  String get lumenSettingsKeysSection => 'AI provider keys (OS keychain)';

  @override
  String lumenKeyStatusActive(String label) {
    return 'Active key: $label';
  }

  @override
  String get lumenKeyStatusNotSet => 'No active key';

  @override
  String get lumenAddKeyAction => 'Add key';

  @override
  String lumenAddKeyTitle(String provider) {
    return 'Add $provider key';
  }

  @override
  String get lumenKeychainNotice => 'Stored exclusively in your OS keychain. Keys never enter exports, logs, or UI readback.';

  @override
  String get lumenKeyNameLabel => 'Key label';

  @override
  String get lumenKeyNamePlaceholder => 'Default, Work, Study...';

  @override
  String get lumenKeySecretLabel => 'API key';

  @override
  String get lumenKeySecretPlaceholder => 'Paste provider API key';

  @override
  String get lumenSettingsLocalModelsSection => 'Local models (loopback & private LAN only)';

  @override
  String get lumenProbeAction => 'Probe';

  @override
  String lumenLocalRunning(int count) {
    return 'Running · $count model(s) detected';
  }

  @override
  String get lumenLocalOffline => 'Offline or unreachable';

  @override
  String get lumenSettingsRetrievalSection => 'Retrieval & benchmarks';

  @override
  String get lumenRunBenchmarkAction => 'Run EN/VI benchmark';

  @override
  String get lumenSettingsChatBudgetSection => 'Chat, budget & encrypted backups';

  @override
  String get lumenResumeLastChat => 'Resume last chat automatically';

  @override
  String get lumenLearningModeLabel => 'Automatic learning';

  @override
  String get lumenMonthlyBudgetLabel => 'Monthly spending alert';

  @override
  String get lumenBudgetSaved => 'Budget alert saved.';

  @override
  String get lumenEncryptedBackupTitle => 'Encrypted backup';

  @override
  String get lumenEncryptedBackupNotice => 'AES-256-GCM encrypted with your passphrase (minimum 12 characters). Passphrases are never stored.';

  @override
  String get lumenPassphraseLabel => 'Passphrase';

  @override
  String get lumenPassphrasePlaceholder => 'At least 12 characters';

  @override
  String get lumenRestoreEnvelopeLabel => 'Backup envelope (for restore)';

  @override
  String get lumenRestoreEnvelopePlaceholder => 'Paste encrypted .lumenbak JSON envelope...';

  @override
  String get lumenBackupCopiedNotice => 'Copied encrypted backup envelope to clipboard.';

  @override
  String get lumenCreateBackupAction => 'Create backup';

  @override
  String get lumenRestoreBackupAction => 'Restore backup';

  @override
  String lumenCompareValues(String left, String right) {
    return '\"$left\" vs \"$right\"';
  }

  @override
  String lumenAnalyzeNumericStats(String min, String avg, String max) {
    return 'min $min · avg $avg · max $max';
  }

  @override
  String lumenBenchmarkResultLine(String mode, int hit, String mrr, int cases) {
    return '$mode: hit $hit% · MRR $mrr ($cases cases)';
  }

  @override
  String lumenUsageSummary(String amount, String currency, int tokens) {
    return '\$$amount $currency · $tokens tokens';
  }

  @override
  String lumenUsageEntryStats(int tokens, String amount) {
    return '$tokens tokens · \$$amount';
  }

  @override
  String lumenLocalProviderLabel(String name) {
    return '$name (local)';
  }

  @override
  String get lumenNewConversationTitle => 'New conversation';

  @override
  String get lumenKeySlotsDamagedNotice => 'Key slot metadata in the OS keychain is damaged. Saved keys are disabled until you reset key slots.';

  @override
  String get lumenResetKeySlotsAction => 'Reset key slots';

  @override
  String get shellSidebarResize => 'Resize sidebar';

  @override
  String get accountDeletionConfirmTitle => 'Delete your account?';

  @override
  String accountDeletionConfirmBody(String email) {
    return '$email and its data will be permanently deleted. This can\'t be undone.';
  }

  @override
  String get accountDeletionBlockedTitle => 'Your account can\'t be deleted yet';

  @override
  String get accountDeletionBlockedLastManager => 'You are the last manager of a workspace that still has other members. Make someone else a manager first.';

  @override
  String get accountDeletionBlockedPaidPlans => 'A workspace you own still has an active paid plan. Cancel it first.';

  @override
  String get accountDeletionBlockedWeb => 'Finish deleting your account on the website.';

  @override
  String get accountDeletionOpenWeb => 'Open website';

  @override
  String get accountDeletionFailed => 'Couldn\'t delete your account. Please try again.';

  @override
  String get accountDeletionDone => 'Your account has been deleted.';
}
