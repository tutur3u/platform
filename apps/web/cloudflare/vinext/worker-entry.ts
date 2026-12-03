// vinext Worker entry. The fetch install module is imported first so it
// evaluates before vinext captures the network fetch.
import './install-workers-fetch';
import { withAiProviderBrokerPolicy } from '@tuturuuu/ai/routing/legacy-provider-policy';
import { requestWithAsciiHeaders } from '@tuturuuu/utils/worker-ascii-headers';
import { aiProviderBrokerPolicy } from '@tuturuuu/ai/routing/resolve';
import handler from 'vinext/server/fetch-handler';
import { withApiPathAdmission } from '../../../gateway/src/api-path-admission';
import { withBuildStamp } from './build-stamp';

// Replaced at build time by the build-stamp plugin (vite.vinext.config.ts).
declare const __TUTURUUU_BUILD_COMMIT__: string | undefined;

export * from 'vinext/server/fetch-handler';
export default withBuildStamp(
  withApiPathAdmission({
    ...handler,
    fetch(
      request: Request,
      env: Parameters<typeof handler.fetch>[1] & { AI_BYOK_ENABLED?: string },
      ctx: Parameters<typeof handler.fetch>[2]
    ) {
      return withAiProviderBrokerPolicy(
        aiProviderBrokerPolicy(env.AI_BYOK_ENABLED),
        () => handler.fetch(requestWithAsciiHeaders(request), env, ctx)
      );
    },
  }),
  typeof __TUTURUUU_BUILD_COMMIT__ === 'string'
    ? __TUTURUUU_BUILD_COMMIT__
    : undefined
);
