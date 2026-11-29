import type { FeatureFlagMap } from './types';

export const DEFAULT_FEATURE_FLAGS: FeatureFlagMap = {
  ENABLE_AI: false,
  ENABLE_EDUCATION: false,
  ENABLE_QUIZZES: false,
  ENABLE_CHALLENGES: false,
  ENABLE_AI_ONLY: false,
  ENABLE_CHAT: false,
  ENABLE_TASKS: false,
  ENABLE_DOCS: false,
  ENABLE_DOCUMENT_HIERARCHY: false,
  ENABLE_WIKI: false,
  ENABLE_DOCS_REALTIME: false,
  ENABLE_DRIVE: false,
  ENABLE_SLIDES: false,
  ENABLE_SHEETS: false,
  DISABLE_INVITE: false,
  PREVENT_WORKSPACE_DELETION: false,
  ENABLE_AVATAR: false,
  ENABLE_LOGO: false,
  newsletter_sending: false,
  ENABLE_JOURNAL_MOOD_TRACKING: false,
};
