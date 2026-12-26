export type MailMailboxRole = 'owner' | 'admin' | 'sender' | 'viewer';

export interface MailSettingsMailboxAccount {
  id: string;
  address?: string | null;
  /**
   * Present only after a fresh membership bootstrap response.
   * Cached account snapshots omit `role` (null/undefined) so stale cache never grants write access.
   */
  role?: MailMailboxRole | null;
}

export interface MailSettingsMailboxAccess {
  canManage: boolean;
  readOnlySnapshot: boolean;
}

export function resolveMailboxSettingsAccess(
  account: Pick<MailSettingsMailboxAccount, 'role'>
): MailSettingsMailboxAccess {
  const readOnlySnapshot = account.role == null;
  const canManage =
    !readOnlySnapshot && (account.role === 'owner' || account.role === 'admin');
  return { canManage, readOnlySnapshot };
}

export type MailAfterArchive = 'next' | 'list';

export type MailMessageAppearanceMode = 'auto' | 'dark' | 'original' | 'light';

export type MailPrimaryAction = 'archive' | 'trash' | 'markUnread';

export type MailSwipeAction =
  | 'archive'
  | 'trash'
  | 'read'
  | 'star'
  | 'move'
  | 'snooze'
  | 'mute'
  | 'none';

export interface MailSwipePreferencesValue {
  left: MailSwipeAction;
  right: MailSwipeAction;
}

export const DEFAULT_MAIL_SWIPE_PREFERENCES: MailSwipePreferencesValue = {
  left: 'archive',
  right: 'trash',
};

export interface MailReadingPreferencesValue {
  afterArchive: MailAfterArchive;
  keyboardEnabled: boolean;
  appearance: MailMessageAppearanceMode;
  showRemoteImages: boolean;
  primaryAction: MailPrimaryAction;
}

export const DEFAULT_MAIL_READING_PREFERENCES: MailReadingPreferencesValue = {
  afterArchive: 'next',
  keyboardEnabled: true,
  appearance: 'auto',
  showRemoteImages: true,
  primaryAction: 'archive',
};

const VALID_PRIMARY_ACTIONS = new Set<MailPrimaryAction>([
  'archive',
  'trash',
  'markUnread',
]);

const VALID_SWIPE_ACTIONS = new Set<MailSwipeAction>([
  'archive',
  'trash',
  'read',
  'star',
  'move',
  'snooze',
  'mute',
  'none',
]);

/** Migrates retired or unknown primary action values (such as legacy `reply`) to `archive`. */
export function decodeMailPrimaryAction(
  value: string | null | undefined
): MailPrimaryAction {
  if (value && VALID_PRIMARY_ACTIONS.has(value as MailPrimaryAction)) {
    return value as MailPrimaryAction;
  }
  return 'archive';
}

export function decodeMailSwipeAction(
  value: string | null | undefined,
  fallback: MailSwipeAction
): MailSwipeAction {
  if (value && VALID_SWIPE_ACTIONS.has(value as MailSwipeAction)) {
    return value as MailSwipeAction;
  }
  return fallback;
}

export type MailDeliveryProviderChoice = 'default' | 'cloudflare' | 'ses';

export type MailForwardingMode = 'off' | 'catch_all' | 'mailbox';

export type MailGroupPostingPolicy =
  | 'anyone'
  | 'organization'
  | 'members'
  | 'managers';

export type MailGroupAttachmentsPolicy =
  | 'anyone'
  | 'organization'
  | 'members'
  | 'managers';

export type MailGroupSendAsPolicy = 'members' | 'managers';

export interface MailGroupPolicy {
  posting: MailGroupPostingPolicy;
  attachments: MailGroupAttachmentsPolicy;
  sendAs: MailGroupSendAsPolicy;
  historyEnabled?: boolean;
  [key: string]: unknown;
}

export interface MailForwardingSettings {
  mode: MailForwardingMode;
  address?: string | null;
  [key: string]: unknown;
}

export interface MailAutomationSettings {
  smartLabelsEnabled?: boolean;
  forwarding?: MailForwardingSettings | null;
  [key: string]: unknown;
}

export interface MailMailboxSettings {
  senderName?: string | null;
  signatureText?: string | null;
  signatureHtml?: string | null;
  aiInstructions?: string | null;
  autoDraftEnabled?: boolean;
  outboundProviderOverride?: 'cloudflare' | 'ses' | null;
  automation?: MailAutomationSettings | null;
  groupPolicy?: MailGroupPolicy | null;
  [key: string]: unknown;
}

export type MailSettingsPatch = Partial<MailMailboxSettings>;

export type MailSettingsPendingSyncStatus =
  | 'queued'
  | 'syncing'
  | 'conflict'
  | 'failed';

export type MailSettingsSaveOutcome = 'saved' | 'queued' | 'conflict';

export interface MailSettingsDraftFields {
  senderName: string;
  signatureText: string;
  signatureHtml: string;
  aiInstructions: string;
  autoDraftEnabled: boolean;
  deliveryProvider: MailDeliveryProviderChoice;
  smartLabelsEnabled: boolean;
  forwardingMode: MailForwardingMode;
  forwardTo: string;
  hasGroupPolicy: boolean;
  groupPosting: MailGroupPostingPolicy;
  groupAttachments: MailGroupAttachmentsPolicy;
  groupSendAs: MailGroupSendAsPolicy;
}

export const EMPTY_MAIL_SETTINGS_DRAFT: MailSettingsDraftFields = {
  senderName: '',
  signatureText: '',
  signatureHtml: '',
  aiInstructions: '',
  autoDraftEnabled: false,
  deliveryProvider: 'default',
  smartLabelsEnabled: false,
  forwardingMode: 'off',
  forwardTo: '',
  hasGroupPolicy: false,
  groupPosting: 'members',
  groupAttachments: 'members',
  groupSendAs: 'managers',
};

export function buildMailSettingsDraft(
  settings: MailMailboxSettings | null | undefined
): MailSettingsDraftFields {
  if (!settings) {
    return { ...EMPTY_MAIL_SETTINGS_DRAFT };
  }
  const automation = settings.automation ?? null;
  const forwarding = automation?.forwarding ?? null;
  const groupPolicy = settings.groupPolicy ?? null;
  const provider =
    settings.outboundProviderOverride === 'cloudflare' ||
    settings.outboundProviderOverride === 'ses'
      ? settings.outboundProviderOverride
      : 'default';
  const forwardingMode: MailForwardingMode =
    forwarding?.mode === 'catch_all' || forwarding?.mode === 'mailbox'
      ? forwarding.mode
      : 'off';

  return {
    senderName: settings.senderName ?? '',
    signatureText: settings.signatureText ?? '',
    signatureHtml: settings.signatureHtml ?? '',
    aiInstructions: settings.aiInstructions ?? '',
    autoDraftEnabled: settings.autoDraftEnabled ?? false,
    deliveryProvider: provider,
    smartLabelsEnabled: automation?.smartLabelsEnabled ?? false,
    forwardingMode,
    forwardTo: forwarding?.address ?? '',
    hasGroupPolicy: groupPolicy != null,
    groupPosting: groupPolicy?.posting ?? 'members',
    groupAttachments: groupPolicy?.attachments ?? 'members',
    groupSendAs: groupPolicy?.sendAs ?? 'managers',
  };
}

/**
 * Builds the normalized form settings object while keeping top-level unknown
 * fields on the local snapshot and emitting exact schema fields for
 * `automation` or `groupPolicy`.
 */
export function buildMailSettingsFormPayload(
  draft: MailSettingsDraftFields,
  source: MailMailboxSettings | null | undefined
): MailMailboxSettings {
  const base: MailMailboxSettings = source ? { ...source } : {};
  const next: MailMailboxSettings = {
    ...base,
    senderName: draft.senderName.trim(),
    signatureText: draft.signatureText,
    signatureHtml:
      draft.signatureHtml.length === 0 ? null : draft.signatureHtml,
    aiInstructions: draft.aiInstructions,
    autoDraftEnabled: draft.autoDraftEnabled,
    outboundProviderOverride:
      draft.deliveryProvider === 'default' ? null : draft.deliveryProvider,
  };

  if (draft.hasGroupPolicy) {
    next.groupPolicy = {
      posting: draft.groupPosting,
      attachments: draft.groupAttachments,
      sendAs: draft.groupSendAs,
      historyEnabled: false,
    };
    delete next.automation;
  } else {
    const forwarding: MailForwardingSettings =
      draft.forwardingMode === 'mailbox'
        ? {
            mode: 'mailbox',
            address: draft.forwardTo.trim(),
          }
        : {
            mode: draft.forwardingMode,
          };
    next.automation = {
      smartLabelsEnabled: draft.smartLabelsEnabled,
      forwarding,
    };
    delete next.groupPolicy;
  }

  return next;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameSettingsValue(first: unknown, second: unknown): boolean {
  if (isPlainRecord(first) && isPlainRecord(second)) {
    const firstKeys = Object.keys(first);
    const secondKeys = Object.keys(second);
    if (firstKeys.length !== secondKeys.length) return false;
    return firstKeys.every(
      (key) => key in second && sameSettingsValue(first[key], second[key])
    );
  }
  return Object.is(first, second);
}

/**
 * Computes the minimal top-level PATCH delta between baseline and draft settings.
 * Mirrors Flutter's `mailSettingsChanges`, preserving untouched HTML signatures
 * and sending explicit `signatureHtml: null` when `signatureText` changes while HTML is empty.
 */
export function computeMailSettingsPatch(
  baseline: MailMailboxSettings,
  draft: MailMailboxSettings
): MailSettingsPatch {
  const trackedKeys: readonly (keyof MailMailboxSettings)[] = [
    'senderName',
    'signatureText',
    'signatureHtml',
    'aiInstructions',
    'autoDraftEnabled',
    'outboundProviderOverride',
    ...(draft.groupPolicy != null
      ? (['groupPolicy'] as const)
      : (['automation'] as const)),
  ];

  const delta: MailSettingsPatch = {};
  for (const key of trackedKeys) {
    if (!sameSettingsValue(baseline[key], draft[key])) {
      delta[key] = draft[key];
    }
  }

  if ('signatureText' in delta && draft.signatureHtml === null) {
    delta.signatureHtml = null;
  }

  return delta;
}

export function isMailSettingsAccessRevocationError(error: unknown): boolean {
  if (!isPlainRecord(error)) return false;
  const statusCode = error.statusCode;
  if (statusCode !== 401 && statusCode !== 403 && statusCode !== 404) {
    return false;
  }
  if (error.isVerificationRequired === true) return false;
  if (error.code === 'MFA_REQUIRED') return false;
  return true;
}

export type MailSenderBlockKind = 'domain' | 'address';

export interface MailSenderBlock {
  id: string;
  kind: MailSenderBlockKind;
  value: string;
}

export interface MailSenderBlockCreateInput {
  kind: MailSenderBlockKind;
  value: string;
  moveExisting: boolean;
}

/**
 * Parses a sender block input into a domain or address target.
 * Leading `@` or input without `@` is treated as a domain block (leading `@` stripped).
 */
export function parseMailSenderBlockInput(
  rawInput: string
): { kind: MailSenderBlockKind; value: string } | null {
  const raw = rawInput.trim().toLowerCase();
  if (raw.length === 0) return null;
  const isDomain = raw.indexOf('@') <= 0;
  const value = raw.startsWith('@') ? raw.slice(1) : raw;
  if (value.length === 0 || /\s/.test(value)) return null;
  return {
    kind: isDomain ? 'domain' : 'address',
    value,
  };
}

export function formatMailSenderBlockDisplay(
  block: Pick<MailSenderBlock, 'kind' | 'value'>
): string {
  return block.kind === 'domain' ? `@${block.value}` : block.value;
}

export function isMailBlockInvalidError(error: unknown): boolean {
  return isPlainRecord(error) && error.statusCode === 400;
}
