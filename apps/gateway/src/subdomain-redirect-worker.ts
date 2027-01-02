import { withWorkerRequestLog } from '../../../packages/utils/src/worker-request-log';
import {
  handleSubdomainRedirect,
  type SubdomainRedirectEnv,
} from './subdomain-redirect';

// Entry of the `tuturuuu-apex-redirect` Worker
// (wrangler.subdomain-redirect.jsonc).
export default {
  fetch(request: Request, env: SubdomainRedirectEnv) {
    return withWorkerRequestLog(request, () =>
      handleSubdomainRedirect(request, env)
    );
  },
};
