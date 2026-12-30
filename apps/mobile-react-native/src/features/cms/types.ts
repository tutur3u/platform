export type CmsEntryStatus = 'draft' | 'scheduled' | 'published' | 'archived';

export type CmsStatusFilter = 'all' | CmsEntryStatus;

export interface CmsAttentionItem {
  entryId: string;
  collectionTitle: string;
  title: string;
  detail: string;
  status: CmsEntryStatus;
  summary?: string | null;
  scheduledFor?: string | null;
}

export interface CmsCollectionProgress {
  id: string;
  slug: string;
  title: string;
  totalEntries: number;
  publishedEntries: number;
  enabled: boolean;
}

export interface CmsPipelineSummary {
  publishedCount: number;
  totalEntriesCount: number;
  draftsCount: number;
  scheduledCount: number;
  archivedCount: number;
  collectionsCount: number;
  draftsMissingMedia?: readonly CmsAttentionItem[];
  scheduledSoon?: readonly CmsAttentionItem[];
  archivedBacklog?: readonly CmsAttentionItem[];
  collections?: readonly CmsCollectionProgress[];
}

export interface CmsCollectionRecord {
  id: string;
  title: string;
  slug: string;
  collectionType: string;
  description?: string | null;
  enabled: boolean;
  entryCount: number;
  syncPending?: boolean;
  /** Server config object preserved verbatim on save when loaded. */
  config?: Readonly<Record<string, unknown>>;
  /** Additional unknown fields preserved verbatim on save when loaded. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface CmsCollectionSavePayload {
  id?: string;
  title: string;
  slug: string;
  collectionType: string;
  description: string | null;
  enabled: boolean;
  config?: Readonly<Record<string, unknown>>;
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface CmsEntryRecord {
  id: string;
  collectionId: string;
  collectionTitle?: string | null;
  title: string;
  slug: string;
  subtitle?: string | null;
  summary?: string | null;
  status: CmsEntryStatus;
  scheduledFor?: string | null;
  publishedAt?: string | null;
  syncPending?: boolean;
  /** Server metadata object preserved verbatim on save when loaded. */
  metadata?: Readonly<Record<string, unknown>>;
  /** Server profile_data object preserved verbatim on save when loaded. */
  profileData?: Readonly<Record<string, unknown>>;
  /** Additional unknown fields preserved verbatim on save when loaded. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface CmsEntrySavePayload {
  id?: string;
  collectionId: string;
  title: string;
  slug: string;
  subtitle: string | null;
  summary: string | null;
  status: CmsEntryStatus;
  scheduledFor?: string | null;
  publishedAt?: string | null;
  metadata?: Readonly<Record<string, unknown>>;
  profileData?: Readonly<Record<string, unknown>>;
  extraFields?: Readonly<Record<string, unknown>>;
}
