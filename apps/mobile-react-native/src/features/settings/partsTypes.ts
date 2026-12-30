import type { FirstDayOfWeekPreference } from '../../logic/shared/firstDayOfWeek';

export type OfflineModuleId = 'finance' | 'inventory' | 'tasks' | 'calendar';

export type OfflineOptionalProductId = 'chat' | 'time_tracker' | 'habits';

export type OfflineProductId = OfflineModuleId | OfflineOptionalProductId;

export type OfflinePreparationStatus =
  | 'queued'
  | 'waitingRetry'
  | 'waitingWifi'
  | 'downloading'
  | 'ready'
  | 'failed'
  | 'unavailable';

export interface OfflineProductPreparation {
  readonly status: OfflinePreparationStatus;
  readonly lastSuccess?: string | Date | null;
  readonly errorMessage?: string | null;
  readonly retryAt?: string | Date | null;
}

export interface OfflinePreparationSnapshot {
  readonly running: boolean;
  readonly retryAt?: string | Date | null;
  readonly retryExhausted?: boolean;
  readonly products: Readonly<
    Partial<Record<OfflineProductId, OfflineProductPreparation>>
  >;
}

export type DownloadNetworkType = 'wifi' | 'cellular' | 'unknown' | 'offline';

export interface OfflineDownloadRequest {
  readonly productId?: OfflineProductId;
  readonly resume: boolean;
  readonly wifiOnly: boolean;
}

export type CacheStorageCategory =
  | 'mailMedia'
  | 'mail'
  | 'messages'
  | 'tasks'
  | 'calendar'
  | 'finance'
  | 'other';

export interface CacheStorageSnapshot {
  readonly totalBytes: number;
  readonly maxBytes: number;
  readonly categoryBytes: Readonly<
    Partial<Record<CacheStorageCategory, number>>
  >;
}

export type PendingOfflineChangeStatus = 'queued' | 'conflict' | 'failed';

export type OfflineDependencyIssue =
  | 'waiting'
  | 'missing'
  | 'cycle'
  | 'ambiguous'
  | 'invalidPayload'
  | 'contractUnavailable';

export interface PendingOfflineChange {
  readonly id: string;
  readonly feature: string;
  readonly isMailSettings?: boolean;
  readonly status: PendingOfflineChangeStatus;
  readonly syncing?: boolean;
  readonly canRetry?: boolean;
  readonly dependencyIssue?: OfflineDependencyIssue | null;
  readonly lastError?: string | null;
}

export interface OfflineNamespaceInventory {
  readonly namespace: string;
  readonly contentRevision: string;
  readonly items: number;
  readonly snapshots: number;
  readonly logicalBytes: number;
  readonly staleSnapshots: number;
  readonly expiredSnapshots: number;
  readonly lastFetch: string | Date;
  readonly serverReportedTotal?: number | null;
}

export interface OfflineCacheInventory {
  readonly namespaces: readonly OfflineNamespaceInventory[];
  readonly pending: number;
  readonly logicalBytes?: number;
}

export interface OfflineStoredItemRecord {
  readonly id: string;
  readonly namespace: string;
  readonly fetchedAt: string | Date;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly payloadBytes?: number;
}

export interface ReleaseNoteLink {
  readonly label: string;
  readonly url: string;
}

export interface ReleaseNoteSection {
  readonly heading: string;
  readonly items: readonly string[];
}

export interface ReleaseNoteEntry {
  readonly version: string;
  readonly date: string | Date;
  readonly changes: readonly string[];
  readonly sections?: readonly ReleaseNoteSection[];
  readonly links?: readonly ReleaseNoteLink[];
}

export interface InstalledAppVersionInfo {
  readonly version: string;
  readonly buildNumber: string;
}

export type AppSettingsHubId =
  | 'tasks'
  | 'calendar'
  | 'finance'
  | 'timer'
  | 'mail';

export type CentralAppSettingsId = 'tasks' | 'calendar' | 'timer';

export interface CalendarAppSettingsState {
  readonly userPreference: FirstDayOfWeekPreference;
  readonly workspacePreference: FirstDayOfWeekPreference;
  readonly userLoaded: boolean;
  readonly loading?: boolean;
  readonly saving?: boolean;
  readonly isFromCache?: boolean;
  readonly error?: string | null;
}

export interface PomodoroSettingsSummary {
  readonly focusMinutes: number;
  readonly shortBreakMinutes: number;
  readonly longBreakMinutes?: number;
  readonly sessionsUntilLongBreak?: number;
}

export interface TimerApprovalThresholdSummary {
  readonly days: number | null;
  readonly gracePeriodMinutes: number;
}
