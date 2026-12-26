export const enSecurity = {
  appLockDelayDescription:
    'Choose when the app asks to unlock after you switch away.',
  appLockLockedDescription:
    'Use biometrics or your device passcode in the system prompt to continue.',
  appLockLockedTitle: 'Tuturuuu is locked',
  appLockProtectedDevice: 'Protected on this device',
  appLockSettingsDescription:
    'Require Face ID, fingerprint, or device PIN before using the app.',
  appLockSettingsDisabled: 'Off',
  appLockSettingsEnabled: 'On',
  appLockUnlockAction: 'Unlock',
  appLockUnlockReason: 'Unlock Tuturuuu.',
  appLockUnlockingAction: 'Unlocking...',
  deviceMfaActionFailed: 'Could not finish this step',
  deviceMfaCancelled:
    'Device verification was cancelled. Try again and confirm with Face ID, fingerprint, or your device passcode.',
  deviceMfaClose: 'Close authenticator',
  deviceMfaCodeHint:
    'Enter this code on your other device. It changes every 30 seconds.',
  deviceMfaCurrentDevice: 'This device',
  deviceMfaDefaultName: 'Tuturuuu mobile',
  deviceMfaDeny: 'Deny request',
  deviceMfaDescription:
    'Use this device to verify sign-ins, show a one-time code, or approve another device.',
  deviceMfaEnroll: 'Register this device',
  deviceMfaEnrollWarning:
    'Keep another authenticator as a backup. Registration may require signing in again on your other devices. This device’s secret stays in its secure storage.',
  deviceMfaExistingRequired:
    'Verify your existing authenticator in your account sign-in flow, then return here to finish setup.',
  deviceMfaExpired: 'This request expired. Start again on the other device.',
  deviceMfaHideCode: 'Hide code',
  deviceMfaLockHint:
    'Only your registered devices can approve sign-ins. Unlock here before registering another device.',
  deviceMfaLockRecoveryHint:
    'Keep a second trusted device before locking registrations. If you lose every trusted device, you cannot unlock this setting from a new device.',
  deviceMfaLockTitle: 'Lock new registrations',
  deviceMfaLocked:
    'New registrations are locked. Open these settings on an existing trusted device to unlock them.',
  deviceMfaManage: 'Set up authenticator',
  deviceMfaName: 'Device name',
  deviceMfaNeedBackup:
    'Register a second trusted device before locking new registrations.',
  deviceMfaNoRequests:
    'No sign-in requests. Start a sign-in on your other device.',
  deviceMfaNotNow: 'Not now',
  deviceMfaNumberHint:
    'Enter the six-digit number shown on the device you are signing in to. Only approve a request you started.',
  deviceMfaOffline:
    'Could not reach Tuturuuu. Check your connection and try again.',
  deviceMfaPending: 'Setup incomplete',
  deviceMfaQrPaste: 'Enter a sign-in link',
  deviceMfaQrPasteHint:
    'Paste the Tuturuuu sign-in QR link from your other device.',
  deviceMfaRateLimited: 'Too many attempts. Wait a minute before trying again.',
  deviceMfaReady: 'This device is registered',
  deviceMfaRemove: 'Remove this authenticator',
  deviceMfaRemoveDeviceHint:
    'This device will no longer approve sign-ins or generate valid codes.',
  deviceMfaRemoveHint:
    'This device will stop generating valid codes. Keep another sign-in method available.',
  deviceMfaRemoveTrusted: 'Remove trusted device',
  deviceMfaSessionExpired:
    'Your session could not be verified. Sign in again before changing authenticators.',
  deviceMfaShowCode: 'Show verification code',
  deviceMfaSuggestBody:
    'Approve your sign-ins with device verification and generate codes for your other devices. You can manage trusted devices in Security settings.',
  deviceMfaSuggestTitle: 'Make this your authenticator?',
  deviceMfaTrustedTitle: 'Trusted authenticators',
  deviceMfaUnavailable:
    'Authenticator registration is temporarily unavailable. Try again shortly.',
  deviceMfaWorking: 'Checking device security…',
  deviceMfaNotRegisteredTitle: "This device isn't registered",
  deviceMfaTrustedSummary:
    '{count, plural, one{1 trusted device} other{{count} trusted devices}}',
  deviceMfaAddedOn: 'Added {date}',
  deviceMfaRegistrationSection: 'Registration',
  deviceMfaBackupCalloutTitle: 'Keep a second trusted device',
  deviceMfaRemoveConfirmTitle: 'Remove this authenticator?',
  deviceMfaRemoveTrustedNamed: 'Remove {device}',
  deviceMfaRemoveTrustedConfirmTitle: 'Remove {device}?',
  deviceMfaCodeChangesIn:
    '{seconds, plural, one{Changes in 1 second} other{Changes in {seconds} seconds}}',
  mfaApprovalApproveAction: 'Approve',
  mfaApprovalDialogDescription:
    'Confirm that the pair code matches the web MFA page before approving.',
  mfaApprovalFailed: "Couldn't approve this MFA request.",
  mfaApprovalPairCodeLabel: 'Pair code',
  mfaApprovalPendingDescription:
    'Pair code {pairCode} is waiting for approval.',
  mfaInvalidCode: 'Invalid verification code. Please try again.',
  mfaTitle: 'Two-factor authentication',
  qrLoginApproveAction: 'Approve',
  qrLoginApproveDescription:
    'Approve QR sign-in from {origin} using {userEmail}.',
  qrLoginApproveFailed: "Couldn't approve this QR login.",
  qrLoginApproveTitle: 'Approve QR sign-in',
  qrLoginApprovedDescription: 'The other device can now finish signing in.',
  qrLoginApprovedTitle: 'QR sign-in approved',
  qrLoginCameraUnavailable: 'Camera is unavailable.',
  qrLoginInvalidCode: 'Point the camera at a Tuturuuu login QR code.',
  qrLoginLocalAuthFailed: 'Local authentication was cancelled or failed.',
  qrLoginLocalAuthReason: 'Approve Tuturuuu QR sign-in.',
  qrLoginMobileApproved: 'QR approved. Signing you in...',
  qrLoginMobileDescription:
    'Open Tuturuuu on a signed-in phone and scan this code.',
  qrLoginMobileExpired: 'QR code expired. Generate a new code.',
  qrLoginMobileLoading: 'Generating QR code...',
  qrLoginMobileRetry: 'Generate new QR code',
  qrLoginMobileTitle: 'Sign in with mobile QR',
  qrLoginMobileWaiting: 'Waiting for approval...',
  qrLoginRequiresAppLock: 'Turn on app lock before approving QR sign-ins.',
  qrLoginScanAgain: 'Scan again',
  qrLoginScannerDescription:
    'Scan a QR code shown on another Tuturuuu sign-in screen.',
  qrLoginScannerTitle: 'Scan login QR',
  qrLoginSettingsDescription:
    'Scan a QR code on another sign-in screen and approve it with app lock.',
  qrLoginSettingsDisabledDescription:
    'Turn on app lock before scanning QR login codes.',
  qrLoginApproveSite: 'Website',
  qrLoginApproveAccount: 'Account',
  securityConnect: 'Connect',
  securityConnectionsDescription:
    'Choose how you sign in. Keep at least one connected account.',
  securityConnectionsTitle: 'Connected accounts',
  securityConnectionsLoadFailedTitle: "Couldn't load connected accounts",
  securityCurrentSession: 'This session',
  securityDisconnect: 'Disconnect',
  securityDisconnectDescription:
    'You will no longer be able to sign in with this connected account.',
  securityRevokeDescription: 'The selected devices will need to sign in again.',
  securityRevokeOthers: 'Sign out other sessions',
  securityRevokeSession: 'Sign out this session',
  securitySessionsDescription:
    'Review devices signed in to your account. Signing out another session keeps this device signed in.',
  securityUnknownDevice: 'Unknown device',
  securitySessionsThisDevice: 'This device',
  securitySessionsRecent: 'Active recently',
  securitySessionsOlder: 'Older',
  securitySessionsNoOthersTitle: 'No other sessions',
  securitySessionsNoOthersMessage: 'Only this device is signed in.',
  securitySessionsLoadFailedTitle: "Couldn't load sessions",
  securitySessionsLoadFailedMessage: 'Check your connection and try again.',
  securitySessionsRefreshFailed: "Couldn't refresh sessions and connections.",
  securitySessionsActionFailed: "Couldn't finish that change. Try again.",
  securitySessionActiveNow: 'Active now',
  securitySessionMinutesAgo:
    '{count, plural, one{{count} minute ago} other{{count} minutes ago}}',
  securitySessionHoursAgo:
    '{count, plural, one{{count} hour ago} other{{count} hours ago}}',
  securitySessionYesterday: 'Yesterday',
  securitySessionDaysAgo:
    '{count, plural, one{{count} day ago} other{{count} days ago}}',
  securitySessionWeeksAgo:
    '{count, plural, one{{count} week ago} other{{count} weeks ago}}',
  securitySessionShowDetails: 'Show details',
  securitySessionHideDetails: 'Hide details',
  securitySessionLastActive: 'Last active',
  securitySessionSignedIn: 'Signed in',
  securitySessionIpAddress: 'IP address',
  securitySessionUserAgent: 'User agent',
  securitySessionSignOut: 'Sign out',
  securitySessionSignOutNamed: 'Sign out {device}',
  securitySessionSignOutConfirmTitle: 'Sign out {device}?',
  securitySessionSignOutConfirmMessage:
    'That device will need to sign in again.',
  securitySessionSignedOut: 'Session signed out',
  securitySessionsSignOutOthers: 'Sign out all other sessions',
  securitySessionsSignOutOthersConfirmTitle: 'Sign out all other sessions?',
  securitySessionsSignOutOthersConfirmMessage:
    'Every other device and browser will need to sign in again. This device stays signed in.',
  securitySessionsSignOutOthersAction: 'Sign out all others',
  securitySessionsSignedOutOthers: 'Other sessions signed out',
  securitySessionsStaysSignedIn: 'This device stays signed in.',
  securitySessionClientOn: '{client} on {platform}',
  securitySessionTuturuuuApp: 'Tuturuuu app',
  securitySessionDesktopApp: 'Desktop app',
  securitySessionWithContext: '{label} ({context})',
  securitySessionWithContextOrdinal: '{label} ({context}, #{ordinal})',
  securitySessionOrdinal: '{label} (#{ordinal})',
  securityConnectProvider: 'Connect {provider}',
  securityDisconnectNamed: 'Disconnect {provider}',
  settingsNoEmail: 'No email available',
} as const;
