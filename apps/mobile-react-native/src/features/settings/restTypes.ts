import type { IconName } from '../../ui';
import type { InstalledAppVersionInfo } from './partsTypes';

export interface TimezoneRateLimitDiagnostics {
  readonly status?: number | null;
  readonly retryAfterSeconds?: number | null;
  readonly rateLimit?: string | null;
}

export interface TimezoneSettingsState {
  readonly personal: string;
  readonly workspace: string;
  readonly device: string;
  readonly loading?: boolean;
  readonly saving?: boolean;
  readonly failed?: boolean;
  readonly resolved?: boolean;
  readonly personalLoaded?: boolean;
  readonly workspaceLoaded?: boolean;
  readonly isFromCache?: boolean;
  readonly retryAt?: string | Date | null;
  readonly failedSaveZone?: string | null;
  readonly failedSaveWorkspace?: boolean;
  readonly errorCode?: 'NATIVE_INTEGRITY_REQUIRED' | string | null;
  readonly errorMessage?: string | null;
  readonly diagnostics?: TimezoneRateLimitDiagnostics | null;
}

export interface TimezoneChoice {
  readonly id: string;
  readonly city: string;
  readonly region: string;
  readonly offsetMinutes: number | null;
  readonly offsetLabel: string;
  readonly searchKey: string;
}

export type LinkBrowserPreference = 'builtIn' | 'external';

export interface LinkBrowserSettingsState {
  readonly preference: LinkBrowserPreference | null;
  readonly loading?: boolean;
  readonly saving?: boolean;
  readonly failed?: boolean;
}

export interface HapticsSettingsState {
  readonly enabled: boolean | null;
  readonly loading?: boolean;
  readonly saving?: boolean;
  readonly failed?: boolean;
}

export type DeviceNotificationPermissionStatus =
  | 'granted'
  | 'denied'
  | 'undetermined'
  | 'unknown';

export interface PushNotificationSettingsState {
  readonly enabled: boolean | null;
  readonly loading?: boolean;
  readonly saving?: boolean;
  readonly failed?: boolean;
}

export interface SettingsExperimentItem {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly badge?: string;
  readonly icon?: IconName;
  readonly visible?: boolean;
  readonly canEnable?: boolean;
}

export interface AboutAppVersionInfo extends InstalledAppVersionInfo {
  readonly appName?: string | null;
}

export interface AboutLinkItem {
  readonly id: string;
  readonly label: string;
  readonly url: string;
  readonly subtitle?: string;
}

export interface OpenSourceLicenseItem {
  readonly packageName: string;
  readonly licenseText: string;
  readonly url?: string | null;
}
