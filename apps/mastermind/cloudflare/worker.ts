import handler from '@tanstack/react-start/server-entry';
import { fetchAsset } from '@tuturuuu/start-bridge/assets';
import { createNonce } from '@tuturuuu/start-bridge/csp';
import {
  assertMastermindEnvironment,
  type MastermindEnvironment,
} from '../src/native/auth';
import { mastermindBuildInfo } from '../src/native/build-info';
import { withOwner } from '../src/native/context';
import { mastermindRequest, secure } from '../src/native/request';
import { installWebUserAgent } from '../src/native/web-fetch';

// Every call this Worker makes to tuturuuu.com names itself (web-fetch.ts).
installWebUserAgent();
export default {
  fetch(request: Request, env: MastermindEnvironment) {
    const buildInfo = mastermindBuildInfo(request);
    if (buildInfo) return buildInfo;
    try {
      assertMastermindEnvironment(env);
    } catch {
      return secure(new Response('Service unavailable', { status: 503 }));
    }
    // One nonce per response: the CSP header and every rendered script share it.
    const nonce = createNonce();
    return mastermindRequest(
      request,
      env,
      (input, owner, mount) => {
        const path = new URL(input.url).pathname;
        // `/` is the English command center; the default locale has no prefix.
        if (path.startsWith(`${mount.basePath}/assets/`) && env.ASSETS) {
          return fetchAsset(env.ASSETS, input);
        }
        return withOwner(input, owner, () => handler.fetch(input), {
          nonce,
          appBase: mount.basePath,
        });
      },
      Date.now(),
      nonce
    );
  },
};

export type { MastermindEnvironment } from '../src/native/auth';
