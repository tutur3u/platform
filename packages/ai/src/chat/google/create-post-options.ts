import type { LanguageModel } from 'ai';
import type { NextRequest } from 'next/server';
import type { AiProviderBrokerPolicy } from '../../routing/resolve';
import type { AiRouteAuthResult } from './route-auth';

export type CreatePostOptions = {
  brokerPolicy: AiProviderBrokerPolicy | (() => AiProviderBrokerPolicy);
  resolveProviderBroker?: () => unknown;
  serverAPIKeyFallback?: boolean;
  /** Trusted in-process instructions; never read from the request body. */
  serverSystemInstructions?: string;
  /** Direct user-funded chat. It bypasses gateway memory, credits, and provider tools. */
  subscription?: {
    resolveModel: (
      userId: string,
      model: string | undefined
    ) => Promise<LanguageModel>;
    onError: () => string;
    errorResponse?: (error: unknown) => {
      message: string;
      status: number;
      code: string;
    };
  };
  /** Gateway provider prefix for bare model names (e.g., 'openai', 'anthropic', 'vertex'). Defaults to 'google'. */
  defaultProvider?: string;
  requireWorkspaceId?: boolean;
  resolveAuth?: (request: NextRequest) => Promise<AiRouteAuthResult | null>;
  /**
   * Registers the response's persistence and credit settlement with the
   * request lifetime. Defaults to `after()`; a caller that runs this route
   * after its own handler has returned passes a registrar it captured inside
   * the request scope.
   */
  registerRequestWork?: (work: Promise<unknown>) => void;
};
