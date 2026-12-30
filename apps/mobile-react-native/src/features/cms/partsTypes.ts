import type React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import type { Locale } from '../../l10n';
import type { IconName, ScreenStatus, SorbetHueName } from '../../ui';
import type {
  CmsAttentionItem,
  CmsCollectionProgress,
  CmsCollectionRecord,
  CmsEntryRecord,
} from './types';

export type CmsQueueKind = 'attention' | 'scheduled' | 'archived';

export interface CmsRefreshHeaderActionProps {
  /** Account + workspace key; changing it resets lock tracking and ignores late refresh results. */
  scopeKey: string;
  status?: ScreenStatus;
  refreshing?: boolean;
  disabled?: boolean;
  canRefresh?: boolean;
  locale?: Locale;
  onRefresh?: () => void | Promise<void>;
  onRefreshError?: (error: unknown) => void;
}

export interface CmsRefreshableScrollViewProps {
  /** Account + workspace key; changing it clears inline refresh errors and ignores late rejections. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  refreshing?: boolean;
  canRefresh?: boolean;
  locale?: Locale;
  errorMessage?: string | null;
  onRefresh?: () => void | Promise<void>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
  testID?: string;
}

export interface CmsCollectionProgressBarProps {
  collection: CmsCollectionProgress;
  locale?: Locale;
  divider?: boolean;
  testID?: string;
}

export interface CmsCollectionProgressListProps {
  /** Account + workspace key; resets any scoped state when changed. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  errorDescription?: string;
  locale?: Locale;
  collections: readonly CmsCollectionProgress[];
  onRetry?: () => void;
}

export interface CmsMetaIconItem {
  readonly key: string;
  readonly icon: IconName;
  readonly label: string;
}

export interface CmsCollectionRichRowProps {
  collection: CmsCollectionRecord;
  locale?: Locale;
  canManage?: boolean;
  divider?: boolean;
  onPress?: (collection: CmsCollectionRecord) => void;
  testID?: string;
}

export interface CmsEntryRichRowProps {
  entry: CmsEntryRecord;
  collectionTitle?: string | null;
  locale?: Locale;
  canManage?: boolean;
  divider?: boolean;
  onPress?: (entry: CmsEntryRecord) => void;
  testID?: string;
}

export interface CmsAttentionRichRowProps {
  item: CmsAttentionItem;
  queueKind: CmsQueueKind;
  locale?: Locale;
  canManage?: boolean;
  divider?: boolean;
  onPress?: (item: CmsAttentionItem) => void;
  testID?: string;
}

export interface CmsStatusPresentation {
  readonly label: string;
  readonly icon: IconName;
  readonly hue: SorbetHueName;
  readonly badgeTone: 'green' | 'blue' | 'neutral' | 'orange';
}
