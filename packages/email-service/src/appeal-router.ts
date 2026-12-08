import type {
  EmailMetadata,
  EmailProvider,
  ProviderSendParams,
  ProviderSendResult,
} from './types';

export type AppealReportRouter = (
  input: ProviderSendParams & { metadata: EmailMetadata }
) => Promise<ProviderSendResult>;

/** Sends through the router when one is set, otherwise through the provider. */
export function withAppealRouter(
  provider: EmailProvider,
  router: AppealReportRouter | undefined,
  metadata: EmailMetadata
): EmailProvider {
  if (!router) return provider;
  return {
    name: provider.name,
    send: (input) => router({ ...input, metadata }),
    validateCredentials: () => provider.validateCredentials(),
  };
}
