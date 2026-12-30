export type AssistantToneOption =
  | 'balanced'
  | 'warm'
  | 'friendly'
  | 'casual'
  | 'formal'
  | 'playful'
  | 'professional';

export type AssistantVerbosityOption =
  | 'thorough'
  | 'concise'
  | 'brief'
  | 'detailed';

export interface AssistantSoulRecord {
  name: string;
  tone: AssistantToneOption;
  verbosity: AssistantVerbosityOption;
  personality: string;
  boundaries: string;
  /** Additional fields loaded from server that this screen preserves verbatim on save. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface AssistantMemoryItem {
  id: string;
  value: string;
  revision: number;
  updatedAtLabel?: string | null;
  /** Additional fields loaded from server that this screen preserves verbatim on save. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface AssistantMemorySaveResult {
  conflictLatestValue?: string | null;
  auditWarning?: boolean;
}

export interface AssistantLocalModelItem {
  id: string;
  name: string;
  sizeLabel: string;
  installed: boolean;
  selected: boolean;
}
