import type { StepRequest } from '../mind/step-log';
import type { UsageOperation } from '../usage/types';
import type { ModelSetting } from './chosen-model';
import type { Counted } from './counted';
import type { ReplyFormat } from './types';

/** One request to a model that is not a question in a chat. */
export type WorkspaceRequest = {
  provider: string; model: string; system: string; prompt: string; operation: UsageOperation; threadId?: string; datasetId?: string; lensId?: string;
  /** Work nobody is waiting for: it gives way to a request that is running and never blocks the next one. */
  background?: boolean;
  /** Background work the person started just now, so the system may ask them for the saved key. */
  asks?: boolean; format?: ReplyFormat; effort?: 'low'; moreRoom?: boolean;
  /** Called once the key is there, right before sending: throws when the model is no longer the chosen one. */
  still?: () => void;
  /** The setting the model came from, when the caller has no check of its own. */
  setting?: ModelSetting;
  /** From `noneErased`, for a prompt that holds records. */
  kept?: () => void;
  /** All records in it, so that the page of their folder can say which model had them. */
  step?: Pick<StepRequest, 'task' | 'records'>;
  /** The chosen limits hear what it can cost at most, and what it cost. */
} & Counted;
