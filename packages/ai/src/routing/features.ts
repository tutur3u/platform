import type { AiKeyFeatureGroup } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';

/**
 * Every AI feature routed through `@tuturuuu/ai/routing`, with the feature
 * group a workspace enables its own keys for. Workspace settings show groups,
 * not individual features, so a new feature joins an existing group.
 */
export const AI_FEATURE_GROUPS = {
  chat: 'chat',
  chat_summary: 'chat',
  chat_title: 'chat',
  mira_chat: 'mira',
  mira_live: 'mira',
  mira_private_chat: 'mira',
  meet_live_private: 'meet',
  meet_notes: 'meet',
  meet_private_chat: 'meet',
  meet_room_chat: 'meet',
  meet_room_voice: 'meet',
  meet_transcription: 'meet',
  calendar_parse: 'tools',
  chat_tools: 'tools',
  course_generate: 'tools',
  email_draft: 'tools',
  embeddings: 'tools',
  image_generation: 'tools',
  mail_labels: 'tools',
  tts: 'tools',
} as const satisfies Record<string, AiKeyFeatureGroup>;

export type AiFeatureKey = keyof typeof AI_FEATURE_GROUPS;

export function aiFeatureGroup(feature: AiFeatureKey): AiKeyFeatureGroup {
  return AI_FEATURE_GROUPS[feature];
}
