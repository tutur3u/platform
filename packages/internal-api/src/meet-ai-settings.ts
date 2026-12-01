import type { MeetAiRefusal } from './meet-ai-refusal';

export const meetAiTaskClasses = [
  'chat',
  'summary',
  'transcription_notes',
] as const;

export type MeetAiTaskClass = (typeof meetAiTaskClasses)[number];

export type MeetAiCreditSource =
  | { kind: 'host_workspace' }
  | { kind: 'workspace_key' }
  | { kind: 'personal' }
  | { kind: 'workspace'; workspaceId: string };

export type MeetAiSelectedModels = Partial<
  Record<MeetAiTaskClass, string | null>
>;

export type MeetAiSettings = {
  creditSource: MeetAiCreditSource;
  models: MeetAiSelectedModels;
};

export type MeetAiSettingsResponse = {
  canManage: boolean;
  workspaceKeyAvailable?: boolean;
  creditSource: MeetAiCreditSource;
  creditWorkspaces: { id: string; name: string }[];
  models: Record<MeetAiTaskClass, string | null>;
  eligibleModels: Record<MeetAiTaskClass, { id: string; label: string }[]>;
  refusal?: MeetAiRefusal;
};

export type MeetAiSettingsUpdate = Partial<MeetAiSettings>;

export const MeetAiNotice = {
  ModelFallbackUsed: 'model_fallback_used',
} as const;
export type MeetAiNotice = (typeof MeetAiNotice)[keyof typeof MeetAiNotice];

export type MeetAiFeedback = {
  notices?: string[];
  providerWarning?: MeetAiRefusal;
};

export { MeetAiRefusalCode, type MeetAiRefusal } from './meet-ai-refusal';
