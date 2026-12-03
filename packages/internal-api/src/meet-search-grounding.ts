import type { MeetAiRefusal } from './meet-ai-refusal';

export type MeetSearchGrounding = {
  sources: Array<{ url: string; title?: string }>;
  renderedContent: string;
};

export type MeetPersonalAssistantReply = {
  text: string;
  grounding?: MeetSearchGrounding;
  notices?: string[];
  providerWarning?: MeetAiRefusal;
};
