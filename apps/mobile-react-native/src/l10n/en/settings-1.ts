export const enSettings1 = {
  adminAccountsActive: 'Access enabled',
  adminAccountsConfirmEmail: 'Type the account email to confirm',
  adminAccountsDescription: 'Manage Tuturuuu accounts and account security.',
  adminAccountsDisableAccess: 'Disable access',
  adminAccountsDisabled: 'Access disabled',
  adminAccountsDisplayName: 'Display name',
  adminAccountsEditProfile: 'Edit profile',
  adminAccountsEmpty: 'No accounts found',
  adminAccountsEnableAccess: 'Enable access',
  adminAccountsFailed: 'The change could not be saved. Try again.',
  adminAccountsMfaPolicyDescription:
    'Requiring MFA invalidates previous verification. Making MFA optional keeps existing authenticators; reset them separately to remove them.',
  adminAccountsMore: 'Load more',
  adminAccountsNewPassword: 'New password (12–72 characters)',
  adminAccountsOptionalMfa: 'Make MFA optional',
  adminAccountsRequireMfa: 'Require MFA',
  adminAccountsResetMfa: 'Reset authenticators',
  adminAccountsResetMfaDescription:
    'Remove all MFA factors and trusted device registrations. The user will need to register their authenticators again.',
  adminAccountsResetPassword: 'Reset password',
  adminAccountsSave: 'Save changes',
  adminAccountsSearch: 'Search accounts',
  adminAccountsUnavailable:
    'Unable to load accounts. Check your administrator access and try again.',
  adminAccountsUsername: 'Username',
  appLockDelay1Minute: 'After 1 minute',
  appLockDelay30Seconds: 'After 30 seconds',
  appLockDelay5Minutes: 'After 5 minutes',
  appLockDelayImmediately: 'Immediately',
  appLockDelayTitle: 'Lock after leaving',
  appLockDisableReason: 'Authenticate to turn off app lock.',
  appLockEnableReason: 'Authenticate to turn on app lock.',
  appLockSaveFailedDescription:
    "App lock setting couldn't be saved on this device. Try again.",
  appLockSettingsTitle: 'App lock',
  appLockHubSubtitle: 'Face ID, fingerprint, or device PIN',
  authLogOutCurrent: 'Log out current account',
  cacheCategoryCalendar: 'Calendar',
  cacheCategoryFinance: 'Finance',
  cacheCategoryMail: 'Mail',
  cacheCategoryMailMedia: 'Mail images',
  cacheCategoryMessages: 'Messages and notes',
  cacheCategoryOther: 'Other data',
  cacheCategoryTasks: 'Tasks',
  cacheStorageClear: 'Clear cached data',
  cacheStorageClearDescription:
    'Downloaded data will be fetched again when needed. Pending offline changes are kept.',
  cacheStorageDescription:
    'See cached data by category and choose how much space it can use.',
  cacheStorageError: 'Could not read or update cached data. Try again.',
  cacheStorageEstimateNote:
    'Estimated saved data. Encrypted file overhead and system caches may differ.',
  cacheStorageLimit: 'Maximum cached data',
  cacheStorageTitle: 'Storage and cache',
  connectedOnboardingSettingsTitle: 'Replay Tuturuuu guide',
  desktopUpdateTitle: 'Desktop updates',
  deviceMfaHubSubtitle: 'Approve sign-ins and show codes',
  habitsOfflineUnavailable: 'Not available offline',
  mfaApprovalSettingsIdle:
    'Open this screen when the web MFA page shows a pair code. Pending requests refresh automatically.',
  mfaApprovalSettingsTitle: 'Approve web MFA',
  mfaApprovalPendingCount:
    '{count, plural, one{{count} pending} other{{count} pending}}',
  mfaApprovalReviewAction: 'Review',
  miraConsentSettingsAllowedOn:
    "Needed for Mira's cloud replies, voice and Live. Allowed {date}.",
  miraConsentSettingsError: "Couldn't update this setting. Try again.",
  miraConsentSettingsFootnote:
    'Turning this off stops Mira from sending anything new to Google. The on-device model still works offline.',
  miraConsentSettingsSummary:
    "Needed for Mira's cloud replies, voice and Live.",
  miraConsentSettingsTitle: 'Share data with Google Gemini',
  offlineAvailableItems:
    '{items, plural, one{{items} unique indexed item} other{{items} unique indexed items}} across {snapshots, plural, one{{snapshots} stored snapshot} other{{snapshots} stored snapshots}}',
  offlineBrowseStoredItems: 'Browse stored items',
  offlineBytesExplanation:
    'Sizes are logical persisted payload bytes, including snapshot and replica copies. Disk overhead, expected download size, and transferred network bytes are unknown.',
  offlineChangesDiscard: 'Discard local change',
  offlineChangesDiscardConfirm:
    'This removes the queued change from this device. It does not undo anything the server may have received.',
  offlineChangesEmpty: 'Everything is synced',
  offlineChangesRetry: 'Retry',
  offlineClearScopeDescription:
    'Remove cached data only for this account and workspace. Queued writes remain. Storage limits apply to the whole device.',
  offlineCoverageUnknown:
    'A normal fetch may contain only part of a collection. Query totals are shown only when stored pages agree. Explicit downloads cover supported collections, not every module resource.',
  offlineDependencyAmbiguous:
    'More than one queued create uses the same local item. Review this change.',
  offlineDependencyContract:
    'Waiting for server support. This change is saved and retries automatically.',
  offlineDependencyCycle:
    'Related changes depend on each other. Review their references.',
  offlineDependencyInvalid:
    'The saved change has invalid data. Review it before syncing.',
  offlineDependencyMissing:
    'A related local item was discarded or deleted. Review this change.',
  offlineDependencyWaiting:
    'Waiting for related changes. Sync will continue automatically.',
  offlineDownloadRetryHint: 'Retry downloads to refresh retained data.',
  offlineEvictDescription:
    'Remove only this module’s snapshots in the selected account and workspace. Queued writes remain. Download again to restore offline data.',
  offlineEvictTitle: 'Remove stored module data',
  offlineExpectedTotal:
    'Server-reported query total: {count}. This does not establish complete coverage.',
  offlineExpectedTotalUnknown: 'Server-reported query total: unknown.',
  offlineFreshness:
    '{stale, plural, one{{stale} stale snapshot} other{{stale} stale snapshots}} · {expired, plural, one{{expired} expired snapshot} other{{expired} expired snapshots}} retained for offline use',
  offlineInventoryError:
    'Stored data could not be inspected or updated. Retry.',
  offlineLastFetch: 'Latest fetch: {time}',
  offlineLogicalBytes: '{bytes} payload bytes',
  offlineModuleDetails: 'Stored data and settings',
  offlineNoMatchingItems: 'No stored items match.',
  offlineNoStoredItems: 'No stored collections match.',
  offlinePauseDownloads: 'Pause downloads',
  offlinePendingCoverage:
    '{count, plural, one{{count} queued change. It is kept separately and is not counted as a downloaded item.} other{{count} queued changes. They are kept separately and are not counted as downloaded items.}}',
  offlinePreferencesTitle: 'Offline preferences',
  offlinePreparationCacheAll: 'Download all',
  offlinePreparationDescription:
    'Download workspace data for offline use. Cached data uses your storage limit; files and online services may still need connectivity.',
  offlinePreparationDownloading: 'Downloading',
  offlinePreparationFailed: 'Download failed',
  offlinePreparationLastSuccess: 'Last downloaded: {time}',
  offlinePreparationNeedsRefresh: 'Needs refresh',
  offlinePreparationProgress: '{completed} of {total} modules downloaded',
  offlinePreparationQueued: 'Not downloaded',
  offlinePreparationReady: 'Downloaded',
  offlinePreparationTitle: 'Available offline',
  offlinePreparationUnavailable: 'Unavailable',
  offlinePreparationWaiting: 'Queued',
  offlineRefreshModule: 'Download / refresh',
  offlineResumeDownloads: 'Resume unfinished downloads',
  offlineSearchItems: 'Search stored items by name or ID',
  offlineSearchStored: 'Search stored collections',
  offlineSectionDescription:
    'Downloads, stored data, and unsynchronized changes for the selected account and workspace.',
  offlineStorageNeedsWorkspace:
    'Select a workspace to view or clear its cached data. The storage limit applies to this device.',
  offlineStorageScope:
    'Storage limit applies to this device. Clearing cached data preserves queued changes.',
  offlineStoredItemId: 'Item ID: {id}',
  qrLoginHubSubtitle: 'Sign in on another screen',
  securityHubSignInSection: 'Sign-in & devices',
  securityHubProtectionSection: 'App protection',
  securityHubOtherSection: 'Other',
  securitySessionsHubSubtitle: 'Signed-in devices and linked accounts',
  settingsAboutSectionDescription:
    'Release details and product information for this build.',
  settingsAboutSectionTitle: 'About the app',
  settingsAboutSummary:
    'Tuturuuu mobile keeps your workspace tools, assistant, and day-to-day workflows within quick reach.',
  settingsAboutTab: 'About',
  settingsAccountSectionDescription: 'Profile access and session controls.',
  settingsAccountTab: 'Account',
  settingsAppPreferences: 'App preferences',
  settingsDiagnostics: 'Diagnostics',
  settingsDiagnosticActionFailed: 'Could not complete this action. Try again.',
  settingsDiagnosticEnvironment: 'Environment',
  settingsDiagnosticUser: 'Signed-in user ID',
  settingsDiagnosticWorkspace: 'Workspace ID',
  settingsDiagnosticOrigins: 'API base addresses',
  settingsDiagnosticVerbose: 'Verbose logging',
  settingsDiagnosticSlowNetwork: 'Simulate slow network',
  settingsDiagnosticNetwork: 'Recent requests',
  settingsDiagnosticCalendarSession:
    'Calendar sign-in verification unavailable',
  settingsDiagnosticCalendarCredential:
    'Calendar gateway credential unavailable',
  settingsDiagnosticCalendarTimeout: 'Calendar took too long to respond',
  settingsDiagnosticCalendarUnreachable: 'Could not reach Calendar',
  settingsDiagnosticCalendarHttpFailure: 'Calendar returned an error',
  settingsDiagnosticCalendarResponse: 'Calendar returned an invalid response',
  settingsDiagnosticLogs: 'Logs',
  settingsDiagnosticExport: 'Export diagnostics',
  settingsDiagnosticSend: 'Send diagnostics',
  settingsDiagnosticQueued: 'Diagnostics queued for upload.',
  settingsDiagnosticOptInFirst: 'Enable stability reports in Settings first.',
  settingsDiagnosticSendUnavailable:
    'Diagnostics are unavailable or were just queued. Try again shortly.',
  settingsDiagnosticEmpty: 'No recent entries.',
  settingsDiagnosticSync: 'Sync status',
  settingsDiagnosticSyncNever: 'never',
  settingsDiagnosticSyncDomain:
    '{domain} ({resources}): last synced {lastSynced}, {failures, plural, =1{1 failure} other{{failures} failures}}',
  settingsDiagnosticSyncRetry: 'retry after {time}',
  settingsAppVersion: 'App version',
  appearanceAccentTitle: 'Accent color',
  appearanceAnimate: 'Animate background',
  appearanceAnimateDescription:
    'Blobs drift slowly. Uses a little more battery.',
  appearanceAnimateReducedMotion:
    'Reduce Motion is on, so the background stays still.',
  appearanceBackgroundBlobs: 'Blobs',
  appearanceBackgroundTitle: 'Background',
  appearanceCornersRounded: 'Rounded',
  appearanceCornersSoft: 'Soft',
  appearanceCornersSquare: 'Square',
  appearanceCornersTitle: 'Corners',
  appearanceDensityComfortable: 'Comfortable',
  appearanceDensityCompact: 'Compact',
  appearanceDensityTitle: 'Density',
  appearanceDeviceOverride: 'Use different appearance on this device',
  appearanceDeviceOverrideDescription:
    "Changes here stay on this device and don't sync to your account.",
  appearanceExperimentalTitle: 'Experimental design',
  appearanceFeedbackTitle: 'Feedback and motion',
  appearanceHapticsDescription:
    'Light vibrations when you choose, swipe or confirm.',
  appearanceIntensity: 'Intensity',
  appearanceModeTitle: 'Mode',
  appearanceNew: 'New',
  appearancePreviewTitle: 'Preview',
  appearanceReduceMotion: 'Reduce motion',
  appearanceReduceMotionDescription:
    'Always reduce animations, even when the system setting is off.',
  appearanceReset: 'Reset to default',
  appearanceResetDone: 'Appearance reset to default',
  appearanceSidebarLocalOverride: 'Use a different sidebar on this device',
  appearanceSoftness: 'Softness',
  appearanceSorbetPaletteTitle: 'Palette',
  appearanceSorbetPresetBlueberry: 'Blueberry',
  appearanceSorbetPresetGraphite: 'Graphite',
  appearanceSorbetPresetHighContrast: 'High contrast',
  appearanceSorbetPresetLagoon: 'Lagoon',
  appearanceSorbetPresetLavender: 'Lavender',
  appearanceSorbetPresetMango: 'Mango',
  appearanceSorbetPresetMatcha: 'Matcha',
  appearanceSorbetPresetMidnight: 'Midnight',
  appearanceSorbetPresetRose: 'Rosé',
  appearanceSorbetPresetSorbet: 'Sorbet',
  appearanceSorbetRadiusRound: 'Round',
  appearanceSorbetRadiusSharp: 'Sharp',
  appearanceSorbetRadiusSoft: 'Soft',
  appearanceSorbetToggle: 'Use Sorbet design',
  appearanceStyleDescription:
    'Changes how pages slide and lists scroll. Colors and layout stay the same on every device.',
  appearanceStyleIos: 'iOS-like',
  appearanceStyleMaterial: 'Material-like',
  appearanceStyleTitle: 'Style',
  appearanceStyleTuturuuu: 'Tuturuuu',
  appearanceSurfaceOpacity: 'Card opacity',
  appearanceSurfacesTitle: 'Surfaces',
  appearanceTextFontInterfaceDefault: 'Match design',
  appearanceTextFontTitle: 'Font family',
  appearanceTextSample: 'Your tasks, notes, and calendar.',
  appearanceTextSizeDecrease: 'Decrease text size',
  appearanceTextSizeIncrease: 'Increase text size',
  appearanceTextSizeReset: 'Reset text size',
  appearanceTextSizeTitle: 'Text size',
  appearanceTextTitle: 'Text',
  appearanceThemesTitle: 'Themes',
  settingsProfileManageWorkspace: 'Workspace',
  settingsProfileWorkspaceCount:
    '{count, plural, =1{workspace} other{workspaces}}',
  settingsAppearanceLanguage: 'Appearance & language',
  settingsBuildLabel: 'Build',
  settingsCalendar: 'Calendar',
  settingsCalendarTimezone: 'Calendar & timezone',
  settingsCurrentWorkspaceDescription:
    'Choose the workspace you are using right now.',
  settingsDangerSectionDescription: 'Sign out and end access on this device.',
  settingsDataStatusCached: 'Cached',
  settingsDataStatusLabel: 'Data',
  settingsDataStatusLive: 'Live',
  settingsDataStatusRefreshing: 'Refreshing',
  settingsDefaultWorkspace: 'Default workspace',
  settingsDefaultWorkspaceDescription:
    'The app opens here by default on every launch.',
  settingsFinanceAmounts: 'Finance amounts',
  settingsFinanceAmountsDescription:
    'Show or hide balances and transaction amounts across finance screens.',
  settingsFirstDayAuto: 'Auto',
  settingsFirstDayAutoDescription:
    'Use your workspace or locale defaults when available.',
  settingsFirstDayMonday: 'Monday',
  settingsFirstDayOfWeek: 'First day of week',
  settingsFirstDayOfWeekDescription:
    'Control how calendars and weekly summaries start.',
  settingsFirstDaySaturday: 'Saturday',
  settingsFirstDaySunday: 'Sunday',
  settingsHaptics: 'Haptic feedback',
  settingsHeroDescription:
    'Personal setup, workspace context, and release details in one place.',
  settingsInfrastructureSectionDescription:
    'Platform-wide controls available in the internal workspace.',
  settingsLanguageDescription: 'Choose the language used throughout the app.',
  settingsLanguageSystemDescription:
    'Follow your device language automatically.',
  settingsLicenseVersionDescription:
    'Reference the installed version while reviewing notices.',
  settingsLicenseViewerDescription:
    'Browse Flutter, plugin, and package licenses included in this build.',
  settingsLicenseViewerTitle: 'Open license viewer',
  settingsLicensesSectionDescription:
    'Review the third-party software notices bundled with the app.',
  settingsLicensesSectionTitle: 'Open-source licenses',
  settingsLicensesTab: 'Licenses',
  settingsMobileVersions: 'Mobile versions',
  settingsMobileVersionsAccessDeniedDescription:
    'You need the workspace roles permission in the internal workspace to manage mobile version policies.',
  settingsMobileVersionsAccessDeniedTitle: 'Access required',
  settingsMobileVersionsAndroidDescription:
    'Set the Play Store threshold and update prompt for Android users.',
  settingsMobileVersionsAndroidOtpDescription:
    'Allow Android app logins to use email verification codes.',
  settingsMobileVersionsAndroidTitle: 'Android',
  settingsMobileVersionsEffectiveVersion: 'Effective version',
  settingsMobileVersionsEffectiveVersionDescription:
    'Versions below this threshold see a recommended update prompt.',
  settingsMobileVersionsIosDescription:
    'Set the App Store threshold and update prompt for iPhone and iPad users.',
  settingsMobileVersionsIosOtpDescription:
    'Allow iOS app logins to use email verification codes.',
  settingsMobileVersionsIosTitle: 'iOS',
  settingsMobileVersionsLoadError: 'Failed to load mobile version policies.',
  settingsMobileVersionsMinimumVersion: 'Minimum version',
  settingsMobileVersionsMinimumVersionDescription:
    'Versions below this threshold must update before continuing.',
  settingsMobileVersionsOtpEnabled: 'Enable OTP login',
  settingsMobileVersionsPageDescription:
    'Manage the effective and minimum app versions enforced by the mobile app before users can continue, plus OTP rollout controls for mobile and web.',
  settingsMobileVersionsSave: 'Save changes',
  settingsMobileVersionsSaveError: 'Failed to save mobile version policy.',
  settingsMobileVersionsSaveSuccess: 'Mobile version policy saved.',
  settingsMobileVersionsSaving: 'Saving...',
  settingsMobileVersionsStoreUrl: 'Store URL',
  settingsMobileVersionsStoreUrlDescription:
    'Required whenever either version threshold is set.',
  settingsMobileVersionsStoreUrlPlaceholder:
    'https://apps.apple.com/app/id123456789',
  settingsMobileVersionsTileDescription:
    'Manage the effective and minimum versions enforced by the mobile app and OTP rollout controls.',
  settingsMobileVersionsValidationEffectiveAtLeastMinimum:
    'Effective version must be greater than or equal to the minimum version.',
  settingsMobileVersionsValidationStoreUrlRequired:
    'Store URL is required when a version is set.',
  settingsMobileVersionsValidationVersionFormat:
    'Use semantic version format x.y.z.',
  settingsMobileVersionsVersionPlaceholder: '1.2.3',
  settingsMobileVersionsWebOtpDescription:
    'Allow the marketing web login to use email verification-code sign-in.',
  settingsMobileVersionsWebOtpTitle: 'Web OTP',
  settingsMobileVersionsWorkspaceRequiredDescription:
    'Switch to the internal workspace to manage platform mobile version policies.',
  settingsMobileVersionsWorkspaceRequiredTitle: 'Internal workspace required',
  settingsNavApp: 'App',
  settingsNavYou: 'You',
  settingsNoWorkspaceSelected: 'No workspace selected',
  settingsNotificationsInteraction: 'Notifications & interaction',
  settingsPackageLabel: 'Package',
  settingsPreferencesSectionDescription:
    'Language, appearance, and calendar defaults.',
  settingsPreferencesSectionTitle: 'Preferences',
  settingsPreferencesTab: 'Preferences',
  settingsProductSettings: 'App settings',
  settingsProfile: 'Profile',
  settingsProfileDescription: 'Manage your personal details and avatar.',
  settingsPullToRefreshAction: 'Refresh now',
  settingsQuickDefaultWorkspace: 'Default workspace',
  settingsQuickOpenProfile: 'Open profile',
  settingsQuickSwitchWorkspace: 'Switch current',
  settingsReleaseHistoryDescription:
    "Explore the changes included in each published version, even when you're offline.",
  settingsReleaseHistoryUnavailable:
    'Release history is unavailable right now.',
  settingsReleaseNoDetails:
    'No detailed changes were recorded for this version.',
  settingsSignOutConfirm: 'Are you sure you want to sign out?',
  settingsSignOutDescription: 'End your session on this device.',
  settingsSignedInAs: 'Signed in as',
  settingsSupportGroup: 'Help and account',
  settingsSwitchWorkspaceDescription:
    'Move between personal and team contexts.',
  settingsThemeDescription:
    'Adjust the app appearance for your device and preference.',
  settingsThemeSystemDescription: 'Match your device appearance automatically.',
  settingsTimezone: 'Personal timezone',
  settingsTimezoneAccountPending: 'Waiting for your account.',
  settingsTimezoneAuto: 'Automatic',
  settingsTimezoneDescription:
    'Personal timezone overrides the workspace timezone. Automatic uses the workspace default, then your device.',
  settingsTimezoneAutoShort: 'Auto',
  settingsTimezoneCityHoChiMinh: 'Ho Chi Minh City',
  settingsTimezoneError:
    'Could not load or save timezone. Retry or edit a loaded preference.',
  settingsTimezoneLoading: 'Resolving timezone…',
  settingsTimezoneRateLimited:
    'Too many requests. Please wait before retrying.',
  settingsTimezoneRateLimitedDetails: 'Limit details: {details}',
  settingsTimezoneRateLimitedChallenge:
    'The response indicates a Vercel security challenge. Please contact support if this continues.',
  settingsTimezoneRateLimitedUpstream:
    'This response did not identify an application limit. It may come from an upstream service or network edge; its exact source is unknown.',
  settingsTimezoneRateLimitedRetryAfter:
    'The server asks you to wait {seconds} seconds before retrying.',
  settingsTimezoneRetry: 'Retry timezone',
  settingsTimezoneSearch: 'Search timezones',
  settingsTimezoneUnknown: 'Unknown',
  settingsVersionLabel: 'Version',
  settingsVersionTileDescription:
    'Installed release currently running on this device.',
  settingsWhatsNewDescription: 'Updates from every published app release.',
  settingsWorkspaceAccessTitle: 'Access',
  settingsWorkspaceActive: 'Active',
} as const;
