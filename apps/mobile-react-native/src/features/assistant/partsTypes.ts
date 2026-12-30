export interface AssistantGatewayModelItem {
  id: string;
  label: string;
  provider: string;
  description?: string | null;
  tags?: readonly string[];
  disabled?: boolean;
  inputPricePerToken?: number | null;
  outputPricePerToken?: number | null;
  isFavorite?: boolean;
}

export interface AssistantToggleModelFavoritePayload {
  modelId: string;
  nextFavorited: boolean;
}

/**
 * Matches Flutter `isAssistantModelAllowed` (`assistant_model_eligibility.dart:5-11`):
 * accepts both gateway-qualified (`provider/model`) and bare model IDs.
 * An empty allowlist is unrestricted, while disabled models remain unavailable.
 */
export function isAssistantModelAllowed(
  model: Pick<AssistantGatewayModelItem, 'id' | 'disabled'>,
  allowedModels: readonly string[]
): boolean {
  if (model.disabled) return false;
  if (allowedModels.length === 0) return true;
  if (allowedModels.includes(model.id)) return true;
  const slashIndex = model.id.lastIndexOf('/');
  const bareId = slashIndex >= 0 ? model.id.slice(slashIndex + 1) : model.id;
  return allowedModels.includes(bareId);
}

/**
 * Matches Flutter `assistantModelUsesProviderDefaults`: subscription models
 * (`chatgpt/...`) run with provider defaults.
 */
export function assistantModelUsesProviderDefaults(modelId: string): boolean {
  return modelId.startsWith('chatgpt/');
}

export function formatModelTokenPrice(
  pricePerToken: number | null | undefined
): string | null {
  if (
    typeof pricePerToken !== 'number' ||
    !Number.isFinite(pricePerToken) ||
    pricePerToken < 0
  ) {
    return null;
  }
  const perMillion = pricePerToken * 1_000_000;
  const formatted =
    perMillion < 0.01 ? perMillion.toFixed(4) : perMillion.toFixed(2);
  return `$${formatted}/M`;
}

export type AssistantCreditSource = 'workspace' | 'personal';

export interface AssistantCreditSummary {
  totalAllocated: number;
  totalUsed: number;
  remaining: number;
  bonusCredits: number;
}

export interface ComputedCreditMetrics {
  total: number;
  remaining: number;
  percentRemaining: number;
  barTone: 'primary' | 'warning' | 'destructive';
}

function safeNonNegativeNumber(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return value;
}

/**
 * Matches Flutter `_CreditSourceOptionCard` (`assistant_credit_source_sheet_body.dart:76-83, 205-213`).
 */
export function computeCreditMetrics(
  credits: AssistantCreditSummary
): ComputedCreditMetrics {
  const allocated = safeNonNegativeNumber(credits.totalAllocated);
  const bonus = safeNonNegativeNumber(credits.bonusCredits);
  const used = safeNonNegativeNumber(credits.totalUsed);
  const fallbackRemaining = safeNonNegativeNumber(credits.remaining);

  const total = allocated + bonus;
  const remaining =
    total > 0 ? Math.max(0, total - used) : Math.max(0, fallbackRemaining);
  const rawPercent = total > 0 ? (remaining / total) * 100 : 0;
  const percentRemaining = Math.min(100, Math.max(0, rawPercent));
  const barTone: ComputedCreditMetrics['barTone'] =
    percentRemaining > 30
      ? 'primary'
      : percentRemaining > 10
        ? 'warning'
        : 'destructive';

  return { total, remaining, percentRemaining, barTone };
}

export function formatCompactCreditCount(value: number): string {
  const safe = safeNonNegativeNumber(value);
  if (safe >= 1_000_000_000) {
    const scaled = safe / 1_000_000_000;
    return `${scaled >= 10 ? scaled.toFixed(0) : scaled.toFixed(1).replace(/\.0$/, '')}B`;
  }
  if (safe >= 1_000_000) {
    const scaled = safe / 1_000_000;
    return `${scaled >= 10 ? scaled.toFixed(0) : scaled.toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (safe >= 1_000) {
    const scaled = safe / 1_000;
    return `${scaled >= 10 ? scaled.toFixed(0) : scaled.toFixed(1).replace(/\.0$/, '')}K`;
  }
  return Number.isInteger(safe)
    ? String(safe)
    : safe.toFixed(1).replace(/\.0$/, '');
}

export type AssistantAppearanceThemeId =
  | 'classic'
  | 'aurora'
  | 'sunset'
  | 'ocean'
  | 'forest'
  | 'ember'
  | 'blossom'
  | 'mono';

export const ASSISTANT_APPEARANCE_THEME_ORDER: readonly AssistantAppearanceThemeId[] =
  [
    'aurora',
    'classic',
    'sunset',
    'ocean',
    'forest',
    'ember',
    'blossom',
    'mono',
  ] as const;

export type AssistantAppearanceAccentId =
  | 'theme'
  | 'neutral'
  | 'indigo'
  | 'blue'
  | 'teal'
  | 'green'
  | 'amber'
  | 'orange'
  | 'rose'
  | 'violet';

export const ASSISTANT_APPEARANCE_ACCENT_ORDER: readonly AssistantAppearanceAccentId[] =
  [
    'theme',
    'neutral',
    'indigo',
    'blue',
    'teal',
    'green',
    'amber',
    'orange',
    'rose',
    'violet',
  ] as const;

export type AssistantBackgroundStyle = 'solid' | 'gradient' | 'ombre';

export const ASSISTANT_BACKGROUND_STYLE_ORDER: readonly AssistantBackgroundStyle[] =
  ['solid', 'gradient', 'ombre'] as const;

export interface AssistantThemePreferences {
  messageTheme: AssistantAppearanceThemeId;
  textAccent: AssistantAppearanceAccentId;
  backgroundTheme: AssistantAppearanceThemeId;
  backgroundStyle: AssistantBackgroundStyle;
  intensity: number;
}

export const DEFAULT_ASSISTANT_THEME_INTENSITY = 0.6;

export const DEFAULT_ASSISTANT_THEME_PREFERENCES: AssistantThemePreferences = {
  messageTheme: 'classic',
  textAccent: 'neutral',
  backgroundTheme: 'classic',
  backgroundStyle: 'solid',
  intensity: DEFAULT_ASSISTANT_THEME_INTENSITY,
};

const THEME_PREFERRED_STYLE: Record<
  AssistantAppearanceThemeId,
  AssistantBackgroundStyle
> = {
  classic: 'solid',
  aurora: 'ombre',
  sunset: 'gradient',
  ocean: 'gradient',
  forest: 'ombre',
  ember: 'gradient',
  blossom: 'ombre',
  mono: 'gradient',
};

export function presetAssistantThemePreferences(
  themeId: AssistantAppearanceThemeId
): AssistantThemePreferences {
  return {
    messageTheme: themeId,
    textAccent: 'neutral',
    backgroundTheme: themeId,
    backgroundStyle: THEME_PREFERRED_STYLE[themeId],
    intensity: DEFAULT_ASSISTANT_THEME_INTENSITY,
  };
}

export function clampAssistantThemeIntensity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ASSISTANT_THEME_INTENSITY;
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 10) / 10;
}

export function assistantThemePreferencesEqual(
  a: AssistantThemePreferences,
  b: AssistantThemePreferences
): boolean {
  return (
    a.messageTheme === b.messageTheme &&
    a.textAccent === b.textAccent &&
    a.backgroundTheme === b.backgroundTheme &&
    a.backgroundStyle === b.backgroundStyle &&
    Math.abs(a.intensity - b.intensity) < 0.001
  );
}

export function matchingAssistantThemePreset(
  value: AssistantThemePreferences
): AssistantAppearanceThemeId | null {
  for (const themeId of ASSISTANT_APPEARANCE_THEME_ORDER) {
    if (
      assistantThemePreferencesEqual(
        value,
        presetAssistantThemePreferences(themeId)
      )
    ) {
      return themeId;
    }
  }
  return null;
}

function isOneOf<T extends string>(
  allowed: readonly T[],
  value: unknown
): value is T {
  return (
    typeof value === 'string' && (allowed as readonly string[]).includes(value)
  );
}

export function normalizeAssistantThemePreferences(
  raw:
    | Partial<Record<keyof AssistantThemePreferences, unknown>>
    | null
    | undefined
): AssistantThemePreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_ASSISTANT_THEME_PREFERENCES };
  }
  return {
    messageTheme: isOneOf(ASSISTANT_APPEARANCE_THEME_ORDER, raw.messageTheme)
      ? raw.messageTheme
      : DEFAULT_ASSISTANT_THEME_PREFERENCES.messageTheme,
    textAccent: isOneOf(ASSISTANT_APPEARANCE_ACCENT_ORDER, raw.textAccent)
      ? raw.textAccent
      : DEFAULT_ASSISTANT_THEME_PREFERENCES.textAccent,
    backgroundTheme: isOneOf(
      ASSISTANT_APPEARANCE_THEME_ORDER,
      raw.backgroundTheme
    )
      ? raw.backgroundTheme
      : DEFAULT_ASSISTANT_THEME_PREFERENCES.backgroundTheme,
    backgroundStyle: isOneOf(
      ASSISTANT_BACKGROUND_STYLE_ORDER,
      raw.backgroundStyle
    )
      ? raw.backgroundStyle
      : DEFAULT_ASSISTANT_THEME_PREFERENCES.backgroundStyle,
    intensity:
      typeof raw.intensity === 'number'
        ? clampAssistantThemeIntensity(raw.intensity)
        : DEFAULT_ASSISTANT_THEME_INTENSITY,
  };
}

export interface AssistantLocalModelSpec {
  id: string;
  name: string;
  repository: string;
  revision: string;
  filename: string;
  sha256: string;
  bytes: number;
  licenseUrl: string;
  requiresLicensedImport?: boolean;
  contextTokens?: number;
}

export const ASSISTANT_LOCAL_MODELS: readonly AssistantLocalModelSpec[] = [
  {
    id: 'gemma3-270m-q8',
    name: 'Gemma 3 270M',
    repository: 'litert-community/gemma-3-270m-it',
    revision: '9d2093270fb5aa49a986b49b5779d763dde7b630',
    filename: 'gemma3-270m-it-q8.litertlm',
    sha256: '757e9119fa5bd667a2774fb470ac4afcd3190a21c677f8e69a5d6bc908abdd63',
    bytes: 304005120,
    licenseUrl: 'https://ai.google.dev/gemma/terms',
    requiresLicensedImport: true,
    contextTokens: 2048,
  },
  {
    id: 'qwen3-600m',
    name: 'Qwen 3 0.6B',
    repository: 'litert-community/Qwen3-0.6B',
    revision: 'a3c5d805ae362dff7f580bc25f2dfb9a5a7eaa76',
    filename: 'Qwen3-0.6B.litertlm',
    sha256: '555579ff2f4fd13379abe69c1c3ab5200f7338bc92471557f1d6614a6e5ab0b4',
    bytes: 614236160,
    licenseUrl: 'https://huggingface.co/Qwen/Qwen3-0.6B/blob/main/LICENSE',
    requiresLicensedImport: false,
    contextTokens: 4096,
  },
  {
    id: 'smollm2-360m',
    name: 'SmolLM2 360M',
    repository: 'litert-community/SmolLM2-360M-Instruct',
    revision: '507c99cfe6541ba2bcd84818786f7b025935e5e1',
    filename: 'SmolLM2_360M_instruct.litertlm',
    sha256: '8e2834da211b439751af968ed650febdde5a8cb8d88bc6c1a3059f049caa5c2e',
    bytes: 373719040,
    licenseUrl: 'https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct',
    requiresLicensedImport: false,
    contextTokens: 2048,
  },
] as const;

export function assistantLocalModelsForSettings(params: {
  targetSupported: boolean;
  installedIds: readonly string[];
  activeModelId?: string | null;
  catalog?: readonly AssistantLocalModelSpec[];
}): readonly AssistantLocalModelSpec[] {
  const source = params.catalog ?? ASSISTANT_LOCAL_MODELS;
  const installedSet = new Set(params.installedIds);
  return source.filter(
    (model) =>
      installedSet.has(model.id) ||
      model.id === params.activeModelId ||
      (params.targetSupported && !model.requiresLicensedImport)
  );
}

export function buildLocalModelSourceUrl(
  model: Pick<AssistantLocalModelSpec, 'repository' | 'revision' | 'filename'>
): string {
  const repository = model.repository.replace(/^\/+|\/+$/g, '');
  const revision = encodeURIComponent(model.revision);
  const filename = encodeURIComponent(model.filename);
  return `https://huggingface.co/${repository}/blob/${revision}/${filename}`;
}

export type AssistantLocalModelsOperation =
  | 'idle'
  | 'loading'
  | 'downloading'
  | 'importing'
  | 'removing'
  | 'selecting';

export type AssistantLocalDownloadPhase =
  | 'pending'
  | 'queued'
  | 'transferring'
  | 'retryWait'
  | 'paused'
  | 'verifying';

export type AssistantLocalModelFailure =
  | 'cancelled'
  | 'integrity'
  | 'budget'
  | 'unavailable'
  | 'busy'
  | 'network'
  | 'storage'
  | 'authentication';

export interface AssistantLocalDownloadOptions {
  wifiOnly: boolean;
}
